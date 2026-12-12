# GROWTH.md — SSE Inspector

## Product Facts

- **Name**: SSE Inspector
- **Store Listing Title (EN)**: `SSE Inspector: fetch() & LLM Stream DevTools`
- **Chrome Web Store ID**: `okikpfighlcneojgdjidjnmfoaijnkio`
- **Chrome Web Store URL**: `https://chromewebstore.google.com/detail/sse-inspector/okikpfighlcneojgdjidjnmfoaijnkio`
- **Homepage (GitHub Pages)**: `https://evilirving.github.io/sse-viewer/`
- **Repository**: `https://github.com/EvilIrving/sse-viewer`
- **Author**: `@EvilIrving` (`https://github.com/EvilIrving`)
- **License**: MIT (free, open source, zero telemetry)
- **Current Version**: `2.0.0` (Manifest V3, Chrome & Edge)
- **Languages**: English (`en`), Simplified Chinese (`zh_CN`), Japanese (`ja`), French (`fr`)

## Target Users & Search Intent

- **Primary users**: Frontend, full-stack, and AI application developers debugging streaming HTTP responses inside Chrome or Edge DevTools (56% English-speaking, 28% Chinese-speaking among organic developer installs).
- **Primary pain point**: Chrome's built-in DevTools Network -> EventStream tab only decodes native `GET` `EventSource` streams and fails or stays blank on modern `POST` `fetch()` `ReadableStream` AI endpoints, NDJSON streams, custom named SSE events, and split JSON deltas.
- **High-intent discovery queries (CWS, Google, GitHub, AI assistants)**:
  - `chrome devtools sse viewer` / `chrome extension debug fetch sse`
  - `inspect post sse chrome devtools` / `chrome network eventstream tab empty fetch`
  - `debug llm streaming responses chrome` / `openai claude deepseek sse inspector`
  - `ndjson stream debugger devtools` / `vercel ai sdk stream debugger`
  - `Chrome 调试 SSE 插件` / `fetch 流式输出 调试` / `大模型流式 SSE 解析`

## Core Differentiators (Verified in Code)

1. Captures native `EventSource` (including custom named events), `fetch()` `ReadableStream` (`getReader`, `pipeThrough`, `pipeTo`, `for await`) without breaking `res.bodyUsed` or REST `.json()`, and streaming XHR.
2. Re-attaches automatically across page reloads via MV3 `chrome.storage.session` tracking.
3. Built-in protocol adapters for ChatGPT Web (`delta_encoding v1`), DeepSeek Web (`response/fragments`), Grok Web NDJSON, Claude Web / Anthropic Messages, OpenAI Chat & Responses API, Gemini SSE, Ollama NDJSON, Vercel AI SDK v4/v5, AG-UI, A2A, and MCP Streamable HTTP, plus custom JSONPath delta pinning.
4. Readability-first three-pane workspace: signal-first timeline (boilerplate stripping, compact delta folding, hide pings, stall highlights, search match highlighting), path-aware middle truncation, formatted Markdown or plain stream output, reasoning and tool-call cards, interactive JSON tree with automatic nested JSON string parsing, real HTTP headers/payloads, and `.sse` / `.ndjson` / `.json` / `cURL` export.
5. Local-only privacy: zero telemetry, zero remote code, zero data transmitted outside the browser.

## Honest Competitor Framing

- **Chrome DevTools built-in EventStream tab**: Built into Chrome with zero setup and great for simple `GET` `EventSource` feeds, but misses `fetch()` `POST` streams, NDJSON, delta reassembly, nested JSON string parsing, and thinking/tool separation.
- **Network proxies (Charles, Proxyman, mitmproxy)**: Capture system-wide traffic outside the browser and handle non-browser clients well, but require TLS certificate setup and lack browser-tab LLM delta reassembly.

## Recommended GitHub Metadata

- **Repo description (119 chars)**: `Chrome & Edge DevTools panel for debugging SSE, fetch() streams, NDJSON, and LLM responses locally. Free, MIT licensed.`
- **Topics**: `chrome-extension`, `devtools`, `server-sent-events`, `sse`, `ndjson`, `fetch-stream`, `llm`, `ai-debugging`, `openai`, `anthropic`, `deepseek`, `mcp`, `manifest-v3`
