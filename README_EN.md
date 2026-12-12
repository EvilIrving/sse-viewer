# SSE Inspector

A free, open-source Chrome and Edge DevTools extension for debugging Server-Sent Events (SSE), `POST fetch()` streams, NDJSON feeds, and streaming LLM responses locally. All captured traffic stays inside browser memory with zero telemetry.

[Chrome Web Store](https://chromewebstore.google.com/detail/sse-inspector/okikpfighlcneojgdjidjnmfoaijnkio) · [Website](https://evilirving.github.io/sse-viewer/) · [Install](https://evilirving.github.io/sse-viewer/install.html) · [Privacy](https://evilirving.github.io/sse-viewer/privacy.html) · [Issues](https://github.com/EvilIrving/sse-viewer/issues) · [中文](README.md)

![SSE Inspector v2.0 Chrome DevTools panel preview](docs/preview-v2.png)

## SSE Inspector vs. Chrome DevTools EventStream Tab

Chrome's built-in Network -> EventStream tab works well for basic `GET EventSource` connections, while SSE Inspector handles modern `POST fetch()` streams and AI delta protocols:

| Capability | Chrome Network EventStream | SSE Inspector v2.0 |
| --- | --- | --- |
| `GET EventSource` + custom named events | Basic message list | Full capture incl. custom named events |
| `POST fetch()` `ReadableStream` (`pipeThrough` / `for await`) | Often blank or unparsed | Lazy pull capture without locking `bodyUsed` |
| NDJSON & Vercel AI Data Streams | Raw response text only | Per-line framing and live decoding |
| LLM output, reasoning & tool-call reassembly | Manual per-frame reading | 13 built-in adapters + 1-click JSONPath pin |
| Nested JSON strings (tool arguments) | Escaped raw string | Auto-parsed, auto-expanded JSON tree |
| TTFT, stall timing (Δt), cURL & replay export | Not included | TTFT, rate, stall badges, cURL, `.sse` / `.ndjson` / `.json` |

## Supported Transports & Protocols

- **Browser transports**: Native `EventSource` (including custom named events), `fetch()` `ReadableStream` (`getReader`, `pipeThrough`, `pipeTo`, `for await`), streaming `XMLHttpRequest`, and HTTP 4xx/5xx SSE error responses. Re-attaches automatically after page reloads.
- **Built-in protocol adapters**: OpenAI Chat & Responses API, Anthropic / Claude (Web & API), ChatGPT Web (`delta_encoding v1` JSON Patch), DeepSeek Web (`response/fragments` `THINK` / `RESPONSE`), Grok Web NDJSON, Google Gemini SSE, Ollama `/api/chat` and `/api/generate` NDJSON, Vercel AI SDK v4/v5, AG-UI, A2A, and MCP Streamable HTTP, plus custom JSON dot-path extraction.
- **Readability-first DevTools workspace**: Resizable three-pane layout (`[` toggles sidebar), path-aware middle truncation for long URLs, signal-first timeline (strips repetitive JSON envelopes, folds consecutive token deltas, hides keep-alive pings, highlights regex search matches inline), formatted Markdown or plain output, real HTTP request/response headers and payloads, Copy as cURL, automatic DevTools Dark/Light theming, and English, Simplified Chinese, Japanese, and French locales.

## Install

- Install from the [Chrome Web Store](https://chromewebstore.google.com/detail/sse-inspector/okikpfighlcneojgdjidjnmfoaijnkio).
- Or download the Chrome or Edge archive from [GitHub Releases](https://github.com/EvilIrving/sse-viewer/releases) and load it unpacked via the [install guide](https://evilirving.github.io/sse-viewer/install.html).
- Open DevTools on any page and switch to the **SSE Inspector** panel.

## Permissions & Privacy

- `scripting`: Injects the local stream observer only into the tab where you open the SSE Inspector DevTools panel (and re-attaches when that tab reloads).
- `storage`: Stores local UI preferences (interface language, Preserve Log toggle, split pane widths) in `chrome.storage.local`.
- `<all_urls>`: Allows inspecting streaming endpoints on any localhost port, staging host, or web app you open in DevTools.
- Zero telemetry, zero remote code, and zero external transmission. Read the [privacy policy](https://evilirving.github.io/sse-viewer/privacy.html).

## Build & Verify from Source

```bash
npm test
npm run release
```

## Open Source

Released under the [MIT License](LICENSE). Maintained by [@EvilIrving](https://github.com/EvilIrving). See more open-source tools on [GitHub](https://github.com/EvilIrving?tab=repositories).
