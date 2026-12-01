# `@folio/base-native-host`

提供 `ctx.folioNative` Cordis 服务，把所有 Windows 系统原生能力收敛到单一基础能力插件中（遵循 [ADR-0006](../../docs/adr/0006-windows-system-capabilities-live-in-host-plugins.md)）。

## 核心能力

1. **共享缩略图与图像下采样 Worker 池**：全工作台共享最多 4 个常驻 PowerShell STA Worker，统一限制原生 COM/WIC 并发，输出 JPEG (q=82) 或透明 PNG。
   - `getThumbnail(filePath, size, options)`：Windows Shell `IShellItemImageFactory`（支持视频、PDF、Office、PSD、图片及文件夹）。
   - `renderImageProxy(filePath, maxDim, options)`：WPF WIC `DecodePixelWidth` / `DecodePixelHeight` 按目标尺寸直接解码大图，失败时自动回退 Shell 缩略图。
2. **原生弹窗与系统集成**：
   - `pickFolder(options)` / `pickFiles(options)`：Windows 原生选目录/选文件弹窗（UTF-8 Base64 安全传参）。
   - `revealPath(targetPath)`：在资源管理器中定位文件或打开文件夹。
   - `openPath(targetPath, { executable? })`：默认使用系统关联程序；传入已存在的程序路径时，以独立参数启动指定程序打开文件，无需文件关联。
   - `previewPath(targetPath)`：用系统 Quick Look 预览文件。Windows 走 QL-Win 的命名管道 `\\.\pipe\QuickLook.App.Pipe.<SID>`，消息为 `QuickLook.App.PipeMessages.Invoke|<path>|`——用 `Invoke` 而不是 `Toggle`，因为 `TogglePreview` 在「同一文件已预览」时会关闭窗口，`InvokePreview` 对同一路径直接返回，正好是「点击查看」需要的幂等语义。实例未运行时按 `%LOCALAPPDATA%\Programs\QuickLook`、Program Files、WinGet Links 与 `PATH` 依次定位可执行文件并拉起，等管道就绪后再补发一次幂等消息；两样都拿不到返回 `reason: 'not-installed'`，界面据此提示安装而不静默失败。macOS 走 `qlmanage -p`。
   - `setHiddenAttribute(targetPath)`：为 `.folio-meta` 等目录设置 Windows `+h` 隐藏属性。
   - `showShellContextMenu(options)`：在 `screenX` / `screenY`（物理像素，缺省用当前光标）弹出资源管理器同款 Windows Shell 右键菜单；`paths` 多于一项时打开 Shell 多选菜单（要求同一父目录，否则返回 `mixed-parents`）；`background: true` 时弹出目录背景菜单。菜单出现即返回，用户选中的命令由 Shell 自己执行。

## Windows 原生右键菜单（`win-context-menu.ts`）

Shell 菜单没有公开的进程外入口，必须在同一个 STA 线程里拿 `IContextMenu`：先把路径 `SHParseDisplayName` 成 PIDL，`SHBindToParent` 取父 `IShellFolder` + 子 PIDL，再用 `GetUIObjectOf` 取 `IContextMenu`；多选时把同一父目录下每个目标的子 PIDL 组成数组一次交给 `GetUIObjectOf`；目录背景菜单则由 `IShellItem.BindToHandler(BHID_SFObject)` 取 `IShellFolder` 后 `CreateViewObject`。随后 `QueryContextMenu` 填充 HMENU，`TrackPopupMenuEx(TPM_RETURNCMD)` 弹出，选中后用 `CMINVOKECOMMANDINFOEX`（`CMIC_MASK_UNICODE | CMIC_MASK_PTINVOKE`）交给 `InvokeCommand`。多选目标的完整 PIDL 一直保留到菜单关闭才 `CoTaskMemFree`。

- **执行方式**：脚本与现场编译的 C# 5 辅助类型落成临时 `.ps1`（带 UTF-8 BOM，避开 Windows 32K 命令行上限），用 `powershell.exe -NoProfile -NonInteractive -STA -ExecutionPolicy Bypass -File` 启动；打印 `READY` 后 Node 立即返回，PowerShell 进程继续持有菜单，关闭后清理临时目录。
- **前台与消息**：隐藏的 1×1 `Form` 作为菜单 owner，`AttachThreadInput` + `SetForegroundWindow` 解决后台进程抢不到前台的问题；`IContextMenu2/3` 的 `HandleMenuMsg` 从 `WndProc` 转发 `WM_INITMENUPOPUP` / `WM_DRAWITEM` / `WM_MEASUREITEM` / `WM_MENUCHAR`，保证「发送到」「打开方式」等自绘子菜单正常渲染。菜单关闭后把前台还给原来的窗口。
- **DPI**：进程先 `SetProcessDpiAwarenessContext(PER_MONITOR_AWARE_V2)`，因此界面传进来的坐标必须是物理像素；调用方负责 `window.screenX + clientX` 乘以 `devicePixelRatio`。
- **失败**：非 Windows 返回 `reason: 'unsupported-platform'`，路径不存在返回 `not-found`，脚本 / COM 失败返回 `failed` 并带回截断后的 stderr。调用方（`base-files-host`）把它转成 503 或界面 toast。
