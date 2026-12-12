// Pure readability utilities: Apple-style middle truncation (head…tail),
// URL path middle truncation preserving endpoint tail, smart generic JSON summaries,
// and lightweight safe Markdown-to-AST block parser (zero innerHTML / XSS-safe).

/**
 * Middle-truncate long strings (Apple Finder style), preserving both the prefix
 * and the distinguishing suffix.
 */
export function middleTruncate(str, maxLen = 32, tailRatio = 0.45) {
  const s = String(str ?? '');
  if (s.length <= maxLen || maxLen < 6) return s;
  const available = maxLen - 1; // 1 char for '…'
  const tailLen = Math.max(3, Math.floor(available * tailRatio));
  const headLen = Math.max(2, available - tailLen);
  return `${s.slice(0, headLen)}…${s.slice(-tailLen)}`;
}

/**
 * Path-aware middle truncation for URLs like
 * `/api/organizations/a8f29c01-4e7b/chat_conversations/c9e12/completion`
 * -> `/api/org…/completion` (always preserving the final endpoint segment!).
 */
export function formatPathMiddle(rawPath, maxLen = 28) {
  const s = String(rawPath ?? '');
  if (s.length <= maxLen) return s;

  const qIdx = s.indexOf('?');
  const pathOnly = qIdx >= 0 ? s.slice(0, qIdx) : s;
  const query = qIdx >= 0 ? s.slice(qIdx) : '';

  const segments = pathOnly.split('/').filter(Boolean);
  if (segments.length >= 3) {
    const lastSeg = `/${segments[segments.length - 1]}`;
    const tail = lastSeg + (query && lastSeg.length + query.length <= maxLen - 8 ? query : '');
    if (tail.length < maxLen - 4) {
      const headBudget = maxLen - tail.length - 1;
      const head = pathOnly.slice(0, Math.max(4, headBudget));
      return `${head}…${tail}`;
    }
  }
  return middleTruncate(s, maxLen, 0.52);
}

const LOW_SIGNAL_KEYS = new Set([
  'object',
  'created',
  'created_at',
  'timestamp',
  'system_fingerprint',
  'service_tier',
  'logprobs',
  'obfuscation',
  'c',
]);

/**
 * Extract the highest-signal key=value pairs from an arbitrary generic JSON payload,
 * stripping noisy envelope keys so developers immediately see what changed.
 */
export function summarizeGenericJson(obj, maxChars = 110) {
  if (!obj || typeof obj !== 'object') return '';
  if (Array.isArray(obj)) {
    return `[${obj.length} ${obj.length === 1 ? 'item' : 'items'}]`;
  }

  const entries = Object.entries(obj);
  const preferred = [];
  const fallback = [];

  for (const [k, v] of entries) {
    if (v === null || v === undefined || v === '') continue;
    const target = LOW_SIGNAL_KEYS.has(k) ? fallback : preferred;
    if (typeof v === 'string') {
      const clean = v.replace(/\s+/g, ' ').trim();
      if (clean) target.push(`${k}: ${clean.length > 44 ? middleTruncate(clean, 44, 0.35) : clean}`);
    } else if (typeof v === 'number' || typeof v === 'boolean') {
      target.push(`${k}=${v}`);
    } else if (Array.isArray(v)) {
      target.push(`${k}[${v.length}]`);
    } else if (typeof v === 'object') {
      const subKeys = Object.keys(v);
      if (subKeys.length > 0 && subKeys.length <= 2) {
        const subVal = v[subKeys[0]];
        if (typeof subVal === 'string' && subVal.trim()) {
          target.push(`${k}.${subKeys[0]}: ${subVal.replace(/\s+/g, ' ').slice(0, 36)}`);
        } else if (typeof subVal === 'number' || typeof subVal === 'boolean') {
          target.push(`${k}.${subKeys[0]}=${subVal}`);
        }
      }
    }
  }

  const parts = preferred.length > 0 ? preferred : fallback;
  const joined = parts.slice(0, 4).join(' · ');
  if (joined.length <= maxChars) return joined;
  return `${joined.slice(0, maxChars - 1)}…`;
}

/**
 * Parse Markdown into a safe, flat block list so panel.js renders formatted LLM
 * output purely with DOM APIs (textContent only, zero innerHTML).
 * Supports fenced code blocks, headings, unordered/ordered lists, and paragraphs.
 */
export function parseSafeMarkdownBlocks(text) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    const fenceMatch = line.match(/^```([\w+-]*)\s*$/);
    if (fenceMatch) {
      const lang = fenceMatch[1] || '';
      const codeLines = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ type: 'code', lang, text: codeLines.join('\n') });
      continue;
    }

    // Blank line
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Heading (# .. ###)
    const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      blocks.push({ type: 'heading', level: headingMatch[1].length, text: headingMatch[2].trim() });
      i += 1;
      continue;
    }

    // Bullet / numbered list
    if (/^\s*([-*+]|\d+\.)\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*([-*+]|\d+\.)\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*([-*+]|\d+\.)\s+/, ''));
        i += 1;
      }
      blocks.push({ type: 'list', items });
      continue;
    }

    // Paragraph (coalesce consecutive plain lines)
    const paraLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^```/.test(lines[i]) &&
      !/^#{1,4}\s+/.test(lines[i]) &&
      !/^\s*([-*+]|\d+\.)\s+/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    blocks.push({ type: 'paragraph', text: paraLines.join('\n') });
  }

  return blocks;
}

/**
 * Tokenize inline Markdown spans (`code` and **bold**) into safe plain segments.
 */
export function parseInlineMarkdown(text) {
  const s = String(text || '');
  const tokens = [];
  const re = /(`[^`]+`|\*\*[^*]+\*\*)/g;
  let last = 0;
  let match;
  while ((match = re.exec(s)) !== null) {
    if (match.index > last) {
      tokens.push({ type: 'text', text: s.slice(last, match.index) });
    }
    const raw = match[0];
    if (raw.startsWith('`')) {
      tokens.push({ type: 'code', text: raw.slice(1, -1) });
    } else if (raw.startsWith('**')) {
      tokens.push({ type: 'bold', text: raw.slice(2, -2) });
    }
    last = re.lastIndex;
  }
  if (last < s.length) {
    tokens.push({ type: 'text', text: s.slice(last) });
  }
  return tokens;
}
