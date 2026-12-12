// Stateful streaming wire parser for WHATWG SSE, NDJSON/JSONL, and Vercel AI Data Stream.
// Pure ES module shared by the DevTools panel and Node unit tests.

const SSE_CT_RE = /text\/event-stream/i;
const NDJSON_CT_RE = /application\/(x-ndjson|ndjson|jsonl|stream\+json|json-seq)/i;

function tryParseJson(str) {
  if (typeof str !== 'string') return null;
  const trimmed = str.trim();
  if (!trimmed) return null;
  const first = trimmed[0];
  if (first !== '{' && first !== '[' && first !== '"') return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

function isVercelAiLine(line) {
  return /^[0-9a-z]:/.test(line) && (
    line.startsWith('0:') ||
    line.startsWith('2:') ||
    line.startsWith('3:') ||
    line.startsWith('8:') ||
    line.startsWith('9:') ||
    line.startsWith('a:') ||
    line.startsWith('b:') ||
    line.startsWith('c:') ||
    line.startsWith('d:') ||
    line.startsWith('e:') ||
    line.startsWith('f:') ||
    line.startsWith('g:')
  );
}

const VERCEL_PREFIX_EVENTS = {
  '0': 'text_delta',
  '2': 'data',
  '3': 'error',
  '8': 'message_annotation',
  '9': 'tool_call',
  'a': 'tool_result',
  'b': 'tool_call_start',
  'c': 'tool_call_delta',
  'd': 'finish_message',
  'e': 'finish_step',
  'f': 'start_step',
  'g': 'reasoning_delta',
};

/**
 * Create a stateful per-stream parser.
 * Format is locked once determined (never flipped chunk-by-chunk).
 *
 * @param {object} [options]
 * @param {string} [options.contentType]
 * @param {'sse'|'ndjson'|'vercel-ai'|'auto'} [options.format]
 */
export function createStreamParser(options = {}) {
  const ct = String(options.contentType || '');
  let format = options.format && options.format !== 'auto' ? options.format : null;

  if (!format) {
    if (SSE_CT_RE.test(ct)) format = 'sse';
    else if (NDJSON_CT_RE.test(ct)) format = 'ndjson';
  }

  let firstChunk = true;
  let lineBuffer = '';
  let lastEventId = '';

  // Active WHATWG SSE event builder state
  let sseEventName = '';
  let sseDataLines = [];
  let sseRawLines = [];
  let sseEventId = undefined;
  let sseRetry = undefined;
  let sseHasFields = false;

  function detectFormatFromLine(line) {
    const trimmed = line.trim();
    if (!trimmed) return null;
    if (
      line.startsWith('data:') ||
      line.startsWith('event:') ||
      line.startsWith('id:') ||
      line.startsWith('retry:') ||
      line.startsWith(':')
    ) {
      return 'sse';
    }
    if (isVercelAiLine(trimmed)) {
      return 'vercel-ai';
    }
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      return 'ndjson';
    }
    return 'ndjson';
  }

  function flushSseEvent(out) {
    if (!sseHasFields) {
      sseEventName = '';
      sseDataLines = [];
      sseRawLines = [];
      sseEventId = undefined;
      sseRetry = undefined;
      return;
    }

    const raw = sseRawLines.join('\n');
    const data = sseDataLines.join('\n');
    const eventName = sseEventName || 'message';

    // Only dispatch if data buffer had data: lines, or explicit metadata like retry/id/event
    if (sseDataLines.length > 0 || sseEventName || sseRetry !== undefined) {
      const json = tryParseJson(data);
      const inferredEvent =
        sseEventName ||
        (json && typeof json === 'object' && !Array.isArray(json) && typeof json.type === 'string'
          ? json.type
          : 'message');

      const record = {
        format: 'sse',
        event: inferredEvent,
        wireEvent: eventName,
        data,
        json,
        raw,
        isComment: false,
      };
      if (sseEventId !== undefined) record.id = sseEventId;
      else if (lastEventId) record.id = lastEventId;
      if (sseRetry !== undefined) record.retry = sseRetry;
      out.push(record);
    }

    sseEventName = '';
    sseDataLines = [];
    sseRawLines = [];
    sseEventId = undefined;
    sseRetry = undefined;
    sseHasFields = false;
  }

  function processSseLine(line, out) {
    if (line === '') {
      flushSseEvent(out);
      return;
    }

    // Comment / heartbeat line (e.g. ": ping", ": OPENROUTER PROCESSING")
    if (line.startsWith(':')) {
      const commentText = line.slice(1).trim();
      if (sseHasFields) {
        sseRawLines.push(line);
      } else {
        out.push({
          format: 'sse',
          event: commentText ? `: ${commentText.slice(0, 28)}` : ': comment',
          wireEvent: 'comment',
          data: commentText || '(keep-alive)',
          json: null,
          raw: line,
          isComment: true,
        });
      }
      return;
    }

    sseRawLines.push(line);
    sseHasFields = true;

    const colonIdx = line.indexOf(':');
    let field;
    let value;
    if (colonIdx === -1) {
      field = line;
      value = '';
    } else {
      field = line.slice(0, colonIdx);
      value = line.slice(colonIdx + 1);
      if (value.startsWith(' ')) value = value.slice(1);
    }

    switch (field) {
      case 'event':
        sseEventName = value;
        break;
      case 'data':
        sseDataLines.push(value);
        break;
      case 'id':
        // WHATWG spec: ignore id field if it contains U+0000 NULL
        if (!value.includes('\0')) {
          sseEventId = value;
          lastEventId = value;
        }
        break;
      case 'retry':
        if (/^\d+$/.test(value)) {
          sseRetry = Number.parseInt(value, 10);
        }
        break;
      default:
        break;
    }
  }

  function processNdjsonLine(line, out) {
    const trimmed = line.trim();
    if (!trimmed) return;
    const json = tryParseJson(trimmed);
    const event =
      json && typeof json === 'object' && !Array.isArray(json)
        ? (typeof json.event === 'string' && json.event) ||
          (typeof json.type === 'string' && json.type) ||
          'message'
        : 'message';
    out.push({
      format: 'ndjson',
      event,
      wireEvent: event,
      data: trimmed,
      json,
      raw: line,
      isComment: false,
    });
  }

  function processVercelAiLine(line, out) {
    const trimmed = line.trim();
    if (!trimmed) return;
    const prefix = trimmed[0];
    if (trimmed[1] === ':' && VERCEL_PREFIX_EVENTS[prefix]) {
      const payloadStr = trimmed.slice(2);
      const parsed = tryParseJson(payloadStr);
      out.push({
        format: 'vercel-ai',
        event: VERCEL_PREFIX_EVENTS[prefix],
        wireEvent: `${prefix}:`,
        data: typeof parsed === 'string' ? parsed : payloadStr,
        json: parsed && typeof parsed === 'object' ? parsed : null,
        vercelPrefix: prefix,
        vercelValue: parsed,
        raw: line,
        isComment: false,
      });
      return;
    }
    processNdjsonLine(line, out);
  }

  function processLine(line, out) {
    if (!format) {
      const detected = detectFormatFromLine(line);
      if (!detected) return;
      format = detected;
    }
    if (format === 'sse') processSseLine(line, out);
    else if (format === 'vercel-ai') processVercelAiLine(line, out);
    else processNdjsonLine(line, out);
  }

  function extractCompleteLines(text) {
    // Handle \r\n, \n, and standalone \r safely across chunk boundaries
    const lines = [];
    let start = 0;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === '\n') {
        lines.push(text.slice(start, i));
        start = i + 1;
      } else if (ch === '\r') {
        if (i + 1 < text.length) {
          lines.push(text.slice(start, i));
          if (text[i + 1] === '\n') i++;
          start = i + 1;
        } else {
          // Trailing \r may pair with \n in next chunk; keep in buffer
          break;
        }
      }
    }
    return { lines, remainder: text.slice(start) };
  }

  return {
    getFormat() {
      return format || 'unknown';
    },

    push(chunkText) {
      if (!chunkText) return [];
      let text = String(chunkText);
      if (firstChunk) {
        firstChunk = false;
        if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
      }

      const combined = lineBuffer + text;
      const { lines, remainder } = extractCompleteLines(combined);
      lineBuffer = remainder;

      const out = [];
      for (const line of lines) {
        processLine(line, out);
      }
      return out;
    },

    flush() {
      const out = [];
      if (lineBuffer.length > 0) {
        const tail = lineBuffer.endsWith('\r') ? lineBuffer.slice(0, -1) : lineBuffer;
        lineBuffer = '';
        if (tail.length > 0) {
          processLine(tail, out);
        }
      }
      if (format === 'sse') {
        flushSseEvent(out);
      }
      return out;
    },
  };
}
