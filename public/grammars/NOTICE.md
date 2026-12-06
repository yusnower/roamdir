# Third-party notices — TextMate grammars

These grammars are the ones **Visual Studio Code** ships. They are vendored here
unchanged, so the syntax highlighting of RoamDir is the highlighting of VS Code
and not an approximation of it.

Every file carries its own provenance: the `information_for_contributors` field
names the upstream project it was converted from, and the `version` field pins
the exact commit. The table below is generated from those two fields.

All of the upstream projects are distributed under the MIT license. The MIT
license text of each upstream project applies to its grammar file.

## How to update a grammar

1. Take the file from the matching `syntaxes/` directory of the upstream
   project, at the commit that VS Code currently pins.
2. Keep the `information_for_contributors` and `version` fields — they are the
   provenance of the file.
3. Update the table below.

## Provenance

| File | Scope | Upstream | Pinned commit |
| --- | --- | --- | --- |
| `c.json` | `source.c` | https://github.com/jeff-hykin/better-c-syntax | `34712a6106a4ffb0a04d2fa836fd28ff6c5849a4` |
| `cpp-macro.json` | `source.cpp.embedded.macro` | https://github.com/jeff-hykin/better-cpp-syntax | `071dd6ecc9eda347bd84c8aa0e0b557396cb6a40` |
| `cpp.json` | `source.cpp` | https://github.com/jeff-hykin/better-cpp-syntax | `071dd6ecc9eda347bd84c8aa0e0b557396cb6a40` |
| `csharp.json` | `source.cs` | https://github.com/dotnet/csharp-tmLanguage | `c2719309e91d2e26be21fce0ecaaca86c7b48ce4` |
| `css.json` | `source.css` | https://github.com/microsoft/vscode-css | `de9e6beee756760f31b15efbd782735fc25de3db` |
| `diff.json` | `source.diff` | https://github.com/textmate/diff.tmbundle | `0593bb775eab1824af97ef2172fd38822abd97d7` |
| `dockerfile.json` | `source.dockerfile` | https://github.com/moby/moby | `c2029cb2574647e4bc28ed58486b8e85883eedb9` |
| `go.json` | `source.go` | https://github.com/worlpaker/go-syntax | `c74e22eb9ef32958e3edd130ea750ce78d8b8241` |
| `html.json` | `text.html.basic` | https://github.com/textmate/html.tmbundle | `0c3d5ee54de3a993f747f54186b73a4d2d3c44a2` |
| `ini.json` | `source.ini` | https://github.com/textmate/ini.tmbundle | `2af0cbb0704940f967152616f2f1ff0aae6287a6` |
| `java.json` | `source.java` | https://github.com/redhat-developer/vscode-java | `f09b712f5d6d6339e765f58c8dfab3f78a378183` |
| `js-regexp.json` | `source.js.regexp` | VS Code, JavaScript extension (internal scope) | — |
| `js.json` | `source.js` | https://github.com/microsoft/TypeScript-TmLanguage | `48f608692aa6d6ad7bd65b478187906c798234a8` |
| `json-core.json` | `source.json` | https://github.com/microsoft/vscode-JSON.tmLanguage | `9bd83f1c252b375e957203f21793316203f61f70` |
| `json.json` | `source.json.comments` | https://github.com/microsoft/vscode-JSON.tmLanguage | `9bd83f1c252b375e957203f21793316203f61f70` |
| `makefile.json` | `source.makefile` | https://github.com/fadeevab/make.tmbundle | `1d4c0b541959995db098df751ffc129da39a294b` |
| `markdown.json` | `text.html.markdown` | https://github.com/microsoft/vscode-markdown-tm-grammar | `0812fc4b190efc17bfed0d5b4ff918eff8e4e377` |
| `php.json` | `source.php` | https://github.com/KapitanOczywisty/language-php | `d94fd6b7dff1613d34bc0d36328f9982e65bd545` |
| `python.json` | `source.python` | https://github.com/MagicStack/MagicPython | `7d0f2b22a5ad8fccbd7341bc7b7a715169283044` |
| `ruby.json` | `source.ruby` | https://github.com/Shopify/ruby-lsp | `e044408a069f43c892143f19c389628eebffbd01` |
| `rust.json` | `source.rust` | https://github.com/dustypomerleau/rust-syntax | `ca34cf382a7b250144f2ccb99ff9af96912c79f2` |
| `shell.json` | `source.shell` | https://github.com/jeff-hykin/better-shell-syntax | `35020b0bd79a90d3b262b4c13a8bb0b33adc1f45` |
| `sql.json` | `source.sql` | https://github.com/microsoft/vscode-mssql | `684648ee5414eb2d9df22b0392ef05079f91e44e` |
| `swift.json` | `source.swift` | https://github.com/jtbandes/swift-tmlanguage | `2be007b6bc88e54a0edfd3c313ff31276edc923d` |
| `ts.json` | `source.ts` | https://github.com/microsoft/TypeScript-TmLanguage | `48f608692aa6d6ad7bd65b478187906c798234a8` |
| `tsx.json` | `source.tsx` | https://github.com/microsoft/TypeScript-TmLanguage | `48f608692aa6d6ad7bd65b478187906c798234a8` |
| `xml.json` | `text.xml` | https://github.com/atom/language-xml | `7bc75dfe779ad5b35d9bf4013d9181864358cb49` |
| `yaml-12.json` | `source.yaml.1.2` | https://github.com/RedCMD/YAML-Syntax-Highlighter | `53d38bbc66b704803de54ffce5b251bf97211c60` |
| `yaml-embedded.json` | `source.yaml.embedded` | https://github.com/RedCMD/YAML-Syntax-Highlighter | `c42cf86959ba238dc8a825bdd07bed6f5e97c978` |
| `yaml.json` | `source.yaml` | https://github.com/RedCMD/YAML-Syntax-Highlighter | `c42cf86959ba238dc8a825bdd07bed6f5e97c978` |

---

# 第三方声明 —— TextMate 语法文件

这些语法文件是 **Visual Studio Code** 随附的那一套。它们在这里原样内置，
因此 RoamDir 的语法高亮就是 VS Code 的高亮，而不是对它的近似实现。

每个文件都自带出处信息：`information_for_contributors` 字段写明它是从哪个
上游项目转换而来，`version` 字段锁定到具体的 commit。下面的表格就是从这两
个字段生成的。

这些上游项目均以 MIT 许可证分发，各上游项目的 MIT 许可证文本适用于其对应
的语法文件。

## 如何更新某个语法文件

1. 从上游项目对应的 `syntaxes/` 目录取文件，commit 取 VS Code 当前锁定的那个。
2. 保留 `information_for_contributors` 与 `version` 字段 —— 它们是文件的出处。
3. 同步更新上面的表格。

## 出处一览

| 文件 | Scope | 上游项目 | 锁定的 commit |
| --- | --- | --- | --- |
| `c.json` | `source.c` | https://github.com/jeff-hykin/better-c-syntax | `34712a6106a4ffb0a04d2fa836fd28ff6c5849a4` |
| `cpp-macro.json` | `source.cpp.embedded.macro` | https://github.com/jeff-hykin/better-cpp-syntax | `071dd6ecc9eda347bd84c8aa0e0b557396cb6a40` |
| `cpp.json` | `source.cpp` | https://github.com/jeff-hykin/better-cpp-syntax | `071dd6ecc9eda347bd84c8aa0e0b557396cb6a40` |
| `csharp.json` | `source.cs` | https://github.com/dotnet/csharp-tmLanguage | `c2719309e91d2e26be21fce0ecaaca86c7b48ce4` |
| `css.json` | `source.css` | https://github.com/microsoft/vscode-css | `de9e6beee756760f31b15efbd782735fc25de3db` |
| `diff.json` | `source.diff` | https://github.com/textmate/diff.tmbundle | `0593bb775eab1824af97ef2172fd38822abd97d7` |
| `dockerfile.json` | `source.dockerfile` | https://github.com/moby/moby | `c2029cb2574647e4bc28ed58486b8e85883eedb9` |
| `go.json` | `source.go` | https://github.com/worlpaker/go-syntax | `c74e22eb9ef32958e3edd130ea750ce78d8b8241` |
| `html.json` | `text.html.basic` | https://github.com/textmate/html.tmbundle | `0c3d5ee54de3a993f747f54186b73a4d2d3c44a2` |
| `ini.json` | `source.ini` | https://github.com/textmate/ini.tmbundle | `2af0cbb0704940f967152616f2f1ff0aae6287a6` |
| `java.json` | `source.java` | https://github.com/redhat-developer/vscode-java | `f09b712f5d6d6339e765f58c8dfab3f78a378183` |
| `js-regexp.json` | `source.js.regexp` | VS Code JavaScript 扩展（内部 scope） | — |
| `js.json` | `source.js` | https://github.com/microsoft/TypeScript-TmLanguage | `48f608692aa6d6ad7bd65b478187906c798234a8` |
| `json-core.json` | `source.json` | https://github.com/microsoft/vscode-JSON.tmLanguage | `9bd83f1c252b375e957203f21793316203f61f70` |
| `json.json` | `source.json.comments` | https://github.com/microsoft/vscode-JSON.tmLanguage | `9bd83f1c252b375e957203f21793316203f61f70` |
| `makefile.json` | `source.makefile` | https://github.com/fadeevab/make.tmbundle | `1d4c0b541959995db098df751ffc129da39a294b` |
| `markdown.json` | `text.html.markdown` | https://github.com/microsoft/vscode-markdown-tm-grammar | `0812fc4b190efc17bfed0d5b4ff918eff8e4e377` |
| `php.json` | `source.php` | https://github.com/KapitanOczywisty/language-php | `d94fd6b7dff1613d34bc0d36328f9982e65bd545` |
| `python.json` | `source.python` | https://github.com/MagicStack/MagicPython | `7d0f2b22a5ad8fccbd7341bc7b7a715169283044` |
| `ruby.json` | `source.ruby` | https://github.com/Shopify/ruby-lsp | `e044408a069f43c892143f19c389628eebffbd01` |
| `rust.json` | `source.rust` | https://github.com/dustypomerleau/rust-syntax | `ca34cf382a7b250144f2ccb99ff9af96912c79f2` |
| `shell.json` | `source.shell` | https://github.com/jeff-hykin/better-shell-syntax | `35020b0bd79a90d3b262b4c13a8bb0b33adc1f45` |
| `sql.json` | `source.sql` | https://github.com/microsoft/vscode-mssql | `684648ee5414eb2d9df22b0392ef05079f91e44e` |
| `swift.json` | `source.swift` | https://github.com/jtbandes/swift-tmlanguage | `2be007b6bc88e54a0edfd3c313ff31276edc923d` |
| `ts.json` | `source.ts` | https://github.com/microsoft/TypeScript-TmLanguage | `48f608692aa6d6ad7bd65b478187906c798234a8` |
| `tsx.json` | `source.tsx` | https://github.com/microsoft/TypeScript-TmLanguage | `48f608692aa6d6ad7bd65b478187906c798234a8` |
| `xml.json` | `text.xml` | https://github.com/atom/language-xml | `7bc75dfe779ad5b35d9bf4013d9181864358cb49` |
| `yaml-12.json` | `source.yaml.1.2` | https://github.com/RedCMD/YAML-Syntax-Highlighter | `53d38bbc66b704803de54ffce5b251bf97211c60` |
| `yaml-embedded.json` | `source.yaml.embedded` | https://github.com/RedCMD/YAML-Syntax-Highlighter | `c42cf86959ba238dc8a825bdd07bed6f5e97c978` |
| `yaml.json` | `source.yaml` | https://github.com/RedCMD/YAML-Syntax-Highlighter | `c42cf86959ba238dc8a825bdd07bed6f5e97c978` |
