# Store Listing Reference (v2.0.0)

Full 4-locale Yellow-Argon-audited submission copy, permission justifications, and reviewer instructions live in [store/release-v2.0.0.md](../store/release-v2.0.0.md).

## Store Card Fields (CWS EO & Policy Verified)

- **Title (EN, 44/75)**: `SSE Inspector: fetch() & LLM Stream DevTools`
- **Short Name (11/12)**: `SSE Inspect`
- **Summary (EN, 125/132)**: `Inspect Server-Sent Events, fetch() streams, and NDJSON in DevTools. Reassemble LLM tokens, browse JSON trees, and copy cURL.`
- **Title (ZH-CN, 34/75)**: `SSE Inspector - fetch() 流式与大模型调试面板`
- **Summary (ZH-CN, 76/132)**: `在开发者工具本地调试服务器推送事件、fetch() 流式响应与 NDJSON。自动拼接大模型思考与正文、展开嵌套 JSON 树并复制 cURL，零上传。`

## Submission Facts

- Category: Developer Tools
- Single purpose: locally capture, parse, reassemble, and inspect Server-Sent Events (SSE), `fetch()` streams, and NDJSON responses inside a Chrome DevTools panel.
- Permissions: `scripting` injects on-demand local observer scripts into the active DevTools tab only, `storage` saves UI preferences in `chrome.storage.local` and active panel tab IDs in `chrome.storage.session` for reload recovery, and `<all_urls>` covers arbitrary localhost/staging/production tabs because a `devtools_page`-only extension cannot use `activeTab` across panel open and page reloads.
- Data collection: none. Remote code: none. License: MIT.
- Homepage: `https://evilirving.github.io/sse-viewer/`
- Privacy policy: `https://evilirving.github.io/sse-viewer/privacy.html` *(confirm HTTP 200 after publishing `docs/` to GitHub Pages before submitting)*
- Support: `https://github.com/EvilIrving/sse-viewer/issues`
