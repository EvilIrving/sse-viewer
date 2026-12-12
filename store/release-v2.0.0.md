# Chrome Web Store Submission & EO Package (v2.0.0 — Yellow Argon & Purple Potassium Audited)

## 1. Manifest & Store Card Metadata (EO & Anti-Spam Verified)

| Locale | `extName` (<=75, no repeated words) | Chars | `extShortName` (<=12) | `extDescription` (<=132; first sentence fits store card preview) | Chars |
| --- | --- | ---: | --- | --- | ---: |
| `en` | `SSE Inspector: fetch() & LLM Stream DevTools` | 44 | `SSE Inspect` | `Inspect Server-Sent Events, fetch() streams, and NDJSON in DevTools. Reassemble LLM tokens, browse JSON trees, and copy cURL.` | 125 |
| `zh_CN` | `SSE Inspector - fetch() 流式与大模型调试面板` | 34 | `SSE Inspect` | `在开发者工具本地调试服务器推送事件、fetch() 流式响应与 NDJSON。自动拼接大模型思考与正文、展开嵌套 JSON 树并复制 cURL，零上传。` | 76 |
| `ja` | `SSE Inspector - fetch()・LLM ストリーム解析 DevTools` | 44 | `SSE Inspect` | `DevTools でサーバー送信イベント、fetch() ストリーム、NDJSON をローカル解析。LLM 応答の自動結合、思考・ツール表示、JSON ツリー、cURL 出力に対応。` | 91 |
| `fr` | `SSE Inspector : DevTools flux fetch() et LLM` | 44 | `SSE Inspect` | `Déboguez Server-Sent Events, fetch() et NDJSON dans DevTools. Réassemblez les réponses LLM, arbres JSON et copiez en cURL.` | 122 |

Compliance checks:
- Zero repeated words in `extName` (no `SSE` repetition).
- Zero `Keywords:` or `Tags:` comma lists anywhere in any locale description.
- Maximum 3 generic open developer wire formats mentioned (`OpenAI-compatible`, `Anthropic Messages`, `MCP JSON-RPC`); zero consumer site brand lists.
- Zero bare URLs inside description body text (website, repo, and support live strictly in Homepage URL / Support URL fields).
- Core technical terms kept within 2-4 occurrences per locale description.

---

## 2. Detailed Store Descriptions (Paste per Language Tab in CWS Dashboard)

### English (`en` — Primary)

Built for engineers debugging live HTTP streams that Chrome's native Network EventStream tab leaves blank or hard to read. While the built-in tab handles basic GET EventSource feeds, modern web and AI backends rely on POST fetch() ReadableStream responses, NDJSON lines, and chunked delta payloads.

SSE Inspector adds a dedicated three-pane DevTools panel that captures native EventSource (including custom named events), fetch() readers (getReader, pipeThrough, pipeTo, async iteration), and streaming XMLHttpRequest across localhost, staging, and production pages. When you reload an inspected tab, the observer re-attaches automatically.

What you can inspect:
- Three-pane workspace: scan concurrent connections with middle-truncated URL paths (keeping endpoint names visible), read a signal-first timeline that strips repetitive envelope wrappers, and switch between Stream, Data, Headers, and Raw tabs.
- High-signal event timeline: toggle Signal vs. Raw previews, fold consecutive token bursts with Compact Deltas, hide keep-alive pings, highlight regex search matches inline, and spot pauses with inter-event timing (Δt).
- Live AI output reassembly: merges streamed Markdown or plain text, reasoning blocks, and structured tool calls across standard chat-completion, patch-delta, OpenAI-compatible, Anthropic Messages, and MCP JSON-RPC wire formats. Click any node in the data tree to pin a custom dot-path for proprietary schemas.
- Latency metrics: tracks TTFT (time to first token), total duration, event rate, payload size, model name, and token counts.
- Interactive data tree: syntax-colored JSON tree that decodes escaped nested strings (such as tool arguments), with Expand/Collapse controls and direct path or value copy.
- Full HTTP context and export: view status codes (including 4xx/5xx error bodies), request and response headers, request bodies, Copy as cURL, and export captures as .sse, .ndjson, or .json files.
- Native DevTools fit: follows Dark and Light themes automatically, supports keyboard shortcuts (arrow navigation, [ sidebar toggle, Cmd/Ctrl+K filter), includes offline sample captures, and supports English, Simplified Chinese, Japanese, and French.

Privacy and local execution:
SSE Inspector is free and open source under the MIT License. All parsing runs locally inside browser memory with zero telemetry, zero analytics, and zero external requests. Observer scripts inject only into the specific tab where you explicitly open this panel.

### Simplified Chinese (`zh_CN`)

Chrome 自带 Network 的 EventStream 标签页主要面向简单的 GET EventSource 请求。遇到现代 Web 和 AI 应用常用的 POST fetch() ReadableStream、NDJSON 行流或分片增量载荷时，原生面板经常空白，或者只剩一团未解码的原始文本。

SSE Inspector 在开发者工具里增加了一个本地三栏面板，用来捕获原生 EventSource（含自定义事件名）、fetch() 流式读取（getReader、pipeThrough、pipeTo、for await）以及流式 XMLHttpRequest，支持 localhost、测试环境与线上页面，标签页刷新后会自动重新挂载。

主要功能：
- 三栏工作区：左侧流列表对长路径做首尾保留的中间省略，方便区分末尾接口名；中间时间线按核心信号呈现，过滤掉重复的外壳字段；右侧分「流聚合 / 数据 / 请求头 / 原始帧」四个标签页。
- 高可读时间线：可在信号视图和原始载荷之间切换，折叠连续的文本增量帧，隐藏心跳注释，行内高亮正则搜索命中，并用帧间耗时（Δt）标出卡顿位置。
- 实时流聚合：支持常见对话补全、补丁增量、OpenAI 兼容接口、Anthropic Messages 与 MCP JSON-RPC 等线缆格式，自动拼接排版 Markdown 或纯文本正文、思考过程与工具调用。遇到私有协议时，可在数据树里点选任意字段设为自定义增量路径。
- 延迟指标：统计首包时间（TTFT）、总耗时、事件速率、载荷字节数、模型名与 Token 计数。
- 交互式数据树：语法高亮展示 JSON 树，自动解析并展开嵌套在字符串里的转义对象（例如工具调用参数），支持展开/收起以及直接复制路径或节点值。
- 完整 HTTP 上下文与导出：查看状态码（含 4xx/5xx 错误体）、真实请求头与响应头、请求体，支持复制 cURL，并导出为 .sse、.ndjson 或 .json 文件。
- 贴合开发者工具习惯：自动跟随深浅色主题，支持方向键导航、[ 折叠侧栏、Cmd/Ctrl+K 聚焦搜索，内置离线示例流，提供中、英、日、法四国界面。

隐私与本地运行：
本项目基于 MIT 协议免费开源。所有捕获、解析和格式化都在当前浏览器内存中本地完成，没有埋点、统计或外部上传。观察脚本仅在你手动打开某个标签页的 SSE Inspector 面板时按需注入，其他标签页不受影响。

### Japanese (`ja`)

Chrome 標準の Network -> EventStream タブは基本的な GET EventSource 向けのため、近年の Web や AI アプリで使われる POST fetch() ReadableStream や NDJSON、チャンク分割された差分レスポンスでは内容を確認しづらいことがあります。

SSE Inspector は DevTools に専用の 3 ペインパネルを追加し、ネイティブ EventSource（カスタムイベント名を含む）、fetch() ストリーム読み取り（getReader / pipeThrough / pipeTo / for await）、ストリーミング XHR をローカル環境で捕捉します。localhost・ステージング・本番ページに対応し、ページ再読み込み後も自動で再接続します。

主な機能：
- 3 ペイン構成：長い URL パスは末尾のエンドポイント名を残して中央省略表示。冗長なラッパーを省いたシグナル優先タイムラインと、4 タブ構成の詳細ビュー（ストリーム・データ・ヘッダー・生データ）を備えています。
- 読みやすいタイムライン：シグナル表示と生データの切り替え、連続デルタの折りたたみ、keep-alive の非表示、正規表現検索のインラインハイライト、フレーム間隔（Δt）による遅延の可視化に対応。
- 応答の自動結合：標準的なチャット補完・パッチ差分・OpenAI 互換・Anthropic Messages・MCP JSON-RPC 形式の本文（Markdown 整形／プレーン）、思考プロセス、ツール呼び出しを自動で組み立てます。独自スキーマではデータツリー上の任意ノードをカスタムパスに指定できます。
- レイテンシ計測：TTFT（初回トークン到達時間）、所要時間、イベントレート、サイズ、モデル名、トークン数を集計。
- 対話型データツリー：ツール引数などに含まれるエスケープ済み JSON 文字列を自動で展開し、パスや値をそのままコピー可能。
- HTTP 詳細と出力：4xx/5xx エラー応答を含むステータス、リクエスト／レスポンスヘッダー、リクエストボディを確認でき、cURL コピーおよび .sse / .ndjson / .json 出力に対応。
- DevTools になじむ操作性：ダーク／ライトテーマ自動追従、キーボード操作（矢印キー、[ でサイドバー開閉、Cmd/Ctrl+K で検索）、オフラインサンプル、日・英・中・仏の 4 言語に対応。

プライバシーとローカル動作：
MIT ライセンスの無料オープンソース拡張です。すべての解析はブラウザのローカルメモリ内で完結し、テレメトリや外部送信は一切行いません。監視スクリプトはこのパネルを明示的に開いたタブにのみオンデマンドで注入されます。

### French (`fr`)

L'onglet EventStream intégré de Chrome convient aux flux GET EventSource simples, mais reste vide ou difficile à lire sur les réponses POST fetch() ReadableStream, les lignes NDJSON et les deltas découpés des applications web et IA modernes.

SSE Inspector ajoute un panneau DevTools dédié à trois volets qui capture EventSource (y compris les événements nommés), les lectures fetch() (getReader, pipeThrough, pipeTo, itération asynchrone) et XHR en streaming sur localhost, préproduction et production. Lors d'un rechargement de l'onglet inspecté, l'observateur se rattache automatiquement.

Fonctionnalités clés :
- Espace à trois volets : chemins d'URL longs tronqués au milieu pour garder le point de terminaison lisible, chronologie orientée signal débarrassée des enveloppes répétitives, et inspecteur à 4 onglets (Flux, Données, En-têtes, Brut).
- Chronologie lisible : bascule Signal/Brut, regroupement des deltas consécutifs, masquage des pings keep-alive, surlignage des correspondances regex et détection des latences inter-événements (Δt).
- Réassemblage des sorties IA : fusionne le texte (Markdown formaté ou brut), les blocs de raisonnement et les appels d'outils pour les formats standards de complétion, patchs différentiels, schémas compatibles OpenAI, Anthropic Messages et MCP JSON-RPC. Cliquez sur n'importe quel nœud de l'arbre pour fixer un chemin personnalisé.
- Métriques de latence : suivi du TTFT, de la durée totale, du débit, de la taille, du modèle et du volume de tokens.
- Arbre de données interactif : coloration syntaxique, décodage automatique des chaînes JSON imbriquées (comme les arguments d'outils), contrôles déplier/replier et copie directe du chemin ou de la valeur.
- Contexte HTTP et export : codes de statut (y compris erreurs 4xx/5xx), en-têtes réels, corps de requête, copie en cURL et export aux formats .sse, .ndjson ou .json.
- Intégration DevTools : suivi automatique des thèmes clair et sombre, raccourcis clavier (flèches, [ pour le panneau latéral, Cmd/Ctrl+K pour filtrer), captures d'exemple hors ligne et interface en anglais, chinois simplifié, japonais et français.

Confidentialité et exécution locale :
Gratuit et open source sous licence MIT. Tout le traitement s'effectue localement dans la mémoire du navigateur, sans télémétrie ni requête externe. Les scripts d'observation ne sont injectés qu'à la demande dans l'onglet où vous ouvrez explicitement ce panneau.

---

## 3. Store Graphic Assets (Neutral Endpoints, Zero Metrics/Version Badges)

All graphics live in `store/assets/` (24-bit RGB PNG, no alpha channel, pixel-exact dimensions, zero promotional metrics, zero version badges, neutral `localhost` / `api.example.com` sample traffic):
- `store/assets/01-stream-reassembly-1280x800.png` (1280x800, Primary — Stream Reassembly, Markdown, Reasoning, Tool Calls, TTFT)
- `store/assets/02-signal-timeline-1280x800.png` (1280x800 — Signal-First Timeline, Compact Deltas, Inline Search Highlight)
- `store/assets/03-json-tree-pin-1280x800.png` (1280x800 — Interactive JSON Tree, Auto-Parsed Nested JSON, Pin Delta Path)
- `store/assets/04-headers-curl-light-1280x800.png` (1280x800 — Real HTTP Headers, Request Payload, Copy cURL, Light Mode)
- `store/assets/05-multimodel-zh-1280x800.png` (1280x800 — Fragment-Transition Assembly, Simplified Chinese UI)
- `store/assets/small-promo-440x280.png` (440x280, Mandatory Small Promotional Tile — icon + title + 4-word tagline, legible at 220x140)
- `store/assets/marquee-promo-1400x560.png` (1400x560, Marquee Promotional Tile — clean title + neutral real UI preview)

---

## 4. Chrome Web Store Dashboard Form Fields

- Category: `Developer Tools`
- Single Purpose (143/1000):
  `Locally capture, parse, reassemble, and inspect Server-Sent Events (SSE), fetch() streams, and NDJSON responses inside a Chrome DevTools panel.`
- Permission `scripting` (316/1000):
  `Injects the local stream observer scripts (bridge.js in ISOLATED world and inject.js in MAIN world) strictly on demand into the single tab where the user explicitly opens the SSE Inspector DevTools panel, and re-attaches when that inspected tab reloads while the panel remains open. Inactive tabs are never scripted.`
- Permission `storage` (334/1000):
  `Persists local UI preferences (interface language, Preserve Log toggle, split pane widths) in chrome.storage.local, and temporarily stores active DevTools panel tab IDs in chrome.storage.session so page reloads re-attach reliably after MV3 Service Worker restarts. Session tab IDs are removed immediately when the panel or tab closes.`
- Host permissions `<all_urls>` (558/1000):
  `Developers debug SSE, fetch() ReadableStream, and NDJSON endpoints across arbitrary localhost ports, internal staging domains, API gateways, and web apps that cannot be enumerated ahead of time. Because this extension has no browser toolbar action and opens strictly as a DevTools panel, activeTab cannot grant script injection on panel open or across page reloads. Host access is used only on the specific tab where the user opens the SSE Inspector panel; all captured headers, bodies, and stream frames stay in local memory with zero external transmission.`
- Remote Code: `No`
- Data Collection Categories: None checked
- Data Use Certifications: All 3 checked
- Homepage URL: `https://evilirving.github.io/sse-viewer/` *(verify HTTP 200 after switching GitHub Pages to Actions!)*
- Support URL: `https://github.com/EvilIrving/sse-viewer/issues`
- Privacy Policy URL: `https://evilirving.github.io/sse-viewer/privacy.html` *(verify HTTP 200 after switching GitHub Pages to Actions!)*
- Notes to Reviewer:
  `Testing steps: (1) Open any normal web page and open Chrome DevTools (F12). (2) Switch to the "SSE Inspector" tab. (3) Click "Load sample stream" to test three-pane inspection offline, or trigger any EventSource / POST fetch() text/event-stream endpoint on the page to observe live capture. (4) Reload the inspected tab to verify automatic re-attachment. No login, remote code, or external servers are used.`
- Adult Content: `No`
- Product Support: `On`
- Distribution: `Free` / `Public`

---

## 5. GitHub Repository Discoverability (SEO + AI Assistants)

- Repository Description (119 chars):
  `Chrome & Edge DevTools panel for debugging SSE, fetch() streams, NDJSON, and LLM responses locally. Free, MIT licensed.`
- Repository Homepage: `https://evilirving.github.io/sse-viewer/`
- Repository Topics:
  `chrome-extension`, `devtools`, `server-sent-events`, `sse`, `ndjson`, `fetch-stream`, `llm`, `ai-debugging`, `openai`, `anthropic`, `deepseek`, `mcp`, `manifest-v3`
