# SSE Inspector

Chrome / Edge DevTools 本地流式调试面板，用于实时捕获、解码并聚合 Server-Sent Events (SSE)、`POST fetch()` 流式响应、NDJSON 与大模型流式输出。所有数据留在当前浏览器本地内存，不上传外部服务器。

[Chrome Web Store](https://chromewebstore.google.com/detail/sse-inspector/okikpfighlcneojgdjidjnmfoaijnkio) · [官网](https://evilirving.github.io/sse-viewer/) · [安装说明](https://evilirving.github.io/sse-viewer/install.html) · [隐私说明](https://evilirving.github.io/sse-viewer/privacy.html) · [问题反馈](https://github.com/EvilIrving/sse-viewer/issues) · [English](README_EN.md)

![SSE Inspector v2.0 Chrome DevTools 面板预览](docs/preview-v2.png)

## 相比 Chrome 自带 EventStream 标签页的区别

Chrome Network 面板内置的 EventStream 适合简单的 `GET EventSource`，但在调试现代 AI 与流式接口时常见盲区：

| 场景 | Chrome 自带 EventStream | SSE Inspector v2.0 |
| --- | --- | --- |
| `GET EventSource` 与自定义事件名 | 基础消息列表 | 完整捕获含自定义事件名 |
| `POST fetch()` `ReadableStream`（`pipeThrough` / `for await`） | 通常空白或无法按帧查看 | 延迟拉取捕获，不锁定 `bodyUsed` |
| NDJSON 与 Vercel AI 流式协议 | 仅原始文本 | 逐行分帧与实时解析 |
| 大模型正文、思考过程与工具调用聚合 | 需手工逐条拼接 | 内置 13 套适配器 + 点选 JSONPath 钉选 |
| 嵌套 JSON 字符串（如工具参数） | 转义字符串 | 自动解析并展开嵌套 JSON 树 |
| 首包 TTFT、卡顿间隔（Δt）、cURL 与回放导出 | 不支持 | TTFT、速率、卡顿标记、cURL、`.sse` / `.ndjson` / `.json` |

## 支持的传输与协议

- **浏览器传输**：原生 `EventSource`（含自定义命名事件）、`fetch()` 流式消费（`getReader`、`pipeThrough`、`pipeTo`、`for await`）、流式 `XMLHttpRequest` 以及 HTTP 4xx/5xx SSE 错误响应；页面刷新后自动重新挂载。
- **内置协议适配器**：OpenAI Chat & Responses API、Anthropic / Claude（网页与 API）、ChatGPT 网页端（`delta_encoding v1` JSON Patch）、DeepSeek 网页端（`response/fragments` `THINK` / `RESPONSE` 切换）、Grok 网页端 NDJSON、Google Gemini SSE、Ollama `/api/chat` 与 `/api/generate` NDJSON、Vercel AI SDK v4/v5、AG-UI、A2A、MCP Streamable HTTP，以及自定义 JSON 路径提取。
- **阅读与排查体验**：三栏可拖拽工作区（`[` 折叠侧栏）、长 URL 中间省略保留末尾路径、信号优先时间线（去除冗余 JSON 壳、折叠连续增量、隐藏心跳、正则搜索行内高亮）、排版 Markdown / 纯文本切换、真实 HTTP 请求头与请求体查看、复制 cURL，自动跟随 DevTools 深浅色主题，支持中/英/日/法四国语言。

## 安装

- Chrome 用户可直接从 [Chrome Web Store](https://chromewebstore.google.com/detail/sse-inspector/okikpfighlcneojgdjidjnmfoaijnkio) 安装。
- Chrome 或 Edge 手动安装：从 [GitHub Releases](https://github.com/EvilIrving/sse-viewer/releases) 下载对应压缩包，解压后在浏览器扩展管理页开启开发者模式并加载已解压的扩展程序。
- 打开目标网页的 DevTools，切换到 **SSE Inspector** 面板即可开始捕获。

## 权限与隐私

- `scripting`：仅在你打开某个标签页的 SSE Inspector 面板时，按需注入本地流观察脚本并在该页刷新后自动重新挂载。
- `storage`：仅在 `chrome.storage.local` 保存界面语言、保留日志开关与分栏宽度等本地偏好。
- `<all_urls>`：用于在你调试本地端口、测试域名或任意线上站点时按需捕获流式接口。
- 零遥测、零远程代码、不向任何外部服务器传输数据，详见[隐私说明](https://evilirving.github.io/sse-viewer/privacy.html)。

## 从源码构建与验证

```bash
npm test
npm run release
```

## 开源与更多项目

本项目基于 [MIT 协议](LICENSE)开源，欢迎在 [GitHub](https://github.com/EvilIrving/sse-viewer) 提交 Issue、PR 或 Star。由 [@EvilIrving](https://github.com/EvilIrving) 维护，更多开发者工具见 [GitHub 主页](https://github.com/EvilIrving?tab=repositories)。
