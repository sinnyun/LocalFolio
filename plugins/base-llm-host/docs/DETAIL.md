# @folio/base-llm-host · 基础 LLM 桥接服务

将 DSH 宿主注入的 `ctx.llm` 与 `ctx.get('agentDefaultModel')` 封装为 `@folio/base-contract` 标准服务 `ctx.folioLlm`（`FolioLlmService`）：

- `getStatus()`：枚举当前可用模型提供方与模型列表，结合 `agentDefaultModel` 解析默认路由。
- `resolveRoute(explicit?)`：返回显式路由或默认路由，无可用模型时抛出 `FolioError('ai_unavailable', ..., 503)`。
- `completeText(request)`：执行带 `AbortSignal` 与 `timeoutMs` 控制的流式文本请求并聚合文本增量。
