// bridge.js — ISOLATED World relay forwarding MAIN World events to the Service Worker.
(function () {
  if (window.__sse_inspector_bridge_v2) {
    return;
  }
  window.__sse_inspector_bridge_v2 = true;

  let port = null;
  let isConnected = false;
  let reconnectTimer = null;
  let reconnectDelay = 500;
  let contextInvalidated = false;
  const messageQueue = [];
  const MAX_QUEUE_SIZE = 2000;

  function enqueue(msg) {
    if (messageQueue.length >= MAX_QUEUE_SIZE) {
      messageQueue.shift();
    }
    messageQueue.push(msg);
  }

  function flushQueue() {
    if (!isConnected || !port || messageQueue.length === 0) return;
    while (messageQueue.length > 0) {
      const msg = messageQueue.shift();
      try {
        port.postMessage(msg);
      } catch {
        isConnected = false;
        messageQueue.unshift(msg);
        scheduleReconnect();
        break;
      }
    }
  }

  function scheduleReconnect() {
    if (contextInvalidated) return;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    const delay = reconnectDelay;
    reconnectDelay = Math.min(reconnectDelay * 2, 5000);
    reconnectTimer = setTimeout(connect, delay);
  }

  function connect() {
    if (contextInvalidated) return;
    if (!chrome.runtime || !chrome.runtime.id) {
      contextInvalidated = true;
      isConnected = false;
      port = null;
      messageQueue.length = 0;
      return;
    }

    try {
      port = chrome.runtime.connect({ name: 'bridge' });
      isConnected = true;
      reconnectDelay = 500;

      port.onMessage.addListener((msg) => {
        if (msg?.type === 'panel-ready') {
          flushQueue();
        }
      });

      port.onDisconnect.addListener(() => {
        isConnected = false;
        port = null;
        const errMsg = chrome.runtime.lastError?.message || '';
        if (errMsg.includes('Extension context invalidated')) {
          contextInvalidated = true;
          messageQueue.length = 0;
          return;
        }
        scheduleReconnect();
      });

      flushQueue();
    } catch (err) {
      isConnected = false;
      port = null;
      const msg = String(err?.message || err);
      if (msg.includes('Extension context invalidated') || msg.includes('Cannot access a chrome API')) {
        contextInvalidated = true;
        messageQueue.length = 0;
        return;
      }
      scheduleReconnect();
    }
  }

  window.addEventListener('message', (e) => {
    if (e.source !== window || contextInvalidated) return;
    const data = e.data;
    if (!data || data.__sse_viewer !== true) return;

    if (isConnected && port) {
      try {
        port.postMessage(data);
      } catch {
        isConnected = false;
        enqueue(data);
        scheduleReconnect();
      }
    } else {
      enqueue(data);
    }
  });

  connect();
})();
