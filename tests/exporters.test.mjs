import test from 'node:test';
import assert from 'node:assert/strict';
import {
  exportStreamAsSSE,
  exportStreamAsNDJSON,
  exportStreamAsJSON,
  buildCurlCommand,
} from '../src/exporters.js';
import { createSampleCapture } from '../src/sample-streams.js';

test('exports sample stream to SSE, NDJSON, JSON, and cURL cleanly', () => {
  const [claude] = createSampleCapture();

  const sse = exportStreamAsSSE(claude);
  assert.ok(sse.includes('event: message_start'));
  assert.ok(sse.includes(': ping'));
  assert.ok(sse.endsWith('\n\n'));

  const ndjson = exportStreamAsNDJSON(claude);
  const lines = ndjson.trim().split('\n');
  assert.equal(lines.length, 10); // excludes : ping comment
  assert.equal(JSON.parse(lines[0]).type, 'message_start');

  const json = JSON.parse(exportStreamAsJSON(claude));
  assert.equal(json.method, 'POST');
  assert.equal(json.status, 200);
  assert.equal(json.events.length, 11);

  const curl = buildCurlCommand(claude);
  assert.ok(curl.startsWith("curl -N -X POST 'http://localhost:3000/api/v1/workspaces/"));
  assert.ok(curl.includes("-H 'accept: text/event-stream'"));
  assert.ok(curl.includes("--data-raw '"));
});
