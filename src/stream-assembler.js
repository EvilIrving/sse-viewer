// Pure domain stream assembler & timeline compaction engine.
// Consumes normalized signals from `protocol-registry.js` so Stream Reassembly,
// Signal-First Timeline Previews, and Compact Delta Folding share one source of truth.

import { analyzeStreamEvents } from './protocol-registry.js';

/**
 * Safely read a dot-separated path (supporting numeric array indices) from an object.
 * Example: getByPath(obj, 'choices.0.delta.content')
 */
export function getByPath(obj, pathStr) {
  if (!obj || typeof obj !== 'object' || !pathStr) return undefined;
  const parts = String(pathStr)
    .replace(/^\$\.?/, '')
    .split('.')
    .filter(Boolean);
  let cur = obj;
  for (const part of parts) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = cur[part];
  }
  return cur;
}

function tryParseJsonObject(str) {
  if (typeof str !== 'string') return null;
  const trimmed = str.trim();
  if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

/**
 * Assemble a stream's events into output text, reasoning text, tool calls, usage,
 * per-event normalized signals, and timing metrics.
 */
export function assembleStream(stream, customPath = '') {
  const events = Array.isArray(stream?.events) ? stream.events : [];
  const startedAt = stream?.startedAt || events[0]?.time || 0;
  const trimmedCustom = String(customPath || '').trim();

  const { adapter, signals } = analyzeStreamEvents(stream);

  let firstContentTime = null;
  let lastEventTime = startedAt;
  let commentCount = 0;
  let dataEventCount = 0;
  let textDeltaCount = 0;
  let thinkingDeltaCount = 0;

  const textParts = [];
  const thinkingParts = [];
  const toolMap = new Map(); // key -> { id, name, argumentsParts: [], argsObject }
  let usage = null;
  let model = null;
  let stopReason = null;

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    const sig = signals[i];

    if (ev.time && ev.time > lastEventTime) lastEventTime = ev.time;
    if (ev.isComment || sig.kind === 'comment') {
      commentCount += 1;
      continue;
    }

    dataEventCount += 1;
    if (firstContentTime === null && ev.time) {
      firstContentTime = ev.time;
    }

    if (sig.model) model = sig.model;
    if (sig.stopReason) stopReason = sig.stopReason;
    if (sig.usage) usage = { ...(usage || {}), ...sig.usage };

    // Custom dot-path override takes precedence for text assembly
    if (trimmedCustom) {
      if (ev.json && typeof ev.json === 'object') {
        const val = getByPath(ev.json, trimmedCustom);
        if (typeof val === 'string' && val.length > 0) {
          textParts.push(val);
          textDeltaCount += 1;
        } else if (typeof val === 'number' || typeof val === 'boolean') {
          textParts.push(String(val));
          textDeltaCount += 1;
        }
      }
      continue;
    }

    if (sig.textDelta) {
      textParts.push(sig.textDelta);
      textDeltaCount += 1;
    }
    if (sig.thinkingDelta) {
      thinkingParts.push(sig.thinkingDelta);
      thinkingDeltaCount += 1;
    }
    if (sig.toolCall) {
      const tc = sig.toolCall;
      const key = tc.key || tc.id || `tool_${toolMap.size}`;
      if (!toolMap.has(key)) {
        toolMap.set(key, {
          id: tc.id || key,
          name: tc.name || 'tool',
          argumentsParts: [],
          argsObject: null,
        });
      }
      const entry = toolMap.get(key);
      if (tc.id) entry.id = tc.id;
      if (tc.name && tc.name !== 'tool_use' && tc.name !== 'tool') entry.name = tc.name;
      if (tc.argsObject !== undefined) entry.argsObject = tc.argsObject;
      if (typeof tc.argsDelta === 'string' && tc.argsDelta.length > 0) {
        entry.argumentsParts.push(tc.argsDelta);
      }
    }
  }

  const endTime = stream?.endedAt || lastEventTime || startedAt;
  const durationMs = Math.max(0, endTime - startedAt);
  const ttftMs = firstContentTime !== null && startedAt ? Math.max(0, firstContentTime - startedAt) : null;
  const eventsPerSec = durationMs > 0 && dataEventCount > 0 ? dataEventCount / (durationMs / 1000) : 0;

  const toolCalls = Array.from(toolMap.values()).map((tc) => {
    const rawArgs = tc.argumentsParts.join('');
    const parsedArgs = tc.argsObject ?? tryParseJsonObject(rawArgs);
    return {
      id: tc.id,
      name: tc.name,
      argumentsRaw: rawArgs || (parsedArgs ? JSON.stringify(parsedArgs, null, 2) : ''),
      argumentsJson: parsedArgs,
    };
  });

  const fallbackProtoLabel =
    stream?.protocol === 'eventsource'
      ? 'EventSource'
      : stream?.format === 'ndjson'
        ? 'NDJSON'
        : stream?.format === 'vercel-ai'
          ? 'Vercel AI'
          : 'SSE';

  const protocolLabel = trimmedCustom
    ? 'Custom Path'
    : adapter.id !== 'generic'
      ? adapter.label
      : fallbackProtoLabel;

  const shortBadge =
    adapter.id !== 'generic'
      ? adapter.shortLabel
      : fallbackProtoLabel;

  return {
    adapterId: adapter.id,
    protocolLabel,
    shortBadge,
    autoPath: trimmedCustom || adapter.autoPath || '',
    model,
    stopReason,
    usage,
    outputText: textParts.join(''),
    thinkingText: thinkingParts.join(''),
    textDeltaCount,
    thinkingDeltaCount,
    toolCalls,
    signals,
    metrics: {
      ttftMs,
      durationMs,
      eventCount: dataEventCount,
      commentCount,
      totalCount: events.length,
      eventsPerSec,
      totalBytes: stream?.totalBytes || 0,
    },
  };
}

/**
 * Compact consecutive foldable delta events (e.g. 128 text deltas or 8 thinking deltas)
 * into collapsible group entries while leaving lifecycle, tool calls, and errors prominent.
 *
 * @param {Array<{ ev: object, sig: object }>} items
 * @param {Set<string>} expandedGroupIds
 */
export function compactTimelineItems(items, expandedGroupIds = new Set()) {
  const result = [];
  let i = 0;

  while (i < items.length) {
    const cur = items[i];
    const foldableKind = cur.sig?.isDeltaFoldable && (cur.sig.kind === 'text' || cur.sig.kind === 'thinking')
      ? cur.sig.kind
      : null;

    if (!foldableKind) {
      result.push({ type: 'event', ev: cur.ev, sig: cur.sig });
      i += 1;
      continue;
    }

    let j = i + 1;
    while (
      j < items.length &&
      items[j].sig?.isDeltaFoldable &&
      items[j].sig.kind === foldableKind
    ) {
      j += 1;
    }

    const runLen = j - i;
    if (runLen < 2) {
      result.push({ type: 'event', ev: cur.ev, sig: cur.sig });
      i = j;
      continue;
    }

    const slice = items.slice(i, j);
    const firstEv = slice[0].ev;
    const lastEv = slice[slice.length - 1].ev;
    const groupId = `grp_${foldableKind}_${firstEv.uid}`;
    const isExpanded = expandedGroupIds.has(groupId);
    const combinedText = slice
      .map((x) => (foldableKind === 'thinking' ? x.sig.thinkingDelta : x.sig.textDelta) || '')
      .join('');
    const totalDeltaMs = slice.reduce((acc, x) => acc + (x.ev.deltaMs || 0), 0);

    result.push({
      type: 'group',
      groupId,
      kind: foldableKind,
      count: runLen,
      startSeq: firstEv.seq,
      endSeq: lastEv.seq,
      firstUid: firstEv.uid,
      previewText: combinedText.replace(/\s+/g, ' ').trim(),
      totalDeltaMs,
      expanded: isExpanded,
      items: slice,
    });

    if (isExpanded) {
      for (const child of slice) {
        result.push({ type: 'event', ev: child.ev, sig: child.sig, nestedInGroup: groupId });
      }
    }

    i = j;
  }

  return result;
}
