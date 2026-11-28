# 不可逆动作默认需要二阶段确认与幂等键

工作台里有几类动作删了就回不来：永久删除已归档项目的临时提取文件、删除画板。它们此前是普通 RPC：任何拿到 `/lf/rpc` 的调用方（界面、插件、将来的 Agent）一次请求就能触发，重试还会再触发一次。

界面上的「用户点了按钮」并不构成保护：动作可以被程序化调用，超时重试也会重复执行。所以把保护放在动作注册表这一层，用 `risk` 声明而不是让每个调用点自己记得弹窗。

机制分三段，每一段都绑定到**一次具体的执行**：

1. `risk: 'critical'` 的动作第一次调用**不执行**，只返回 409 `confirmation_required` 与一份风险说明（`challengeId`、`planHash`、`expiresAt`、`recoverable: false`）。
2. 第二次调用必须回传 `challengeId` + `planHash` + `acknowledged: true`，并与第一次**同一个** `idempotencyKey`。
3. `planHash = sha256(actionId + '\0' + stableStringify(规范化输入))`：键序无关，参数变一个字节就对不上。挑战一次性、有 TTL、先消费再执行。

这样「先确认、再改参数」在协议上就不可能通过：改参数改变 `planHash`，换幂等键改变绑定，复用已消费的挑战会被拒绝。

几个刻意的选择：

- **确认放在请求头，不进请求体**：动作的 Zod 输入结构属于业务，不能因为安全机制多出几个必填字段。头名集中在 `CONFIRM_HEADERS` / `FOLIO_CONFIRM_HEADERS`。
- **挑战不落盘**：它是一次性凭据，进程重启后重新申请即可；写进磁盘只会造出一份需要清理的敏感状态。
- **先消费再执行**：宁可让客户端重新申请确认，也不允许同一份确认被执行两次。执行失败不缓存结果，重试需要新确认。
- **同键并发共享一次执行**：`runOnce` 让重复请求等待同一个 Promise，而不是各跑一遍。
- **两个客户端入口，语义不同**：`rpcCall(id, input, { confirmation })` 由调用方自己控制两步，适合 Agent 把风险说明呈现给人；`rpcCallWithConfirmation` / `executeActionWithConfirmation` 只用于「人已经在界面上确认过」的位置。

## Consequences

- 危险动作必须带 `idempotencyKey`，否则 400 `idempotency_key_required`。普通动作也可以带，换取同样的「同键只执行一次」。
- 现有动作标 `critical` 就必须同步改调用点：界面用两步包装（先给确认对话框，再让协议走第二步），Host 侧测试用 `executeActionWithConfirmation`。
- 当前标记为 `critical` 的只有 `canvas.boards.delete` 与 `archive.project.cleanExtracted`。`tier: 'delete'` 本身不足以判定危险——进回收站的删除是可恢复的，真正的判据是「不可逆」。
- 违反信号：新增不可逆动作却标 `normal`；界面用自动确认绕过「人已经看过」这一前提；把 `planHash` 换成随便一个常量。
