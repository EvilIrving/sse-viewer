// panel.js — SSE Inspector v2.0 DevTools Panel (Readability-First UX)
import { createStreamParser } from './src/stream-parser.js';
import { assembleStream, compactTimelineItems } from './src/stream-assembler.js';
import {
  formatPathMiddle,
  middleTruncate,
  parseSafeMarkdownBlocks,
  parseInlineMarkdown,
} from './src/text-format.js';
import {
  exportStreamAsSSE,
  exportStreamAsNDJSON,
  exportStreamAsJSON,
  exportAllAsJSON,
  buildCurlCommand,
} from './src/exporters.js';
import { createSampleCapture } from './src/sample-streams.js';

const MAX_TOTAL_EVENTS = 5000;
const STALL_THRESHOLD_MS = 500;
const hasChromeRuntime = typeof chrome !== 'undefined' && Boolean(chrome.runtime?.id);
const hasDevtoolsApi = typeof chrome !== 'undefined' && Boolean(chrome.devtools?.inspectedWindow);

// ============================================================================
// Theme Sync (matches Chrome DevTools themeName with prefers-color-scheme fallback)
// ============================================================================
function applyTheme() {
  const devtoolsTheme = typeof chrome !== 'undefined' ? chrome.devtools?.panels?.themeName : null;
  if (devtoolsTheme === 'dark') {
    document.documentElement.dataset.theme = 'dark';
  } else if (devtoolsTheme === 'default' || devtoolsTheme === 'light') {
    document.documentElement.dataset.theme = 'light';
  } else {
    delete document.documentElement.dataset.theme;
  }
}
applyTheme();
if (typeof chrome !== 'undefined' && chrome.devtools?.panels?.onThemeChanged) {
  chrome.devtools.panels.onThemeChanged.addListener(applyTheme);
}

// ============================================================================
// Storage & I18n
// ============================================================================
async function storageGet(keys) {
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    try {
      return await chrome.storage.local.get(keys);
    } catch {}
  }
  const out = {};
  for (const k of keys) {
    try {
      const raw = localStorage.getItem(`sse_inspector_${k}`);
      if (raw !== null) out[k] = JSON.parse(raw);
    } catch {}
  }
  return out;
}

async function storageSet(obj) {
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    try {
      await chrome.storage.local.set(obj);
      return;
    } catch {}
  }
  for (const [k, v] of Object.entries(obj)) {
    try {
      localStorage.setItem(`sse_inspector_${k}`, JSON.stringify(v));
    } catch {}
  }
}

const i18n = {
  messages: {},
  currentLang: 'en',

  resolveLocale(rawLang) {
    const norm = String(rawLang || 'en').replace('-', '_').toLowerCase();
    if (norm.startsWith('zh')) return 'zh_CN';
    if (norm.startsWith('ja')) return 'ja';
    if (norm.startsWith('fr')) return 'fr';
    return 'en';
  },

  async load(lang) {
    const code = this.resolveLocale(lang);
    try {
      const url = hasChromeRuntime
        ? chrome.runtime.getURL(`_locales/${code}/messages.json`)
        : `./_locales/${code}/messages.json`;
      const res = await fetch(url);
      const data = await res.json();
      const map = {};
      for (const [k, v] of Object.entries(data)) {
        map[k] = v.message;
      }
      this.messages = map;
      this.currentLang = code;
      document.documentElement.lang = code === 'zh_CN' ? 'zh-CN' : code;
    } catch {
      if (code !== 'en') return this.load('en');
    }
  },

  t(key, ...subs) {
    let msg = this.messages[key] || key;
    subs.forEach((val, idx) => {
      msg = msg.replace(new RegExp(`\\$${idx + 1}`, 'g'), String(val));
    });
    return msg;
  },

  applyDom() {
    document.querySelectorAll('[data-i18n]').forEach((elNode) => {
      const key = elNode.getAttribute('data-i18n');
      if (key) elNode.textContent = this.t(key);
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach((elNode) => {
      const key = elNode.getAttribute('data-i18n-placeholder');
      if (key) elNode.placeholder = this.t(key);
    });
  },
};

// ============================================================================
// State
// ============================================================================
const state = {
  streams: [],
  streamMap: new Map(), // streamId -> stream
  parsers: new Map(), // streamId -> parser
  analysisCache: new WeakMap(), // stream -> { version, customPath, assembled }
  selectedStreamId: null,
  selectedEventUid: null,
  activeTab: 'stream', // 'stream' | 'data' | 'headers' | 'raw'
  recording: true,
  preserveLog: false,
  autoScroll: true,
  sidebarCollapsed: false,
  previewMode: 'signal', // 'signal' | 'raw'
  compactDeltas: false,
  hidePings: false,
  outputRenderMode: 'formatted', // 'formatted' | 'plain'
  expandedGroups: new Set(),
  filterText: '',
  filterRegex: false,
  activeEventChip: 'ALL',
  customPathByStream: new Map(),
  totalEvents: 0,
  eventUidCounter: 0,
  connState: 'connecting',
  attachedPage: '',
  hoveredJsonPath: '$',
  hoveredJsonValue: undefined,
};

let renderScheduled = false;
let dirtyStreams = true;
let dirtyEvents = true;
let dirtyInspector = true;
let dirtyStatus = true;

// ============================================================================
// DOM References
// ============================================================================
const el = {
  sidebarToggleBtn: document.getElementById('sidebarToggleBtn'),
  recordBtn: document.getElementById('recordBtn'),
  recordBtnLabel: document.getElementById('recordBtnLabel'),
  clearBtn: document.getElementById('clearBtn'),
  preserveBtn: document.getElementById('preserveBtn'),
  searchWrap: document.getElementById('searchWrap'),
  filterInput: document.getElementById('filterInput'),
  regexBtn: document.getElementById('regexBtn'),
  sampleBtn: document.getElementById('sampleBtn'),
  exportBtn: document.getElementById('exportBtn'),
  exportMenu: document.getElementById('exportMenu'),
  langSelector: document.getElementById('langSelector'),
  workspace: document.getElementById('workspace'),
  emptyShell: document.getElementById('emptyShell'),
  emptySampleBtn: document.getElementById('emptySampleBtn'),
  emptyReloadBtn: document.getElementById('emptyReloadBtn'),
  streamsPane: document.getElementById('streamsPane'),
  streamsMeta: document.getElementById('streamsMeta'),
  streamsList: document.getElementById('streamsList'),
  eventsPane: document.getElementById('eventsPane'),
  modeSignalBtn: document.getElementById('modeSignalBtn'),
  modeRawBtn: document.getElementById('modeRawBtn'),
  compactDeltasBtn: document.getElementById('compactDeltasBtn'),
  hidePingsBtn: document.getElementById('hidePingsBtn'),
  timelineColHeader: document.getElementById('timelineColHeader'),
  chipsBar: document.getElementById('chipsBar'),
  autoScrollBtn: document.getElementById('autoScrollBtn'),
  eventsList: document.getElementById('eventsList'),
  splitter1: document.getElementById('splitter1'),
  splitter2: document.getElementById('splitter2'),
  tabBtns: Array.from(document.querySelectorAll('.tab-btn')),
  copyCurlBtn: document.getElementById('copyCurlBtn'),
  copyPrimaryBtn: document.getElementById('copyPrimaryBtn'),
  tabStream: document.getElementById('tabStream'),
  tabData: document.getElementById('tabData'),
  tabHeaders: document.getElementById('tabHeaders'),
  tabRaw: document.getElementById('tabRaw'),
  connDot: document.getElementById('connDot'),
  statusText: document.getElementById('statusText'),
  statusRight: document.getElementById('statusRight'),
  toast: document.getElementById('toast'),
};

// ============================================================================
// Pure Stream Analysis Cache (recomputes only when stream mutates or path changes)
// ============================================================================
function getAssembled(stream) {
  if (!stream) return null;
  const customPath = state.customPathByStream.get(stream.id) || '';
  const version = `${stream.events.length}:${stream.endedAt || 0}:${stream.totalBytes || 0}:${customPath}`;
  const cached = state.analysisCache.get(stream);
  if (cached && cached.version === version) return cached.assembled;
  const assembled = assembleStream(stream, customPath);
  state.analysisCache.set(stream, { version, assembled });
  return assembled;
}

// ============================================================================
// Formatting & Highlighting Helpers (100% XSS-safe textContent / DOM nodes)
// ============================================================================
function parseUrlParts(rawUrl) {
  try {
    const u = new URL(rawUrl);
    return { host: u.host, path: u.pathname + u.search };
  } catch {
    return { host: '', path: String(rawUrl || '') };
  }
}

function formatMs(ms) {
  if (ms == null || Number.isNaN(ms)) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

function formatDelta(ms) {
  if (ms == null || ms < 0) return '—';
  if (ms < 1000) return `+${Math.round(ms)}ms`;
  return `+${(ms / 1000).toFixed(2)}s`;
}

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatClockMs(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

function badgeClassFromKind(kind) {
  if (kind === 'thinking') return 'kind-thinking';
  if (kind === 'tool_start' || kind === 'tool_args' || kind === 'tool_call') return 'kind-tool';
  if (kind === 'comment') return 'kind-comment';
  if (kind === 'error') return 'kind-error';
  if (kind === 'meta') return 'kind-meta';
  return 'kind-default';
}

function buildHighlightRegex() {
  const q = state.filterText.trim();
  if (!q) return null;
  try {
    if (state.filterRegex) return new RegExp(q, 'gi');
    const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(escaped, 'gi');
  } catch {
    return null;
  }
}

function appendHighlightedText(container, text, hlRegex) {
  const str = String(text ?? '');
  if (!hlRegex || !str) {
    container.textContent = str;
    return;
  }
  hlRegex.lastIndex = 0;
  let lastIdx = 0;
  let match;
  let count = 0;
  while ((match = hlRegex.exec(str)) !== null && count < 12) {
    if (match[0].length === 0) {
      hlRegex.lastIndex += 1;
      continue;
    }
    if (match.index > lastIdx) {
      container.appendChild(document.createTextNode(str.slice(lastIdx, match.index)));
    }
    const mark = document.createElement('mark');
    mark.className = 'match-hl';
    mark.textContent = match[0];
    container.appendChild(mark);
    lastIdx = match.index + match[0].length;
    count += 1;
  }
  if (lastIdx < str.length) {
    container.appendChild(document.createTextNode(str.slice(lastIdx)));
  }
}

let toastTimer = null;
function showToast(msg) {
  el.toast.textContent = msg;
  el.toast.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.remove('show'), 1800);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(i18n.t('copiedToast'));
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    showToast(i18n.t('copiedToast'));
  }
}

function downloadFile(filename, content, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ============================================================================
// Filter Matcher
// ============================================================================
function buildMatcher() {
  const q = state.filterText.trim();
  if (!q) {
    el.searchWrap.classList.remove('invalid');
    return null;
  }
  if (state.filterRegex) {
    try {
      const re = new RegExp(q, 'i');
      el.searchWrap.classList.remove('invalid');
      return (haystack) => re.test(haystack);
    } catch {
      el.searchWrap.classList.add('invalid');
      return () => false;
    }
  }
  el.searchWrap.classList.remove('invalid');
  const needle = q.toLowerCase();
  return (haystack) => haystack.toLowerCase().includes(needle);
}

function eventMatchesMatcher(ev, sig, matcher) {
  if (!matcher) return true;
  return matcher(`${ev.event || ''} ${sig?.badge || ''} ${sig?.signalText || ''} ${ev.id || ''} ${ev.data || ''}`);
}

function streamMatchesMatcher(stream, matcher) {
  if (!matcher) return true;
  const assembled = getAssembled(stream);
  if (matcher(`${stream.method} ${stream.status} ${stream.url} ${assembled?.protocolLabel || ''} ${assembled?.model || ''}`)) {
    return true;
  }
  return stream.events.some((ev, i) => eventMatchesMatcher(ev, assembled?.signals[i], matcher));
}

function getSelectedStream() {
  return state.streamMap.get(state.selectedStreamId) || null;
}

function getFilteredEventPairs(stream, matcher) {
  if (!stream) return [];
  const assembled = getAssembled(stream);
  const signals = assembled?.signals || [];
  const chip = state.activeEventChip;
  const urlMatched = matcher ? matcher(`${stream.method} ${stream.status} ${stream.url} ${assembled?.protocolLabel || ''}`) : false;

  const pairs = [];
  for (let i = 0; i < stream.events.length; i++) {
    const ev = stream.events[i];
    const sig = signals[i] || { kind: 'generic', badge: ev.event || 'msg', signalText: ev.data || '' };
    if (state.hidePings && (ev.isComment || sig.kind === 'comment')) continue;
    const chipKey = state.previewMode === 'signal' ? (sig.badge || ev.event) : ev.event;
    if (chip !== 'ALL' && chipKey !== chip) continue;
    if (matcher && !urlMatched && !eventMatchesMatcher(ev, sig, matcher)) continue;
    pairs.push({ ev, sig });
  }
  return pairs;
}

// ============================================================================
// Ingestion Pipeline
// ============================================================================
function ensureStream(streamId, meta = {}) {
  let stream = state.streamMap.get(streamId);
  if (stream) return stream;

  stream = {
    id: streamId,
    url: meta.url || '',
    method: meta.method || 'GET',
    status: meta.status ?? 200,
    statusText: meta.statusText || '',
    protocol: meta.protocol || 'fetch',
    format: meta.format && meta.format !== 'auto' ? meta.format : 'sse',
    contentType: meta.contentType || '',
    startedAt: meta.startedAt || Date.now(),
    endedAt: null,
    isOpen: !meta.isError,
    isError: Boolean(meta.isError),
    totalBytes: 0,
    requestHeaders: meta.requestHeaders || {},
    requestBody: meta.requestBody || null,
    responseHeaders: meta.responseHeaders || {},
    events: [],
    lastEventTime: meta.startedAt || Date.now(),
  };

  state.streamMap.set(streamId, stream);
  state.streams.unshift(stream);
  state.parsers.set(
    streamId,
    createStreamParser({ contentType: stream.contentType, format: meta.format || 'auto' })
  );

  if (!state.selectedStreamId) {
    state.selectedStreamId = streamId;
  }
  return stream;
}

function appendParsedEvents(stream, parsedEvents, timestamp) {
  if (!parsedEvents || parsedEvents.length === 0) return;

  for (const rawEv of parsedEvents) {
    state.eventUidCounter += 1;
    const prevTime = stream.events.length > 0 ? stream.lastEventTime : stream.startedAt;
    const deltaMs = Math.max(0, timestamp - prevTime);
    stream.lastEventTime = timestamp;

    let displayEvent = rawEv.event || 'message';
    if (rawEv.json && typeof rawEv.json === 'object') {
      if (rawEv.json.type === 'content_block_delta' && rawEv.json.delta?.type === 'thinking_delta') {
        displayEvent = 'thinking_delta';
      } else if (rawEv.json.type === 'content_block_start' && rawEv.json.content_block?.type === 'tool_use') {
        displayEvent = 'tool_use';
      } else if (rawEv.json.type === 'content_block_delta' && rawEv.json.delta?.type === 'input_json_delta') {
        displayEvent = 'input_json_delta';
      }
    }

    stream.events.push({
      uid: `ev_${state.eventUidCounter}`,
      seq: stream.events.length + 1,
      time: timestamp,
      deltaMs,
      format: rawEv.format || stream.format,
      event: displayEvent,
      wireEvent: rawEv.wireEvent || rawEv.event || 'message',
      id: rawEv.id,
      retry: rawEv.retry,
      data: rawEv.data,
      json: rawEv.json ?? null,
      vercelPrefix: rawEv.vercelPrefix,
      vercelValue: rawEv.vercelValue,
      raw: rawEv.raw || rawEv.data || '',
      isComment: Boolean(rawEv.isComment),
    });
    state.totalEvents += 1;
  }

  const parser = state.parsers.get(stream.id);
  if (parser) {
    const fmt = parser.getFormat();
    if (fmt && fmt !== 'unknown') stream.format = fmt;
  }

  trimBufferIfNeeded();
}

function trimBufferIfNeeded() {
  if (state.totalEvents <= MAX_TOTAL_EVENTS) return;
  let removed = 0;
  for (let i = state.streams.length - 1; i >= 0 && state.totalEvents > MAX_TOTAL_EVENTS; i--) {
    const s = state.streams[i];
    if (s.events.length === 0) continue;
    const cut = Math.min(s.events.length, state.totalEvents - MAX_TOTAL_EVENTS);
    s.events.splice(0, cut);
    state.totalEvents -= cut;
    removed += cut;
  }
  if (removed > 0) showToast(i18n.t('eventsTrimmed', MAX_TOTAL_EVENTS));
}

function handleIncomingMessage(msg) {
  if (!msg || msg.__sse_viewer !== true) return;
  if (msg.type === 'keepalive') return;

  if (msg.type === 'attached') {
    state.connState = 'attached';
    scheduleRender({ status: true });
    return;
  }
  if (msg.type === 'restricted') {
    state.connState = 'restricted';
    scheduleRender({ status: true });
    return;
  }
  if (msg.type === 'inject-ready') {
    state.connState = 'attached';
    if (msg.payload?.host) {
      state.attachedPage = `${msg.payload.host}${msg.payload.pathname || ''}`;
    }
    scheduleRender({ status: true });
    return;
  }
  if (msg.type === 'inject-error' || msg.type === 'warn') return;
  if (!state.recording) return;

  const p = msg.payload || {};
  const ts = msg.time || Date.now();

  if (msg.type === 'stream-open') {
    ensureStream(p.streamId, { ...p, startedAt: p.startedAt || ts });
    const isSel = state.selectedStreamId === p.streamId;
    scheduleRender({ streams: true, events: isSel, inspector: isSel, status: true });
    return;
  }

  if (msg.type === 'stream-chunk') {
    const stream = ensureStream(p.streamId, p);
    stream.totalBytes += p.byteLength || 0;
    const parser = state.parsers.get(stream.id);
    if (parser && p.chunk) {
      appendParsedEvents(stream, parser.push(p.chunk), ts);
    }
    const isSel = state.selectedStreamId === stream.id;
    scheduleRender({ streams: true, events: isSel, inspector: isSel && state.activeTab === 'stream', status: true });
    return;
  }

  if (msg.type === 'stream-event') {
    const stream = ensureStream(p.streamId, p);
    stream.totalBytes += p.byteLength || (p.data ? p.data.length : 0);
    let json = null;
    if (typeof p.data === 'string') {
      const tr = p.data.trim();
      if (tr.startsWith('{') || tr.startsWith('[')) {
        try { json = JSON.parse(tr); } catch {}
      }
    }
    appendParsedEvents(
      stream,
      [
        {
          format: 'sse',
          event: p.event || 'message',
          wireEvent: p.wireEvent || p.event || 'message',
          id: p.id,
          data: p.data ?? '',
          json,
          raw: p.raw || p.data || '',
          isComment: false,
        },
      ],
      ts
    );
    const isSel = state.selectedStreamId === stream.id;
    scheduleRender({ streams: true, events: isSel, inspector: isSel && state.activeTab === 'stream', status: true });
    return;
  }

  if (msg.type === 'stream-state') {
    const stream = state.streamMap.get(p.streamId);
    if (stream) {
      stream.isOpen = Boolean(p.isOpen);
      scheduleRender({ streams: true, inspector: state.selectedStreamId === stream.id });
    }
    return;
  }

  if (msg.type === 'stream-error') {
    const stream = state.streamMap.get(p.streamId);
    if (stream) {
      stream.isError = true;
      if (p.closed) {
        stream.isOpen = false;
        stream.endedAt = ts;
      }
      appendParsedEvents(
        stream,
        [{ format: stream.format, event: 'error', wireEvent: 'error', data: p.message || 'Stream error', json: null, raw: p.message || 'Stream error', isComment: false }],
        ts
      );
      const isSel = state.selectedStreamId === stream.id;
      scheduleRender({ streams: true, events: isSel, inspector: isSel, status: true });
    }
    return;
  }

  if (msg.type === 'stream-close') {
    const stream = state.streamMap.get(p.streamId);
    if (stream) {
      const parser = state.parsers.get(stream.id);
      if (parser) appendParsedEvents(stream, parser.flush(), ts);
      stream.isOpen = false;
      stream.endedAt = ts;
      if (p.isError) stream.isError = true;
      const isSel = state.selectedStreamId === stream.id;
      scheduleRender({ streams: true, events: isSel, inspector: isSel, status: true });
    }
  }
}

// ============================================================================
// rAF-Batched Renderer
// ============================================================================
function scheduleRender(flags = {}) {
  if (flags.streams) dirtyStreams = true;
  if (flags.events) dirtyEvents = true;
  if (flags.inspector) dirtyInspector = true;
  if (flags.status) dirtyStatus = true;

  if (renderScheduled) return;
  renderScheduled = true;
  requestAnimationFrame(() => {
    renderScheduled = false;
    flushRender();
  });
}

function flushRender() {
  const hasStreams = state.streams.length > 0;
  el.workspace.classList.toggle('hidden', !hasStreams);
  el.emptyShell.classList.toggle('hidden', hasStreams);

  el.streamsPane.classList.toggle('collapsed', state.sidebarCollapsed);
  el.splitter1.classList.toggle('collapsed', state.sidebarCollapsed);
  el.sidebarToggleBtn.classList.toggle('active', state.sidebarCollapsed);

  if (dirtyStatus) {
    renderStatusBar();
    dirtyStatus = false;
  }

  if (!hasStreams) {
    dirtyStreams = false;
    dirtyEvents = false;
    dirtyInspector = false;
    return;
  }

  const matcher = buildMatcher();

  if (dirtyStreams) {
    renderStreamsList(matcher);
    dirtyStreams = false;
  }
  if (dirtyEvents) {
    renderEventsPane(matcher);
    dirtyEvents = false;
  }
  if (dirtyInspector) {
    renderInspector();
    dirtyInspector = false;
  }
}

function renderStatusBar() {
  el.connDot.className = 'conn-dot';
  let statusPrefix = i18n.t('statusAttached');
  if (state.connState === 'connecting') {
    el.connDot.classList.add('warn');
    statusPrefix = i18n.t('statusConnecting');
  } else if (state.connState === 'reconnecting') {
    el.connDot.classList.add('warn');
    statusPrefix = i18n.t('statusReconnecting');
  } else if (state.connState === 'restricted') {
    el.connDot.classList.add('warn');
    statusPrefix = i18n.t('statusRestricted');
  } else if (state.connState === 'failed') {
    el.connDot.classList.add('err');
    statusPrefix = i18n.t('statusFailed');
  }

  const parts = [statusPrefix];
  if (state.attachedPage && state.connState === 'attached') {
    parts.push(middleTruncate(state.attachedPage, 34, 0.45));
  }
  if (state.streams.length > 0) {
    parts.push(i18n.t('streamsCount', state.streams.length));
    parts.push(`${state.totalEvents} events`);
  }
  el.statusText.textContent = parts.join('  ·  ');
  el.statusRight.textContent = `[ Sidebar · ↑↓ Navigate · ⌘K Filter · ${state.totalEvents.toLocaleString()} / ${MAX_TOTAL_EVENTS.toLocaleString()}`;
}

function renderStreamsList(matcher) {
  const visible = state.streams.filter((s) => streamMatchesMatcher(s, matcher));
  const liveCount = state.streams.filter((s) => s.isOpen).length;
  el.streamsMeta.textContent =
    liveCount > 0 ? i18n.t('liveCount', liveCount, state.streams.length) : i18n.t('streamsCount', state.streams.length);

  if (visible.length > 0 && !visible.some((s) => s.id === state.selectedStreamId)) {
    state.selectedStreamId = visible[0].id;
    state.selectedEventUid = null;
    state.activeEventChip = 'ALL';
    state.expandedGroups.clear();
    dirtyEvents = true;
    dirtyInspector = true;
  }

  const frag = document.createDocumentFragment();
  for (const stream of visible) {
    const assembled = getAssembled(stream);
    const { host, path } = parseUrlParts(stream.url);
    const isSel = stream.id === state.selectedStreamId;
    const item = document.createElement('div');
    item.className = `stream-item${isSel ? ' selected' : ''}`;
    item.setAttribute('role', 'option');
    item.setAttribute('aria-selected', String(isSel));
    item.title = stream.url;

    const top = document.createElement('div');
    top.className = 'stream-row-top';

    const dot = document.createElement('span');
    dot.className = `status-dot${stream.isError ? ' error' : stream.isOpen ? ' live' : ''}`;

    const method = document.createElement('span');
    method.className = 'stream-method';
    method.textContent = stream.method;

    // Apple-style path-aware middle truncation keeps distinguishing tail (/completion, /responses)!
    const pathEl = document.createElement('span');
    pathEl.className = 'stream-path';
    pathEl.textContent = formatPathMiddle(path || stream.url, 22);

    const countEl = document.createElement('span');
    countEl.className = 'stream-count';
    countEl.textContent = String(stream.events.length);

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'stream-delete-btn';
    delBtn.textContent = '×';
    delBtn.title = i18n.t('deleteStream');
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      removeStream(stream.id);
    });

    top.append(dot, method, pathEl, countEl, delBtn);

    const meta = document.createElement('div');
    meta.className = 'stream-row-meta';

    const hostEl = document.createElement('span');
    hostEl.className = 'stream-host';
    hostEl.textContent = host || 'local';

    const statusEl = document.createElement('span');
    statusEl.className = `stream-status-code${stream.status >= 400 || stream.isError ? ' err' : ''}`;
    statusEl.textContent = String(stream.status || '—');

    const protoEl = document.createElement('span');
    protoEl.className = 'stream-proto';
    protoEl.textContent = assembled?.shortBadge || 'SSE';

    const ttft = assembled?.metrics?.ttftMs;
    const ttftEl = document.createElement('span');
    ttftEl.className = 'stream-ttft';
    ttftEl.textContent = ttft != null ? (ttft < 1000 ? `${Math.round(ttft)}ms` : `${(ttft / 1000).toFixed(1)}s`) : '…';

    meta.append(hostEl, statusEl, protoEl, ttftEl);
    item.append(top, meta);

    item.addEventListener('click', () => {
      if (state.selectedStreamId === stream.id) return;
      state.selectedStreamId = stream.id;
      state.selectedEventUid = null;
      state.activeEventChip = 'ALL';
      state.expandedGroups.clear();
      scheduleRender({ streams: true, events: true, inspector: true });
    });

    frag.appendChild(item);
  }

  el.streamsList.replaceChildren(frag);
}

// ============================================================================
// Events Timeline (Signal | Raw, Compact Delta Folding, Search Highlight, Quick Copy)
// ============================================================================
function renderTimelineControlsAndChips(stream, assembled) {
  el.modeSignalBtn.classList.toggle('active', state.previewMode === 'signal');
  el.modeRawBtn.classList.toggle('active', state.previewMode === 'raw');
  el.compactDeltasBtn.classList.toggle('active', state.compactDeltas);
  el.hidePingsBtn.classList.toggle('active', state.hidePings);

  const pingCount = assembled?.metrics?.commentCount || 0;
  el.hidePingsBtn.textContent = pingCount > 0 ? `${i18n.t('hidePings')} (${pingCount})` : i18n.t('hidePings');
  el.timelineColHeader.textContent =
    state.previewMode === 'signal' ? i18n.t('timelineColSignal') : i18n.t('timelineColEvent');

  // Event filter chips
  const signals = assembled?.signals || [];
  const counts = new Map();
  for (let i = 0; i < stream.events.length; i++) {
    const ev = stream.events[i];
    const sig = signals[i];
    if (state.hidePings && (ev.isComment || sig?.kind === 'comment')) continue;
    const key = state.previewMode === 'signal' ? (sig?.badge || ev.event) : ev.event;
    counts.set(key, (counts.get(key) || 0) + 1);
  }

  if (state.activeEventChip !== 'ALL' && !counts.has(state.activeEventChip)) {
    state.activeEventChip = 'ALL';
  }

  const sorted = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 7);

  if (sorted.length <= 1) {
    el.chipsBar.classList.add('empty');
    el.chipsBar.replaceChildren();
    return;
  }
  el.chipsBar.classList.remove('empty');

  const frag = document.createDocumentFragment();
  const addChip = (key, label) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `filter-chip${state.activeEventChip === key ? ' active' : ''}`;
    btn.textContent = label;
    btn.addEventListener('click', () => {
      state.activeEventChip = key;
      scheduleRender({ events: true });
    });
    frag.appendChild(btn);
  };

  const visibleTotal = sorted.reduce((acc, [, n]) => acc + n, 0);
  addChip('ALL', `${i18n.t('allChip')} ${visibleTotal}`);
  for (const [k, n] of sorted) {
    addChip(k, `${middleTruncate(k, 16, 0.5)} ${n}`);
  }
  el.chipsBar.replaceChildren(frag);
}

function createEventRowNode(ev, sig, isSelected, hlRegex, nestedInGroup = false) {
  const isSignalMode = state.previewMode === 'signal';
  const row = document.createElement('div');
  row.className = `event-row${isSignalMode ? ' signal-mode' : ''}${isSelected ? ' selected' : ''}${nestedInGroup ? ' nested-row' : ''}`;
  row.dataset.uid = ev.uid;
  row.setAttribute('role', 'option');
  row.setAttribute('aria-selected', String(isSelected));

  const seq = document.createElement('span');
  seq.className = 'ev-seq';
  seq.textContent = String(ev.seq).padStart(3, '0');

  const tag = document.createElement('span');
  tag.className = `ev-tag ${badgeClassFromKind(sig.kind)}`;
  tag.textContent = isSignalMode ? (sig.badge || ev.event) : middleTruncate(ev.wireEvent || ev.event, 18, 0.5);
  tag.title = ev.wireEvent && ev.wireEvent !== ev.event ? `${ev.wireEvent} (${ev.event})` : ev.event;

  const preview = document.createElement('span');
  preview.className = 'ev-preview';
  const rawPreview = (ev.data || '').replace(/\s+/g, ' ').slice(0, 160);
  const displayPreview = isSignalMode ? (sig.signalText || rawPreview) : rawPreview;
  appendHighlightedText(preview, displayPreview, hlRegex);
  preview.title = displayPreview;

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'row-copy-btn';
  copyBtn.textContent = i18n.t('copyButton');
  copyBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    copyText(ev.json ? JSON.stringify(ev.json, null, 2) : ev.data || ev.raw || '');
  });

  const delta = document.createElement('span');
  const isStall = ev.seq > 1 && ev.deltaMs >= STALL_THRESHOLD_MS;
  delta.className = `ev-delta${isStall ? ' stall' : ''}`;
  delta.textContent = ev.seq === 1 ? `${Math.round(ev.deltaMs)}ms` : formatDelta(ev.deltaMs);

  row.append(seq, tag, preview, copyBtn, delta);

  row.addEventListener('click', () => selectEvent(ev.uid, true));
  return row;
}

function createFoldedGroupRowNode(group, hlRegex) {
  const row = document.createElement('div');
  row.className = 'event-row signal-mode group-row';
  row.setAttribute('role', 'button');
  row.setAttribute('aria-expanded', String(group.expanded));

  const seq = document.createElement('span');
  seq.className = 'ev-seq';
  seq.textContent = `${group.startSeq}–${group.endSeq}`;

  const tag = document.createElement('span');
  tag.className = `ev-tag ${group.kind === 'thinking' ? 'kind-thinking' : 'kind-default'}`;
  const arrow = group.expanded ? '▾' : '▸';
  tag.textContent = `${arrow} ${group.kind === 'thinking' ? 'think' : 'text'} ×${group.count}`;

  const preview = document.createElement('span');
  preview.className = 'ev-preview';
  appendHighlightedText(preview, group.previewText, hlRegex);
  preview.title = group.previewText;

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'row-copy-btn';
  copyBtn.textContent = i18n.t('copyButton');
  copyBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    copyText(group.previewText);
  });

  const delta = document.createElement('span');
  delta.className = 'ev-delta';
  delta.textContent = formatDelta(group.totalDeltaMs);

  row.append(seq, tag, preview, copyBtn, delta);

  row.addEventListener('click', () => {
    if (state.expandedGroups.has(group.groupId)) {
      state.expandedGroups.delete(group.groupId);
    } else {
      state.expandedGroups.add(group.groupId);
    }
    scheduleRender({ events: true });
  });
  return row;
}

function selectEvent(uid, switchToDataIfStream = false) {
  if (state.selectedEventUid === uid) {
    if (switchToDataIfStream && state.activeTab === 'stream') setActiveTab('data');
    return;
  }
  const prevRow = el.eventsList.querySelector('.event-row.selected');
  if (prevRow) {
    prevRow.classList.remove('selected');
    prevRow.setAttribute('aria-selected', 'false');
  }
  state.selectedEventUid = uid;
  const nextRow = el.eventsList.querySelector(`.event-row[data-uid="${CSS.escape(uid)}"]`);
  if (nextRow) {
    nextRow.classList.add('selected');
    nextRow.setAttribute('aria-selected', 'true');
  }
  if (switchToDataIfStream && state.activeTab === 'stream') {
    setActiveTab('data');
  } else {
    scheduleRender({ inspector: true });
  }
}

function renderEventsPane(matcher) {
  const stream = getSelectedStream();
  if (!stream) {
    el.chipsBar.replaceChildren();
    el.eventsList.replaceChildren();
    return;
  }

  const assembled = getAssembled(stream);
  renderTimelineControlsAndChips(stream, assembled);

  const pairs = getFilteredEventPairs(stream, matcher);
  if (pairs.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'inline-empty';
    empty.textContent = i18n.t('noFilterMatch');
    el.eventsList.replaceChildren(empty);
    return;
  }

  if (!state.selectedEventUid || !pairs.some((p) => p.ev.uid === state.selectedEventUid)) {
    state.selectedEventUid = pairs[0].ev.uid;
    dirtyInspector = true;
  }

  const hlRegex = buildHighlightRegex();
  const displayList = state.compactDeltas
    ? compactTimelineItems(pairs, state.expandedGroups)
    : pairs.map((p) => ({ type: 'event', ev: p.ev, sig: p.sig }));

  const frag = document.createDocumentFragment();
  for (const entry of displayList) {
    if (entry.type === 'group') {
      frag.appendChild(createFoldedGroupRowNode(entry, hlRegex));
    } else {
      frag.appendChild(
        createEventRowNode(entry.ev, entry.sig, entry.ev.uid === state.selectedEventUid, hlRegex, Boolean(entry.nestedInGroup))
      );
    }
  }
  el.eventsList.replaceChildren(frag);

  if (state.autoScroll) {
    el.eventsList.scrollTop = el.eventsList.scrollHeight;
  }
}

// ============================================================================
// Inspector Tabs (Stream / Data / Headers / Raw)
// ============================================================================
function setActiveTab(tabName) {
  state.activeTab = tabName;
  for (const btn of el.tabBtns) {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  }
  el.tabStream.classList.toggle('active', tabName === 'stream');
  el.tabData.classList.toggle('active', tabName === 'data');
  el.tabHeaders.classList.toggle('active', tabName === 'headers');
  el.tabRaw.classList.toggle('active', tabName === 'raw');
  el.copyCurlBtn.style.display = tabName === 'headers' ? '' : 'none';
  renderInspector();
}

function renderInspector() {
  const stream = getSelectedStream();
  if (!stream) return;

  const selectedEvent =
    stream.events.find((e) => e.uid === state.selectedEventUid) ||
    stream.events[stream.events.length - 1] ||
    null;

  if (state.activeTab === 'stream') renderStreamTab(stream);
  else if (state.activeTab === 'data') renderDataTab(stream, selectedEvent);
  else if (state.activeTab === 'headers') renderHeadersTab(stream);
  else if (state.activeTab === 'raw') renderRawTab(stream, selectedEvent);
}

function renderFormattedMarkdown(text) {
  const container = document.createElement('div');
  container.className = 'md-output';
  const blocks = parseSafeMarkdownBlocks(text);

  const appendInline = (parent, line) => {
    for (const tok of parseInlineMarkdown(line)) {
      if (tok.type === 'code') {
        const c = document.createElement('code');
        c.textContent = tok.text;
        parent.appendChild(c);
      } else if (tok.type === 'bold') {
        const b = document.createElement('strong');
        b.textContent = tok.text;
        parent.appendChild(b);
      } else {
        parent.appendChild(document.createTextNode(tok.text));
      }
    }
  };

  for (const block of blocks) {
    if (block.type === 'heading') {
      const h = document.createElement(`h${Math.min(4, block.level)}`);
      appendInline(h, block.text);
      container.appendChild(h);
    } else if (block.type === 'list') {
      const ul = document.createElement('ul');
      for (const itemText of block.items) {
        const li = document.createElement('li');
        appendInline(li, itemText);
        ul.appendChild(li);
      }
      container.appendChild(ul);
    } else if (block.type === 'code') {
      const pre = document.createElement('pre');
      const code = document.createElement('code');
      code.textContent = block.text;
      pre.appendChild(code);
      container.appendChild(pre);
    } else {
      const p = document.createElement('p');
      appendInline(p, block.text);
      container.appendChild(p);
    }
  }
  return container;
}

function formatTokenUsage(usage) {
  if (!usage || typeof usage !== 'object') return null;
  const inp = usage.input_tokens ?? usage.prompt_tokens ?? usage.promptTokenCount;
  const out = usage.output_tokens ?? usage.completion_tokens ?? usage.candidatesTokenCount;
  if (inp != null && out != null) return `${inp} → ${out}`;
  if (out != null) return `${out} out`;
  if (usage.total_tokens != null) return `${usage.total_tokens}`;
  return null;
}

function renderStreamTab(stream) {
  const activeInput = document.activeElement;
  const preserveInputFocus = activeInput && activeInput.id === 'customDeltaPathInput';
  const selStart = preserveInputFocus ? activeInput.selectionStart : null;
  const selEnd = preserveInputFocus ? activeInput.selectionEnd : null;

  const customPath = state.customPathByStream.get(stream.id) || '';
  const assembled = getAssembled(stream);
  const { metrics } = assembled;

  const frag = document.createDocumentFragment();

  // 1) Compact Hairline Metrics Strip
  const strip = document.createElement('div');
  strip.className = 'metrics-strip';
  const metricDefs = [
    [i18n.t('metricTtft'), formatMs(metrics.ttftMs), 'live'],
    [i18n.t('metricDuration'), formatMs(metrics.durationMs), ''],
    [i18n.t('metricEvents'), String(metrics.eventCount), ''],
    [i18n.t('metricRate'), metrics.eventsPerSec > 0 ? `${metrics.eventsPerSec.toFixed(1)} /s` : '—', ''],
    [i18n.t('metricSize'), formatBytes(metrics.totalBytes), ''],
    [i18n.t('metricProtocol'), assembled.protocolLabel, 'accent'],
  ];
  if (assembled.model) metricDefs.push([i18n.t('metricModel'), assembled.model, '']);
  const tokStr = formatTokenUsage(assembled.usage);
  if (tokStr) metricDefs.push([i18n.t('metricTokens'), tokStr, '']);

  for (const [label, value, cls] of metricDefs) {
    const cell = document.createElement('div');
    cell.className = 'metric-cell';
    const l = document.createElement('span');
    l.className = 'metric-label';
    l.textContent = label;
    const v = document.createElement('span');
    v.className = `metric-value${cls ? ' ' + cls : ''}`;
    v.textContent = value;
    cell.append(l, v);
    strip.appendChild(cell);
  }
  frag.appendChild(strip);

  // 2) Reasoning / Thinking Block
  if (assembled.thinkingText) {
    const details = document.createElement('details');
    details.className = 'thinking-block';
    details.open = true;

    const summary = document.createElement('summary');
    summary.className = 'thinking-summary';
    const title = document.createElement('span');
    title.className = 'thinking-title';
    title.textContent = `▾ ${i18n.t('reasoningTitle')}`;
    const meta = document.createElement('span');
    meta.className = 'thinking-meta';
    meta.textContent = `${assembled.thinkingDeltaCount} deltas`;
    summary.append(title, meta);

    const content = document.createElement('div');
    content.className = 'thinking-content';
    content.textContent = assembled.thinkingText;

    details.append(summary, content);
    frag.appendChild(details);
  }

  // 3) Assembled Output Card (Formatted Markdown | Plain toggle)
  const outCard = document.createElement('div');
  outCard.className = 'output-card';

  const outHead = document.createElement('div');
  outHead.className = 'card-head';
  const outTitle = document.createElement('span');
  outTitle.className = 'card-title';
  outTitle.textContent = i18n.t('assembledTitle');
  outHead.appendChild(outTitle);

  if (assembled.outputText) {
    const rightGroup = document.createElement('div');
    rightGroup.style.display = 'flex';
    rightGroup.style.alignItems = 'center';
    rightGroup.style.gap = '8px';

    const seg = document.createElement('div');
    seg.className = 'seg-group';
    const fmtBtn = document.createElement('button');
    fmtBtn.type = 'button';
    fmtBtn.className = `seg-btn${state.outputRenderMode === 'formatted' ? ' active' : ''}`;
    fmtBtn.textContent = i18n.t('modeFormatted');
    fmtBtn.addEventListener('click', () => {
      state.outputRenderMode = 'formatted';
      renderStreamTab(stream);
    });
    const plainBtn = document.createElement('button');
    plainBtn.type = 'button';
    plainBtn.className = `seg-btn${state.outputRenderMode === 'plain' ? ' active' : ''}`;
    plainBtn.textContent = i18n.t('modePlain');
    plainBtn.addEventListener('click', () => {
      state.outputRenderMode = 'plain';
      renderStreamTab(stream);
    });
    seg.append(fmtBtn, plainBtn);

    const copyOutBtn = document.createElement('button');
    copyOutBtn.type = 'button';
    copyOutBtn.className = 'inline-action';
    copyOutBtn.textContent = i18n.t('copyText');
    copyOutBtn.addEventListener('click', () => copyText(assembled.outputText));

    rightGroup.append(seg, copyOutBtn);
    outHead.appendChild(rightGroup);
  }
  outCard.appendChild(outHead);

  if (assembled.outputText) {
    if (state.outputRenderMode === 'formatted') {
      outCard.appendChild(renderFormattedMarkdown(assembled.outputText));
    } else {
      const plain = document.createElement('div');
      plain.className = 'output-text';
      plain.textContent = assembled.outputText;
      outCard.appendChild(plain);
    }
  } else {
    const fallback = document.createElement('div');
    fallback.className = 'output-text';
    fallback.style.color = 'var(--text-muted)';
    fallback.textContent = i18n.t('noTextAssembled');
    outCard.appendChild(fallback);
  }
  frag.appendChild(outCard);

  // 4) Tool Calls Cards
  for (const tc of assembled.toolCalls) {
    const card = document.createElement('div');
    card.className = 'tool-card';

    const head = document.createElement('div');
    head.className = 'tool-head';

    const badge = document.createElement('span');
    badge.className = 'ev-tag kind-tool';
    badge.textContent = 'tool';

    const name = document.createElement('span');
    name.className = 'tool-name';
    name.textContent = tc.name;

    const idEl = document.createElement('span');
    idEl.className = 'tool-id';
    idEl.textContent = middleTruncate(tc.id, 18, 0.45);
    idEl.title = tc.id;

    const cpBtn = document.createElement('button');
    cpBtn.type = 'button';
    cpBtn.className = 'inline-action';
    cpBtn.textContent = i18n.t('copyButton');
    const prettyArgs = tc.argumentsJson
      ? JSON.stringify(tc.argumentsJson, null, 2)
      : tc.argumentsRaw || '{}';
    cpBtn.addEventListener('click', () => copyText(prettyArgs));

    head.append(badge, name, idEl, cpBtn);

    const pre = document.createElement('pre');
    pre.className = 'code-block';
    pre.textContent = prettyArgs;

    card.append(head, pre);
    frag.appendChild(card);
  }

  // 5) Custom JSON Dot-Path Extractor Bar
  const extBar = document.createElement('div');
  extBar.className = 'extractor-bar';

  const extLabel = document.createElement('label');
  extLabel.className = 'extractor-label';
  extLabel.htmlFor = 'customDeltaPathInput';
  extLabel.textContent = i18n.t('deltaPathLabel');

  const extInput = document.createElement('input');
  extInput.id = 'customDeltaPathInput';
  extInput.className = 'extractor-input';
  extInput.type = 'text';
  extInput.spellcheck = false;
  extInput.value = customPath;
  extInput.placeholder = assembled.autoPath || i18n.t('deltaPathPlaceholder');
  extInput.addEventListener('input', () => {
    state.customPathByStream.set(stream.id, extInput.value);
    renderStreamTab(stream);
  });

  const extHint = document.createElement('span');
  extHint.className = 'extractor-hint';
  extHint.textContent = customPath
    ? i18n.t('deltaPathHint')
    : assembled.autoPath
      ? `auto: ${assembled.autoPath}`
      : i18n.t('deltaPathHint');

  extBar.append(extLabel, extInput, extHint);
  frag.appendChild(extBar);

  el.tabStream.replaceChildren(frag);

  if (preserveInputFocus) {
    const refocused = document.getElementById('customDeltaPathInput');
    if (refocused) {
      refocused.focus();
      if (selStart !== null && selEnd !== null) refocused.setSelectionRange(selStart, selEnd);
    }
  }
}

// ============================================================================
// Data Tab & Interactive JSON Tree (+ 1-Click Pin as Delta Path!)
// ============================================================================
function tryParseNestedJson(str) {
  if (typeof str !== 'string') return null;
  const trimmed = str.trim();
  if (trimmed.length < 2) return null;
  if ((trimmed[0] === '{' && trimmed.endsWith('}')) || (trimmed[0] === '[' && trimmed.endsWith(']'))) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {}
  }
  return null;
}

function buildJsonTree(rootData, pathDisplayEl, hlRegex) {
  const tree = document.createElement('div');
  tree.className = 'json-tree';

  function updateHover(path, value) {
    state.hoveredJsonPath = path;
    state.hoveredJsonValue = value;
    if (pathDisplayEl) pathDisplayEl.textContent = path;
  }

  function renderNode(key, value, path, depth, isNestedJsonString = false) {
    const container = document.createElement('div');

    let effectiveValue = value;
    let nestedBadge = isNestedJsonString;
    if (typeof value === 'string') {
      const nested = tryParseNestedJson(value);
      if (nested) {
        effectiveValue = nested;
        nestedBadge = true;
      }
    }

    const isObj = effectiveValue !== null && typeof effectiveValue === 'object';

    const line = document.createElement('div');
    line.className = 'json-line';
    line.addEventListener('mouseenter', () => updateHover(path, effectiveValue));

    if (isObj) {
      const isArr = Array.isArray(effectiveValue);
      const entries = isArr
        ? effectiveValue.map((v, i) => [String(i), v])
        : Object.entries(effectiveValue);
      const isEmpty = entries.length === 0;
      const startOpen = !isEmpty && (depth < 2 || nestedBadge);

      const toggle = document.createElement('span');
      toggle.className = `json-toggle${isEmpty ? ' leaf' : ''}`;
      toggle.textContent = isEmpty ? ' ' : startOpen ? '▾' : '▸';
      toggle.dataset.expanded = String(startOpen);

      line.appendChild(toggle);

      if (key !== null) {
        const kEl = document.createElement('span');
        kEl.className = 'json-key';
        kEl.textContent = `"${key}"`;
        const sep = document.createElement('span');
        sep.className = 'json-punct';
        sep.textContent = ': ';
        line.append(kEl, sep);
      }

      const openBr = document.createElement('span');
      openBr.className = 'json-bracket';
      openBr.textContent = isEmpty ? (isArr ? '[]' : '{}') : isArr ? '[' : '{';
      line.appendChild(openBr);

      if (nestedBadge) {
        const nb = document.createElement('span');
        nb.className = 'json-nested-badge';
        nb.textContent = i18n.t('nestedJsonBadge');
        line.appendChild(nb);
      }

      const summary = document.createElement('span');
      summary.className = 'json-summary';
      summary.textContent = isEmpty ? '' : `${entries.length} ${entries.length === 1 ? 'item' : 'items'}`;
      summary.style.display = startOpen ? 'none' : '';
      line.appendChild(summary);

      const cpBtn = document.createElement('button');
      cpBtn.type = 'button';
      cpBtn.className = 'json-node-copy';
      cpBtn.textContent = i18n.t('copyButton');
      cpBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        copyText(JSON.stringify(effectiveValue, null, 2));
      });
      line.appendChild(cpBtn);

      container.appendChild(line);

      if (!isEmpty) {
        const childrenEl = document.createElement('div');
        childrenEl.className = `json-children${startOpen ? '' : ' collapsed'}`;

        for (const [childKey, childVal] of entries) {
          childrenEl.appendChild(renderNode(childKey, childVal, `${path}.${childKey}`, depth + 1));
        }

        const closeLine = document.createElement('div');
        closeLine.className = 'json-line';
        const closePad = document.createElement('span');
        closePad.className = 'json-toggle leaf';
        const closeBr = document.createElement('span');
        closeBr.className = 'json-bracket';
        closeBr.textContent = isArr ? ']' : '}';
        closeLine.append(closePad, closeBr);
        childrenEl.appendChild(closeLine);

        container.appendChild(childrenEl);

        const setOpen = (open) => {
          toggle.dataset.expanded = String(open);
          toggle.textContent = open ? '▾' : '▸';
          childrenEl.classList.toggle('collapsed', !open);
          summary.style.display = open ? 'none' : '';
        };
        toggle._setOpen = setOpen;

        toggle.addEventListener('click', (e) => {
          e.stopPropagation();
          setOpen(toggle.dataset.expanded !== 'true');
        });
      }
    } else {
      const pad = document.createElement('span');
      pad.className = 'json-toggle leaf';
      line.appendChild(pad);

      if (key !== null) {
        const kEl = document.createElement('span');
        kEl.className = 'json-key';
        kEl.textContent = `"${key}"`;
        const sep = document.createElement('span');
        sep.className = 'json-punct';
        sep.textContent = ': ';
        line.append(kEl, sep);
      }

      const valEl = document.createElement('span');
      if (effectiveValue === null) {
        valEl.className = 'json-null';
        valEl.textContent = 'null';
      } else if (typeof effectiveValue === 'boolean') {
        valEl.className = 'json-bool';
        valEl.textContent = String(effectiveValue);
      } else if (typeof effectiveValue === 'number') {
        valEl.className = 'json-number';
        valEl.textContent = String(effectiveValue);
      } else {
        valEl.className = 'json-string';
        appendHighlightedText(valEl, JSON.stringify(String(effectiveValue)), hlRegex);
      }
      line.appendChild(valEl);

      const cpBtn = document.createElement('button');
      cpBtn.type = 'button';
      cpBtn.className = 'json-node-copy';
      cpBtn.textContent = i18n.t('copyButton');
      cpBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        copyText(typeof effectiveValue === 'string' ? effectiveValue : JSON.stringify(effectiveValue));
      });
      line.appendChild(cpBtn);

      // Clicking a scalar node pins its path into the bar so user can click "Pin as delta path"
      line.addEventListener('click', () => updateHover(path, effectiveValue));

      container.appendChild(line);
    }

    return container;
  }

  tree.appendChild(renderNode(null, rootData, '$', 0));
  return tree;
}

function renderDataTab(stream, ev) {
  if (!ev) {
    const empty = document.createElement('div');
    empty.className = 'inline-empty';
    empty.textContent = i18n.t('noEventSelected');
    el.tabData.replaceChildren(empty);
    return;
  }

  const assembled = getAssembled(stream);
  const evIdx = stream.events.indexOf(ev);
  const sig = assembled?.signals?.[evIdx] || { kind: 'generic', badge: ev.event };
  const frag = document.createDocumentFragment();

  const bar = document.createElement('div');
  bar.className = 'event-meta-bar';

  const seq = document.createElement('span');
  seq.className = 'ev-seq';
  seq.textContent = `#${String(ev.seq).padStart(3, '0')}`;

  const pill = document.createElement('span');
  pill.className = `ev-tag ${badgeClassFromKind(sig.kind)}`;
  pill.textContent = ev.wireEvent && ev.wireEvent !== 'message' ? ev.wireEvent : ev.event;

  bar.append(seq, pill);

  if (ev.seq > 1 && ev.deltaMs >= STALL_THRESHOLD_MS) {
    const stall = document.createElement('span');
    stall.className = 'stall-badge';
    stall.textContent = `${formatDelta(ev.deltaMs)} ${i18n.t('stallBadge')}`;
    bar.appendChild(stall);
  }

  const clock = document.createElement('span');
  clock.className = 'pane-meta';
  clock.textContent = formatClockMs(ev.time);

  const spacer = document.createElement('span');
  spacer.className = 'meta-spacer';
  bar.append(clock, spacer);

  let jsonData = ev.json;
  if (jsonData === null && typeof ev.data === 'string') {
    jsonData = tryParseNestedJson(ev.data);
  }

  const card = document.createElement('div');
  card.className = 'json-card';

  if (jsonData !== null && typeof jsonData === 'object') {
    state.hoveredJsonPath = '$';
    state.hoveredJsonValue = jsonData;

    const pathBar = document.createElement('div');
    pathBar.className = 'path-bar';
    const pathText = document.createElement('span');
    pathText.className = 'path-text';
    pathText.textContent = '$';

    const pathBtns = document.createElement('div');
    pathBtns.style.display = 'flex';
    pathBtns.style.alignItems = 'center';
    pathBtns.style.gap = '6px';

    const cpPath = document.createElement('button');
    cpPath.type = 'button';
    cpPath.className = 'inline-action';
    cpPath.textContent = i18n.t('copyPath');
    cpPath.addEventListener('click', () => copyText(state.hoveredJsonPath));

    const cpVal = document.createElement('button');
    cpVal.type = 'button';
    cpVal.className = 'inline-action';
    cpVal.textContent = i18n.t('copyValue');
    cpVal.addEventListener('click', () => {
      const val = state.hoveredJsonValue;
      copyText(typeof val === 'string' ? val : JSON.stringify(val, null, 2));
    });

    const pinBtn = document.createElement('button');
    pinBtn.type = 'button';
    pinBtn.className = 'pin-path-btn';
    pinBtn.textContent = i18n.t('pinDeltaPath');
    pinBtn.addEventListener('click', () => {
      const cleanPath = state.hoveredJsonPath.replace(/^\$\.?/, '');
      if (!cleanPath) return;
      state.customPathByStream.set(stream.id, cleanPath);
      showToast(i18n.t('pinnedPathToast', cleanPath));
      setActiveTab('stream');
    });

    pathBtns.append(cpPath, cpVal, pinBtn);
    pathBar.append(pathText, pathBtns);

    const tree = buildJsonTree(jsonData, pathText, buildHighlightRegex());
    card.appendChild(tree);

    const expAllBtn = document.createElement('button');
    expAllBtn.type = 'button';
    expAllBtn.className = 'inline-action';
    expAllBtn.textContent = i18n.t('expandAll');
    expAllBtn.addEventListener('click', () => {
      tree.querySelectorAll('.json-toggle').forEach((t) => {
        if (typeof t._setOpen === 'function') t._setOpen(true);
      });
    });

    const colAllBtn = document.createElement('button');
    colAllBtn.type = 'button';
    colAllBtn.className = 'inline-action';
    colAllBtn.textContent = i18n.t('collapseAll');
    colAllBtn.addEventListener('click', () => {
      tree.querySelectorAll('.json-toggle').forEach((t) => {
        if (typeof t._setOpen === 'function') t._setOpen(false);
      });
    });

    bar.append(expAllBtn, colAllBtn);
    frag.append(bar, card, pathBar);
  } else {
    const pre = document.createElement('pre');
    pre.className = 'raw-view';
    pre.textContent = ev.data || '';
    frag.append(bar, pre);
  }

  el.tabData.replaceChildren(frag);
}

// ============================================================================
// Headers Tab
// ============================================================================
function createKvSection(title, rows, open = true) {
  const details = document.createElement('details');
  details.className = 'kv-section';
  details.open = open;

  const summary = document.createElement('summary');
  summary.className = 'kv-summary';
  summary.textContent = `▾ ${title}`;
  details.appendChild(summary);

  const table = document.createElement('div');
  table.className = 'kv-table';

  for (const [k, v, cls] of rows) {
    const row = document.createElement('div');
    row.className = 'kv-row';
    const kEl = document.createElement('span');
    kEl.className = 'kv-key';
    kEl.textContent = k;
    const vEl = document.createElement('span');
    vEl.className = `kv-val${cls ? ' ' + cls : ''}`;
    vEl.textContent = String(v ?? '—');
    row.append(kEl, vEl);
    table.appendChild(row);
  }

  details.appendChild(table);
  return details;
}

function renderHeadersTab(stream) {
  const assembled = getAssembled(stream);
  const frag = document.createDocumentFragment();

  const statusLabel = stream.status ? `${stream.status} ${stream.statusText || ''}`.trim() : '—';
  const statusCls = stream.status >= 400 || stream.isError ? 'err' : 'live';

  const generalRows = [
    [i18n.t('labelUrl'), stream.url, ''],
    [i18n.t('labelMethod'), stream.method, 'accent'],
    [i18n.t('labelStatus'), statusLabel, statusCls],
    [i18n.t('labelProtocol'), `${assembled?.protocolLabel || 'SSE'} (${stream.contentType || stream.protocol})`, ''],
    [i18n.t('labelStreamId'), stream.id, ''],
    [i18n.t('labelStarted'), new Date(stream.startedAt).toLocaleString(), ''],
    [i18n.t('labelEnded'), stream.isOpen ? i18n.t('statusOpen') : stream.endedAt ? new Date(stream.endedAt).toLocaleString() : i18n.t('statusClosed'), stream.isOpen ? 'live' : ''],
  ];
  frag.appendChild(createKvSection(i18n.t('sectionGeneral'), generalRows, true));

  const resHeaders = Object.entries(stream.responseHeaders || {}).map(([k, v]) => [k, v, '']);
  if (resHeaders.length > 0) {
    frag.appendChild(createKvSection(i18n.t('sectionResponseHeaders'), resHeaders, true));
  }

  const reqHeaders = Object.entries(stream.requestHeaders || {}).map(([k, v]) => [k, v, '']);
  if (reqHeaders.length > 0) {
    frag.appendChild(createKvSection(i18n.t('sectionRequestHeaders'), reqHeaders, false));
  }

  if (stream.requestBody) {
    const details = document.createElement('details');
    details.className = 'kv-section';
    details.open = true;

    const summary = document.createElement('summary');
    summary.className = 'kv-summary';
    summary.textContent = `▾ ${i18n.t('sectionRequestPayload')}`;
    details.appendChild(summary);

    let formattedBody = stream.requestBody;
    const parsedBody = tryParseNestedJson(stream.requestBody);
    if (parsedBody) formattedBody = JSON.stringify(parsedBody, null, 2);
    const pre = document.createElement('pre');
    pre.className = 'code-block';
    pre.textContent = formattedBody;
    details.appendChild(pre);
    frag.appendChild(details);
  }

  el.tabHeaders.replaceChildren(frag);
}

// ============================================================================
// Raw Tab
// ============================================================================
function renderRawTab(stream, ev) {
  const frag = document.createDocumentFragment();
  if (!ev) {
    const empty = document.createElement('div');
    empty.className = 'inline-empty';
    empty.textContent = i18n.t('noEventSelected');
    el.tabRaw.replaceChildren(empty);
    return;
  }

  const assembled = getAssembled(stream);
  const evIdx = stream.events.indexOf(ev);
  const sig = assembled?.signals?.[evIdx] || { kind: 'generic' };

  const bar = document.createElement('div');
  bar.className = 'event-meta-bar';
  const seq = document.createElement('span');
  seq.className = 'ev-seq';
  seq.textContent = `#${String(ev.seq).padStart(3, '0')}`;
  const tag = document.createElement('span');
  tag.className = `ev-tag ${badgeClassFromKind(sig.kind)}`;
  tag.textContent = ev.wireEvent || ev.event;
  const meta = document.createElement('span');
  meta.className = 'pane-meta';
  meta.textContent = `${ev.format || stream.format} · ${formatClockMs(ev.time)}`;
  bar.append(seq, tag, meta);

  const pre = document.createElement('pre');
  pre.className = 'raw-view';
  pre.textContent = ev.raw || ev.data || '';

  frag.append(bar, pre);
  el.tabRaw.replaceChildren(frag);
}

// ============================================================================
// Actions, Splitters, Shortcuts & Background Connection
// ============================================================================
function clearAll() {
  state.streams = [];
  state.streamMap.clear();
  state.parsers.clear();
  state.selectedStreamId = null;
  state.selectedEventUid = null;
  state.activeEventChip = 'ALL';
  state.expandedGroups.clear();
  state.totalEvents = 0;
  scheduleRender({ streams: true, events: true, inspector: true, status: true });
}

function removeStream(streamId) {
  const stream = state.streamMap.get(streamId);
  if (!stream) return;
  state.totalEvents = Math.max(0, state.totalEvents - stream.events.length);
  state.streamMap.delete(streamId);
  state.parsers.delete(streamId);
  state.streams = state.streams.filter((s) => s.id !== streamId);
  if (state.selectedStreamId === streamId) {
    state.selectedStreamId = state.streams[0]?.id || null;
    state.selectedEventUid = null;
    state.activeEventChip = 'ALL';
    state.expandedGroups.clear();
  }
  scheduleRender({ streams: true, events: true, inspector: true, status: true });
}

function loadSampleStreams() {
  const samples = createSampleCapture();
  for (let i = samples.length - 1; i >= 0; i--) {
    const s = samples[i];
    state.streamMap.set(s.id, s);
    state.streams.unshift(s);
    state.totalEvents += s.events.length;
  }
  state.selectedStreamId = samples[0].id;
  state.selectedEventUid = samples[0].events[5]?.uid || samples[0].events[0]?.uid || null;
  state.activeEventChip = 'ALL';
  state.expandedGroups.clear();
  scheduleRender({ streams: true, events: true, inspector: true, status: true });
}

function handlePrimaryCopy() {
  const stream = getSelectedStream();
  if (!stream) return;
  const ev = stream.events.find((e) => e.uid === state.selectedEventUid) || stream.events[0];

  if (state.activeTab === 'stream') {
    const assembled = getAssembled(stream);
    copyText(assembled.outputText || exportStreamAsJSON(stream));
  } else if (state.activeTab === 'data' && ev) {
    copyText(ev.json ? JSON.stringify(ev.json, null, 2) : ev.data || '');
  } else if (state.activeTab === 'headers') {
    copyText(
      JSON.stringify(
        {
          url: stream.url,
          method: stream.method,
          status: stream.status,
          requestHeaders: stream.requestHeaders,
          responseHeaders: stream.responseHeaders,
          requestBody: stream.requestBody,
        },
        null,
        2
      )
    );
  } else if (state.activeTab === 'raw' && ev) {
    copyText(ev.raw || ev.data || '');
  }
}

function wireSplitters() {
  function attachDrag(splitterEl, targetPane, storageKey, minW, maxW) {
    splitterEl.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const startX = e.clientX;
      const startW = targetPane.getBoundingClientRect().width;
      splitterEl.classList.add('dragging');
      document.body.style.cursor = 'col-resize';

      const onMove = (ev) => {
        const next = Math.max(minW, Math.min(maxW, startW + (ev.clientX - startX)));
        targetPane.style.width = `${Math.round(next)}px`;
      };
      const onUp = () => {
        splitterEl.classList.remove('dragging');
        document.body.style.cursor = '';
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        storageSet({ [storageKey]: Math.round(targetPane.getBoundingClientRect().width) });
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
  }

  attachDrag(el.splitter1, el.streamsPane, 'streamsWidth', 190, 480);
  attachDrag(el.splitter2, el.eventsPane, 'eventsWidth', 260, 720);
}

let port = null;
let pingTimer = null;
let reconnectTimer = null;
let reconnectAttempts = 0;
const MAX_RECONNECT_ATTEMPTS = 12;

function stopPortPing() {
  if (pingTimer) {
    clearInterval(pingTimer);
    pingTimer = null;
  }
}

function connectBackground() {
  if (!hasChromeRuntime) {
    state.connState = 'attached';
    state.attachedPage = 'standalone preview';
    scheduleRender({ status: true });
    return;
  }

  try {
    port = chrome.runtime.connect({ name: 'panel' });
    reconnectAttempts = 0;

    stopPortPing();
    pingTimer = setInterval(() => {
      if (!port) return;
      try {
        port.postMessage({ type: 'ping' });
      } catch {
        stopPortPing();
      }
    }, 25000);

    port.onMessage.addListener(handleIncomingMessage);
    port.onDisconnect.addListener(() => {
      port = null;
      stopPortPing();
      const errMsg = chrome.runtime.lastError?.message || '';
      if (errMsg.includes('Extension context invalidated')) {
        state.connState = 'failed';
        scheduleRender({ status: true });
        return;
      }
      state.connState = 'reconnecting';
      scheduleRender({ status: true });
      if (reconnectAttempts < MAX_RECONNECT_ATTEMPTS) {
        reconnectAttempts += 1;
        if (reconnectTimer) clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(connectBackground, Math.min(1000 * reconnectAttempts, 4000));
      } else {
        state.connState = 'failed';
        scheduleRender({ status: true });
      }
    });

    if (hasDevtoolsApi) {
      port.postMessage({ type: 'init', tabId: chrome.devtools.inspectedWindow.tabId });
    }
  } catch {
    state.connState = 'failed';
    scheduleRender({ status: true });
  }
}

if (typeof chrome !== 'undefined' && chrome.devtools?.network?.onNavigated) {
  chrome.devtools.network.onNavigated.addListener((url) => {
    try {
      const u = new URL(url);
      state.attachedPage = `${u.host}${u.pathname}`;
    } catch {
      state.attachedPage = url || '';
    }
    if (!state.preserveLog) clearAll();
    if (port && hasDevtoolsApi) {
      try {
        port.postMessage({ type: 'reattach', tabId: chrome.devtools.inspectedWindow.tabId, url });
      } catch {}
    }
    scheduleRender({ status: true });
  });
}

// Event bindings
el.sidebarToggleBtn.addEventListener('click', () => {
  state.sidebarCollapsed = !state.sidebarCollapsed;
  storageSet({ sidebarCollapsed: state.sidebarCollapsed });
  scheduleRender({ streams: true });
});

el.recordBtn.addEventListener('click', () => {
  state.recording = !state.recording;
  el.recordBtn.classList.toggle('recording', state.recording);
  el.recordBtnLabel.textContent = state.recording ? i18n.t('recordingOn') : i18n.t('recordingPaused');
});

el.clearBtn.addEventListener('click', clearAll);

el.preserveBtn.addEventListener('click', () => {
  state.preserveLog = !state.preserveLog;
  el.preserveBtn.classList.toggle('active', state.preserveLog);
  storageSet({ preserveLog: state.preserveLog });
});

el.filterInput.addEventListener('input', () => {
  state.filterText = el.filterInput.value;
  scheduleRender({ streams: true, events: true, inspector: state.activeTab === 'data' });
});

el.regexBtn.addEventListener('click', () => {
  state.filterRegex = !state.filterRegex;
  el.regexBtn.classList.toggle('active', state.filterRegex);
  scheduleRender({ streams: true, events: true, inspector: state.activeTab === 'data' });
});

el.modeSignalBtn.addEventListener('click', () => {
  state.previewMode = 'signal';
  state.activeEventChip = 'ALL';
  storageSet({ previewMode: 'signal' });
  scheduleRender({ events: true });
});

el.modeRawBtn.addEventListener('click', () => {
  state.previewMode = 'raw';
  state.activeEventChip = 'ALL';
  storageSet({ previewMode: 'raw' });
  scheduleRender({ events: true });
});

el.compactDeltasBtn.addEventListener('click', () => {
  state.compactDeltas = !state.compactDeltas;
  storageSet({ compactDeltas: state.compactDeltas });
  scheduleRender({ events: true });
});

el.hidePingsBtn.addEventListener('click', () => {
  state.hidePings = !state.hidePings;
  storageSet({ hidePings: state.hidePings });
  scheduleRender({ events: true });
});

el.autoScrollBtn.addEventListener('click', () => {
  state.autoScroll = !state.autoScroll;
  el.autoScrollBtn.classList.toggle('on', state.autoScroll);
  if (state.autoScroll) el.eventsList.scrollTop = el.eventsList.scrollHeight;
});

el.sampleBtn.addEventListener('click', loadSampleStreams);
el.emptySampleBtn.addEventListener('click', loadSampleStreams);

el.emptyReloadBtn.addEventListener('click', () => {
  if (port && hasDevtoolsApi) {
    port.postMessage({ type: 'reload-tab', tabId: chrome.devtools.inspectedWindow.tabId });
  } else if (hasDevtoolsApi && chrome.devtools.inspectedWindow.reload) {
    chrome.devtools.inspectedWindow.reload();
  }
});

el.tabBtns.forEach((btn) => btn.addEventListener('click', () => setActiveTab(btn.dataset.tab)));
el.copyPrimaryBtn.addEventListener('click', handlePrimaryCopy);
el.copyCurlBtn.addEventListener('click', () => {
  const stream = getSelectedStream();
  if (stream) copyText(buildCurlCommand(stream));
});

function closeExportMenu() {
  el.exportMenu.classList.add('hidden');
  el.exportBtn.setAttribute('aria-expanded', 'false');
}

el.exportBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  const isHidden = el.exportMenu.classList.contains('hidden');
  if (!isHidden) {
    closeExportMenu();
    return;
  }
  const rect = el.exportBtn.getBoundingClientRect();
  el.exportMenu.style.top = `${Math.round(rect.bottom + 4)}px`;
  el.exportMenu.style.left = `${Math.max(8, Math.round(rect.right - 184))}px`;
  el.exportMenu.classList.remove('hidden');
  el.exportBtn.setAttribute('aria-expanded', 'true');
});

document.addEventListener('click', closeExportMenu);

el.exportMenu.querySelectorAll('.dropdown-item').forEach((item) => {
  item.addEventListener('click', () => {
    closeExportMenu();
    const mode = item.dataset.export;
    const stream = getSelectedStream();
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

    if (mode === 'all') {
      if (state.streams.length === 0) return;
      downloadFile(`sse-inspector-all-${stamp}.json`, exportAllAsJSON(state.streams), 'application/json');
      return;
    }
    if (!stream) return;
    if (mode === 'sse') downloadFile(`stream-${stamp}.sse`, exportStreamAsSSE(stream), 'text/event-stream');
    else if (mode === 'ndjson') downloadFile(`stream-${stamp}.ndjson`, exportStreamAsNDJSON(stream), 'application/x-ndjson');
    else if (mode === 'json') downloadFile(`stream-${stamp}.json`, exportStreamAsJSON(stream), 'application/json');
  });
});

el.langSelector.addEventListener('change', async () => {
  const lang = el.langSelector.value;
  await storageSet({ customLanguage: lang });
  await i18n.load(lang);
  i18n.applyDom();
  el.recordBtnLabel.textContent = state.recording ? i18n.t('recordingOn') : i18n.t('recordingPaused');
  scheduleRender({ streams: true, events: true, inspector: true, status: true });
});

document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    el.filterInput.focus();
    el.filterInput.select();
    return;
  }
  if (e.key === 'Escape') {
    closeExportMenu();
    if (document.activeElement === el.filterInput && el.filterInput.value) {
      el.filterInput.value = '';
      state.filterText = '';
      scheduleRender({ streams: true, events: true, inspector: state.activeTab === 'data' });
    }
    return;
  }
  const inInput = document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'SELECT';
  if (!inInput && e.key === '[') {
    state.sidebarCollapsed = !state.sidebarCollapsed;
    storageSet({ sidebarCollapsed: state.sidebarCollapsed });
    scheduleRender({ streams: true });
    return;
  }
  if (!inInput && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    const stream = getSelectedStream();
    if (!stream) return;
    const pairs = getFilteredEventPairs(stream, buildMatcher());
    if (pairs.length === 0) return;
    e.preventDefault();
    const curIdx = pairs.findIndex((p) => p.ev.uid === state.selectedEventUid);
    const nextIdx =
      e.key === 'ArrowDown'
        ? Math.min(pairs.length - 1, curIdx < 0 ? 0 : curIdx + 1)
        : Math.max(0, curIdx < 0 ? 0 : curIdx - 1);
    selectEvent(pairs[nextIdx].ev.uid, false);
    const row = el.eventsList.querySelector(`.event-row[data-uid="${CSS.escape(pairs[nextIdx].ev.uid)}"]`);
    if (row) row.scrollIntoView({ block: 'nearest' });
  }
});

wireSplitters();

(async function init() {
  const saved = await storageGet([
    'customLanguage',
    'preserveLog',
    'streamsWidth',
    'eventsWidth',
    'sidebarCollapsed',
    'previewMode',
    'compactDeltas',
    'hidePings',
  ]);
  const browserLang =
    typeof chrome !== 'undefined' && chrome.i18n?.getUILanguage
      ? chrome.i18n.getUILanguage()
      : navigator.language || 'en';
  const lang = saved.customLanguage || i18n.resolveLocale(browserLang);

  await i18n.load(lang);
  i18n.applyDom();
  el.langSelector.value = i18n.currentLang;

  if (typeof saved.preserveLog === 'boolean') {
    state.preserveLog = saved.preserveLog;
    el.preserveBtn.classList.toggle('active', state.preserveLog);
  }
  if (typeof saved.sidebarCollapsed === 'boolean') state.sidebarCollapsed = saved.sidebarCollapsed;
  if (saved.previewMode === 'signal' || saved.previewMode === 'raw') state.previewMode = saved.previewMode;
  if (typeof saved.compactDeltas === 'boolean') state.compactDeltas = saved.compactDeltas;
  if (typeof saved.hidePings === 'boolean') state.hidePings = saved.hidePings;
  if (typeof saved.streamsWidth === 'number' && saved.streamsWidth >= 190 && saved.streamsWidth <= 480) {
    el.streamsPane.style.width = `${saved.streamsWidth}px`;
  }
  if (typeof saved.eventsWidth === 'number' && saved.eventsWidth >= 260 && saved.eventsWidth <= 720) {
    el.eventsPane.style.width = `${saved.eventsWidth}px`;
  }

  connectBackground();
  scheduleRender({ streams: true, events: true, inspector: true, status: true });
})();
