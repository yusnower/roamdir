# Third-party notices — bundled resources

This directory holds the resources that the application ships with. They are
not part of the RoamDir source code and carry the license of their own
projects.

## `material/`

The **Material Icon Theme** for Visual Studio Code — the icon theme RoamDir
ships with and uses by default. It maps a file name, a file extension and a
folder name to an icon.

- Upstream: <https://github.com/material-extensions/vscode-material-icon-theme>
- License: MIT — the full text is in `material/LICENSE`.

## `icons/`

The SVG icon set that the Material Icon Theme refers to. `material/material-icons.json`
points at these files with paths such as `../icons/rust.svg`, and the theme
resolves them at runtime, so the set has to be present next to the theme
definition.

- Upstream: the `icons/` directory of the Material Icon Theme release named
  above; the individual glyphs originate from the icon sets that the theme
  collects (Material Symbols and other open icon sets).
- License: the icons are distributed by their own projects under their own
  terms. The MIT license of the Material Icon Theme covers the theme
  distribution these files come from — see `material/LICENSE`.

## Updating

Replace the files of `material/` and `icons/` with the ones of a newer release
of the Material Icon Theme and keep the `LICENSE` file that comes with it.

---

# 第三方声明 —— 内置资源

本目录存放应用随包分发的资源。它们不属于 RoamDir 源码，版权归各自的项目。

## `material/`

面向 Visual Studio Code 的 **Material Icon Theme** —— RoamDir 随包分发并默认
使用的图标主题。它把文件名、文件扩展名和文件夹名映射到图标。

- 上游：<https://github.com/material-extensions/vscode-material-icon-theme>
- 许可证：MIT —— 完整文本见 `material/LICENSE`。

## `icons/`

Material Icon Theme 所引用的 SVG 图标集。`material/material-icons.json` 用
`../icons/rust.svg` 这样的路径指向这些文件，主题在运行时解析它们，因此这套
图标必须与主题定义放在一起。

- 上游：上面所列 Material Icon Theme 发行版中的 `icons/` 目录；单个图形来自
  该主题所收录的各图标集（Material Symbols 等开源图标集）。
- 许可证：这些图标由各自的项目按各自的条款分发；Material Icon Theme 的 MIT
  许可证覆盖它们所属的这次主题分发 —— 见 `material/LICENSE`。

## 更新

用更新版本的 Material Icon Theme 中的文件替换 `material/` 与 `icons/`，并保留
随附的 `LICENSE` 文件。
