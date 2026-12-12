import test from 'node:test';
import assert from 'node:assert/strict';
import { createStreamParser } from '../src/stream-parser.js';
import { assembleStream, compactTimelineItems } from '../src/stream-assembler.js';

function replayWire(chunks, meta = {}) {
  const parser = createStreamParser({
    contentType: meta.contentType ?? 'text/event-stream',
    format: meta.format ?? 'auto',
  });
  const events = [];
  let t = meta.startedAt ?? 1000;
  let seq = 0;
  for (const [delay, chunk] of chunks) {
    t += delay;
    for (const ev of parser.push(chunk)) {
      seq += 1;
      events.push({ ...ev, uid: `e_${seq}`, seq, time: t, deltaMs: delay });
    }
  }
  for (const ev of parser.flush()) {
    seq += 1;
    events.push({ ...ev, uid: `e_${seq}`, seq, time: t, deltaMs: 0 });
  }
  return {
    id: meta.id || 'test_stream',
    url: meta.url || 'https://example.test/stream',
    protocol: meta.protocol || 'fetch',
    format: parser.getFormat(),
    responseHeaders: meta.responseHeaders || {},
    startedAt: meta.startedAt ?? 1000,
    endedAt: t,
    totalBytes: 1024,
    events,
  };
}

test('ChatGPT Web delta_encoding v1: append, carry-forward {v}, batch patch, and thoughts', () => {
  const stream = replayWire(
    [
      [40, 'event: delta_encoding\ndata: "v1"\n\n'],
      [30, 'event: delta\ndata: {"p":"","o":"add","v":{"message":{"author":{"role":"assistant"},"content":{"content_type":"thoughts","parts":[""]},"metadata":{"model_slug":"o3"}},"conversation_id":"conv_1"}}\n\n'],
      [20, 'event: delta\ndata: {"p":"/message/content/parts/0","o":"append","v":"Reasoning "}\n\n'],
      [15, 'event: delta\ndata: {"v":"step."}\n\n'],
      [25, 'event: delta\ndata: {"p":"","o":"add","v":{"message":{"author":{"role":"assistant"},"content":{"content_type":"text","parts":[""]},"metadata":{"model_slug":"o3"}},"conversation_id":"conv_1"}}\n\n'],
      [20, 'event: delta\ndata: {"p":"/message/content/parts/0","o":"append","v":"Hello"}\n\n'],
      [15, 'event: delta\ndata: {"v":" world"}\n\n'],
      [20, 'event: delta\ndata: {"p":"","o":"patch","v":[{"p":"/message/content/parts/0","o":"append","v":"!"},{"p":"/message/status","o":"replace","v":"finished_successfully"},{"p":"/message/end_turn","o":"replace","v":true}]}\n\n'],
      [5,  'data: [DONE]\n\n'],
    ],
    { url: 'https://chatgpt.com/backend-api/f/conversation' }
  );

  const res = assembleStream(stream);
  assert.equal(res.adapterId, 'chatgpt-web');
  assert.equal(res.model, 'o3');
  assert.equal(res.thinkingText, 'Reasoning step.');
  assert.equal(res.outputText, 'Hello world!');
  assert.equal(res.stopReason, 'finished');
  // Signal previews must strip JSON boilerplate
  assert.equal(res.signals[5].signalText, 'Hello');
  assert.equal(res.signals[6].signalText, ' world');
});

test('DeepSeek Web response/fragments: handles APPEND, SET snapshot transition from THINK to RESPONSE, and carry-forward {v}', () => {
  const stream = replayWire(
    [
      [50, 'data: {"p":"response/fragments","o":"APPEND","v":[{"type":"THINK","content":"First "}]}\n\n'],
      [20, 'data: {"p":"response/fragments/-1/content","o":"APPEND","v":"thought."}\n\n'],
      [25, 'data: {"p":"response/fragments","o":"SET","v":[{"type":"THINK","content":"First thought."},{"type":"RESPONSE","content":"Final "}]}\n\n'],
      [15, 'data: {"v":"answer"}\n\n'],
      [15, 'data: {"v":"!"}\n\n'],
      [10, 'data: {"p":"response/status","o":"SET","v":"FINISHED"}\n\n'],
      [5,  'event: close\ndata: {}\n\n'],
    ],
    { url: 'https://chat.deepseek.com/api/v0/chat/completion' }
  );

  const res = assembleStream(stream);
  assert.equal(res.adapterId, 'deepseek-web');
  assert.equal(res.thinkingText, 'First thought.');
  assert.equal(res.outputText, 'Final answer!');
  assert.equal(res.stopReason, 'close');
  assert.equal(res.signals[3].kind, 'text');
  assert.equal(res.signals[3].signalText, 'answer');
});

test('Grok Web NDJSON: separates isThinking tokens from answer tokens and captures modelResponse metadata', () => {
  const stream = replayWire(
    [
      [60, '{"result":{"response":{"token":"Checking ","isThinking":true}}}\n'],
      [20, '{"result":{"response":{"token":"sources.","isThinking":true}}}\n'],
      [30, '{"result":{"response":{"token":"Grok ","isThinking":false}}}\n'],
      [20, '{"result":{"response":{"token":"ready.","isThinking":false}}}\n'],
      [10, '{"result":{"response":{"modelResponse":{"responseId":"resp_1","model":"grok-3","message":"Grok ready."}}}}\n'],
    ],
    { url: 'https://grok.com/rest/app-chat/conversations/abc/responses', contentType: 'application/json', format: 'ndjson' }
  );

  const res = assembleStream(stream);
  assert.equal(res.adapterId, 'grok-web');
  assert.equal(res.model, 'grok-3');
  assert.equal(res.thinkingText, 'Checking sources.');
  assert.equal(res.outputText, 'Grok ready.');
});

test('Vercel AI SDK v5 UI Message Stream: text-delta, reasoning-delta, tool-input-delta & available', () => {
  const stream = replayWire(
    [
      [30, 'data: {"type":"start"}\n\n'],
      [20, 'data: {"type":"reasoning-start","id":"r1"}\n\n'],
      [20, 'data: {"type":"reasoning-delta","id":"r1","delta":"Plan..."}\n\n'],
      [20, 'data: {"type":"text-start","id":"t1"}\n\n'],
      [20, 'data: {"type":"text-delta","id":"t1","delta":"Checking "}\n\n'],
      [20, 'data: {"type":"text-delta","id":"t1","delta":"weather."}\n\n'],
      [20, 'data: {"type":"tool-input-start","toolCallId":"c1","toolName":"getWeather"}\n\n'],
      [20, 'data: {"type":"tool-input-delta","toolCallId":"c1","inputTextDelta":"{\\"city\\":\\"Tokyo\\"}"}\n\n'],
      [20, 'data: {"type":"tool-input-available","toolCallId":"c1","toolName":"getWeather","input":{"city":"Tokyo"}}\n\n'],
      [10, 'data: {"type":"finish","finishReason":"tool-calls"}\n\n'],
    ],
    { responseHeaders: { 'x-vercel-ai-ui-message-stream': 'v1' } }
  );

  const res = assembleStream(stream);
  assert.equal(res.adapterId, 'vercel-ai-v5');
  assert.equal(res.thinkingText, 'Plan...');
  assert.equal(res.outputText, 'Checking weather.');
  assert.equal(res.toolCalls.length, 1);
  assert.equal(res.toolCalls[0].name, 'getWeather');
  assert.deepEqual(res.toolCalls[0].argumentsJson, { city: 'Tokyo' });
  assert.equal(res.stopReason, 'tool-calls');
});

test('Ollama /api/chat NDJSON: thinking, content, and structured tool_calls', () => {
  const stream = replayWire(
    [
      [40, '{"model":"qwen3","message":{"role":"assistant","thinking":"Step A"},"done":false}\n'],
      [20, '{"model":"qwen3","message":{"role":"assistant","content":"Done "},"done":false}\n'],
      [20, '{"model":"qwen3","message":{"role":"assistant","content":"now."},"done":false}\n'],
      [20, '{"model":"qwen3","message":{"role":"assistant","content":"","tool_calls":[{"function":{"name":"lookup","arguments":{"id":7}}}]},"done":false}\n'],
      [10, '{"model":"qwen3","message":{"role":"assistant","content":""},"done":true,"done_reason":"stop","eval_count":22,"prompt_eval_count":45}\n'],
    ],
    { url: 'http://localhost:11434/api/chat', contentType: 'application/json', format: 'ndjson' }
  );

  const res = assembleStream(stream);
  assert.equal(res.adapterId, 'ollama');
  assert.equal(res.model, 'qwen3');
  assert.equal(res.thinkingText, 'Step A');
  assert.equal(res.outputText, 'Done now.');
  assert.equal(res.toolCalls.length, 1);
  assert.equal(res.toolCalls[0].name, 'lookup');
  assert.deepEqual(res.toolCalls[0].argumentsJson, { id: 7 });
  assert.equal(res.usage.completion_tokens, 22);
});

test('AG-UI 2026 protocol: assembles TEXT_MESSAGE_CONTENT, THINKING_TEXT_MESSAGE_CONTENT, TOOL_CALL_ARGS, and STATE_DELTA', () => {
  const stream = replayWire([
    [15, 'data: {"type":"RUN_STARTED","runId":"run_2026_01"}\n\n'],
    [15, 'data: {"type":"THINKING_TEXT_MESSAGE_CONTENT","delta":"Planning..."}\n\n'],
    [15, 'data: {"type":"TOOL_CALL_START","toolCallId":"tc_1","toolCallName":"fetchDocs"}\n\n'],
    [15, 'data: {"type":"TOOL_CALL_ARGS","toolCallId":"tc_1","delta":"{\\"topic\\":\\"ag-ui\\"}"}\n\n'],
    [15, 'data: {"type":"STATE_DELTA","delta":[{"op":"replace","path":"/status","value":"ready"}]}\n\n'],
    [15, 'data: {"type":"TEXT_MESSAGE_CONTENT","messageId":"m1","delta":"AG-UI "}\n\n'],
    [15, 'data: {"type":"TEXT_MESSAGE_CONTENT","messageId":"m1","delta":"ready."}\n\n'],
    [10, 'data: {"type":"RUN_FINISHED","runId":"run_2026_01"}\n\n'],
  ]);

  const res = assembleStream(stream);
  assert.equal(res.adapterId, 'ag-ui');
  assert.equal(res.thinkingText, 'Planning...');
  assert.equal(res.outputText, 'AG-UI ready.');
  assert.equal(res.toolCalls.length, 1);
  assert.equal(res.toolCalls[0].name, 'fetchDocs');
  assert.deepEqual(res.toolCalls[0].argumentsJson, { topic: 'ag-ui' });
  assert.equal(res.signals[4].badge, 'state');
  assert.equal(res.stopReason, 'finished');
});

test('A2A Agent2Agent 2026 protocol: handles TaskStatusUpdateEvent and TaskArtifactUpdateEvent', () => {
  const stream = replayWire([
    [20, 'data: {"jsonrpc":"2.0","id":1,"result":{"kind":"status-update","taskId":"t_42","status":{"state":"working"}}}\n\n'],
    [25, 'data: {"jsonrpc":"2.0","id":1,"result":{"kind":"artifact-update","taskId":"t_42","artifact":{"artifactId":"a1","name":"report","parts":[{"type":"text","text":"Part 1 "}]},"append":true}}\n\n'],
    [25, 'data: {"jsonrpc":"2.0","id":1,"result":{"kind":"artifact-update","taskId":"t_42","artifact":{"artifactId":"a1","name":"report","parts":[{"type":"text","text":"Part 2"}]},"append":true,"lastChunk":true}}\n\n'],
    [10, 'data: {"jsonrpc":"2.0","id":1,"result":{"kind":"status-update","taskId":"t_42","status":{"state":"completed"}}}\n\n'],
  ]);

  const res = assembleStream(stream);
  assert.equal(res.adapterId, 'a2a');
  assert.equal(res.outputText, 'Part 1 Part 2');
  assert.equal(res.stopReason, 'completed');
});

test('MCP Streamable HTTP SSE: detects jsonrpc 2.0 notifications and tool results', () => {
  const stream = replayWire(
    [
      [20, 'event: message\ndata: {"jsonrpc":"2.0","method":"notifications/progress","params":{"progressToken":"p1","progress":50,"total":100}}\n\n'],
      [40, 'event: message\ndata: {"jsonrpc":"2.0","id":1,"result":{"content":[{"type":"text","text":"Query succeeded"}]}}\n\n'],
    ],
    { url: 'http://localhost:8787/mcp' }
  );

  const res = assembleStream(stream);
  assert.equal(res.adapterId, 'mcp-rpc');
  assert.equal(res.signals[0].badge, 'notify');
  assert.ok(res.signals[0].signalText.includes('50/100'));
  assert.equal(res.outputText, 'Query succeeded');
});

test('compactTimelineItems folds consecutive text/thinking deltas and expands on demand', () => {
  const stream = replayWire([
    [100, 'event: message_start\ndata: {"type":"message_start","message":{"model":"claude-sonnet-4"}}\n\n'],
    [10,  'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"A"}}\n\n'],
    [10,  'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"B"}}\n\n'],
    [10,  'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"Hi "}}\n\n'],
    [10,  'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"there"}}\n\n'],
    [10,  'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"!"}}\n\n'],
    [5,   'event: message_stop\ndata: {"type":"message_stop"}\n\n'],
  ]);

  const { signals } = assembleStream(stream);
  const pairs = stream.events.map((ev, idx) => ({ ev, sig: signals[idx] }));

  const collapsed = compactTimelineItems(pairs, new Set());
  assert.equal(collapsed.length, 4); // start, think x2, text x3, stop
  assert.equal(collapsed[1].type, 'group');
  assert.equal(collapsed[1].count, 2);
  assert.equal(collapsed[1].previewText, 'AB');
  assert.equal(collapsed[2].type, 'group');
  assert.equal(collapsed[2].count, 3);
  assert.equal(collapsed[2].previewText, 'Hi there!');

  const expanded = compactTimelineItems(pairs, new Set([collapsed[2].groupId]));
  assert.equal(expanded.length, 7); // 4 + 3 expanded text rows
});
