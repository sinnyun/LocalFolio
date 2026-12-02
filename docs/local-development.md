# 本地开发：构建、挂载与启动排错

面向「改完代码要立刻看到效果」的场景。除特别说明外，命令都在仓库根目录执行，可直接复制。
日常安装与发布流程见 [README](../README.md) 的 §2、§3；本文件只收集**启动链路上的坑**。

## 一、标准循环

改完代码后只需要一条命令，链接不用动（`link:` 已经指向本仓库，产物一改就生效）：

```powershell
pnpm run build      # 构建全部 plugins/* 到各自的 lib/
```

- **只改了 Client（`*-ui`、`base-ui-kit`、样式）**：刷新 DSH 页面即可，boot payload 每次加载都会重新读取 `lib/client.js`。
- **改了 Host（`*-host`）、Worker 或 `cordis.patch.yml`**：重启 DSH。
- **想边改边看**：`pnpm run build:watch`，UI 改动自动重编并联带刷新 `base-ui-kit` 的共享 Tailwind 样式表。
- **提交前**：只跑相关范围（`pnpm test:plugin <名>` / `pnpm typecheck:plugin <名>`，见 §5.1）；改了 `libs/base-contract` 或跨插件动作契约再跑 `pnpm test`。**全量 `pnpm run verify` 只在打 `v*` 标签发布前跑**，`release.bat` 已内置这道门禁。

> 提示：`pnpm run verify` 的五步只要前一步失败，pnpm 会在末尾补一行
> `[ELIFECYCLE] Command failed with exit code 1`。这行只是包装，**真正的原因永远在它上面第一段红色输出里**，
> 不要拿这行当错误去搜。

## 二、什么时候才需要「重装链接」

常规开发**不需要**。下面两种情况才重装：

1. 套件 `bundles/workbench-suite/package.json` 的依赖变了（新增 / 删除子插件、改包名）；
2. 链接被卸掉或指向了旧路径。

桌面版 `desktop` profile 由 Electron 独占，CLI 会拒绝写入，只能在界面里操作：

```text
DSH → 插件 → 先卸载 @folio/workbench-suite → 添加插件 → 包名或地址填：
link:F:\AI\geren\LocalFolio\bundles\workbench-suite
```

非桌面 profile（如隔离调试实例 `lfdev`）可以用脚本装：

```powershell
pwsh -File scripts/lfdev.ps1 install
```

## 三、报错对照

### 3.1 类型检查成片 TS2307「Cannot find module」

```text
plugins/base-collection-ui/src/components/GroupedVirtualGrid.tsx(2,43): error TS2307:
  Cannot find module 'lucide-react' or its corresponding type declarations.
plugins/... error TS2307: Cannot find module '@folio/base-ui-kit/client' ...
plugins/... error TS2307: Cannot find module '@folio/base-contract' ...
```

同屏往往还夹着几十条 `error TS7006: Parameter 'x' implicitly has an 'any' type`。

**原因**：仓库里部分 `plugins/*` 目录缺 `node_modules` 软链（通常是新拉的分支、`pnpm install` 中途被打断、
或某个插件是后加的）。模块解析不到，导入的符号全变 `any`，于是连带刷出一堆隐式 any 报错。

**不要逐条去修 TS7006** —— 模块一解析出来它们自己就消失了。

**修复**：

```powershell
pnpm install --offline --frozen-lockfile --trust-lockfile
```

本机实测 1.5 秒完成。验证是否补全：

```powershell
Get-ChildItem plugins -Directory |
  ForEach-Object { "$($_.Name): $(Test-Path (Join-Path $_.FullName 'node_modules'))" }
```

### 3.2 `pnpm install` 长时间无输出、反复 ETIMEDOUT

```text
? Verifying lockfile against supply-chain policies (387 entries)...
[WARN] GET https://registry.npmmirror.com/@esbuild%2Fwin32-x64 error (ETIMEDOUT). Will retry in 10 seconds. 2 retries left.
[WARN] Request took 113247ms: https://registry.npmmirror.com/@lezer%2Flr
```

**原因**：pnpm 11 在安装前会对 lockfile 里**每一条**依赖回源做供应链校验（`minimumReleaseAge` /
`trustPolicy`）。本机 registry 指向 `registry.npmmirror.com`，这个校验会把几百个条目逐个请求一遍，
大部分超时重试，于是几分钟都不结束。`--offline` 单独用**不管用**，它仍然会做这一步校验。

**修复**：加 `--trust-lockfile` 跳过校验（lockfile 本身已在仓库里可信）：

```powershell
pnpm install --offline --frozen-lockfile --trust-lockfile
```

`--trust-lockfile` 是 pnpm 11 才有的开关（本机 11.6.0 与 11.28.5 均确认可用）。更早的 pnpm 没有这个
跳过入口，遇到同样的卡顿只能等它跑完，或把 registry 换成可达的源再装。另外注意 `.npmrc` 里的
`verify-deps-before-run=false` 是防止**脚本运行时**隐式触发安装，和这里**安装时**的供应链校验不是一回事，
不能互相替代。

### 3.3 `[ELIFECYCLE] Command failed with exit code 1`

见 §1 末尾的提示：这是 pnpm 对失败步骤的收尾包装，不是根因。往上找真正的报错段。

### 3.4 构建 / 界面里找不到「工作台」入口

按这个顺序查，前三步都不用重启：

1. **页面是否刷新过**。Client 是随页面加载下发的，装完不刷新看不到。
2. **profile 里是否还有套件条目**（.dsh 是指向 `D:\dsh_data` 的 Junction，两个路径等价）：

   ```powershell
   $m = Join-Path $env:DSH_PROFILE_DIR 'package.json'
   $d = Get-Content $m -Raw | ConvertFrom-Json
   $d.dependencies.'@folio/workbench-suite'          # 期望 link:F:/AI/geren/LocalFolio/bundles/workbench-suite
   $d.dsh.profile.bundles | Where-Object { $_ -like '@folio/*' }   # 期望含 @folio/workbench-suite
   ```

   `$env:DSH_PROFILE_DIR` 只在 DSH 拉起的 shell 里有值；在普通终端执行就换成
   `$env:USERPROFILE\.dsh\profiles\desktop`（它与 `D:\dsh_data\profiles\desktop` 是同一处）。

   缺依赖 → 重装链接（见 §2）；有依赖但 bundles 里没有 → 就是没启用，重新启一次。

3. **软链是否还有效**：

   ```powershell
   Get-Item (Join-Path $env:DSH_PROFILE_DIR 'node_modules\@folio\workbench-suite') -Force |
     Select-Object LinkType, Target
   ```

   期望 `SymbolicLink` + 指向 `F:\AI\geren\LocalFolio\bundles\workbench-suite`。

4. 以上都正常还不出现 → 当前进程是安装前启动的，**重启 DSH**。

> 插件管理器的回执里 `application: applied` 表示这次改动已生效，但 Host 侧新挂的行仍以重启后最稳。
> 判据看 `application` 和 `warnings`，不要靠翻日志或看进程列表推断。

### 3.5 `{"stage":"install","error":{"code":"already-installed"}}`

同一个链接装第二次会被拒。**先卸再装**：在插件页卸载，再按 §2 重新添加。
注意卸载会同时把 `dsh.profile.bundles` 里的条目删掉，装回来时要用 §3.4 第 2 步确认条目又出现了。

### 3.6 `managed exclusively by the Electron application`

`desktop` profile 被桌面应用独占，`dsh plugin --profile desktop add ...` 一律拒绝。
桌面版只能走界面装；要用 CLI 就换一个 profile（`scripts/lfdev.ps1` 默认用 `lfdev`）。

### 3.7 `dsh web authentication required; reopen the URL printed by dsh web`

不是故障。`Invoke-WebRequest http://127.0.0.1:<port>` 直接抓首页拿不到内容，因为带授权令牌的完整地址
只在启动时打印一次。想在命令行核验 boot payload，用 `scripts/lfdev.ps1 verify` 配合它自己记录的
`.scratch/dsh-<profile>-<port>-url.txt`，不要手拼 URL。

### 3.8 构建完 `git status` 出现脏文件

```text
 M plugins/base-ui-kit/src/tailwind.generated.css
?? plugins/test-shadcn-admin-ui/src/lib/
```

第一条是构建重新生成的共享样式表（被 git 跟踪，内容随 UI 改动变化），属预期；
第二条是漏进 `lib/` 的产物目录。两者都不影响运行，提交前按需 `git checkout` / 补 `.gitignore`。

### 3.9 左侧面板显示「区域渲染异常」并报 `useSidebar must be used within a SidebarProvider.`

```text
「materials.workbench:left」区域渲染异常
useSidebar must be used within a SidebarProvider.
```

三个工作区（文件浏览器 / 画板 / 物料）同时出现，刷新页面（F5）后消失 → 这是**单次热替换把共享 UI 实例拆成了两份**：

- DSH 的浏览器模块系统按行热替换：`entries.reload` 只清掉被重编包自己的模块记录，其它插件继续用自己工厂运行时抓到的旧导出；
- 所以「框架那一行装的 `SidebarProvider`」和「工作区那一行渲染的 `SidebarMenuButton`」可能各自持有不同的 React Context 对象。

`CHANGELOG` 的「未发布」段起，`@folio/base-ui-kit` 已把侧栏 Context、Portal 容器、Toast 队列挂到全局符号注册表（`page-singleton.ts`），`SidebarMenuButton` 自带 tooltip Provider，构建脚本也不再重写内容未变的产物，正常情况下不会再复现。

若在更新后的代码上仍然复现，按下面顺序排查（不要先去改业务插件）：

1. `pnpm run build` 是否真的把 `plugins/base-ui-kit/lib/client.js` 更新了（看文件时间；`build:watch` 时看终端是否打了 `rebuilt @folio/base-ui-kit`）；
2. 浏览器是否还跑着旧页面：点一次 F5 仍然复现，才是代码问题；
3. `pnpm run test` 里 `plugins/base-ui-kit/src/__tests__/hmr-identity.test.tsx` 是否通过——它专门用两个模块副本复现「只替换一侧」，失败说明 `page-singleton` 或 tooltip 补丁被回退了。

> 热替换的 revision 来自文件的 `mtimeMs` / `ctimeMs` / size，所以「构建了但内容没变」也会触发一次重载；`scripts/build.mjs` 现已在字节相同时跳过写入，`build:watch` 下不会再无谓重载整页插件。

## 四、隔离调试实例（lfdev，端口 3081）

不影响桌面版，同时挂产品套件和 `test-suite`。可传 `-Port <空闲端口>` 换端口：

```powershell
pwsh -File scripts/lfdev.ps1 install    # link: 装两个套件，并清理旧悬空链接
pwsh -File scripts/lfdev.ps1 restart    # 重启实例
pwsh -File scripts/lfdev.ps1 url        # 打印访问地址
pwsh -File scripts/lfdev.ps1 verify     # 核验 boot payload 含全部 client 插件
pwsh -File scripts/lfdev.ps1 stop
```

脚本默认读 `D:\deepseekharness\DeepSeek Harness.exe` 与 `app.asar` 内的
`dsh/node_modules/@deepseek-ai/dsh/lib/bin.js`，换安装位置时用 `$env:DSH_EXE` / `$env:DSH_BIN` 覆盖。
README §2 给的 `$env:DSH_BIN` 指向同包内的 `dsh-desktop-host/lib/cli.js`——两条路径在 asar 里都存在，
任选其一都能拉起实例。新增 client 插件后要把它加进脚本的 `$ExpectedClientPlugins`，`verify` 才会校验到。

> **`app.asar` 内部路径不能用 `Test-Path` 判断**：`D:\deepseekharness\resources\app.asar\dsh\...`
> 这类路径对 `Test-Path`、`Get-Item`、资源管理器一律返回「不存在」，因为 asar 是单个装箱文件，
> 只有 Electron / Node 的 asar 读取层能进去。`Test-Path` 报 False **不代表路径写错**，
> 别据此去改 `$env:DSH_BIN`。要确认某个入口是否真的在包里，就读 asar 头部 JSON 走一遍文件树。

## 五、自检清单

出问题时按这个顺序跑，基本能定位到是哪一层坏了：

```powershell
pnpm install --offline --frozen-lockfile --trust-lockfile   # 依赖链
pnpm run typecheck                                          # 源码/模块解析
pnpm run build                                              # 产物
pnpm run check:artifacts                                    # 产物语法 + 打包清单路径
pnpm run pack:workbench                                     # 打包归档（verify 已含这一步）
pnpm run test                                               # 行为
```

全绿但仍然看不到界面 → 问题在挂载层，回到 §3.4。

### 5.1 按插件验证（内环，日常开发用这个）

项目是完全插件化的：每个 `plugins/*` 都是独立 DSH 插件，插件之间只经 Cordis 服务与 `ctx.folioRuntime` 动作协作，没有跨插件 `import`。所以改一个插件**不需要**跑全量套件——全量只留给带 `v*` 标签的发布提交。

```powershell
pnpm test:plugin base-thumbs-host                    # 只跑这个插件的测试（2–4s）
pnpm typecheck:plugin base-thumbs-host               # 只做「该插件 + 它的传递依赖」的类型检查（1–2s）
pnpm test:plugin @folio/workspace-projects-ui        # 包名也认；libs/ 下的库同样适用
pnpm test:workspace projects                        # 只装配项目库、依赖和场景指定的可选扩展
pnpm test:workspace                                 # 逐个装配八个工作区
node scripts/scope.mjs list                          # 列出所有可用的插件名
pnpm test:changed                                    # 只跑与当前 git 改动相关的测试（日常改动的中间档）
pnpm test:server / pnpm test:ui                      # 按运行环境分层（node / happy-dom）
pnpm run verify                                      # 全量：typecheck + build + 产物语法 + 打包归档 + 全部测试
```

> `pnpm test:changed` 是 vitest 的 git 比对模式，**不能再接路径过滤**（路径会被当成 `git diff` 的 revision）。要按插件收窄请用 `test:plugin`。

三层内环的分工与实测耗时（本机）：

| 范围 | 命令 | 耗时 | 什么时候用 |
|---|---|---|---|
| 单插件 | `test:plugin` / `typecheck:plugin` | 0.6–4s | 改一个插件的实现与测试时（日常默认） |
| 按环境层 | `test:server` / `test:ui` | ~8s / ~17s | 改了共享 UI 原子或 Host 侧公共逻辑 |
| 全量测试 | `test` | ~25s | 改了契约层或跨插件动作契约时 |
| 全量门禁 | `verify` | ~50s | **只在打 `v*` 标签发布前**（`release.bat` 已内置） |

**局部检查覆盖不到的三种改动**（范围要放大到 `pnpm test`）：

1. **改 `libs/base-contract`**：它是所有插件的编译期依赖，`typecheck:plugin` 只覆盖被改插件的传递依赖，其他插件的消费点不会被检查。
2. **改 Host 动作的入参/返回结构**：RPC 是字符串寻址的，消费方拿不到编译期检查，只有跨插件集成测试（`archive-host.test.ts` 这类会真实组起 5 个插件的用例）能发现。
3. **改打包相关的东西**（`dsh.client` 声明、`external`、新增依赖）：有些问题只在 bundle 阶段暴露——例如一个 `export * from '@folio/base-contract'` 的转发壳会把 React 拖进 Host 产物，类型检查和单插件测试都是绿的。这类改动顺带跑一次 `pnpm run build` 即可，不必上 `verify`。

**全量门禁的触发点是发布，不是提交**：`release.bat` 在第 4 步跑 `pnpm run verify`（含打包归档），通过后才 commit + tag + push（除非显式 `--skip-verify`）；GitHub Actions 只监听 `v*` tag，会在 CI 里再跑一遍。所以日常 `git commit` / `git push` 不含标签时，不需要全量。

> 已知的单插件 tsc 误报：`workspace-files-ui` / `workspace-materials-ui` 这类间接引入 cordis 的界面插件，会报一条 `libs/base-contract/src/index.ts(21): Interface 'Context' incorrectly extends ... 'effect'`。全量 tsc 为绿，`scope.mjs` 会把它降级成警告而不是失败；真错误照常报红。

#### 按工作区隔离装配

工作区 ID 为 `files`、`active-projects`、`canvas`、`materials`、`projects`、`monitor`、`search`、`tracedraw`。改工作区的服务依赖、工作区间共享能力或功能扩展启停时，运行对应的 `pnpm test:workspace <ID>`。不带 ID 会逐个运行，它也随 `pnpm test` 执行。

每个用例在全新的 Cordis 实例和临时数据目录里，根据默认清单的 `dependsOn` 及 DSH Client 的 `inject`、`external` 安装选中的插件入口。无关插件和可选扩展在核心用例中不装载。可选扩展用例会挂载和卸载归档、Eagle 补图或画板 Eagle 链接，验证对应动作和界面扩展随之消失，工作区核心能力继续可用。

文件浏览器与进行中项目检查是否使用同一组中区、检查器和底栏组件，以及目录动作是否归共享文件 Host。物料与 TraceDraw 检查共享全局物料数据、同 ID 项目的作用域隔离和共享服务卸载后的行为。任务监控从共享任务服务读取记录，无需启用提交任务的业务工作区。文件浏览器和项目库各有一条 happy-dom 渲染测试，经实际 LocalFolio RPC 路由读取数据。

新增产品工作区时，在 `tests/workspaces/workspace-assembly.test.ts` 加入其装配场景。桌面宿主、真实 MCP 和外部程序交互仍按 §5.2 验收。工作区测试不会修改 DSH 已安装插件或现用配置。

### 5.2 真机验收清单（起一次实例就能跑完）

自动化测试覆盖不到「插件真的挂进 DSH」这一段，每次改到外壳、界面或多插件协作时按这个清单手工过一遍：

```powershell
pwsh -File scripts\lfdev.ps1 install     # 只在套件清单变更后需要
Start-Process pwsh -ArgumentList '-NoProfile','-File','scripts\lfdev.ps1','restart' -WindowStyle Hidden
Start-Sleep -Seconds 12
pwsh -File scripts\lfdev.ps1 url         # 拿到带 token 的地址
pwsh -File scripts\lfdev.ps1 verify      # 22 个 client 插件全部进 boot payload
```

> `restart` 不要在当前终端前台跑：被拉起的 Electron 进程会持有 stdout 管道，命令看起来像卡住。用 `Start-Process` 脱离，或直接跑 `stop`。

浏览器打开 `url` 后逐条确认：

| 检查点 | 期望 |
|---|---|
| 标题栏「LocalFolio」按钮 | 点开进入工作台，顶部工作区栏列出全部工作区，无白屏 |
| 项目库 → 项目卡片 | 分类、标签、`已 AI 提取` / `已 ZPAQ 归档` 图标徽章正常（徽章是图标，`innerText` 里看不到） |
| 项目库 → 右侧 Inspector 的「AI 智能整理」 | 已分层项目显示「人工标签 N / AI 标签 M（仅 AI K）/ provider/model」与「清空 AI 内容」；旧清单显示「旧版本提取，尚未分层」提示且无清空按钮 |
| 画板 → 画板 ⋮ → 删除画板 | 先弹确认对话框；确认后先收到一次 409（`confirmation_required`），随后自动带挑战重试并删除成功，列表刷新 |
| 文件浏览器 | 文件条目显示分类（图片 / 文档 / 设计工程…），`.cdr` `.psd` 归设计工程、`.log` `.txt` 归文档 |

最后 `pwsh -File scripts\lfdev.ps1 stop`，并确认 3081 端口释放。

## 附：本机实测环境

| 项 | 值 |
|---|---|
| Node.js | v24.18.0 |
| pnpm（PATH 上） | 11.6.0 |
| pnpm（profile 安装实际调用） | 11.28.5 |
| DSH | 0.2.2-rc.5 |
| profile | `desktop`（`$env:DSH_PROFILE_DIR`） |
| `DSH_HOME` | `C:\Users\Administrator\.dsh` → Junction 到 `D:\dsh_data` |

README §2 记录的对齐目标是 pnpm 10.28.0；本机 11.x 实测可正常构建、测试与安装。
