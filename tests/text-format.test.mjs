import test from 'node:test';
import assert from 'node:assert/strict';
import {
  middleTruncate,
  formatPathMiddle,
  summarizeGenericJson,
  parseSafeMarkdownBlocks,
  parseInlineMarkdown,
} from '../src/text-format.js';

test('middleTruncate keeps both start and distinguishing tail', () => {
  assert.equal(middleTruncate('short', 20), 'short');
  const out = middleTruncate('response.function_call_arguments.delta', 24);
  assert.ok(out.length <= 24);
  assert.ok(out.startsWith('response.'));
  assert.ok(out.includes('…'));
  assert.ok(out.endsWith('.delta'));
});

test('formatPathMiddle preserves the final endpoint segment on long web app URLs', () => {
  const urlPath = '/api/organizations/a8f29c01-4e7b-4f12/chat_conversations/c9e12a08/completion';
  const formatted = formatPathMiddle(urlPath, 28);
  assert.ok(formatted.length <= 28);
  assert.ok(formatted.startsWith('/api/'));
  assert.ok(formatted.endsWith('/completion'));
});

test('summarizeGenericJson skips low-signal envelope keys and highlights meaningful scalars', () => {
  const summary = summarizeGenericJson({
    object: 'event.envelope',
    created: 1741826528,
    status: 'ready',
    active_streams: 3,
    region: 'us-east',
  });
  assert.ok(summary.includes('status: ready'));
  assert.ok(summary.includes('active_streams=3'));
  assert.ok(!summary.includes('event.envelope'));
});

test('parseSafeMarkdownBlocks parses headings, lists, code fences, and inline tokens safely', () => {
  const md = '## Title\n\nParagraph with **bold** and `code`.\n\n- Item 1\n- Item 2\n\n```json\n{"a":1}\n```';
  const blocks = parseSafeMarkdownBlocks(md);
  assert.equal(blocks.length, 4);
  assert.equal(blocks[0].type, 'heading');
  assert.equal(blocks[1].type, 'paragraph');
  assert.equal(blocks[2].type, 'list');
  assert.deepEqual(blocks[2].items, ['Item 1', 'Item 2']);
  assert.equal(blocks[3].type, 'code');
  assert.equal(blocks[3].lang, 'json');

  const inline = parseInlineMarkdown('Use **bold** and `fetch()` now');
  assert.deepEqual(
    inline.map((t) => [t.type, t.text]),
    [
      ['text', 'Use '],
      ['bold', 'bold'],
      ['text', ' and '],
      ['code', 'fetch()'],
      ['text', ' now'],
    ]
  );
});
