# 架构

本文描述 RoamDir 的前后端架构与内部实现。产品功能请参阅[中文项目说明](README.md)。

## 进程模型

RoamDir 是单个 Tauri 进程。Rust 侧掌管文件系统、Git 和 SQLite；webview 侧掌管渲染
和交互。两者只通过带类型的 IPC 边界通信，别无他途。

```text
Webview（React 19 + Mantine 9）
├── app/          应用外壳、Provider、快捷键、文件变更监听
├── features/     目录树、文件、终端、Git、仓库、工作树
├── components/   通用界面组件
├── lib/          IPC 客户端、路径、格式化、高亮与预览
└── stores/       由多个 slice 组成的 Zustand store
        │
        │ 类型化 invoke()、camelCase JSON、结构化错误
        ▼
Rust 核心（src-tauri/src）
├── commands/     IPC 命令，按领域划分模块
├── scope.rs      路径授权策略
├── scan.rs       目录遍历、忽略规则与计数
├── git*.rs       Git 检测、执行、查看与操作
├── images.rs     图片格式检测与内联预览数据
├── pdf.rs        PDF 检测与内联预览数据
├── watch.rs      notify 监听、防抖与 fs://changed 事件
├── store.rs      SQLite 持久化
├── platform.rs   系统文件管理器、终端、打开文件及外部链接
└── terminal.rs   PTY 会话与终端输出事件
```

## 前端

### Store 布局

Zustand store 由若干彼此独立的 slice 组合而成。每个 slice 负责一个关注点，声明
自己的状态和 action；`stores/app-store.ts` 把它们合并成一个 store。

| Slice | 负责 |
|---|---|
| `root-slice` | 已注册的根目录、当前根目录、启动引导 |
| `tree-slice` | 扫描得到的树、展开状态、目录加载、重新扫描 |
| `selection-slice` | 聚焦路径、多选、锚点 |
| `preview-slice` | 右侧面板的标签页 |
| `status-slice` | 每个仓库的 Git 状态、轮询与事件刷新 |
| `ui-slice` | 视图模式、过滤器、首选项、面板可见性 |

因为每个 slice 都能看到合并后的 store，一个 action 可以通过 `get()` 跨 slice
调用，而不必 import 另一个 slice 的实现。selection slice 会在选择发生变化时
打开一个预览标签页，因此无论从哪个入口进入——目录树、spotlight、仓库视图——
最终都落在同一个地方。

### 预览标签页

右侧面板是分页签式的。`stores/preview-tabs.ts` 是标签页列表的一个小型纯模型，
因此相关行为可以在没有 DOM 的情况下测试：

- 一个 **preview tab** 跟随当前选择。选中另一个条目会替换它，因此浏览时标签页
  不会越积越多。
- 一个 **pinned tab** 保留自己的路径。把预览标签页固定时，会把它的路径移交给
  一个已固定的标签页并腾出预览位，因此下一次选择会在固定标签页旁边打开一个
  新的预览标签页。
- 预览标签页只容纳一个条目：取消固定某个标签页会把它移回预览位，而它替换掉的
  那个预览标签页会被丢弃。

面板显示当前活动的标签页，所以选择继续移动时，已固定的标签页仍保留其内容。
点击标签页也会移动目录树中的选择，因此目录树和面板永远不会指向不同的路径。

### 状态放在哪里

| 状态 | 存放位置 |
|---|---|
| 根目录、首选项、操作历史 | SQLite |
| 已展开的目录、当前根目录、视图模式 | `localStorage` |
| 扫描结果、树节点、选择、状态 | 内存（Zustand） |
| Git 查看器数据（改动、日志、refs、diff） | React Query 缓存 |
| 文件预览（源码、图片、Markdown 图片、PDF） | React Query 缓存，以 `preview` 为键前缀失效 |
| 终端标签页与 xterm 缓冲区 | 内存（面板中的 React state）；shell 进程则运行在 Rust 侧 |

### 渲染目录树

目录树可能容纳上万行，因此它用 `@tanstack/react-virtual` 做虚拟化。两个属性
让可见列表保持轻量：

- 行列表按树的形状做记忆化，而不是按状态映射表做。因此一次状态轮询不会重建
  每一行；只有受影响的行才会重新渲染。
- `TreeRow` 经过记忆化，并接收稳定的回调，因此 store 的变化只会让 props 确实
  发生变化的那些行重新渲染。

### 路径语义

所有路径包含关系检查都放在 `lib/paths.ts` 中。这些规则能识别分隔符（`/` 和 `\`
都被接受）并且对边界安全：`/root` 不包含 `/rootother`。不要自己手写 `startsWith`
检查——在 Windows 上它是错的，在共享前缀上也是错的。

### 渲染内容

`lib/preview.ts` 根据路径挑选查看器。详情面板只取该查看器需要的内容，而每个
预览查询键都共享 `preview` 前缀，因此一次文件系统事件或一次 Git 操作就能让
源码、图片、Markdown 图片和 PDF 数据同时失效。

| 类型 | 后端 | 前端 |
|---|---|---|
| 文本 | `read_file_preview`（512 KB） | TextMate 源码视图，使用代码主题的颜色，支持换行和复制 |
| 图片 | `read_image_preview`（8 MB） | 由 base64 提供的 `<img>`，可在适应尺寸与原始尺寸之间切换 |
| Markdown | `read_file_preview` | `react-markdown` + `remark-gfm`；原始 HTML 会被解析并消毒；代码块使用与源码视图相同的语法文件做高亮；相对图片通过 `read_image_preview` 获取；可切换渲染视图与源码 |
| HTML | `read_file_preview` | `<iframe sandbox="">`，并剥离 `<meta http-equiv="refresh">` 和 `<base>`；脚本、表单、弹窗和顶层跳转均被禁用 |
| PDF | `read_pdf_preview`（32 MB） | `pdfjs-dist` legacy 构建，一次只栅格化一页，支持翻页、缩放和适应窗格 |

渲染型查看器刻意保持保守：

- Markdown 的原始 HTML 使用 GitHub 的 schema 进行消毒；id 会被加上
  `user-content-` 前缀，片段链接也相应改写。
- Markdown 的图片源相对于文档目录解析，并通过与其他所有读取相同的 scope 检查
  来获取。远程图片不会被获取；CSP 不允许它们。
- HTML 在完全沙箱化的 frame 中渲染，因此仓库无法在应用里运行脚本。应用 CSP
  （`default-src 'self'` 且不允许 `https:` 来源）也会拦截远程样式表、图片和字体。
- PDF.js 以 `isEvalSupported: false` 运行。worker、CMap 和标准字体目录都是本地
  资源：一个小型 Vite 插件在开发服务器启动和构建启动时把 `pdfjs-dist/cmaps` 和
  `pdfjs-dist/standard_fonts` 复制到被忽略的 `public/pdfjs` 目录。worker 从产出的
  资源中获取，并通过 Blob 启动。这是有意为之：PDF.js 会比较 `URL.origin`，而
  `tauri://localhost` 页面即便 webview 把它当作应用来源，它报告的 URL origin
  仍是 null，那会让 PDF.js 走上一条导入自定义协议的 Blob 包装路径。因此生产环境
  的 CSP 允许 `worker-src 'self' blob:`。
- 链接通过 `open_url` 打开，它只接受 `http`、`https` 和 `mailto`；其他所有协议在
  操作系统看到之前就被拒绝。`open` 接收 URL 作为参数（Windows 上是 ShellExecute），
  从不经过 shell。

### 集成终端

目录导航始终占据左侧完整高度。右侧扩展区上方承载详情与提交面板，下方承载可
独立调整高度的终端。`app/Workspace.tsx` 在左右分栏的右侧嵌套上下分栏，因此调整
终端不会压缩目录树的高度。全部扩展关闭后目录铺满工作区；收起终端会保留 shell
会话。终端采用懒加载：`@xterm/xterm`、fit 插件和 web-links 插件只有在面板被打开
时才进入 bundle。

- `features/terminal/TerminalPanel.tsx` 负责最多八个标签页、一对 Tauri 事件监听
  器，以及新标签页的 cwd（选中文件的父目录、当前根目录，或来自目录树右键菜单的
  `openTerminalAt` 请求）。
- `TerminalView.tsx` 负责一个 xterm 实例，把它适配到面板，发送输入和 resize
  通知，并在别的标签页获得焦点时仍让隐藏标签页的缓冲区存活。
- `terminal-workspace.ts` 是标签页编号、活动标签页选择、标题更新和标签页上限的
  一个小型纯 reducer。把它放在组件之外，可以让关闭/相邻的行为在没有终端的情况下
  也可测试。
- `terminal-theme.ts` 保存 xterm 调色板；终端是纯文本界面，因此它使用与代码预览
  相同的深色调色板。

## 后端

### IPC 接口

每个命令都放在 `commands/` 中，按领域拆分：

| 模块 | 命令 |
|---|---|
| `commands/roots.rs` | 根目录管理与扫描 |
| `commands/tree.rs` | 目录列表、文件操作、预览、启动 IDE |
| `commands/git_read.rs` | 状态、详情、改动、日志、提交、diff、refs、stash、预检 |
| `commands/git_write.rs` | 带类型的 Git 操作分发器和操作历史 |
| `commands/prefs.rs` | 首选项与运行时信息 |
| `commands/themes.rs` | 主题与图标主题的读取、导入和移除 |
| `commands/terminal.rs` | pty 生命周期、输入与 resize |

命令的**名称**、**参数**和 **JSON 结构**都是公开契约。`src/lib/ipc.ts` 和
`src/lib/types.ts` 依赖它们。`commands/mod.rs` 重新导出每个命令，因此
`generate_handler![commands::list_roots, …]` 能原样解析。

### IPC 命令参考

命令在 `src-tauri/src/lib.rs` 中注册，前端封装位于 `src/lib/ipc.ts`。

| 命令 | 用途 |
|---|---|
| `list_roots` | 列出已注册的根目录 |
| `add_root` | 注册一个新的根目录 |
| `remove_root` | 注销一个根目录 |
| `rename_root` | 重命名已注册根目录的显示名称 |
| `touch_root` | 把一个根目录标记为最近打开（决定排序） |
| `scan_root` | 扫描一个根目录并返回拓扑摘要 |
| `list_dir` | 列出一个目录下的条目（懒加载） |
| `refresh_path` | 绕过内存缓存，重新列出一个目录 |
| `get_git_statuses` | 对多个路径批量执行 `git status --porcelain=v2` |
| `get_git_status` | 单个路径的 Git 状态 |
| `get_repo_detail` | 单个仓库或工作树的元数据 |
| `get_repo_family` | 公共 Git 目录背后的工作树族 |
| `watch_root` | 开始监听一个根目录 |
| `unwatch_root` | 停止监听一个根目录 |
| `get_preferences` | 读取已保存的偏好设置 |
| `set_preferences` | 持久化偏好设置 |
| `list_themes` | 列出可用的界面、代码与图标主题 |
| `read_theme_file` | 读取已安装的主题文件 |
| `read_theme_asset` | 读取已安装主题的资源 |
| `read_theme_source` | 读取待导入的主题源文件 |
| `themes_directory` | 返回本地主题目录 |
| `import_theme` | 导入主题及其资源 |
| `remove_theme` | 移除用户安装的主题 |
| `get_runtime_info` | 应用版本、Git 版本、平台、架构、数据目录、监听状态 |
| `reveal_path` | 在系统文件管理器中显示某个路径 |
| `open_in_terminal` | 在某个路径打开系统终端 |
| `get_git_changes` | 工作树与暂存区的变更 |
| `get_git_log` | 一页提交日志 |
| `get_git_commit` | 单个提交的详情 |
| `get_git_diff` | 某个范围的 diff（工作区 / 暂存区 / commit / untracked） |
| `get_git_refs` | 分支、远程与标签 |
| `get_git_file_history` | 单个文件的提交历史（仅后端——尚无界面） |
| `get_git_stashes` | stash 条目 |
| `preflight_worktree_remove` | 检查工作树能否被安全删除 |
| `run_git_operation` | 执行一个类型化的 `GitOperation` |
| `list_operations` | 最近的写操作历史 |
| `open_file` | 用系统默认应用打开文件 |
| `open_url` | 打开渲染文档中的 http(s) 或 mailto 链接 |
| `trash_path` | 优先移入系统废纸篓，返回实际结果 `trashed` 或 `deleted` |
| `read_file_preview` | 为应用内预览读取文件（512 KB 上限） |
| `read_image_preview` | 为内联显示读取图片（8 MB 上限） |
| `read_pdf_preview` | 为应用内查看器读取 PDF（32 MB 上限） |
| `list_editors` | 检测本机安装的 IDE |
| `open_in_editor` | 在检测到的 IDE 中打开某个路径 |
| `list_open_with_apps` | 列出适用于当前路径的应用 |
| `list_builtin_open_with_apps` | 列出全部内置“打开方式”建议，供设置页管理 |
| `open_with_app` | 使用指定应用打开路径 |
| `create_directory` | 新建一个文件夹 |
| `rename_path` | 重命名文件或目录 |
| `move_path` | 移动条目到目标目录，遇到同名条目时返回错误 |
| `start_file_drag` | 用真实文件路径和条目预览图启动系统拖拽 |
| `file_drag_viewport_origin` | 在 macOS 上读取网页可视区域的原点，用于拖拽命中 |
| `duplicate_path` | 创建文件或目录的副本 |
| `force_delete_path` | 永久删除，不经过废纸篓，也不做 Git 预检 |
| `terminal_open` | 在某个目录启动 shell 并挂接一个 pty 会话 |
| `terminal_write` | 向终端会话发送输入 |
| `terminal_resize` | 调整 pty 尺寸（列 × 行） |
| `terminal_close` | 终止一个终端会话 |
| `terminal_ack` | 确认已消费的终端输出 |
| `terminal_diagnostics_set` | 开启或关闭本地终端诊断 |
| `terminal_diagnostics_snapshot` | 读取本地终端诊断快照 |
| `terminal_diagnostics_clear` | 清空本地终端诊断 |

`run_git_operation` 接收类型化的 `GitOperation`，例如：

```ts
{ kind: 'stage', payload: { repo, paths: ['src/app.ts'] } }
{ kind: 'commit', payload: { repo, message, amend: false } }
{ kind: 'create_worktree', payload: { repo, path, branch, createBranch: true, base: 'HEAD' } }
```

### 路径授权

`scope.rs` 保存着“这个路径可以被改动吗？”的唯一策略。它把一个路径归类为以下
之一：

- **位于已注册的根目录中**——允许读取和写入；
- **扫描过程中发现的已知工作树或公共 Git 目录**——允许读取，包括工作树根目录
  之下的文件；写入则被限制在工作树根目录本身；
- **不在 scope 内**——拒绝。

每个读命令和写命令都要经过这一归类。`.git` 目录永远不是合法的预览目标。

### 终端会话

`terminal.rs` 负责 pty，而不是 UI。一个会话就是 `AppState::terminals` 中的一个
`TerminalSession`：

- 工作目录通过 `scope.rs` 解析，与读取文件完全一样；如果传入的是文件路径，
  shell 就在它的父目录中启动；
- 在 macOS 上，程序使用目录服务中配置的账户登录 shell，失败时回退到 `$SHELL`；
  其他 Unix 系统使用 `$SHELL`。已知 shell 以 `-l` 启动；Windows 使用
  PowerShell/COMSPEC。前端不能选择程序；
- `CommandBuilder` 设置 `TERM=xterm-256color`、`COLORTERM=truecolor` 和一个
  `TERM_PROGRAM` 标记。它继承其余环境变量，包括用户的 locale；
- 读取线程每次最多读取 8 KiB，并发出 base64 编码的 `terminal://output` 事件；
  另一个等待线程回收子进程、等待读取线程排空，然后发出带退出码的
  `terminal://exit`；
- `terminal_write` 每次调用上限为 1 MiB，且在 pty 写入阻塞期间不会持有会话
  映射；`terminal_resize` 把 pty 限制在 2–1000 列与 2–1000 行；
- 关闭标签页会杀死它的 shell；`RunEvent::Exit` 会调用 `close_all`，因此从托盘
  退出不会留下孤立的 shell 进程。

### 运行 Git

`git_exec.rs` 是唯一会派生进程的地方：

- 参数以 argv 数组传递，绝不经过 shell；
- 环境是固定的（`GIT_TERMINAL_PROMPT=0`、`LC_ALL=C`、`core.quotepath=false`、
  `color.ui=false`）；
- 每个子进程都有一个 **超时**——写操作 120 秒，读操作 30 秒；
- stdout 和 stderr 通过**有上限**的读取器捕获，一旦达到上限就杀掉子进程，因此
  无论 Git 产出多少，内存都保持有界。

用户提供的名称（分支、标签、远程）在到达 Git 之前会先被校验。单靠
`check-ref-format` 并不够：它会接受 `refs/tags/-d`，所以以 `-` 开头的名称会被
显式拒绝。

### 文件与 Git 写操作

- **从目录树删除条目**时，先检查选中目录及其子目录中的关联工作树，然后将整个条目移入系统废纸篓。用户可以在 Git 清理元数据前将工作树恢复到原路径。仅在系统明确报告不支持废纸篓时才回退到永久删除，其他错误会显示给用户。注册根目录及其父目录受到保护。
- **勾选强制永久删除**会跳过 Git 预检。永久删除关联工作树后，仅在双向路径仍能确认归属时才清理该工作树的管理元数据。删除符号链接只移除链接本身。
- **工作树删除**：未提交改动（包括 submodule 改动）会阻止常规删除。已锁定的工作树自动解锁，未推送的提交允许删除且分支会保留。工作树移除界面始终传入 `force: false`，将来调用后端强制移除分支时须提供自己的确认步骤。
- **丢弃改动**：用 `git restore` 还原已跟踪文件，丢弃的修改无法通过应用恢复；未跟踪文件移入系统废纸篓。
- **分支删除**：默认使用 `git branch -d`，显式选择强制删除后才使用 `-D`。
- 新工作树的目标路径须位于已注册根目录内。写操作记录在 SQLite 操作历史中。

### Git 拓扑检测

检测层只读取文件系统元数据，不会调用 Git 可执行文件：

| 类型 | 判定 |
|---|---|
| `repository` | `.git` 是目录；或 `.git` 是指向普通 Git dir 的文件 |
| `worktree` | `.git` 是指向 `<common>/worktrees/<id>` 的文件，且存在 `commondir` |
| `submodule` | `.git` 是指向 `.git/modules/...` 的文件，且没有 `commondir` 标记 |
| `bare` | 没有 `.git`，但存在 `HEAD` + `objects/` + `refs/`，且 `core.bare=true` |
| `broken` | `.git` 链接的目标缺失或无法解析 |
| `directory` | 以上都不满足 |

额外处理：相对 `gitdir` 路径、空格、CRLF、BOM、规范化路径、外部主仓库、bare 仓库的工作树、detached HEAD、不跟随的符号链接、权限被拒绝的路径，以及可清理的工作树。

### 目录扫描

初始扫描会遍历 `root + scanDepth` 层（默认 1），并且绝不深入 Git 检出。更深的
目录在用户展开时才被懒加载。

### 保持目录树同步

三种机制，从最快到最慢：

1. **文件系统事件**——`notify` 监视当前根目录。事件会做防抖（Rust 中 450 毫秒，
   webview 中 600 毫秒），并且只重新加载受影响的目录及其父目录。目录树绝不会被
   整体重建。
2. **状态轮询**——一批轮转的仓库按间隔刷新，窗口隐藏时跳过轮询。
3. **对账**——定期以及窗口重新获得焦点时，对已展开的目录做一次轻量遍历，用来
   覆盖 FSEvents 不可靠的文件系统。

## 测试

| 测试套件 | 命令 | 范围 |
|---|---|---|
| 前端 | `pnpm test` | 纯逻辑（路径、diff 解析、图布局、高亮）、store、预览查看器和终端工作区 |
| Rust | `cd src-tauri && cargo test` | 拓扑检测、Git 流程、文件/PDF 预览、PTY 往返、外部链接校验、IDE 检测 |

CI 会在 Linux、macOS 和 Windows 上运行类型检查、lint、格式检查、前端测试、生产
构建、`cargo fmt --check`、`cargo clippy -D warnings` 和 `cargo test`。

## 新增一个 Git 操作

四个位置，按这个顺序：

1. `src/lib/types.ts`——给 `GitOperation` 联合类型加一个变体。
2. `src-tauri/src/git_ops.rs`——实现它，并校验每一个参数。
3. `src/lib/ipc.ts`——如果它需要自己的命令，就把它暴露出来。
4. `README.md` 和 `docs/README.md`——更新功能说明。

## 新增一个命令

1. 在对应的 `commands/*.rs` 模块中实现它，返回 `AppResult<T>`。
2. 在触碰文件系统之前，把任何路径参数都过一遍 `scope.rs`。
3. 在 `lib.rs` 中注册它，并把它加到 `src/lib/ipc.ts` 的 `ipc` 对象里。
4. 如果它跨越了边界，就加一个类型到 `src/lib/types.ts`。
5. 更新本文的 [IPC 命令参考](#ipc-命令参考)。
