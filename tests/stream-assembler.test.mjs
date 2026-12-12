import test from 'node:test';
import assert from 'node:assert/strict';
import { assembleStream, getByPath } from '../src/stream-assembler.js';
import { createStreamParser } from '../src/stream-parser.js';

function runEvents(rawChunks, meta = {}) {
  const parser = createStreamParser({ contentType: meta.contentType || 'text/event-stream' });
  const events = [];
  let t = meta.startedAt || 1000;
  for (const [delay, chunk] of rawChunks) {
    t += delay;
    for (const ev of parser.push(chunk)) {
      events.push({ ...ev, time: t });
    }
  }
  for (const ev of parser.flush()) {
    events.push({ ...ev, time: t });
  }
  return {
    startedAt: meta.startedAt || 1000,
    endedAt: t,
    totalBytes: 512,
    protocol: meta.protocol || 'fetch',
    format: parser.getFormat(),
    events,
  };
}

test('getByPath resolves nested dot paths with array indices and leading $.', () => {
  const obj = { choices: [{ delta: { content: 'hi' } }] };
  assert.equal(getByPath(obj, 'choices.0.delta.content'), 'hi');
  assert.equal(getByPath(obj, '$.choices.0.delta.content'), 'hi');
  assert.equal(getByPath(obj, 'choices.1.delta.content'), undefined);
});

test('assembles Anthropic Messages SSE with thinking, text, tool_use, and TTFT', () => {
  const stream = runEvents([
    [120, 'event: message_start\ndata: {"type":"message_start","message":{"model":"claude-sonnet-4","usage":{"input_tokens":50}}}\n\n'],
    [30,  ': ping\n\n'],
    [40,  'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"Step 1. "}}\n\n'],
    [20,  'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"Step 2."}}\n\n'],
    [50,  'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"tu_1","name":"get_weather","input":{}}}\n\n'],
    [20,  'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"city\\":"}}\n\n'],
    [20,  'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"\\"Tokyo\\"}"}}\n\n'],
    [20,  'event: content_block_delta\ndata: {"type":"content_block_delta","index":2,"delta":{"type":"text_delta","text":"Sunny "}}\n\n'],
    [20,  'event: content_block_delta\ndata: {"type":"content_block_delta","index":2,"delta":{"type":"text_delta","text":"22C"}}\n\n'],
    [10,  'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":12}}\n\n'],
  ]);

  const res = assembleStream(stream);
  assert.equal(res.protocolLabel, 'Anthropic SSE');
  assert.equal(res.model, 'claude-sonnet-4');
  assert.equal(res.thinkingText, 'Step 1. Step 2.');
  assert.equal(res.outputText, 'Sunny 22C');
  assert.equal(res.toolCalls.length, 1);
  assert.equal(res.toolCalls[0].name, 'get_weather');
  assert.deepEqual(res.toolCalls[0].argumentsJson, { city: 'Tokyo' });
  assert.equal(res.metrics.ttftMs, 120);
  assert.equal(res.metrics.commentCount, 1);
  assert.equal(res.metrics.eventCount, 9);
  assert.equal(res.stopReason, 'end_turn');
});

test('assembles OpenAI Chat Completions with reasoning_content and streamed tool_calls', () => {
  const stream = runEvents([
    [200, 'data: {"model":"deepseek-r1","choices":[{"index":0,"delta":{"reasoning_content":"Think..."}}]}\n\n'],
    [50,  'data: {"choices":[{"index":0,"delta":{"content":"Answer "}}]}\n\n'],
    [50,  'data: {"choices":[{"index":0,"delta":{"content":"42"}}]}\n\n'],
    [50,  'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_9","function":{"name":"calc","arguments":"{\\"x\\":"}}]}}]}\n\n'],
    [50,  'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"42}"}}]},"finish_reason":"tool_calls"}]}\n\n'],
    [10,  'data: [DONE]\n\n'],
  ]);

  const res = assembleStream(stream);
  assert.equal(res.protocolLabel, 'OpenAI Chat SSE');
  assert.equal(res.thinkingText, 'Think...');
  assert.equal(res.outputText, 'Answer 42');
  assert.equal(res.toolCalls.length, 1);
  assert.equal(res.toolCalls[0].name, 'calc');
  assert.deepEqual(res.toolCalls[0].argumentsJson, { x: 42 });
  assert.equal(res.stopReason, 'tool_calls');
});

test('assembles Gemini SSE, Ollama NDJSON, and custom dot-path extraction', () => {
  const gemini = runEvents([
    [100, 'data: {"modelVersion":"gemini-2.5-pro","candidates":[{"content":{"parts":[{"text":"Plan","thought":true}]}}]}\n\n'],
    [40,  'data: {"candidates":[{"content":{"parts":[{"text":"Done."}]},"finishReason":"STOP"}]}\n\n'],
  ]);
  const gRes = assembleStream(gemini);
  assert.equal(gRes.protocolLabel, 'Gemini SSE');
  assert.equal(gRes.thinkingText, 'Plan');
  assert.equal(gRes.outputText, 'Done.');

  const ollama = runEvents(
    [
      [80, '{"model":"qwen2.5","response":"Hi ","done":false}\n'],
      [30, '{"model":"qwen2.5","response":"there","done":true,"done_reason":"stop"}\n'],
    ],
    { contentType: 'application/x-ndjson' }
  );
  const oRes = assembleStream(ollama);
  assert.equal(oRes.protocolLabel, 'Ollama NDJSON');
  assert.equal(oRes.outputText, 'Hi there');

  const custom = runEvents([
    [10, 'data: {"payload":{"chunk":"A"}}\n\n'],
    [10, 'data: {"payload":{"chunk":"B"}}\n\n'],
  ]);
  const cRes = assembleStream(custom, 'payload.chunk');
  assert.equal(cRes.protocolLabel, 'Custom Path');
  assert.equal(cRes.outputText, 'AB');
});
