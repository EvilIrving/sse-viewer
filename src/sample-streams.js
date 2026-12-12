// Built-in offline sample streams using neutral local & example endpoints
// to demonstrate multi-format SSE/NDJSON parsing, middle-truncated paths,
// reasoning traces, nested JSON tool arguments, and inter-event stall timing.

export function createSampleCapture() {
  const now = Date.now();

  function hydrate(baseTime, list, format) {
    let prev = baseTime;
    return list.map((item, idx) => {
      const time = baseTime + item.offset;
      const deltaMs = time - prev;
      prev = time;
      let json = null;
      try {
        json = JSON.parse(item.data);
      } catch {}
      const raw =
        item.raw ||
        (format === 'ndjson'
          ? item.data
          : item.wireEvent && item.wireEvent !== 'message'
            ? `event: ${item.wireEvent}\n${item.id ? `id: ${item.id}\n` : ''}data: ${item.data}`
            : `data: ${item.data}`);
      return {
        uid: `sample_${baseTime}_${idx}`,
        seq: idx + 1,
        time,
        deltaMs,
        format,
        event: item.event || item.wireEvent || 'message',
        wireEvent: item.wireEvent || item.event || 'message',
        id: item.id,
        data: item.data,
        json,
        raw,
        isComment: Boolean(item.isComment),
      };
    });
  }

  // 1) Messages SSE with reasoning, tool call, nested JSON string, and +684ms stall
  const msgBase = now - 5400;
  const msgEvents = [
    {
      offset: 284,
      wireEvent: 'message_start',
      data: '{"type":"message_start","message":{"id":"msg_019x8a2f","role":"assistant","model":"sonnet-4","usage":{"input_tokens":412,"output_tokens":1}}}',
    },
    {
      offset: 312,
      event: 'thinking_delta',
      wireEvent: 'content_block_delta',
      data: '{"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"Inspecting recent build latency metrics: "}}',
    },
    {
      offset: 344,
      event: 'thinking_delta',
      wireEvent: 'content_block_delta',
      data: '{"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"p95 stream TTFT rose from 210ms to 284ms after chunk buffering change."}}',
    },
    {
      offset: 460,
      event: ': ping',
      wireEvent: 'comment',
      raw: ': ping',
      data: 'ping',
      isComment: true,
    },
    {
      offset: 488,
      event: 'tool_use',
      wireEvent: 'content_block_start',
      data: '{"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_019x8a2f7c","name":"query_latency_metrics","input":{}}}',
    },
    {
      offset: 1172, // +684ms stall
      event: 'input_json_delta',
      wireEvent: 'content_block_delta',
      data: '{"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"service\\":\\"api-gateway\\",\\"window_mins\\":30,\\"check_stalls\\":true}"}}',
    },
    {
      offset: 1196,
      event: 'content_block_delta',
      wireEvent: 'content_block_delta',
      data: '{"type":"content_block_delta","index":2,"delta":{"type":"text_delta","text":"## Stream Diagnostic Summary\\n\\nCaptured **EventSource** (named events), "}}',
    },
    {
      offset: 1214,
      event: 'content_block_delta',
      wireEvent: 'content_block_delta',
      data: '{"type":"content_block_delta","index":2,"delta":{"type":"text_delta","text":"`POST fetch()` ReadableStream (`pipeThrough` / `for await`), and NDJSON:\\n\\n"}}',
    },
    {
      offset: 1232,
      event: 'content_block_delta',
      wireEvent: 'content_block_delta',
      data: '{"type":"content_block_delta","index":2,"delta":{"type":"text_delta","text":"- First token arrived in `284ms` with one `+684ms` tool-argument stall\\n- Keep-alive `: ping` comments separated from payload deltas\\n- Escaped JSON strings inside tool calls parsed automatically"}}',
    },
    {
      offset: 1260,
      wireEvent: 'message_delta',
      data: '{"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":64}}',
    },
    {
      offset: 1266,
      wireEvent: 'message_stop',
      data: '{"type":"message_stop"}',
    },
  ];

  // 2) JSON Patch delta_encoding v1 SSE
  const patchBase = now - 3800;
  const patchEvents = [
    { offset: 140, wireEvent: 'delta_encoding', data: '"v1"' },
    {
      offset: 190,
      wireEvent: 'delta',
      data: '{"p":"","o":"add","v":{"message":{"id":"m_93b0","author":{"role":"assistant"},"content":{"content_type":"text","parts":[""]},"status":"in_progress","metadata":{"model_slug":"chat-v4"}},"conversation_id":"conv_6841"}}',
    },
    { offset: 224, wireEvent: 'delta', data: '{"p":"/message/content/parts/0","o":"append","v":"Patch-delta streams "}' },
    { offset: 242, wireEvent: 'delta', data: '{"v":"carry forward the active path "}' },
    { offset: 260, wireEvent: 'delta', data: '{"v":"across compact JSON frames."}' },
    {
      offset: 286,
      wireEvent: 'delta',
      data: '{"p":"","o":"patch","v":[{"p":"/message/content/parts/0","o":"append","v":" Reassembled locally."},{"p":"/message/status","o":"replace","v":"finished_successfully"},{"p":"/message/end_turn","o":"replace","v":true}]}',
    },
    { offset: 290, wireEvent: 'message', data: '[DONE]' },
  ];

  // 3) Fragment-transition SSE (APPEND + SET snapshot transition)
  const fragBase = now - 2600;
  const fragEvents = [
    {
      offset: 210,
      data: '{"p":"response/fragments","o":"APPEND","v":[{"type":"THINK","content":"Evaluating "}]}',
    },
    { offset: 230, data: '{"p":"response/fragments/-1/content","o":"APPEND","v":"APPEND vs SET fragment transitions."}' },
    {
      offset: 270,
      data: '{"p":"response/fragments","o":"SET","v":[{"type":"THINK","content":"Evaluating APPEND vs SET fragment transitions."},{"type":"RESPONSE","content":"Fragment streams "}]}',
    },
    { offset: 290, data: '{"v":"separate reasoning and answer blocks "}' },
    { offset: 308, data: '{"v":"cleanly across SET snapshots."}' },
    { offset: 320, data: '{"p":"response/status","o":"SET","v":"FINISHED"}' },
  ];

  // 4) Local NDJSON stream (/api/chat)
  const ndBase = now - 1600;
  const ndEvents = [
    { offset: 180, data: '{"model":"local-qwen3","message":{"role":"assistant","thinking":"Checking local NDJSON framing...","content":""},"done":false}' },
    { offset: 220, data: '{"model":"local-qwen3","message":{"role":"assistant","content":"NDJSON endpoints "},"done":false}' },
    { offset: 242, data: '{"model":"local-qwen3","message":{"role":"assistant","content":"stream one JSON object per line."},"done":false}' },
    { offset: 268, data: '{"model":"local-qwen3","message":{"role":"assistant","content":""},"done":true,"eval_count":18}' },
  ];

  return [
    {
      id: `sample_messages_${now}`,
      url: 'http://localhost:3000/api/v1/workspaces/proj-4821/assistant/messages',
      method: 'POST',
      status: 200,
      statusText: 'OK',
      protocol: 'fetch',
      format: 'sse',
      contentType: 'text/event-stream; charset=utf-8',
      startedAt: msgBase,
      endedAt: msgBase + 1266,
      isOpen: false,
      isError: false,
      totalBytes: 2140,
      requestHeaders: { 'content-type': 'application/json', accept: 'text/event-stream' },
      requestBody: JSON.stringify(
        { model: 'sonnet-4', stream: true, prompt: 'Check recent stream latency anomalies' },
        null,
        2
      ),
      responseHeaders: {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        'x-request-id': 'req_sample_019x8a2f',
      },
      events: hydrate(msgBase, msgEvents, 'sse'),
    },
    {
      id: `sample_patch_${now}`,
      url: 'https://api.example.com/v1/conversations/delta-stream',
      method: 'POST',
      status: 200,
      statusText: 'OK',
      protocol: 'fetch',
      format: 'sse',
      contentType: 'text/event-stream; charset=utf-8',
      startedAt: patchBase,
      endedAt: patchBase + 290,
      isOpen: false,
      isError: false,
      totalBytes: 912,
      requestHeaders: { 'content-type': 'application/json', accept: 'text/event-stream' },
      requestBody: JSON.stringify({ action: 'next', model: 'chat-v4' }, null, 2),
      responseHeaders: { 'content-type': 'text/event-stream; charset=utf-8' },
      events: hydrate(patchBase, patchEvents, 'sse'),
    },
    {
      id: `sample_fragments_${now}`,
      url: 'http://localhost:8080/api/v0/sessions/stream/completion',
      method: 'POST',
      status: 200,
      statusText: 'OK',
      protocol: 'fetch',
      format: 'sse',
      contentType: 'text/event-stream',
      startedAt: fragBase,
      endedAt: fragBase + 320,
      isOpen: false,
      isError: false,
      totalBytes: 640,
      requestHeaders: { 'content-type': 'application/json', accept: 'text/event-stream' },
      requestBody: JSON.stringify({ prompt: 'Inspect fragment transitions', thinking_enabled: true }, null, 2),
      responseHeaders: { 'content-type': 'text/event-stream' },
      events: hydrate(fragBase, fragEvents, 'sse'),
    },
    {
      id: `sample_ndjson_${now}`,
      url: 'http://localhost:11434/api/chat',
      method: 'POST',
      status: 200,
      statusText: 'OK',
      protocol: 'fetch',
      format: 'ndjson',
      contentType: 'application/x-ndjson',
      startedAt: ndBase,
      endedAt: ndBase + 268,
      isOpen: false,
      isError: false,
      totalBytes: 518,
      requestHeaders: { 'content-type': 'application/json' },
      requestBody: JSON.stringify({ model: 'local-qwen3', stream: true }, null, 2),
      responseHeaders: { 'content-type': 'application/x-ndjson' },
      events: hydrate(ndBase, ndEvents, 'ndjson'),
    },
  ];
}
