// background.js — MV3 Service Worker (2026 lifecycle-resilient architecture)
// Routes per-tab bridge <-> DevTools panel ports and persists active panel tab IDs
// in chrome.storage.session so page reloads still auto-reinject even after a SW restart.

const panels = new Map();  // tabId -> Port
const bridges = new Map(); // tabId -> Port
const SESSION_KEY = 'activePanelTabs';

async function getSessionTabs() {
  try {
    const res = await chrome.storage.session.get([SESSION_KEY]);
    return new Set(Array.isArray(res[SESSION_KEY]) ? res[SESSION_KEY] : []);
  } catch {
    return new Set();
  }
}

async function markTabActive(tabId) {
  const set = await getSessionTabs();
  if (!set.has(tabId)) {
    set.add(tabId);
    try {
      await chrome.storage.session.set({ [SESSION_KEY]: [...set] });
    } catch {}
  }
}

async function unmarkTabActive(tabId) {
  const set = await getSessionTabs();
  if (set.delete(tabId)) {
    try {
      await chrome.storage.session.set({ [SESSION_KEY]: [...set] });
    } catch {}
  }
}

async function isTabPanelActive(tabId) {
  if (panels.has(tabId)) return true;
  const set = await getSessionTabs();
  return set.has(tabId);
}

function notifyPanel(tabId, message) {
  const port = panels.get(tabId);
  if (!port) return;
  try {
    port.postMessage({ __sse_viewer: true, time: Date.now(), ...message });
  } catch {
    panels.delete(tabId);
  }
}

async function injectIntoTab(tabId) {
  if (!(await isTabPanelActive(tabId))) return;
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['bridge.js'],
      world: 'ISOLATED',
    });
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['inject.js'],
      world: 'MAIN',
    });
    const bridgePort = bridges.get(tabId);
    if (bridgePort) {
      try {
        bridgePort.postMessage({ type: 'panel-ready' });
      } catch {}
    }
    notifyPanel(tabId, { type: 'attached', payload: { tabId } });
  } catch (err) {
    const message = String(err?.message || err);
    const isRestricted =
      message.includes('Cannot access a chrome://') ||
      message.includes('Cannot access a chrome-extension://') ||
      message.includes('Cannot access contents of url') ||
      message.includes('The extensions gallery cannot be scripted');
    notifyPanel(tabId, {
      type: isRestricted ? 'restricted' : 'inject-error',
      payload: { tabId, message },
    });
  }
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name === 'panel') {
    let attachedTabId = null;

    port.onMessage.addListener(async (msg) => {
      if (!msg) return;
      if (msg.type === 'ping') {
        try {
          port.postMessage({ __sse_viewer: true, type: 'keepalive', time: Date.now() });
        } catch {}
        return;
      }
      if ((msg.type === 'init' || msg.type === 'reattach') && msg.tabId) {
        attachedTabId = msg.tabId;
        panels.set(attachedTabId, port);
        await markTabActive(attachedTabId);
        await injectIntoTab(attachedTabId);
      } else if (msg.type === 'reload-tab' && msg.tabId) {
        try {
          await chrome.tabs.reload(msg.tabId);
        } catch {}
      }
    });

    port.onDisconnect.addListener(() => {
      if (attachedTabId != null && panels.get(attachedTabId) === port) {
        panels.delete(attachedTabId);
        unmarkTabActive(attachedTabId);
      } else {
        for (const [tabId, p] of panels.entries()) {
          if (p === port) {
            panels.delete(tabId);
            unmarkTabActive(tabId);
          }
        }
      }
    });
  } else if (port.name === 'bridge') {
    const tabId = port.sender?.tab?.id;
    if (tabId != null) {
      bridges.set(tabId, port);
      if (panels.has(tabId)) {
        try {
          port.postMessage({ type: 'panel-ready' });
        } catch {}
      }
    }

    port.onMessage.addListener((msg) => {
      if (!msg || tabId == null) return;
      const panelPort = panels.get(tabId);
      if (!panelPort) return;
      try {
        panelPort.postMessage(msg);
      } catch {
        panels.delete(tabId);
      }
    });

    port.onDisconnect.addListener(() => {
      if (tabId != null && bridges.get(tabId) === port) {
        bridges.delete(tabId);
      }
    });
  }
});

// Strict on-demand re-injection backed by chrome.storage.session:
// survives MV3 Service Worker sleep/restarts without ever scripting inactive tabs.
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
  if (changeInfo.status !== 'loading') return;
  if (!(await isTabPanelActive(tabId))) return;
  injectIntoTab(tabId);
});

chrome.tabs.onRemoved.addListener((tabId) => {
  panels.delete(tabId);
  bridges.delete(tabId);
  unmarkTabActive(tabId);
});
