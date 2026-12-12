# SSE Inspector (Chrome / Edge DevTools 扩展) 工程契约

## 1. 核心定位与隐私安全边界

- **定位**：面向 Chrome 与 Edge 的 Manifest V3 DevTools 扩展，在独立面板中本地捕获、解析、聚合与导出网页中的 Server-Sent Events (SSE)、`fetch()` 流式响应、NDJSON 及大模型流式输出。
- **零上传红线**：捕获的流数据、请求头、请求体与响应载荷仅停留在浏览器当前会话内存与 DevTools 面板中，不向任何外部服务器发送请求，不引入遥测或第三方统计。
- **按需注入**：仅在用户打开 DevTools 并激活 SSE Inspector 面板的标签页上动态注入观察脚本；未打开面板的标签页零注入、零性能开销。
- **权限稳定**：权限固定为 `scripting`、`storage` 与 `<all_urls>`，升级不新增高危权限以免触发 Chrome 商店重新授权停用。

## 2. 架构与模块职责

```text
页面主世界 (MAIN)          隔离世界 (ISOLATED)       Service Worker            DevTools 面板 (ES Module)
┌──────────────┐         ┌──────────────┐         ┌──────────────┐         ┌───────────────────────────┐
│  inject.js   │ ──msg──>│  bridge.js   │ ──port─>│background.js │ ──port─>│ panel.html / panel.css    │
│              │         │              │         │              │         │ panel.js + src/*.js       │
│ ES / fetch / │ window. │ 队列与退避   │ runtime.│ tabId 路由、 │ runtime.│ 状态机解析、LLM 聚合、    │
│ XHR 原始分流 │ postMsg │ 重连转发     │ connect │ 刷新重注保活 │ connect │ 三栏增量渲染、导出        │
└──────────────┘         └──────────────┘         └──────────────┘         └───────────────────────────┘
```

- **`inject.js`（MAIN World，经典脚本）**：
  - 包装原生 `window.EventSource`，分配唯一 `streamId`，并通过拦截 `addEventListener` 捕获所有自定义命名事件与生命周期错误/关闭。
  - 包装 `window.fetch`，记录真实 HTTP 方法、完整 URL、状态码、请求/响应头与请求体；通过 `Object.defineProperty(res, 'body', { get })` 构造惰性 `ReadableStream` 包装器，在真正消费流时才读取底层流，覆盖 `getReader()`、`pipeThrough()`、`pipeTo()` 与 `for await`，不破坏 `res.bodyUsed`、`res.json()` 与 `res.text()`。不劫持 `console`，不使用域名黑名单。
  - 监听流式 `XMLHttpRequest`（仅限 `text/event-stream` 与 NDJSON 类型，并校验 `responseType`）。
- **`bridge.js`（ISOLATED World）**：校验 `__sse_viewer === true` 后经 `chrome.runtime.connect({ name: 'bridge' })` 转发，支持 2000 条环形队列和指数退避重连。
- **`background.js`（MV3 Service Worker）**：维护 `panels` / `bridges` 端口映射，并将活跃面板 tabId 持久化到 `chrome.storage.session`；配合面板端 25 秒端口心跳与 `tabs.onUpdated (status === 'loading')` 自动重注，即便遭遇 MV3 Service Worker 休眠或 5 分钟回收重启也能在刷新后恢复捕获。
- **`src/`（纯 ES 模块，面板与 Node 单元测试共用）**：
  - `src/text-format.js`：苹果式中间截断（长 URL 路径保留首尾端点、长事件名与 ID 中间省略）、通用 JSON 高信号字段摘要、无 `innerHTML` 的安全 Markdown 块解析。
  - `src/stream-parser.js`：边界层有状态流解析器（按流锁定格式，支持 WHATWG SSE 跨包分帧与 `: comment` 心跳、行缓冲 NDJSON、Vercel AI v4 Data Stream）。
  - `src/protocol-registry.js`：领域层协议适配器注册表，覆盖 ChatGPT Web (`delta_encoding v1`)、DeepSeek Web (`response/fragments` `APPEND`/`SET`)、Grok Web NDJSON、Claude Web / Anthropic Messages、OpenAI Chat & Responses API、Vercel AI v4 & v5 UI Message Stream、Gemini、Ollama、AG-UI、A2A、MCP Streamable HTTP JSON-RPC 及通用回退。
  - `src/stream-assembler.js`：基于注册表信号统一计算 TTFT、总耗时、速率、字节数，聚合正文/思考过程/工具调用，支持自定义 JSON dot-path 与连续增量折叠（`compactTimelineItems`）。
  - `src/exporters.js`：导出 `.sse`、`.ndjson`、`.json` 及 `curl -N` 命令。
  - `src/sample-streams.js`：内置多模型示例流（Claude Web、ChatGPT Web、DeepSeek Web、Grok Web）。
- **`panel.html` / `panel.css` / `panel.js`**：三栏可拖拽/可折叠工作区（Streams | Events | Inspector），Signal/Raw 信号优先预览、增量折叠、隐藏心跳、搜索命中高亮、Markdown/纯文本切换、JSON 树一键钉选增量路径，rAF 合帧渲染，Dark/Light 自动跟随 DevTools 主题与中英日法 4 语言。

## 3. 验证、测试与发布流程

项目采用零打包器原生 ES Module 工程结构：

```bash
npm test              # 运行 src/ 解析器、聚合器与导出器单元测试
npm run validate      # 检查 manifest/package 版本一致性、必需文件与 4 语言文案
npm run package       # 构建 Chrome 与 Edge 发布 ZIP 包
npm run release:check # 审查 ZIP 内容并防止源码/测试/文档泄露
npm run release       # 一键串行执行上述全部检查与打包
```

改版本或公开功能时同步核验：`manifest.json`、`package.json`、`_locales/*`、`GROWTH.md`、`growth/`、`README.md`、`README_EN.md`、`docs/`、`release-docs/` 与 `store/`（含 `store/assets/` 商店截图与推广图）。发布前按 `release-docs/release-checklist.md` 在真实浏览器加载未打包目录完成手工冒烟，并确认线上 `privacy.html` 返回 `HTTP 200`。
