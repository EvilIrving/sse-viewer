import test from 'node:test';
import assert from 'node:assert/strict';
import { createStreamParser } from '../src/stream-parser.js';

test('parses standard WHATWG SSE frames across arbitrary TCP chunk boundaries', () => {
  const parser = createStreamParser({ contentType: 'text/event-stream; charset=utf-8' });

  // Split in the middle of a field, CRLF boundary, and JSON payload
  const out1 = parser.push('\uFEFFevent: token\rid: evt-1\r\ndata: {"part":');
  assert.equal(out1.length, 0);

  const out2 = parser.push('"hello"}\r\ndata: second line\r');
  assert.equal(out2.length, 0);

  const out3 = parser.push('\n\r\n: keep-alive\n\nretry: 3000\ndata: final');
  assert.equal(out3.length, 2);

  assert.equal(out3[0].event, 'token');
  assert.equal(out3[0].id, 'evt-1');
  assert.equal(out3[0].data, '{"part":"hello"}\nsecond line');
  assert.equal(out3[0].isComment, false);

  assert.equal(out3[1].isComment, true);
  assert.equal(out3[1].event, ': keep-alive');
  assert.equal(out3[1].data, 'keep-alive');

  // Final trailing frame without blank line flushed on stream close
  const flushed = parser.flush();
  assert.equal(flushed.length, 1);
  assert.equal(flushed[0].retry, 3000);
  assert.equal(flushed[0].data, 'final');
  assert.equal(flushed[0].id, 'evt-1'); // WHATWG lastEventId persists
});

test('locks format per stream so SSE payload without data: in second chunk never breaks', () => {
  const parser = createStreamParser({ contentType: '' });
  const a = parser.push('data: {"long":"first-half-');
  assert.equal(a.length, 0);
  assert.equal(parser.getFormat(), 'unknown'); // line not terminated yet

  const b = parser.push('second-half"}\n\n');
  assert.equal(b.length, 1);
  assert.equal(parser.getFormat(), 'sse');
  assert.deepEqual(b[0].json, { long: 'first-half-second-half' });
});

test('ignores WHATWG id fields containing NUL bytes and non-digit retry', () => {
  const parser = createStreamParser({ contentType: 'text/event-stream' });
  const events = parser.push('id: bad\0id\nretry: abc\ndata: ok\n\n');
  assert.equal(events.length, 1);
  assert.equal(events[0].id, undefined);
  assert.equal(events[0].retry, undefined);
  assert.equal(events[0].data, 'ok');
});

test('buffers NDJSON lines split across chunks and flushes final line', () => {
  const parser = createStreamParser({ contentType: 'application/x-ndjson' });

  const e1 = parser.push('{"model":"llama3","response":"Hel');
  assert.equal(e1.length, 0);

  const e2 = parser.push('lo","done":false}\n{"type":"tick","n":2}\n{"done":true,"response":"!"}');
  assert.equal(e2.length, 2);
  assert.equal(e2[0].json.response, 'Hello');
  assert.equal(e2[1].event, 'tick');
  assert.equal(e2[1].json.n, 2);

  const e3 = parser.flush();
  assert.equal(e3.length, 1);
  assert.equal(e3[0].json.done, true);
  assert.equal(e3[0].json.response, '!');
});

test('parses Vercel AI Data Stream protocol', () => {
  const parser = createStreamParser({ format: 'auto' });
  const events = parser.push(
    'g:"Thinking..."\n' +
    '0:"Hello "\n' +
    '0:"world"\n' +
    '9:{"toolCallId":"call_1","toolName":"search","args":{"q":"sse"}}\n' +
    'd:{"finishReason":"stop","usage":{"promptTokens":10,"completionTokens":5}}\n'
  );
  assert.equal(parser.getFormat(), 'vercel-ai');
  assert.equal(events.length, 5);
  assert.equal(events[0].event, 'reasoning_delta');
  assert.equal(events[0].data, 'Thinking...');
  assert.equal(events[1].event, 'text_delta');
  assert.equal(events[1].data, 'Hello ');
  assert.equal(events[3].event, 'tool_call');
  assert.equal(events[3].json.toolName, 'search');
});
