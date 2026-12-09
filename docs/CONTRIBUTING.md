# 为 RoamDir 贡献

欢迎为 RoamDir 贡献。小而聚焦的 pull request 更容易审查。

## 环境要求

| 工具 | 最低版本 | 说明 |
|---|---|---|
| Node.js | `>=22.12.0` | Vite 8 和 Vitest 5 的开发环境要求 |
| pnpm | 10.x | `corepack enable` 会从 `package.json` 中读取锁定的版本 |
| Rust | 1.92 | `rust-toolchain.toml` 跟踪 stable，最低版本由 `src-tauri/Cargo.toml` 声明 |
| Git | 2.30（推荐 2.40+） | `scripts/create-fixtures.sh` 需要 2.38.1+ |

平台相关的系统依赖：

- **macOS**——Xcode Command Line Tools。`rusqlite` 以 `bundled` feature 构建，
  因此需要一个 C 编译器。
- **Linux**——`libwebkit2gtk-4.1-dev libayatana-appindicator3-dev libdbus-1-dev librsvg2-dev libxdo-dev libssl-dev pkg-config build-essential`
- **Windows**——WebView2 运行时、MSVC Build Tools、Rust 的 `msvc` toolchain

## 快速开始

在项目根目录执行：

```bash
pnpm install
pnpm tauri dev
```

第一次 Rust 构建需要 10–15 分钟；之后的启动只需 1–3 秒。Vite 通过 `strictPort`
锁定在 **1420** 端口，因此该端口上如果被别的进程占用，开发服务器就会启动失败。

## 构建与打包

在仓库根目录执行：

```bash
pnpm install
pnpm app:build
```

Tauri 构建会先执行前端构建。macOS 可使用 `pnpm app:build --bundles app` 仅生成应用包，
避免 DMG 打包时的 Finder 自动化权限问题。

应用包位于 `src-tauri/target/release/bundle/macos/RoamDir.app`。可将它拖入“应用程序”，
或执行：

```bash
ditto src-tauri/target/release/bundle/macos/RoamDir.app /Applications/RoamDir.app
open /Applications/RoamDir.app
```

在更新前退出旧版本。开发时可预设根目录：
`ROAMDIR_STARTUP_ROOT=/path/to/project pnpm tauri dev`。
构建后的可执行文件也支持 `--root /path/to/project`。

首次安装和编译需要 npm 与 crates.io 网络访问；之后可使用已缓存的依赖。

### 在 GitHub 发布正式版或测试版

把包含发布工作流的提交打上 tag 并推送到 GitHub，即可触发三平台打包。例如：

```bash
git tag v0.1.0-beta.1
git push origin v0.1.0-beta.1
```

任意 tag 名均可触发。同名 GitHub Release 会在四个附件就绪后发布；`vX.Y.Z` 标记为最新正式版，其他 tag（例如 `vX.Y.Z-beta.1`）标记为 **Pre-release**。
安装包的内置版本号来自项目配置，tag 决定 Release 名称。正式发布可在 `docs/releases/<tag>.md` 中提供版本说明。已有公开版本的重跑仅补充缺少的附件，不修改其状态。

打包前，Actions 会扫描该 tag 的提交历史、依赖锁文件、源码和工作流。Gitleaks 通过后才会启动打包。
其余三项的扫描结果可在本次 Actions 运行的 **Summary** 和 **security-reports** 下载附件中查看。
也可以单独运行 **Repository security scans** 工作流。
在 Actions 中手动运行 **Release builds** 可以验证所选分支的三平台安装包。产物会上传到该次运行的附件。

| 平台 | 安装包附件 |
| --- | --- |
| macOS 13+ | Apple 芯片（ARM64）版 `.dmg`。tag 构建使用公司 Developer ID 签名，公证通过后附加票据并验证。手动运行工作流生成 ad-hoc 签名的测试包。 |
| Windows x64 | 未签名的 NSIS 安装程序 `*-setup.exe`。 |
| Linux x64 | `.AppImage` 和 `.deb`。 |

#### 首次配置 macOS 发布凭据

在钥匙串访问的「我的证书」里，将团队 `HZ49BJQD92` 的 **Developer ID Application** 签名身份连同私钥导出为带密码的 `.p12`。在仓库的 **Settings → Secrets and variables → Actions → Repository secrets** 中添加以下四项。

| Secret | 值 |
| --- | --- |
| `APPLE_CERTIFICATE` | `.p12` 文件的 Base64 内容，可用 `base64 -i /path/to/dirdeck-developer-id.p12 \| pbcopy` 复制。 |
| `APPLE_CERTIFICATE_PASSWORD` | 导出 `.p12` 时设置的密码。 |
| `APPLE_ID` | 有权代表公司团队提交公证的 Apple 账号邮箱。 |
| `APPLE_PASSWORD` | 该 Apple 账号生成的 [App 专用密码](https://support.apple.com/zh-cn/102654)。 |

macOS 构建在签名、公证、票据校验或 Gatekeeper 检查失败时会阻止 GitHub Release 发布。同一运行的日志记录 Apple 公证提交 ID。发布任务使用 GitHub Actions 自带的 `GITHUB_TOKEN`。

## 测试固件

`scripts/create-fixtures.sh` 会搭建一套一次性的 Git 拓扑——主仓库、linked
worktree、已锁定 / detached / 可清理的工作树、一个 bare 仓库、一个 submodule、
一个嵌套仓库、一个外部主仓库、一个损坏的 `.git` 链接，以及一个符号链接：

```bash
bash scripts/create-fixtures.sh /tmp/dirdeck-fixtures
```

然后把 `/tmp/dirdeck-fixtures` 添加为 RoamDir 中的一个根目录。

## 界面翻译

翻译词条位于 `src/lib/locales/`。新增界面文案时，先在 `en.json` 添加一个按功能分组的稳定键，再将同一个键加到其他语言文件。调用 `useI18n().t('feature.key')` 渲染文案；在非 React 代码中使用 `t('feature.key')`。

译文可以调整 `{name}`、`{count}` 等占位符的顺序，但不能省略或修改占位符的名称。需要保留内联格式（例如 Git 命令）时，使用 `Trans` 传入 React 节点，而不要把句子拆成几段。测试会检查各语言的键和占位符是否一致。

## 开发命令

| 命令 | 作用 |
|---|---|
| `pnpm dev` | 只启动 Vite 开发服务器（没有 Tauri API——适合纯 UI 开发） |
| `pnpm dev:workspace` | 在 `http://127.0.0.1:1421` 预览完整工作区，使用示例数据与模拟终端，不执行文件或 shell 操作 |
| `pnpm tauri dev` | 启动带热重载的完整桌面应用；会先运行 `pnpm dev` |
| `pnpm typecheck` | 对前端执行 `tsc --noEmit` |
| `pnpm lint` / `pnpm lint:fix` | 对前端运行 ESLint；`lint:fix` 会应用可修复的规则 |
| `pnpm format` / `pnpm format:check` | 用 Prettier 格式化前端；`format:check` 只做检查 |
| `pnpm test` | 单次运行前端 Vitest 测试套件 |
| `pnpm test:watch` | 以监听模式运行前端 Vitest 测试套件 |
| `pnpm coverage` | 运行 Vitest 测试套件并生成 v8 覆盖率报告（HTML 输出到 `coverage/`） |
| `pnpm check` | 一次性完成类型检查、lint、格式检查、测试和生产构建 |
| `pnpm build` | 类型检查，并把前端生产构建输出到 `dist/` |
| `pnpm app:build` | 重映射 Rust 源文件路径并生成发布包 |
| `pnpm preview:code` | 构建并启动代码视图的预览页，使用真实的主题和语法文件 |
| `cd src-tauri && cargo fmt --all` | 格式化 Rust 源码 |
| `cd src-tauri && cargo clippy --all-targets -- -D warnings` | 对 Rust 源码执行 lint；警告视为错误 |
| `cd src-tauri && cargo test` | 运行 Rust 测试套件 |
| `cd src-tauri && cargo build` | 构建下方辅助命令所用的调试版二进制 |
| `bash scripts/create-fixtures.sh <dir>` | 构建可复现的 fixture 目录树 |
| `src-tauri/target/debug/dirdeck --scan <root>` | 以 JSON 输出扫描摘要 |
| `src-tauri/target/debug/dirdeck --dump <root>` | 以 JSON 输出摘要以及懒加载的目录列表 |
| `src-tauri/target/debug/dirdeck --git-dump <repo>` | 以 JSON 输出变更、refs、log、stash、提交详情和 diff |
| `src-tauri/target/debug/dirdeck --preview <file>` | 以 JSON 输出文件预览，包含二进制和截断标记 |
| `src-tauri/target/debug/dirdeck --editors` | 以 JSON 输出本机检测到的 IDE |

`--scan`、`--dump`、`--git-dump`、`--preview` 和 `--editors` 严格只读：它们绝不会改动所检查的仓库。

> Vitest 相关脚本只是薄封装：`pnpm test` 运行 `vitest run`，`pnpm test:watch` 运行 `vitest`，`pnpm coverage` 运行 `vitest run --coverage`。直接调用 Vitest（`pnpm vitest run`）同样可用。

CI 会在 Linux、macOS 和 Windows 上运行类型检查、lint、格式检查、前端测试、构建以及 Rust 检查。

## 项目结构

```text
src/
  app/          应用外壳、Provider、全局快捷键与文件变更监听
  components/   通用界面组件
  features/     按功能划分的模块
  lib/          IPC 客户端、路径与格式化工具
  stores/       Zustand 状态管理
  styles/       全局 CSS
src-tauri/src/
  commands/     Tauri IPC 命令
  scope.rs      路径授权策略
  git*.rs       Git 元数据检测、执行与查看
  scan.rs       目录遍历
  store.rs      SQLite 持久化
docs/           产品说明、架构与开发指南
scripts/        测试数据、预览及资源生成脚本
public/         前端静态资源
```

### 新增一个 Git 操作

一个新的 Git 操作会涉及四个地方。漏掉其中之一，是贡献无法通过 CI 或行为
不一致的最常见原因。

1. `src/lib/types.ts`——给 `GitOperation` 联合类型加一个变体。
2. `src-tauri/src/git_ops.rs`——实现它，并且**校验每一个用户传入的参数**。
   以 `-` 开头的名称会被 Git 解析成选项，必须显式拒绝。参见
   `validate_branch` / `validate_tag`。
3. `src/lib/ipc.ts`——如果该操作需要自己的类型化命令，就把它暴露出来。
   位于 `GitOperation` 联合类型下的操作通过 `run_git_operation` 分发，
   不需要新增 IPC 条目。
4. `README.md`（以及 `docs/README.md`）——更新功能说明。

## 代码风格

- **TypeScript**——开启了严格模式。在模块边界上优先使用显式类型，不要引入
  `any`。遵循周围的命名习惯：React 组件用 `PascalCase`，hooks 和辅助函数用
  `camelCase`，组件文件用 `PascalCase`，普通模块文件用 `kebab-case`。
- **Rust**——`cargo fmt` 是权威标准。公开项要写文档注释，解释*为什么*，
  而不是*做什么*。
- **注释**——解释意图和取舍。不要复述代码。
- **路径处理**——使用 `src/lib/paths.ts` 里的辅助函数，以及
  `src-tauri/src/scope.rs` 里的 scope 策略。不要自己写 `startsWith` 检查：
  它们在 Windows 上是错的，而且遇到共享前缀就会失效。

## 测试

Rust 测试放在被测代码旁边的 `#[cfg(test)] mod tests` 块中。前端测试放在
`src/**/__tests__/*.test.ts` 中，使用 Vitest。

```rust
#[test]
fn rejects_option_like_tag_names() {
    assert!(validate_tag("git", Path::new("/tmp/repo"), "-d").is_err());
}
```

```ts
import { describe, expect, it } from 'vitest';

it('treats a sibling with a shared prefix as unrelated', () => {
  expect(isPathInside('/rootother/a', '/root')).toBe(false);
});
```

纯逻辑——路径语义、diff 解析、图布局、格式化——是最佳目标：不需要 Tauri
运行时，不需要 mock，跑得也快。

## 故障排查

**`Port 1420 is already in use` / Vite 立刻退出。**
`vite.config.ts` 设置了 `strictPort: true` 和 `host: '127.0.0.1'`，因为 Tauri 指向的是固定的开发地址。找出并结束占用该端口的进程：

```bash
lsof -nP -iTCP:1420 -sTCP:LISTEN
```

**`rustc … is not supported by the following packages`（不支持以下包）。**
Tauri 2.13 需要 rustc 1.92 或更新版本。升级到当前的 stable 工具链：

```bash
rustup update stable
rustup default stable
```

`rust-toolchain.toml` 之所以跟踪 `stable` 而不是锁定某个版本，正是出于这个原因：锁定到低于要求的版本会让 `cargo` 在解析依赖时失败。

**第一次 Rust 构建耗时很久。**
首次编译 Tauri 和 SQLite 依赖树需要 10–15 分钟；在 cargo 缓存为空时这很正常。之后的构建是增量的。`cargo build` 在中断后会继续，如果机器内存不足，可以用 `CARGO_BUILD_JOBS` 限制并行度。

**`rusqlite` 构建失败，报的是 C 编译器错误。**
`rusqlite` 使用 `bundled` 特性，因此 SQLite 是从源码编译的，需要 C 编译器。在 macOS 上安装 Xcode Command Line Tools（`xcode-select --install`），在 Windows 上安装 MSVC Build Tools，或在 Linux 上安装 `build-essential`。

**DMG 步骤卡住了。**
macOS 的打包器通过 AppleScript 驱动 Finder，这需要自动化权限。只构建 app bundle 即可：

```bash
pnpm app:build --bundles app
```

**Git 提示版本太旧。**
RoamDir 需要 Git 2.30+（推荐 2.40+）。fixture 脚本需要 2.38.1 或更新版本，因为它使用了 `protocol.file.allow=always`。

**Windows 上出现 `link.exe not found` 或 MSVC 报错。**
安装带 "Desktop development with C++" 工作负载的 Visual Studio Build Tools，并把 Rust 宿主工具链设置为 `x86_64-pc-windows-msvc`：

```bash
rustup default stable-x86_64-pc-windows-msvc
```

**Linux 上提示 `libwebkit2gtk-4.1-dev not found`。**
安装 Tauri v2 的系统依赖：

```bash
sudo apt install libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libxdo-dev libssl-dev pkg-config build-essential
```

**pnpm 因 peer dependency 拒绝安装。**
不要用 `--force` 或 `--ignore-scripts` 作为绕过手段。确认 pnpm 主版本是 10.x，因为 lockfile 和 `pnpm.onlyBuiltDependencies` 都遵循 pnpm 10 的语义。

## 文档

- 英文产品说明位于仓库根目录的 `README.md`，中文版位于 `docs/README.md`。产品功能或使用方式变更时，应同步更新这两份 README。
- 架构、术语、构建与贡献等文档统一使用简体中文。
- 文档索引见 `docs/INDEX.md`，术语释义见 `docs/GLOSSARY.md`。

## 提交与 PR 约定

- 每个 pull request 只做一项逻辑变更。
- 提交信息用祈使语气：`fix: reject option-like tag names`。
- 用 `Closes #123` 引用 issue。
- 填写 pull request 模板，包括你是如何验证这次改动的。UI 改动请附上截图。

## 新增依赖

依赖是每一位未来贡献者都要承担维护成本的东西。在新增之前：

1. 先看看标准库或已有依赖是不是已经覆盖了它。
2. 优先选择体积小、维护良好、许可证宽松的 crate / package。
3. 在 pull request 中说明这个选择。
4. 如果条件允许，运行 `pnpm audit` / `cargo audit`。

## 许可证

RoamDir 以 [MIT 许可证](../LICENSE) 发布。你参与贡献即表示你同意你的贡献同样
以这些条款授权。
