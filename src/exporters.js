// Export and copy helpers for captured SSE / NDJSON streams.

export function exportStreamAsSSE(stream) {
  const frames = [];
  for (const ev of stream.events || []) {
    if (ev.raw && (ev.format === 'sse' || ev.isComment)) {
      frames.push(ev.raw);
      continue;
    }
    const lines = [];
    if (ev.wireEvent && ev.wireEvent !== 'message' && !ev.isComment) {
      lines.push(`event: ${ev.wireEvent}`);
    } else if (ev.event && ev.event !== 'message' && !ev.isComment) {
      lines.push(`event: ${ev.event}`);
    }
    if (ev.id) lines.push(`id: ${ev.id}`);
    if (ev.retry !== undefined) lines.push(`retry: ${ev.retry}`);
    const dataStr = typeof ev.data === 'string' ? ev.data : JSON.stringify(ev.data ?? '');
    for (const part of dataStr.split('\n')) {
      lines.push(`data: ${part}`);
    }
    frames.push(lines.join('\n'));
  }
  return frames.join('\n\n') + (frames.length ? '\n\n' : '');
}

export function exportStreamAsNDJSON(stream) {
  const lines = [];
  for (const ev of stream.events || []) {
    if (ev.isComment) continue;
    if (ev.json !== null && ev.json !== undefined) {
      lines.push(JSON.stringify(ev.json));
    } else if (typeof ev.data === 'string' && ev.data.trim()) {
      lines.push(JSON.stringify({ event: ev.event, data: ev.data, time: ev.time }));
    }
  }
  return lines.join('\n') + (lines.length ? '\n' : '');
}

export function exportStreamAsJSON(stream) {
  return JSON.stringify(
    {
      streamId: stream.id,
      url: stream.url,
      method: stream.method,
      status: stream.status,
      statusText: stream.statusText,
      protocol: stream.protocol,
      format: stream.format,
      startedAt: stream.startedAt,
      endedAt: stream.endedAt,
      totalBytes: stream.totalBytes,
      requestHeaders: stream.requestHeaders,
      requestBody: stream.requestBody,
      responseHeaders: stream.responseHeaders,
      events: stream.events.map((ev) => ({
        seq: ev.seq,
        time: ev.time,
        deltaMs: ev.deltaMs,
        event: ev.event,
        id: ev.id,
        retry: ev.retry,
        isComment: ev.isComment,
        data: ev.data,
        json: ev.json,
      })),
    },
    null,
    2
  );
}

export function exportAllAsJSON(streams) {
  return JSON.stringify(
    streams.map((s) => JSON.parse(exportStreamAsJSON(s))),
    null,
    2
  );
}

function shellEscapeSingle(str) {
  return `'${String(str).replace(/'/g, "'\\''")}'`;
}

export function buildCurlCommand(stream) {
  const method = (stream.method || 'GET').toUpperCase();
  const lines = [];
  const head = method !== 'GET'
    ? `curl -N -X ${method} ${shellEscapeSingle(stream.url || '')}`
    : `curl -N ${shellEscapeSingle(stream.url || '')}`;
  lines.push(head);

  const reqHeaders = stream.requestHeaders || {};
  for (const [k, v] of Object.entries(reqHeaders)) {
    if (!k) continue;
    lines.push(`-H ${shellEscapeSingle(`${k}: ${v}`)}`);
  }

  if (stream.requestBody && method !== 'GET' && method !== 'HEAD') {
    lines.push(`--data-raw ${shellEscapeSingle(stream.requestBody)}`);
  }

  return lines.join(' \\\n  ');
}
