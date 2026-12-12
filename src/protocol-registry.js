// Domain Protocol Adapter Registry (pure, zero DOM / zero Chrome API).
// Encodes real-world wire formats for both developer APIs and consumer AI web apps:
//   1. ChatGPT Web (`delta_encoding v1` JSON Patch & legacy snapshot SSE)
//   2. DeepSeek Web (`response/fragments` APPEND / SET / BATCH + carry-forward `{v}`)
//   3. Grok Web (`result.response.token` / `isThinking` / `modelResponse` NDJSON)
//   4. Anthropic Messages API & Claude Web (`content_block_delta`, `citations_delta`, legacy `completion`)
//   5. OpenAI Responses API (`response.output_text.delta`, `response.reasoning*.delta`, function_call)
//   6. OpenAI Chat Completions (OpenAI, DeepSeek API, Qwen/DashScope, OpenRouter, vLLM, Groq, Together)
//   7. Vercel AI SDK v5+ UI Message Stream (`text-delta`, `reasoning-delta`, `tool-input-delta`)
//   8. Vercel AI SDK v4 Data Stream (`0:`, `g:`, `9:`, `b:`, `c:`, `d:`, `e:`)
//   9. Google Gemini API (`candidates[].content.parts[]`, `thought`, `functionCall`)
//  10. Ollama (`/api/chat` & `/api/generate` NDJSON with `thinking` and `tool_calls`)
//  11. MCP Streamable HTTP SSE (`jsonrpc: "2.0"`)
//  12. Generic SSE / NDJSON / EventSource fallback

import { summarizeGenericJson, middleTruncate } from './text-format.js';

function quoteToken(str) {
  const s = String(str ?? '').replace(/\n/g, '↵').replace(/\t/g, '→');
  return s.length > 96 ? `${s.slice(0, 95)}…` : s;
}

function summarizeArgs(args) {
  if (!args) return '';
  if (typeof args === 'string') {
    const trimmed = args.trim();
    try {
      const parsed = JSON.parse(trimmed);
      return summarizeGenericJson(parsed, 64);
    } catch {
      return trimmed.slice(0, 64);
    }
  }
  return summarizeGenericJson(args, 64);
}

// ---------------------------------------------------------------------------
// 1) ChatGPT Web (`chatgpt.com/backend-api/conversation` delta_encoding v1)
// ---------------------------------------------------------------------------
const chatgptWebAdapter = {
  id: 'chatgpt-web',
  label: 'ChatGPT Web SSE',
  shortLabel: 'ChatGPT',
  autoPath: '/message/content/parts/0',

  matches(stream, events) {
    const url = String(stream?.url || '');
    if (url.includes('chatgpt.com') || url.includes('/backend-api/f/conversation') || url.includes('/backend-api/conversation')) {
      return true;
    }
    for (const ev of events) {
      if (ev.wireEvent === 'delta_encoding' || ev.event === 'delta_encoding') return true;
      const j = ev.json;
      if (j && typeof j === 'object') {
        if (typeof j.p === 'string' && j.p.startsWith('/message/')) return true;
        if (j.v && typeof j.v === 'object' && j.v.message?.author && j.v.conversation_id) return true;
      }
    }
    return false;
  },

  createState() {
    return {
      activePath: '',
      activeOp: 'append',
      activeContentType: 'text',
      activeRecipient: 'all',
      legacyLastText: '',
    };
  },

  process(ev, st) {
    if (ev.isComment) {
      return { kind: 'comment', badge: ev.event, signalText: ev.data || 'keep-alive' };
    }
    if (ev.data === '[DONE]') {
      return { kind: 'meta', badge: 'done', signalText: '[DONE]' };
    }
    if (ev.wireEvent === 'delta_encoding' || ev.event === 'delta_encoding') {
      return { kind: 'meta', badge: 'encoding', signalText: `delta_encoding ${ev.data}` };
    }

    const j = ev.json;
    if (!j || typeof j !== 'object') {
      return { kind: 'generic', badge: ev.event || 'msg', signalText: quoteToken(ev.data) };
    }

    // Helper for a single JSON-Patch delta op (supports top-level & nested batch `o: "patch"`)
    const applyOp = (opObj, acc) => {
      const p = typeof opObj.p === 'string' ? opObj.p : st.activePath;
      const o = typeof opObj.o === 'string' ? opObj.o : st.activeOp;
      const v = opObj.v;

      if (typeof opObj.p === 'string') st.activePath = opObj.p;
      if (typeof opObj.o === 'string') st.activeOp = opObj.o;

      // Batch patch array
      if (o === 'patch' && Array.isArray(v)) {
        for (const sub of v) {
          if (sub && typeof sub === 'object') applyOp(sub, acc);
        }
        return;
      }

      // Root message initialization (`o: "add", p: ""`)
      if (v && typeof v === 'object' && v.message) {
        const msg = v.message;
        st.activeContentType = msg.content?.content_type || 'text';
        st.activeRecipient = msg.recipient || 'all';
        if (msg.metadata?.model_slug) acc.model = msg.metadata.model_slug;
        const firstPart = Array.isArray(msg.content?.parts) ? msg.content.parts[0] : '';
        if (typeof firstPart === 'string' && firstPart.length > 0 && msg.author?.role === 'assistant') {
          if (st.activeContentType === 'thoughts') {
            acc.thinkingParts.push(firstPart);
          } else {
            acc.textParts.push(firstPart);
          }
        }
        if (msg.content?.content_type === 'thoughts' && Array.isArray(msg.content.thoughts)) {
          for (const th of msg.content.thoughts) {
            if (th?.summary) acc.thinkingParts.push(`${th.summary}\n`);
            if (th?.content) acc.thinkingParts.push(th.content);
          }
        }
        acc.metaNotes.push(`${msg.author?.role || 'msg'} · ${st.activeContentType}${acc.model ? ' · ' + acc.model : ''}`);
        return;
      }

      // Status / end_turn updates
      if (p === '/message/status' && typeof v === 'string') {
        if (v === 'finished_successfully') acc.stopReason = 'finished';
        acc.metaNotes.push(`status: ${v}`);
        return;
      }
      if (p === '/message/end_turn' && v === true) {
        acc.stopReason = acc.stopReason || 'end_turn';
        return;
      }

      // Thoughts channel append
      if (typeof v === 'string' && (p.includes('/thoughts/') || st.activeContentType === 'thoughts')) {
        if (v.length > 0) acc.thinkingParts.push(v);
        return;
      }

      // Standard text part append/replace or carry-forward `{"v": "..."}`
      const isTextPath =
        p === '/message/content/parts/0' ||
        p.startsWith('/message/content/parts/') ||
        (p === '' && typeof v === 'string');

      if (isTextPath && typeof v === 'string' && v.length > 0) {
        if (st.activeRecipient && st.activeRecipient !== 'all') {
          // Tool invocation text (e.g. web.run / python)
          acc.toolCalls.push({ key: `cgpt_${st.activeRecipient}`, id: st.activeRecipient, name: st.activeRecipient, argsDelta: v });
        } else {
          acc.textParts.push(v);
        }
      }
    };

    // Legacy snapshot format: {"message": {"content": {"parts": ["cumulative..."]}}}
    if (j.message && j.message.content && Array.isArray(j.message.content.parts) && j.v === undefined) {
      const role = j.message.author?.role;
      const model = j.message.metadata?.model_slug;
      const full = typeof j.message.content.parts[0] === 'string' ? j.message.content.parts[0] : '';
      if (role === 'assistant' && full.length > st.legacyLastText.length && full.startsWith(st.legacyLastText)) {
        const delta = full.slice(st.legacyLastText.length);
        st.legacyLastText = full;
        return {
          kind: 'text',
          badge: 'text',
          signalText: quoteToken(delta),
          textDelta: delta,
          model,
          stopReason: j.message.end_turn ? 'end_turn' : undefined,
          isDeltaFoldable: true,
        };
      }
      return {
        kind: 'meta',
        badge: role || 'state',
        signalText: `${role || 'message'} · ${j.message.status || 'update'}`,
        model,
      };
    }

    const acc = { textParts: [], thinkingParts: [], toolCalls: [], metaNotes: [], model: undefined, stopReason: undefined };
    applyOp(j, acc);

    if (acc.thinkingParts.length > 0) {
      const joined = acc.thinkingParts.join('');
      return {
        kind: 'thinking',
        badge: 'think',
        signalText: quoteToken(joined),
        thinkingDelta: joined,
        model: acc.model,
        stopReason: acc.stopReason,
        isDeltaFoldable: true,
      };
    }
    if (acc.toolCalls.length > 0) {
      const tc = acc.toolCalls[0];
      return {
        kind: 'tool_args',
        badge: 'tool',
        signalText: `${tc.name}: ${quoteToken(tc.argsDelta)}`,
        toolCall: tc,
      };
    }
    if (acc.textParts.length > 0) {
      const joined = acc.textParts.join('');
      return {
        kind: 'text',
        badge: 'text',
        signalText: quoteToken(joined),
        textDelta: joined,
        model: acc.model,
        stopReason: acc.stopReason,
        isDeltaFoldable: true,
      };
    }
    if (acc.metaNotes.length > 0 || acc.stopReason) {
      return {
        kind: 'meta',
        badge: acc.stopReason ? 'done' : 'patch',
        signalText: acc.metaNotes.join(' · ') || acc.stopReason,
        model: acc.model,
        stopReason: acc.stopReason,
      };
    }
    return { kind: 'generic', badge: ev.event || 'delta', signalText: summarizeGenericJson(j) };
  },
};

// ---------------------------------------------------------------------------
// 2) DeepSeek Web (`chat.deepseek.com/api/v0/chat/completion`)
//    Stateful patch protocol supporting APPEND, SET snapshots, BATCH, and carry-forward `{v}`
// ---------------------------------------------------------------------------
const deepseekWebAdapter = {
  id: 'deepseek-web',
  label: 'DeepSeek Web SSE',
  shortLabel: 'DeepSeek',
  autoPath: 'v',

  matches(stream, events) {
    const url = String(stream?.url || '');
    if (url.includes('deepseek.com') && url.includes('/chat/completion')) return true;
    for (const ev of events) {
      const j = ev.json;
      if (!j || typeof j !== 'object') continue;
      if (typeof j.p === 'string' && j.p.startsWith('response/')) return true;
      if (j.v && typeof j.v === 'object' && j.v.response && Array.isArray(j.v.response.fragments)) return true;
    }
    return false;
  },

  createState() {
    return {
      fragments: [], // [{ type: 'THINK'|'RESPONSE'|'SEARCH', content: '' }]
      activePath: 'response/fragments/-1/content',
      activeOp: 'APPEND',
    };
  },

  process(ev, st) {
    if (ev.isComment) {
      return { kind: 'comment', badge: ev.event, signalText: ev.data || 'keep-alive' };
    }
    if (ev.wireEvent === 'close' || ev.event === 'close') {
      return { kind: 'meta', badge: 'close', signalText: 'stream closed', stopReason: 'close' };
    }
    if (ev.wireEvent === 'ready' || ev.wireEvent === 'update_session' || ev.wireEvent === 'title') {
      return { kind: 'meta', badge: ev.wireEvent, signalText: ev.json ? summarizeGenericJson(ev.json) : quoteToken(ev.data) };
    }

    const j = ev.json;
    if (!j || typeof j !== 'object') {
      return { kind: 'generic', badge: ev.event || 'msg', signalText: quoteToken(ev.data) };
    }

    const out = { text: [], thinking: [], notes: [], stopReason: undefined };

    const resolveFragmentIndex = (seg) => {
      if (st.fragments.length === 0) return -1;
      if (seg === '-1') return st.fragments.length - 1;
      const idx = Number.parseInt(seg, 10);
      return Number.isNaN(idx) ? st.fragments.length - 1 : idx;
    };

    const syncFragment = (frag, isReset) => {
      if (!frag || typeof frag !== 'object') return;
      const type = String(frag.type || 'RESPONSE').toUpperCase();
      const content = typeof frag.content === 'string' ? frag.content : '';
      st.fragments.push({ type, content });
      if (content) {
        if (type === 'THINK') out.thinking.push(content);
        else if (type === 'RESPONSE') out.text.push(content);
        else out.notes.push(`${type.toLowerCase()}: ${quoteToken(content)}`);
      } else if (!isReset) {
        out.notes.push(`fragment: ${type.toLowerCase()}`);
      }
    };

    const applyPatch = (node) => {
      const hasExplicitP = typeof node.p === 'string';
      const hasExplicitO = typeof node.o === 'string';
      const p = hasExplicitP ? node.p : st.activePath;
      const o = hasExplicitO ? node.o.toUpperCase() : st.activeOp;
      const v = node.v;

      if (hasExplicitP) st.activePath = p;
      if (hasExplicitO) st.activeOp = o;

      // Batch ops array
      if (o === 'BATCH' && Array.isArray(v)) {
        for (const sub of v) {
          if (sub && typeof sub === 'object') applyPatch(sub);
        }
        return;
      }

      // Initial full response envelope: `{"v": {"response": {"fragments": [...]}}}`
      if (v && typeof v === 'object' && !Array.isArray(v) && v.response && Array.isArray(v.response.fragments)) {
        st.fragments = [];
        for (const f of v.response.fragments) syncFragment(f, false);
        if (v.response.status) out.notes.push(`status: ${v.response.status}`);
        return;
      }

      // Fragments array APPEND or SET snapshot (`p: "response/fragments"`)
      if (p === 'response/fragments' && Array.isArray(v)) {
        if (o === 'SET' || !hasExplicitO) {
          // Handle DeepSeek's upstream SET snapshot without duplicating prior fragments
          const prevLen = st.fragments.length;
          const nextFrags = [];
          v.forEach((f, idx) => {
            const type = String(f?.type || 'RESPONSE').toUpperCase();
            const content = typeof f?.content === 'string' ? f.content : '';
            nextFrags.push({ type, content });
            const oldContent = idx < prevLen ? st.fragments[idx].content : '';
            const delta = content.startsWith(oldContent) ? content.slice(oldContent.length) : content;
            if (delta) {
              if (type === 'THINK') out.thinking.push(delta);
              else if (type === 'RESPONSE') out.text.push(delta);
            } else if (idx >= prevLen) {
              out.notes.push(`switch → ${type.toLowerCase()}`);
            }
          });
          st.fragments = nextFrags;
          st.activePath = 'response/fragments/-1/content';
          st.activeOp = 'APPEND';
        } else {
          for (const f of v) syncFragment(f, false);
          st.activePath = 'response/fragments/-1/content';
          st.activeOp = 'APPEND';
        }
        return;
      }

      // Fragment content update (`response/fragments/-1/content` or carry-forward `{"v": "tok"}`)
      const fragMatch = p.match(/^response\/fragments\/(-?\d+)\/content$/);
      if (fragMatch && typeof v === 'string') {
        const idx = resolveFragmentIndex(fragMatch[1]);
        const activeFrag = idx >= 0 ? st.fragments[idx] : { type: 'RESPONSE', content: '' };
        if (idx < 0) st.fragments.push(activeFrag);

        let delta = v;
        if (o === 'SET') {
          delta = v.startsWith(activeFrag.content) ? v.slice(activeFrag.content.length) : v;
          activeFrag.content = v;
        } else {
          activeFrag.content += v;
        }

        if (delta) {
          if (activeFrag.type === 'THINK') out.thinking.push(delta);
          else if (activeFrag.type === 'RESPONSE') out.text.push(delta);
          else out.notes.push(quoteToken(delta));
        }
        return;
      }

      if (p === 'response/status' && typeof v === 'string') {
        out.notes.push(`status: ${v}`);
        if (v === 'FINISHED') out.stopReason = 'finished';
        return;
      }

      // Bare string carry-forward fallback
      if (!hasExplicitP && typeof v === 'string' && v.length > 0) {
        const activeFrag = st.fragments[st.fragments.length - 1];
        if (activeFrag?.type === 'THINK') {
          activeFrag.content += v;
          out.thinking.push(v);
        } else {
          if (activeFrag) activeFrag.content += v;
          out.text.push(v);
        }
      }
    };

    applyPatch(j);

    if (out.thinking.length > 0) {
      const joined = out.thinking.join('');
      return {
        kind: 'thinking',
        badge: 'think',
        signalText: quoteToken(joined),
        thinkingDelta: joined,
        isDeltaFoldable: true,
      };
    }
    if (out.text.length > 0) {
      const joined = out.text.join('');
      return {
        kind: 'text',
        badge: 'text',
        signalText: quoteToken(joined),
        textDelta: joined,
        isDeltaFoldable: true,
      };
    }
    if (out.notes.length > 0 || out.stopReason) {
      return {
        kind: 'meta',
        badge: out.stopReason ? 'done' : 'patch',
        signalText: out.notes.join(' · ') || out.stopReason,
        stopReason: out.stopReason,
      };
    }
    return { kind: 'generic', badge: ev.event || 'patch', signalText: summarizeGenericJson(j) };
  },
};

// ---------------------------------------------------------------------------
// 3) Grok Web (`grok.com` / `x.com` NDJSON `result.response.token` & `isThinking`)
// ---------------------------------------------------------------------------
const grokWebAdapter = {
  id: 'grok-web',
  label: 'Grok Web NDJSON',
  shortLabel: 'Grok',
  autoPath: 'result.response.token',

  matches(stream, events) {
    const url = String(stream?.url || '');
    if (url.includes('grok.com') || url.includes('/app-chat/conversations') || url.includes('/grok/add_response')) {
      return true;
    }
    for (const ev of events) {
      const r = ev.json?.result;
      if (r && (r.response?.token !== undefined || r.response?.modelResponse || r.token !== undefined && r.isThinking !== undefined)) {
        return true;
      }
    }
    return false;
  },

  createState() {
    return { emittedTokens: false };
  },

  process(ev, st) {
    const j = ev.json;
    if (!j || typeof j !== 'object') {
      return { kind: 'generic', badge: 'msg', signalText: quoteToken(ev.data) };
    }
    const res = j.result || {};
    const inner = res.response || res;

    const token = typeof inner.token === 'string' ? inner.token : typeof res.token === 'string' ? res.token : null;
    const isThinking = Boolean(inner.isThinking ?? res.isThinking);
    const modelResp = inner.modelResponse || res.modelResponse;

    if (token !== null && token.length > 0) {
      st.emittedTokens = true;
      if (isThinking) {
        return {
          kind: 'thinking',
          badge: 'think',
          signalText: quoteToken(token),
          thinkingDelta: token,
          isDeltaFoldable: true,
        };
      }
      return {
        kind: 'text',
        badge: 'text',
        signalText: quoteToken(token),
        textDelta: token,
        isDeltaFoldable: true,
      };
    }

    if (modelResp && typeof modelResp === 'object') {
      const model = modelResp.model || undefined;
      const finalMsg = typeof modelResp.message === 'string' ? modelResp.message : '';
      return {
        kind: 'meta',
        badge: 'done',
        signalText: `modelResponse · ${finalMsg.length} chars${modelResp.responseId ? ' · ' + middleTruncate(modelResp.responseId, 16) : ''}`,
        textDelta: !st.emittedTokens && finalMsg ? finalMsg : undefined,
        model,
        stopReason: 'done',
      };
    }

    if (inner.webSearchResults || inner.toolUsageCardId) {
      return {
        kind: 'tool_call',
        badge: 'search',
        signalText: summarizeGenericJson(inner),
      };
    }

    return { kind: 'meta', badge: 'state', signalText: summarizeGenericJson(inner) };
  },
};

// ---------------------------------------------------------------------------
// 4) Anthropic Messages API & Claude Web (`claude.ai`)
// ---------------------------------------------------------------------------
const anthropicAdapter = {
  id: 'anthropic',
  label: 'Anthropic SSE',
  shortLabel: 'Claude',
  autoPath: 'delta.text',

  matches(stream, events) {
    const url = String(stream?.url || '');
    if (url.includes('anthropic.com') || url.includes('claude.ai')) return true;
    for (const ev of events) {
      const j = ev.json;
      if (!j || typeof j !== 'object') continue;
      if (
        j.type === 'message_start' ||
        j.type === 'content_block_start' ||
        j.type === 'content_block_delta' ||
        j.type === 'message_delta' ||
        j.type === 'message_stop' ||
        (ev.wireEvent === 'completion' && typeof j.completion === 'string')
      ) {
        return true;
      }
    }
    return false;
  },

  createState() {
    return { toolNamesByIndex: new Map() };
  },

  process(ev, st) {
    if (ev.isComment) {
      return { kind: 'comment', badge: ev.event, signalText: ev.data || 'keep-alive' };
    }
    const j = ev.json;
    if (!j || typeof j !== 'object') {
      return { kind: 'generic', badge: ev.event || 'msg', signalText: quoteToken(ev.data) };
    }

    // Legacy Claude Web `event: completion`
    if (typeof j.completion === 'string' && !j.type) {
      return {
        kind: 'text',
        badge: 'text',
        signalText: quoteToken(j.completion),
        textDelta: j.completion,
        model: j.model,
        stopReason: j.stop_reason || undefined,
        isDeltaFoldable: true,
      };
    }

    if (j.type === 'ping') {
      return { kind: 'comment', badge: 'ping', signalText: 'keep-alive ping' };
    }

    if (j.type === 'message_start') {
      const m = j.message || {};
      const inTok = m.usage?.input_tokens;
      return {
        kind: 'meta',
        badge: 'start',
        signalText: [m.model, inTok != null ? `${inTok} in tokens` : null].filter(Boolean).join(' · ') || 'message_start',
        model: m.model,
        usage: m.usage,
      };
    }

    if (j.type === 'content_block_start') {
      const cb = j.content_block || {};
      if (cb.type === 'tool_use' || cb.type === 'server_tool_use') {
        const idx = j.index ?? 0;
        st.toolNamesByIndex.set(idx, cb.name || 'tool_use');
        const argsPreview = cb.input && Object.keys(cb.input).length > 0 ? `(${summarizeArgs(cb.input)})` : '';
        return {
          kind: 'tool_start',
          badge: 'tool',
          signalText: `${cb.name || 'tool_use'}${argsPreview}`,
          toolCall: {
            key: `anthropic_${idx}`,
            id: cb.id || `tool_${idx}`,
            name: cb.name || 'tool_use',
            argsObject: cb.input && Object.keys(cb.input).length > 0 ? cb.input : undefined,
          },
        };
      }
      return {
        kind: 'meta',
        badge: cb.type || 'block',
        signalText: `block #${j.index ?? 0} start (${cb.type || 'unknown'})`,
      };
    }

    if (j.type === 'content_block_delta' && j.delta) {
      const d = j.delta;
      if (d.type === 'text_delta' && typeof d.text === 'string') {
        return {
          kind: 'text',
          badge: 'text',
          signalText: quoteToken(d.text),
          textDelta: d.text,
          isDeltaFoldable: true,
        };
      }
      if (d.type === 'thinking_delta' && typeof d.thinking === 'string') {
        return {
          kind: 'thinking',
          badge: 'think',
          signalText: quoteToken(d.thinking),
          thinkingDelta: d.thinking,
          isDeltaFoldable: true,
        };
      }
      if (d.type === 'input_json_delta' && typeof d.partial_json === 'string') {
        const idx = j.index ?? 0;
        const name = st.toolNamesByIndex.get(idx) || 'tool_use';
        return {
          kind: 'tool_args',
          badge: 'args',
          signalText: `${name}: ${quoteToken(d.partial_json)}`,
          toolCall: {
            key: `anthropic_${idx}`,
            id: `tool_${idx}`,
            name,
            argsDelta: d.partial_json,
          },
        };
      }
      if (d.type === 'citations_delta' && d.citation) {
        return {
          kind: 'meta',
          badge: 'cite',
          signalText: d.citation.document_title || quoteToken(d.citation.cited_text || 'citation'),
        };
      }
      if (d.type === 'signature_delta') {
        return { kind: 'meta', badge: 'sig', signalText: 'thinking signature verified' };
      }
    }

    if (j.type === 'content_block_stop') {
      return { kind: 'meta', badge: 'block', signalText: `block #${j.index ?? 0} stop` };
    }

    if (j.type === 'message_delta') {
      const sr = j.delta?.stop_reason;
      const outTok = j.usage?.output_tokens;
      return {
        kind: 'meta',
        badge: 'done',
        signalText: [sr ? `stop: ${sr}` : null, outTok != null ? `${outTok} out tokens` : null].filter(Boolean).join(' · ') || 'message_delta',
        stopReason: sr,
        usage: j.usage,
      };
    }

    if (j.type === 'message_stop') {
      return { kind: 'meta', badge: 'stop', signalText: 'message_stop' };
    }

    if (j.type === 'error') {
      return { kind: 'error', badge: 'error', signalText: j.error?.message || summarizeGenericJson(j) };
    }

    return { kind: 'generic', badge: j.type || ev.event, signalText: summarizeGenericJson(j) };
  },
};

// ---------------------------------------------------------------------------
// 5) OpenAI Responses API (`response.*`)
// ---------------------------------------------------------------------------
const openaiResponsesAdapter = {
  id: 'openai-responses',
  label: 'OpenAI Responses',
  shortLabel: 'Responses',
  autoPath: 'delta',

  matches(stream, events) {
    for (const ev of events) {
      if (typeof ev.json?.type === 'string' && ev.json.type.startsWith('response.')) return true;
    }
    return false;
  },

  createState() {
    return { fnNames: new Map() };
  },

  process(ev, st) {
    if (ev.isComment) return { kind: 'comment', badge: ev.event, signalText: ev.data };
    const j = ev.json;
    if (!j || typeof j !== 'object') {
      return { kind: 'generic', badge: ev.event, signalText: quoteToken(ev.data) };
    }
    const t = String(j.type || '');

    if (t === 'response.output_text.delta' && typeof j.delta === 'string') {
      return { kind: 'text', badge: 'text', signalText: quoteToken(j.delta), textDelta: j.delta, isDeltaFoldable: true };
    }
    if ((t === 'response.reasoning_summary_text.delta' || t === 'response.reasoning_text.delta' || t === 'response.reasoning.delta') && typeof j.delta === 'string') {
      return { kind: 'thinking', badge: 'think', signalText: quoteToken(j.delta), thinkingDelta: j.delta, isDeltaFoldable: true };
    }
    if (t === 'response.output_item.added' && j.item?.type === 'function_call') {
      const key = j.item.id || j.item.call_id || 'fn_0';
      st.fnNames.set(key, j.item.name || 'function_call');
      return {
        kind: 'tool_start',
        badge: 'tool',
        signalText: `${j.item.name || 'function_call'}(${summarizeArgs(j.item.arguments)})`,
        toolCall: { key, id: j.item.call_id || key, name: j.item.name || 'function_call', argsDelta: j.item.arguments || '' },
      };
    }
    if (t === 'response.function_call_arguments.delta' && typeof j.delta === 'string') {
      const key = j.item_id || j.call_id || 'fn_0';
      const name = st.fnNames.get(key) || 'function_call';
      return {
        kind: 'tool_args',
        badge: 'args',
        signalText: `${name}: ${quoteToken(j.delta)}`,
        toolCall: { key, id: key, name, argsDelta: j.delta },
      };
    }
    if (t === 'response.created' || t === 'response.completed') {
      const r = j.response || {};
      const outTok = r.usage?.output_tokens;
      return {
        kind: 'meta',
        badge: t === 'response.completed' ? 'done' : 'start',
        signalText: [r.model, r.status, outTok != null ? `${outTok} out tokens` : null].filter(Boolean).join(' · ') || t,
        model: r.model,
        usage: r.usage,
        stopReason: t === 'response.completed' ? r.status || 'completed' : undefined,
      };
    }
    if (t === 'response.failed' || t === 'error') {
      return { kind: 'error', badge: 'error', signalText: j.error?.message || j.response?.error?.message || summarizeGenericJson(j) };
    }
    return { kind: 'meta', badge: middleTruncate(t.replace(/^response\./, ''), 14, 0.5), signalText: summarizeGenericJson(j) };
  },
};

// ---------------------------------------------------------------------------
// 6) Vercel AI SDK v5+ UI Message Stream (`x-vercel-ai-ui-message-stream: v1`)
// ---------------------------------------------------------------------------
const vercelUiStreamAdapter = {
  id: 'vercel-ai-v5',
  label: 'Vercel AI v5 SSE',
  shortLabel: 'AI SDK v5',
  autoPath: 'delta',

  matches(stream, events) {
    if (stream?.responseHeaders?.['x-vercel-ai-ui-message-stream']) return true;
    for (const ev of events) {
      const t = ev.json?.type;
      if (
        t === 'text-delta' ||
        t === 'reasoning-delta' ||
        t === 'tool-input-start' ||
        t === 'tool-input-delta' ||
        t === 'tool-input-available' ||
        t === 'start-step'
      ) {
        return true;
      }
    }
    return false;
  },

  createState() {
    return { toolNames: new Map() };
  },

  process(ev, st) {
    if (ev.isComment) return { kind: 'comment', badge: ev.event, signalText: ev.data };
    if (ev.data === '[DONE]') return { kind: 'meta', badge: 'done', signalText: '[DONE]' };
    const j = ev.json;
    if (!j || typeof j !== 'object') return { kind: 'generic', badge: ev.event, signalText: quoteToken(ev.data) };

    if (j.type === 'text-delta' && typeof j.delta === 'string') {
      return { kind: 'text', badge: 'text', signalText: quoteToken(j.delta), textDelta: j.delta, isDeltaFoldable: true };
    }
    if (j.type === 'reasoning-delta' && typeof j.delta === 'string') {
      return { kind: 'thinking', badge: 'think', signalText: quoteToken(j.delta), thinkingDelta: j.delta, isDeltaFoldable: true };
    }
    if (j.type === 'tool-input-start') {
      st.toolNames.set(j.toolCallId, j.toolName || 'tool');
      return {
        kind: 'tool_start',
        badge: 'tool',
        signalText: `${j.toolName || 'tool'}()`,
        toolCall: { key: j.toolCallId || 't0', id: j.toolCallId || 't0', name: j.toolName || 'tool' },
      };
    }
    if (j.type === 'tool-input-delta' && typeof j.inputTextDelta === 'string') {
      const name = st.toolNames.get(j.toolCallId) || 'tool';
      return {
        kind: 'tool_args',
        badge: 'args',
        signalText: `${name}: ${quoteToken(j.inputTextDelta)}`,
        toolCall: { key: j.toolCallId || 't0', id: j.toolCallId || 't0', name, argsDelta: j.inputTextDelta },
      };
    }
    if (j.type === 'tool-input-available') {
      return {
        kind: 'tool_call',
        badge: 'tool',
        signalText: `${j.toolName || 'tool'}(${summarizeArgs(j.input)})`,
        toolCall: { key: j.toolCallId || 't0', id: j.toolCallId || 't0', name: j.toolName || 'tool', argsObject: j.input },
      };
    }
    if (j.type === 'finish' || j.type === 'finish-step') {
      return {
        kind: 'meta',
        badge: 'done',
        signalText: j.finishReason ? `finish: ${j.finishReason}` : j.type,
        stopReason: j.finishReason,
        usage: j.usage,
      };
    }
    if (j.type === 'error') {
      return { kind: 'error', badge: 'error', signalText: j.errorText || summarizeGenericJson(j) };
    }
    return { kind: 'meta', badge: j.type || 'step', signalText: summarizeGenericJson(j) };
  },
};

// ---------------------------------------------------------------------------
// 7) Vercel AI SDK v4 Data Stream (`0:`, `g:`, `9:`, `b:`, `c:`, `d:`, `e:`)
// ---------------------------------------------------------------------------
const vercelDataStreamAdapter = {
  id: 'vercel-ai-v4',
  label: 'Vercel AI v4 Stream',
  shortLabel: 'AI SDK v4',
  autoPath: '0:',

  matches(stream, events) {
    if (stream?.format === 'vercel-ai' || stream?.responseHeaders?.['x-vercel-ai-data-stream']) return true;
    return events.some((ev) => ev.format === 'vercel-ai' && Boolean(ev.vercelPrefix));
  },

  createState() {
    return { toolNames: new Map() };
  },

  process(ev, st) {
    const p = ev.vercelPrefix;
    const j = ev.json;
    if (p === '0' && typeof ev.vercelValue === 'string') {
      return { kind: 'text', badge: 'text', signalText: quoteToken(ev.vercelValue), textDelta: ev.vercelValue, isDeltaFoldable: true };
    }
    if (p === 'g' && typeof ev.vercelValue === 'string') {
      return { kind: 'thinking', badge: 'think', signalText: quoteToken(ev.vercelValue), thinkingDelta: ev.vercelValue, isDeltaFoldable: true };
    }
    if (p === '9' && j) {
      return {
        kind: 'tool_call',
        badge: 'tool',
        signalText: `${j.toolName || 'tool'}(${summarizeArgs(j.args)})`,
        toolCall: { key: j.toolCallId || 'v4_0', id: j.toolCallId || 'v4_0', name: j.toolName || 'tool', argsObject: j.args },
      };
    }
    if (p === 'b' && j) {
      st.toolNames.set(j.toolCallId, j.toolName || 'tool');
      return {
        kind: 'tool_start',
        badge: 'tool',
        signalText: `${j.toolName || 'tool'}()`,
        toolCall: { key: j.toolCallId || 'v4_0', id: j.toolCallId || 'v4_0', name: j.toolName || 'tool' },
      };
    }
    if (p === 'c' && j) {
      const name = st.toolNames.get(j.toolCallId) || 'tool';
      return {
        kind: 'tool_args',
        badge: 'args',
        signalText: `${name}: ${quoteToken(j.argsTextDelta)}`,
        toolCall: { key: j.toolCallId || 'v4_0', id: j.toolCallId || 'v4_0', name, argsDelta: j.argsTextDelta || '' },
      };
    }
    if ((p === 'd' || p === 'e') && j) {
      return {
        kind: 'meta',
        badge: 'done',
        signalText: j.finishReason ? `finish: ${j.finishReason}` : 'finish',
        stopReason: j.finishReason,
        usage: j.usage,
      };
    }
    if (p === '3') {
      return { kind: 'error', badge: 'error', signalText: quoteToken(ev.data) };
    }
    return { kind: 'generic', badge: ev.event, signalText: j ? summarizeGenericJson(j) : quoteToken(ev.data) };
  },
};

// ---------------------------------------------------------------------------
// 8) OpenAI Chat Completions (OpenAI, DeepSeek API, Qwen/DashScope, OpenRouter, vLLM, Groq)
// ---------------------------------------------------------------------------
const openaiChatAdapter = {
  id: 'openai-chat',
  label: 'OpenAI Chat SSE',
  shortLabel: 'OpenAI',
  autoPath: 'choices.0.delta.content',

  matches(stream, events) {
    for (const ev of events) {
      if (Array.isArray(ev.json?.choices) && ev.json.choices.length > 0) return true;
    }
    return false;
  },

  createState() {
    return { toolNames: new Map() };
  },

  process(ev, st) {
    if (ev.isComment) return { kind: 'comment', badge: ev.event, signalText: ev.data || 'keep-alive' };
    if (ev.data === '[DONE]') return { kind: 'meta', badge: 'done', signalText: '[DONE]' };

    const j = ev.json;
    if (!j || typeof j !== 'object') return { kind: 'generic', badge: ev.event, signalText: quoteToken(ev.data) };

    const choice = Array.isArray(j.choices) ? j.choices[0] : null;
    const delta = choice?.delta || choice?.message;
    const model = j.model || undefined;
    const usage = j.usage || undefined;
    const stopReason = choice?.finish_reason || undefined;

    if (delta && typeof delta === 'object') {
      const reasoning = delta.reasoning_content ?? delta.reasoning;
      if (typeof reasoning === 'string' && reasoning.length > 0) {
        return {
          kind: 'thinking',
          badge: 'think',
          signalText: quoteToken(reasoning),
          thinkingDelta: reasoning,
          model,
          usage,
          stopReason,
          isDeltaFoldable: true,
        };
      }
      if (typeof delta.content === 'string' && delta.content.length > 0) {
        return {
          kind: 'text',
          badge: 'text',
          signalText: quoteToken(delta.content),
          textDelta: delta.content,
          model,
          usage,
          stopReason,
          isDeltaFoldable: true,
        };
      }
      if (Array.isArray(delta.tool_calls) && delta.tool_calls.length > 0) {
        const tc = delta.tool_calls[0];
        const key = `oai_${tc.index ?? tc.id ?? 0}`;
        if (tc.function?.name) st.toolNames.set(key, tc.function.name);
        const name = tc.function?.name || st.toolNames.get(key) || 'tool_call';
        const args = tc.function?.arguments || '';
        return {
          kind: tc.function?.name ? 'tool_start' : 'tool_args',
          badge: tc.function?.name ? 'tool' : 'args',
          signalText: args ? `${name}: ${quoteToken(args)}` : `${name}()`,
          toolCall: { key, id: tc.id || key, name, argsDelta: args },
          model,
          usage,
          stopReason,
        };
      }
    }

    if (stopReason || usage) {
      const tok = usage?.total_tokens ?? usage?.completion_tokens;
      return {
        kind: 'meta',
        badge: 'done',
        signalText: [stopReason ? `stop: ${stopReason}` : null, tok != null ? `${tok} tokens` : null].filter(Boolean).join(' · ') || 'usage',
        model,
        usage,
        stopReason,
      };
    }

    if (delta?.role) {
      return {
        kind: 'meta',
        badge: 'start',
        signalText: [model, `role: ${delta.role}`].filter(Boolean).join(' · '),
        model,
      };
    }

    return { kind: 'meta', badge: 'chunk', signalText: summarizeGenericJson(j), model, usage };
  },
};

// ---------------------------------------------------------------------------
// 9) Google Gemini API (`generativelanguage.googleapis.com` / Vertex AI `alt=sse`)
// ---------------------------------------------------------------------------
const geminiAdapter = {
  id: 'gemini',
  label: 'Gemini SSE',
  shortLabel: 'Gemini',
  autoPath: 'candidates.0.content.parts.0.text',

  matches(stream, events) {
    for (const ev of events) {
      if (Array.isArray(ev.json?.candidates) && ev.json.candidates.length > 0) return true;
    }
    return false;
  },

  createState() {
    return { toolCount: 0 };
  },

  process(ev, st) {
    if (ev.isComment) return { kind: 'comment', badge: ev.event, signalText: ev.data };
    const j = ev.json;
    if (!j || typeof j !== 'object') return { kind: 'generic', badge: ev.event, signalText: quoteToken(ev.data) };

    const cand = j.candidates?.[0];
    const parts = cand?.content?.parts || [];
    const model = j.modelVersion || undefined;
    const usage = j.usageMetadata || undefined;
    const stopReason = cand?.finishReason || undefined;

    for (const part of parts) {
      if (part.functionCall) {
        st.toolCount += 1;
        const fc = part.functionCall;
        return {
          kind: 'tool_call',
          badge: 'tool',
          signalText: `${fc.name}(${summarizeArgs(fc.args)})`,
          toolCall: { key: `gem_${st.toolCount}`, id: fc.id || `gem_${st.toolCount}`, name: fc.name, argsObject: fc.args },
          model,
          usage,
          stopReason,
        };
      }
      if (typeof part.text === 'string' && part.text.length > 0) {
        if (part.thought) {
          return {
            kind: 'thinking',
            badge: 'think',
            signalText: quoteToken(part.text),
            thinkingDelta: part.text,
            model,
            usage,
            stopReason,
            isDeltaFoldable: true,
          };
        }
        return {
          kind: 'text',
          badge: 'text',
          signalText: quoteToken(part.text),
          textDelta: part.text,
          model,
          usage,
          stopReason,
          isDeltaFoldable: true,
        };
      }
    }

    return {
      kind: 'meta',
      badge: stopReason ? 'done' : 'chunk',
      signalText: [stopReason ? `stop: ${stopReason}` : null, model].filter(Boolean).join(' · ') || summarizeGenericJson(j),
      model,
      usage,
      stopReason,
    };
  },
};

// ---------------------------------------------------------------------------
// 10) Ollama (`/api/chat` & `/api/generate` NDJSON with thinking & tool_calls)
// ---------------------------------------------------------------------------
const ollamaAdapter = {
  id: 'ollama',
  label: 'Ollama NDJSON',
  shortLabel: 'Ollama',
  autoPath: 'message.content',

  matches(stream, events) {
    const url = String(stream?.url || '');
    if (url.includes(':11434/api/')) return true;
    for (const ev of events) {
      const j = ev.json;
      if (
        j &&
        typeof j.done === 'boolean' &&
        (typeof j.response === 'string' || (j.message && typeof j.message === 'object'))
      ) {
        return true;
      }
    }
    return false;
  },

  createState() {
    return { toolCount: 0 };
  },

  process(ev, st) {
    const j = ev.json;
    if (!j || typeof j !== 'object') return { kind: 'generic', badge: 'msg', signalText: quoteToken(ev.data) };

    const model = j.model || undefined;
    const usage =
      j.eval_count || j.prompt_eval_count
        ? { prompt_tokens: j.prompt_eval_count, completion_tokens: j.eval_count }
        : undefined;

    if (typeof j.message?.thinking === 'string' && j.message.thinking.length > 0) {
      return {
        kind: 'thinking',
        badge: 'think',
        signalText: quoteToken(j.message.thinking),
        thinkingDelta: j.message.thinking,
        model,
        usage,
        isDeltaFoldable: true,
      };
    }

    if (Array.isArray(j.message?.tool_calls) && j.message.tool_calls.length > 0) {
      const tc = j.message.tool_calls[0];
      const fn = tc.function || {};
      st.toolCount += 1;
      return {
        kind: 'tool_call',
        badge: 'tool',
        signalText: `${fn.name || 'tool'}(${summarizeArgs(fn.arguments)})`,
        toolCall: {
          key: `ollama_${st.toolCount}`,
          id: `ollama_${st.toolCount}`,
          name: fn.name || 'tool',
          argsObject: typeof fn.arguments === 'object' ? fn.arguments : undefined,
          argsDelta: typeof fn.arguments === 'string' ? fn.arguments : undefined,
        },
        model,
      };
    }

    const text = typeof j.response === 'string' ? j.response : typeof j.message?.content === 'string' ? j.message.content : '';
    if (text.length > 0) {
      return {
        kind: 'text',
        badge: 'text',
        signalText: quoteToken(text),
        textDelta: text,
        model,
        usage,
        stopReason: j.done ? j.done_reason || 'stop' : undefined,
        isDeltaFoldable: true,
      };
    }

    if (j.done) {
      return {
        kind: 'meta',
        badge: 'done',
        signalText: [j.done_reason ? `done: ${j.done_reason}` : 'done', j.eval_count ? `${j.eval_count} tok` : null].filter(Boolean).join(' · '),
        model,
        usage,
        stopReason: j.done_reason || 'stop',
      };
    }

    return { kind: 'meta', badge: 'chunk', signalText: summarizeGenericJson(j), model };
  },
};

// ---------------------------------------------------------------------------
// 11) AG-UI Protocol (2025/2026 Agent-User Interaction SSE Standard)
//     Events: RUN_STARTED, TEXT_MESSAGE_CONTENT, THINKING_TEXT_MESSAGE_CONTENT,
//             TOOL_CALL_START, TOOL_CALL_ARGS, STATE_DELTA (RFC 6902), RUN_FINISHED
// ---------------------------------------------------------------------------
const agUiAdapter = {
  id: 'ag-ui',
  label: 'AG-UI SSE',
  shortLabel: 'AG-UI',
  autoPath: 'delta',

  matches(stream, events) {
    for (const ev of events) {
      const t = ev.json?.type;
      if (
        t === 'TEXT_MESSAGE_START' ||
        t === 'TEXT_MESSAGE_CONTENT' ||
        t === 'THINKING_TEXT_MESSAGE_CONTENT' ||
        t === 'TOOL_CALL_START' ||
        t === 'TOOL_CALL_ARGS' ||
        t === 'STATE_DELTA' ||
        t === 'RUN_STARTED' ||
        t === 'RUN_FINISHED'
      ) {
        return true;
      }
    }
    return false;
  },

  createState() {
    return { toolNames: new Map() };
  },

  process(ev, st) {
    if (ev.isComment) return { kind: 'comment', badge: ev.event, signalText: ev.data };
    const j = ev.json;
    if (!j || typeof j !== 'object') return { kind: 'generic', badge: ev.event, signalText: quoteToken(ev.data) };
    const t = String(j.type || '');

    if (t === 'TEXT_MESSAGE_CONTENT' && typeof j.delta === 'string') {
      return { kind: 'text', badge: 'text', signalText: quoteToken(j.delta), textDelta: j.delta, isDeltaFoldable: true };
    }
    if (t === 'THINKING_TEXT_MESSAGE_CONTENT' && typeof j.delta === 'string') {
      return { kind: 'thinking', badge: 'think', signalText: quoteToken(j.delta), thinkingDelta: j.delta, isDeltaFoldable: true };
    }
    if (t === 'TOOL_CALL_START') {
      const id = j.toolCallId || 'agui_0';
      const name = j.toolCallName || 'tool';
      st.toolNames.set(id, name);
      return { kind: 'tool_start', badge: 'tool', signalText: `${name}()`, toolCall: { key: id, id, name } };
    }
    if (t === 'TOOL_CALL_ARGS' && typeof j.delta === 'string') {
      const id = j.toolCallId || 'agui_0';
      const name = st.toolNames.get(id) || 'tool';
      return { kind: 'tool_args', badge: 'args', signalText: `${name}: ${quoteToken(j.delta)}`, toolCall: { key: id, id, name, argsDelta: j.delta } };
    }
    if (t === 'STATE_DELTA' && Array.isArray(j.delta)) {
      const paths = j.delta.slice(0, 2).map((op) => `${op.op} ${op.path}`).join(', ');
      return { kind: 'meta', badge: 'state', signalText: `${j.delta.length} ops · ${paths}` };
    }
    if (t === 'RUN_STARTED' || t === 'RUN_FINISHED') {
      return {
        kind: 'meta',
        badge: t === 'RUN_FINISHED' ? 'done' : 'start',
        signalText: j.runId ? `${t.toLowerCase()} · ${middleTruncate(j.runId, 16)}` : t.toLowerCase(),
        stopReason: t === 'RUN_FINISHED' ? 'finished' : undefined,
      };
    }
    if (t === 'RUN_ERROR') {
      return { kind: 'error', badge: 'error', signalText: j.message || summarizeGenericJson(j) };
    }
    return { kind: 'meta', badge: middleTruncate(t.toLowerCase(), 14, 0.5), signalText: summarizeGenericJson(j) };
  },
};

// ---------------------------------------------------------------------------
// 12) A2A (Agent2Agent Protocol 2025/2026 SSE over JSON-RPC 2.0)
//     Handles TaskStatusUpdateEvent & TaskArtifactUpdateEvent
// ---------------------------------------------------------------------------
const a2aAdapter = {
  id: 'a2a',
  label: 'A2A SSE',
  shortLabel: 'A2A',
  autoPath: 'result.artifact.parts.0.text',

  matches(stream, events) {
    for (const ev of events) {
      const r = ev.json?.result;
      if (
        ev.json?.jsonrpc === '2.0' &&
        r &&
        typeof r === 'object' &&
        (r.kind === 'status-update' || r.kind === 'artifact-update' || r.artifact || (r.taskId && r.status))
      ) {
        return true;
      }
    }
    return false;
  },

  createState() {
    return {};
  },

  process(ev) {
    if (ev.isComment) return { kind: 'comment', badge: ev.event, signalText: ev.data };
    const j = ev.json;
    if (!j || typeof j !== 'object') return { kind: 'generic', badge: ev.event, signalText: quoteToken(ev.data) };
    if (j.error) {
      return { kind: 'error', badge: `a2a ${j.error.code ?? 'err'}`, signalText: j.error.message || summarizeGenericJson(j.error) };
    }
    const r = j.result || {};
    if (r.artifact) {
      const parts = Array.isArray(r.artifact.parts) ? r.artifact.parts : [];
      const text = parts.filter((p) => typeof p?.text === 'string').map((p) => p.text).join('');
      if (text) {
        return {
          kind: 'text',
          badge: r.artifact.name ? middleTruncate(r.artifact.name, 12) : 'artifact',
          signalText: quoteToken(text),
          textDelta: text,
          isDeltaFoldable: true,
        };
      }
      return { kind: 'meta', badge: 'artifact', signalText: summarizeGenericJson(r.artifact) };
    }
    if (r.status) {
      const stName = typeof r.status === 'string' ? r.status : r.status.state || 'status';
      const msgText = r.status.message?.parts?.find((p) => typeof p?.text === 'string')?.text;
      const isTerminal = /completed|failed|canceled|rejected/i.test(stName);
      return {
        kind: /failed/i.test(stName) ? 'error' : 'meta',
        badge: isTerminal ? 'done' : 'status',
        signalText: [stName, msgText ? quoteToken(msgText) : null].filter(Boolean).join(' · '),
        stopReason: isTerminal ? stName : undefined,
      };
    }
    return { kind: 'meta', badge: 'a2a', signalText: summarizeGenericJson(r) };
  },
};

// ---------------------------------------------------------------------------
// 13) MCP Streamable HTTP SSE (`jsonrpc: "2.0"`)
// ---------------------------------------------------------------------------
const mcpAdapter = {
  id: 'mcp-rpc',
  label: 'MCP JSON-RPC SSE',
  shortLabel: 'MCP RPC',
  autoPath: 'result.content.0.text',

  matches(stream, events) {
    for (const ev of events) {
      if (ev.json?.jsonrpc === '2.0') return true;
    }
    return false;
  },

  createState() {
    return {};
  },

  process(ev) {
    if (ev.isComment) return { kind: 'comment', badge: ev.event, signalText: ev.data };
    const j = ev.json;
    if (!j || typeof j !== 'object') return { kind: 'generic', badge: ev.event, signalText: quoteToken(ev.data) };

    if (j.error) {
      return {
        kind: 'error',
        badge: `rpc ${j.error.code ?? 'err'}`,
        signalText: j.error.message || summarizeGenericJson(j.error),
      };
    }
    if (j.method) {
      const p = j.params || {};
      const detail =
        j.method === 'notifications/progress' && p.progress != null
          ? `${p.progress}${p.total ? '/' + p.total : ''}`
          : summarizeGenericJson(p, 72);
      return {
        kind: 'meta',
        badge: 'notify',
        signalText: `${j.method}${detail ? ' · ' + detail : ''}`,
      };
    }
    if (j.result !== undefined) {
      const textItems = Array.isArray(j.result?.content)
        ? j.result.content.filter((c) => c?.type === 'text' && typeof c.text === 'string').map((c) => c.text).join('\n')
        : '';
      return {
        kind: 'tool_call',
        badge: `rpc #${j.id ?? ''}`.trim(),
        signalText: textItems ? quoteToken(textItems) : summarizeGenericJson(j.result),
        textDelta: textItems || undefined,
      };
    }
    return { kind: 'generic', badge: 'rpc', signalText: summarizeGenericJson(j) };
  },
};

// ---------------------------------------------------------------------------
// 12) Generic SSE / NDJSON / EventSource Fallback
// ---------------------------------------------------------------------------
const genericAdapter = {
  id: 'generic',
  label: 'SSE',
  shortLabel: 'SSE',
  autoPath: '',

  matches() {
    return true;
  },

  createState() {
    return {};
  },

  process(ev) {
    if (ev.isComment) {
      return { kind: 'comment', badge: ev.event, signalText: ev.data || 'keep-alive' };
    }
    const j = ev.json;
    if (j && typeof j === 'object') {
      const badge = ev.event && ev.event !== 'message' ? middleTruncate(ev.event, 18, 0.5) : 'msg';
      // Check simple top-level text/delta fields for automatic assembly
      const directText =
        typeof j.delta === 'string' ? j.delta : typeof j.token === 'string' ? j.token : null;
      if (directText && directText.length > 0) {
        return {
          kind: 'text',
          badge,
          signalText: quoteToken(directText),
          textDelta: directText,
          isDeltaFoldable: true,
        };
      }
      return {
        kind: String(ev.event || '').toLowerCase().includes('error') ? 'error' : 'generic',
        badge,
        signalText: summarizeGenericJson(j),
      };
    }
    return {
      kind: String(ev.event || '').toLowerCase().includes('error') ? 'error' : 'generic',
      badge: ev.event && ev.event !== 'message' ? middleTruncate(ev.event, 18, 0.5) : 'msg',
      signalText: quoteToken(ev.data || ''),
    };
  },
};

export const PROTOCOL_ADAPTERS = [
  chatgptWebAdapter,
  deepseekWebAdapter,
  grokWebAdapter,
  anthropicAdapter,
  openaiResponsesAdapter,
  vercelUiStreamAdapter,
  vercelDataStreamAdapter,
  openaiChatAdapter,
  geminiAdapter,
  ollamaAdapter,
  agUiAdapter,
  a2aAdapter,
  mcpAdapter,
  genericAdapter,
];

/**
 * Select the best matching protocol adapter for a stream based on URL, headers, and events.
 */
export function detectProtocolAdapter(stream) {
  const events = Array.isArray(stream?.events) ? stream.events : [];
  for (const adapter of PROTOCOL_ADAPTERS) {
    if (adapter.id === 'generic') continue;
    if (adapter.matches(stream, events)) return adapter;
  }
  return genericAdapter;
}

/**
 * Run the detected adapter's state machine across all events of a stream once,
 * returning both the adapter and a normalized signal per event (indexed by event index).
 */
export function analyzeStreamEvents(stream) {
  const adapter = detectProtocolAdapter(stream);
  const st = adapter.createState();
  const events = Array.isArray(stream?.events) ? stream.events : [];
  const signals = events.map((ev) => adapter.process(ev, st));
  return { adapter, signals };
}
