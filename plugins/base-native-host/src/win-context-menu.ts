import { spawn } from 'node:child_process'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type {
  NativeShellContextMenuOptions,
  NativeShellContextMenuResult,
} from '@folio/base-contract'
import { normalizeLocalPath } from './win-shell.js'

/**
 * Windows 资源管理器同款右键菜单。
 *
 * Shell 的原生菜单没有公开的进程外调用入口：必须在同一个 STA 线程里拿到
 * `IContextMenu`，用 `QueryContextMenu` 填充 HMENU，再 `TrackPopupMenuEx`。
 * 这里走一条独立的 PowerShell 进程：`Add-Type` 现场编译一小段 C#（C# 5，
 * 兼容 Windows PowerShell 5.1），菜单弹出后立即回报 READY，函数返回；
 * 用户在菜单里选中的命令由 Shell 自己执行，Node 侧不等待。
 */

const MENU_READY_MARKER = 'READY'
const MENU_PROCESS_TIMEOUT_MS = 10 * 60 * 1000

/** 只做一件事：把一组 C# 5 兼容的 Shell 菜单辅助类型编译进 PowerShell 进程。 */
const SHELL_MENU_CSHARP = String.raw`
using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace LfShellMenu
{
    [StructLayout(LayoutKind.Sequential)]
    public struct POINT { public int X; public int Y; }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct CMINVOKECOMMANDINFOEX
    {
        public int cbSize;
        public uint fMask;
        public IntPtr hwnd;
        public IntPtr lpVerb;
        public IntPtr lpParameters;
        public IntPtr lpDirectory;
        public int nShow;
        public int dwHotKey;
        public IntPtr hIcon;
        public IntPtr lpTitle;
        public IntPtr lpVerbW;
        public IntPtr lpParametersW;
        public IntPtr lpDirectoryW;
        public IntPtr lpTitleW;
        public POINT ptInvoke;
    }

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE")]
    public interface IShellItem
    {
        void BindToHandler(IntPtr pbc, [In] ref Guid bhid, [In] ref Guid riid, out IntPtr ppv);
        void GetParent(out IShellItem ppsi);
        void GetDisplayName(uint sigdnName, out IntPtr ppszName);
        void GetAttributes(uint sfgaoMask, out uint psfgaoAttribs);
        void Compare(IShellItem psi, uint hint, out int piOrder);
    }

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("000214E6-0000-0000-C000-000000000046")]
    public interface IShellFolder
    {
        void ParseDisplayName(IntPtr hwnd, IntPtr pbc, [MarshalAs(UnmanagedType.LPWStr)] string pszDisplayName, out uint pchEaten, out IntPtr ppidl, ref uint pdwAttributes);
        void EnumObjects(IntPtr hwnd, uint grfFlags, out IntPtr ppenumIDList);
        void BindToObject(IntPtr pidl, IntPtr pbc, ref Guid riid, out IntPtr ppv);
        void BindToStorage(IntPtr pidl, IntPtr pbc, ref Guid riid, out IntPtr ppv);
        void CompareIDs(IntPtr lParam, IntPtr pidl1, IntPtr pidl2);
        void CreateViewObject(IntPtr hwndOwner, ref Guid riid, out IntPtr ppv);
        void GetAttributesOf(uint cidl, [In, MarshalAs(UnmanagedType.LPArray, SizeParamIndex = 0)] IntPtr[] apidl, ref uint rgfInOut);
        [PreserveSig]
        int GetUIObjectOf(IntPtr hwndOwner, uint cidl, [In, MarshalAs(UnmanagedType.LPArray, SizeParamIndex = 1)] IntPtr[] apidl, ref Guid riid, IntPtr rgfReserved, out IntPtr ppv);
    }

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("000214E4-0000-0000-C000-000000000046")]
    public interface IContextMenu
    {
        void QueryContextMenu(IntPtr hmenu, uint indexMenu, int idCmdFirst, int idCmdLast, uint uFlags);
        void InvokeCommand(ref CMINVOKECOMMANDINFOEX pici);
        void GetCommandString(IntPtr idCmd, uint uFlags, IntPtr reserved, IntPtr commandString, int cchMax);
    }

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("000214F4-0000-0000-C000-000000000046")]
    public interface IContextMenu2
    {
        void QueryContextMenu(IntPtr hmenu, uint indexMenu, int idCmdFirst, int idCmdLast, uint uFlags);
        void InvokeCommand(ref CMINVOKECOMMANDINFOEX pici);
        void GetCommandString(IntPtr idCmd, uint uFlags, IntPtr reserved, IntPtr commandString, int cchMax);
        void HandleMenuMsg(uint uMsg, IntPtr wParam, IntPtr lParam);
    }

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("BCFCE0A0-EC17-11D0-8D73-00A0C90F27F5")]
    public interface IContextMenu3
    {
        void QueryContextMenu(IntPtr hmenu, uint indexMenu, int idCmdFirst, int idCmdLast, uint uFlags);
        void InvokeCommand(ref CMINVOKECOMMANDINFOEX pici);
        void GetCommandString(IntPtr idCmd, uint uFlags, IntPtr reserved, IntPtr commandString, int cchMax);
        void HandleMenuMsg(uint uMsg, IntPtr wParam, IntPtr lParam);
        void HandleMenuMsg2(uint uMsg, IntPtr wParam, IntPtr lParam, out IntPtr plResult);
    }

    public static class NativeMethods
    {
        [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
        public static extern void SHCreateItemFromParsingName(string pszPath, IntPtr pbc, ref Guid riid, out IShellItem ppv);
        [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
        public static extern void SHParseDisplayName(string pszName, IntPtr pbc, out IntPtr ppidl, uint sfgaoIn, out uint psfgaoOut);
        [DllImport("shell32.dll", PreserveSig = false)]
        public static extern void SHBindToParent(IntPtr pidl, ref Guid riid, out IShellFolder ppv, out IntPtr ppidlLast);
        [DllImport("ole32.dll")]
        public static extern void CoTaskMemFree(IntPtr pv);
        [DllImport("user32.dll")] public static extern IntPtr CreatePopupMenu();
        [DllImport("user32.dll")] public static extern bool DestroyMenu(IntPtr hMenu);
        [DllImport("user32.dll")] public static extern int TrackPopupMenuEx(IntPtr hMenu, uint uFlags, int x, int y, IntPtr hWnd, IntPtr lptpm);
        [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
        [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
        [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
        [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
        [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT lpPoint);
        [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);
        [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
        [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
    }

    public sealed class ShellMenu : IDisposable
    {
        private IContextMenu _menu;
        private IContextMenu2 _menu2;
        private IContextMenu3 _menu3;
        private IntPtr _hMenu;
        private IntPtr[] _pidlsToFree = new IntPtr[0];
        private readonly int _firstCommand = 1;

        public static void EnsureDpiAwareness()
        {
            try
            {
                if (NativeMethods.SetProcessDpiAwarenessContext(new IntPtr(-4))) return;
            }
            catch { }
            try { NativeMethods.SetProcessDPIAware(); } catch { }
        }

        public void Prepare(string[] targets, bool background, IntPtr owner)
        {
            if (targets == null || targets.Length == 0) throw new ArgumentException("没有目标路径");
            Guid iidContextMenu = new Guid("000214E4-0000-0000-C000-000000000046");
            _hMenu = NativeMethods.CreatePopupMenu();

            if (background)
            {
                Guid iidShellItem = new Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE");
                IShellItem item;
                NativeMethods.SHCreateItemFromParsingName(targets[0], IntPtr.Zero, ref iidShellItem, out item);
                if (item == null) throw new InvalidOperationException("无法创建 Shell 项目: " + targets[0]);
                try
                {
                    Guid bhidSFObject = new Guid("3981E224-F559-11D3-8E3A-00C04F6837D5");
                    Guid iidShellFolder = new Guid("000214E6-0000-0000-C000-000000000046");
                    IntPtr folderPtr;
                    item.BindToHandler(IntPtr.Zero, ref bhidSFObject, ref iidShellFolder, out folderPtr);
                    try
                    {
                        object folderObj = Marshal.GetObjectForIUnknown(folderPtr);
                        try
                        {
                            IShellFolder folder = (IShellFolder)folderObj;
                            IntPtr menuPtr;
                            folder.CreateViewObject(owner, ref iidContextMenu, out menuPtr);
                            try { _menu = (IContextMenu)Marshal.GetObjectForIUnknown(menuPtr); }
                            finally { Marshal.Release(menuPtr); }
                        }
                        finally { Marshal.ReleaseComObject(folderObj); }
                    }
                    finally { Marshal.Release(folderPtr); }
                }
                finally
                {
                    Marshal.ReleaseComObject(item);
                }
                FinishPrepare(0x00000004u);
                return;
            }

            if (targets.Length == 1)
            {
                IntPtr pidl;
                uint attributes;
                NativeMethods.SHParseDisplayName(targets[0], IntPtr.Zero, out pidl, 0, out attributes);
                if (pidl == IntPtr.Zero) throw new InvalidOperationException("无法解析 Shell 路径: " + targets[0]);
                try
                {
                    Guid iidShellFolder = new Guid("000214E6-0000-0000-C000-000000000046");
                    IntPtr childPidl;
                    IShellFolder parent;
                    NativeMethods.SHBindToParent(pidl, ref iidShellFolder, out parent, out childPidl);
                    try
                    {
                        IntPtr menuPtr;
                        IntPtr[] children = new IntPtr[] { childPidl };
                        int hr = parent.GetUIObjectOf(owner, 1, children, ref iidContextMenu, IntPtr.Zero, out menuPtr);
                        if (hr < 0) throw new InvalidOperationException("GetUIObjectOf failed: 0x" + hr.ToString("X8"));
                        try { _menu = (IContextMenu)Marshal.GetObjectForIUnknown(menuPtr); }
                        finally { Marshal.Release(menuPtr); }
                    }
                    finally { Marshal.ReleaseComObject(parent); }
                }
                finally
                {
                    NativeMethods.CoTaskMemFree(pidl);
                }
                FinishPrepare(0x00000004u | 0x00000010u);
                return;
            }

            // 多选：Shell 只接受同一个父文件夹下的多个子 PIDL。
            string firstParent = System.IO.Path.GetDirectoryName(targets[0]);
            if (String.IsNullOrEmpty(firstParent)) throw new InvalidOperationException("mixed-parents");
            for (int i = 1; i < targets.Length; i++)
            {
                if (!String.Equals(firstParent, System.IO.Path.GetDirectoryName(targets[i]), StringComparison.OrdinalIgnoreCase))
                {
                    throw new InvalidOperationException("mixed-parents");
                }
            }

            Guid folderGuid = new Guid("000214E6-0000-0000-C000-000000000046");
            IntPtr[] fullPidls = new IntPtr[targets.Length];
            IntPtr[] children2 = new IntPtr[targets.Length];
            IShellFolder multiParent = null;
            try
            {
                for (int i = 0; i < targets.Length; i++)
                {
                    uint attributes;
                    NativeMethods.SHParseDisplayName(targets[i], IntPtr.Zero, out fullPidls[i], 0, out attributes);
                    if (fullPidls[i] == IntPtr.Zero) throw new InvalidOperationException("无法解析 Shell 路径: " + targets[i]);
                    IShellFolder folder;
                    IntPtr child;
                    NativeMethods.SHBindToParent(fullPidls[i], ref folderGuid, out folder, out child);
                    if (multiParent == null) multiParent = folder;
                    else Marshal.ReleaseComObject(folder);
                    children2[i] = child;
                }
                IntPtr menuPtr;
                int hr = multiParent.GetUIObjectOf(owner, (uint)children2.Length, children2, ref iidContextMenu, IntPtr.Zero, out menuPtr);
                if (hr < 0) throw new InvalidOperationException("GetUIObjectOf failed: 0x" + hr.ToString("X8"));
                try { _menu = (IContextMenu)Marshal.GetObjectForIUnknown(menuPtr); }
                finally { Marshal.Release(menuPtr); }
            }
            catch
            {
                for (int i = 0; i < fullPidls.Length; i++)
                {
                    if (fullPidls[i] != IntPtr.Zero)
                    {
                        NativeMethods.CoTaskMemFree(fullPidls[i]);
                        fullPidls[i] = IntPtr.Zero;
                    }
                }
                throw;
            }
            finally
            {
                if (multiParent != null) Marshal.ReleaseComObject(multiParent);
            }
            _pidlsToFree = fullPidls;
            FinishPrepare(0x00000004u);
        }

        private void FinishPrepare(uint flags)
        {
            try { _menu2 = _menu as IContextMenu2; } catch { _menu2 = null; }
            try { _menu3 = _menu as IContextMenu3; } catch { _menu3 = null; }
            _menu.QueryContextMenu(_hMenu, 0, _firstCommand, 0x7FFF, flags);
        }

        public bool HandleMenuMessage(int message, IntPtr wParam, IntPtr lParam, out IntPtr result)
        {
            result = IntPtr.Zero;
            uint msg = (uint)message;
            if (msg != 0x0117 && msg != 0x002B && msg != 0x002C && msg != 0x0120) return false;
            // 外壳扩展对不关心的消息返回 E_NOTIMPL / E_FAIL 很常见；这里必须吞掉，
            // 否则异常会从 WinForms 消息循环冒出来，弹出 .NET 未处理异常对话框。
            try
            {
                if (_menu3 != null)
                {
                    _menu3.HandleMenuMsg2(msg, wParam, lParam, out result);
                    return true;
                }
                if (_menu2 != null)
                {
                    _menu2.HandleMenuMsg(msg, wParam, lParam);
                    return true;
                }
            }
            catch
            {
                return true;
            }
            return false;
        }

        public int Show(IntPtr owner, int x, int y)
        {
            if (_hMenu == IntPtr.Zero) return 0;
            if (x == int.MinValue || y == int.MinValue)
            {
                POINT cursor;
                if (NativeMethods.GetCursorPos(out cursor))
                {
                    x = cursor.X;
                    y = cursor.Y;
                }
            }

            NativeMethods.SetForegroundWindow(owner);
            NativeMethods.PostMessage(owner, 0x0000, IntPtr.Zero, IntPtr.Zero);
            int command = NativeMethods.TrackPopupMenuEx(_hMenu, 0x0100u | 0x0002u, x, y, owner, IntPtr.Zero);
            if (command > 0 && _menu != null)
            {
                CMINVOKECOMMANDINFOEX info = new CMINVOKECOMMANDINFOEX();
                info.cbSize = Marshal.SizeOf(typeof(CMINVOKECOMMANDINFOEX));
                info.fMask = 0x00004000u | 0x20000000u;
                info.hwnd = owner;
                info.lpVerb = (IntPtr)(command - _firstCommand);
                info.lpVerbW = (IntPtr)(command - _firstCommand);
                info.nShow = 1;
                info.ptInvoke = new POINT();
                info.ptInvoke.X = x;
                info.ptInvoke.Y = y;
                try { _menu.InvokeCommand(ref info); }
                catch (Exception ex) { Console.Error.WriteLine(ex.ToString()); }
            }
            return command;
        }

        public void Dispose()
        {
            if (_hMenu != IntPtr.Zero)
            {
                NativeMethods.DestroyMenu(_hMenu);
                _hMenu = IntPtr.Zero;
            }
            if (_pidlsToFree != null)
            {
                for (int i = 0; i < _pidlsToFree.Length; i++)
                {
                    if (_pidlsToFree[i] != IntPtr.Zero)
                    {
                        NativeMethods.CoTaskMemFree(_pidlsToFree[i]);
                        _pidlsToFree[i] = IntPtr.Zero;
                    }
                }
                _pidlsToFree = new IntPtr[0];
            }
            _menu3 = null;
            _menu2 = null;
            if (_menu != null)
            {
                try { Marshal.ReleaseComObject(_menu); } catch { }
                _menu = null;
            }
        }
    }

    public sealed class MenuWindow : Form
    {
        public ShellMenu ShellMenuInstance;

        public MenuWindow()
        {
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            StartPosition = FormStartPosition.Manual;
            Location = new Point(-32000, -32000);
            Size = new Size(1, 1);
            TopMost = true;
        }

        protected override void WndProc(ref Message m)
        {
            try
            {
                if (ShellMenuInstance != null)
                {
                    IntPtr result;
                    if (ShellMenuInstance.HandleMenuMessage(m.Msg, m.WParam, m.LParam, out result))
                    {
                        m.Result = result;
                        return;
                    }
                }
            }
            catch
            {
                // 菜单消息处理失败不应拖垮整个窗口消息循环。
            }
            base.WndProc(ref m);
        }
    }
}
`

function integerLiteral(value: number | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '[int]::MinValue'
  return String(Math.trunc(value))
}

/** 生成运行整段菜单流程的 PowerShell 脚本；导出用于测试与排障。 */
export function buildWindowsShellMenuScript(
  options: NativeShellContextMenuOptions,
): string {
  // 这里只做编码：调用方（`showWindowsShellContextMenu`）已在 Windows 侧完成
  // 路径规范化。不能在生成脚本时调用平台相关的 `path.resolve`——Linux 上跑测试
  // 会把 `C:\...` 解析成 `/workspace/C:\...`，生成的脚本就与真实路径不一致。
  const targets = Array.from(
    new Set(
      [options.path, ...(options.paths ?? [])].filter(
        candidate => typeof candidate === 'string' && candidate.trim().length > 0,
      ),
    ),
  )
  // Windows 路径不能包含换行，用换行分隔多选目标，PowerShell 侧直接 -split。
  const targetsB64 = Buffer.from(targets.join('\n'), 'utf8').toString('base64')
  const background = options.background === true
  const x = integerLiteral(options.screenX)
  const y = integerLiteral(options.screenY)

  return `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$typeSource = @'
${SHELL_MENU_CSHARP}
'@
Add-Type -TypeDefinition $typeSource -ReferencedAssemblies 'System.Windows.Forms','System.Drawing'
[LfShellMenu.ShellMenu]::EnsureDpiAwareness()
$targetsRaw = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${targetsB64}'))
[string[]]$targets = $targetsRaw -split "\n"
$background = $${background ? 'true' : 'false'}
$x = ${x}
$y = ${y}
$window = New-Object LfShellMenu.MenuWindow
$menu = New-Object LfShellMenu.ShellMenu
$foreground = [IntPtr]::Zero
try {
  $menu.Prepare($targets, $background, $window.Handle)
  $window.ShellMenuInstance = $menu
  $window.Show()
  $foreground = [LfShellMenu.NativeMethods]::GetForegroundWindow()
  [uint32]$foregroundPid = 0
  $foregroundThread = [LfShellMenu.NativeMethods]::GetWindowThreadProcessId($foreground, [ref]$foregroundPid)
  $currentThread = [LfShellMenu.NativeMethods]::GetCurrentThreadId()
  [void][LfShellMenu.NativeMethods]::AttachThreadInput($currentThread, $foregroundThread, $true)
  [void][LfShellMenu.NativeMethods]::SetForegroundWindow($window.Handle)
  [void][LfShellMenu.NativeMethods]::AttachThreadInput($currentThread, $foregroundThread, $false)
  [Console]::Out.WriteLine('${MENU_READY_MARKER}')
  [Console]::Out.Flush()
  [void]$menu.Show($window.Handle, $x, $y)
}
finally {
  $window.Close()
  $menu.Dispose()
  if ($foreground -ne [IntPtr]::Zero) {
    [void][LfShellMenu.NativeMethods]::SetForegroundWindow($foreground)
  }
}
`
}

/**
 * 弹出 Windows 原生的 Shell 右键菜单。菜单一出现就返回，不等用户选择。
 *
 * 期间 PowerShell 进程在后台持有 HMENU；选中的命令由 Shell 自己执行，
 * 因此复制 / 重命名 / 属性等操作与资源管理器里的行为完全一致。
 */
export async function showWindowsShellContextMenu(
  options: NativeShellContextMenuOptions,
): Promise<NativeShellContextMenuResult> {
  if (process.platform !== 'win32') {
    return { supported: false, shown: false, reason: 'unsupported-platform' }
  }

  const requested = options.paths && options.paths.length > 0 ? options.paths : [options.path]
  const targets = Array.from(
    new Set(requested.map(candidate => normalizeLocalPath(candidate)).filter(Boolean)),
  )
  if (targets.length === 0) {
    return { supported: false, shown: false, reason: 'not-found' }
  }
  const stats = await Promise.all(
    targets.map(targetPath => fsp.stat(targetPath).catch(() => null)),
  )
  if (stats.some(item => !item)) {
    return { supported: false, shown: false, reason: 'not-found' }
  }
  if (targets.length > 1) {
    const parents = new Set(targets.map(targetPath => path.dirname(targetPath).toLowerCase()))
    if (parents.size > 1) {
      return { supported: false, shown: false, reason: 'mixed-parents' }
    }
  }

  const script = buildWindowsShellMenuScript({
    ...options,
    path: targets[0]!,
    paths: targets,
    background: Boolean(
      options.background && targets.length === 1 && stats[0]?.isDirectory(),
    ),
  })

  // 脚本加 C# 源码远超 Windows 32K 命令行上限，落成临时 .ps1 再执行；BOM 让
  // Windows PowerShell 5.1 按 UTF-8 读取，避免 C# 里的中文提示变成乱码。
  const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'lf-shell-menu-'))
  const scriptPath = path.join(tempDir, 'menu.ps1')
  const cleanup = (): void => {
    void fsp.rm(tempDir, { recursive: true, force: true }).catch(() => {})
  }
  try {
    await fsp.writeFile(scriptPath, `\uFEFF${script}`, 'utf8')
  } catch (error) {
    cleanup()
    return {
      supported: true,
      shown: false,
      reason: 'failed',
      error: error instanceof Error ? error.message : String(error),
    }
  }

  return new Promise<NativeShellContextMenuResult>(resolve => {
    let settled = false
    let stderr = ''
    let stdout = ''
    const settle = (result: NativeShellContextMenuResult): void => {
      if (settled) return
      settled = true
      resolve(result)
    }

    const child = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-STA',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        scriptPath,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
    )

    const killTimer = setTimeout(() => {
      if (child.exitCode === null) child.kill()
    }, MENU_PROCESS_TIMEOUT_MS)
    killTimer.unref?.()

    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk
      if (!settled && stdout.includes(MENU_READY_MARKER)) {
        settle({ supported: true, shown: true })
      }
    })
    child.stderr.on('data', (chunk: string) => {
      if (stderr.length < 8000) stderr += chunk
    })
    child.on('error', (error: Error) => {
      cleanup()
      settle({
        supported: true,
        shown: false,
        reason: 'failed',
        error: error.message,
      })
    })
    child.on('close', (code: number | null) => {
      cleanup()
      if (!settled) {
        const detail = (stderr.trim() || stdout.trim()).slice(0, 600)
        settle({
          supported: true,
          shown: false,
          reason: 'failed',
          error: detail || `PowerShell exited with code ${code ?? 'unknown'}`,
        })
      }
    })
  })
}




