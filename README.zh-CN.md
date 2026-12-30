<p align="center">
  <a href="https://github.com/simps"><img src="https://cdn.jsdelivr.net/gh/sy-records/staticfile@master/images/simps.png" alt="Simps" width="156" align="middle"></a>
  &nbsp;&nbsp;&nbsp;
  <a href="https://github.com/features/actions"><img src="https://cdn.simpleicons.org/githubactions/2088FF" alt="GitHub Actions" width="42" height="42" align="middle"></a>
  &nbsp;&nbsp;&nbsp;
  <a href="https://github.com/liketrek/TREK"><img src="https://raw.githubusercontent.com/liketrek/TREK/d8f2df83dbb661d329d0cb172f151bc7f3481b80/docs/trek-icon.png" alt="TREK" width="50" height="50" align="middle"></a>
</p>

<h1 align="center">TREK Plugin Action</h1>

<p align="center">
  在 GitHub Actions 中校验、打包、签名并发布 TREK 插件。
</p>

<p align="center">
  <a href="action.yml"><img src="https://img.shields.io/badge/Node-24-2088FF?logo=nodedotjs&amp;logoColor=white" alt="Node.js 24"></a>
  <a href="https://github.com/liketrek/TREK/wiki/Plugin-Development"><img src="https://img.shields.io/badge/TREK_SDK-1.10.3-CB3837?logo=npm&amp;logoColor=white" alt="TREK SDK 1.10.3"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-238636?logo=opensourceinitiative&amp;logoColor=white" alt="MIT License"></a>
</p>

<p align="center">
  <a href="README.md">English</a> · <strong>简体中文</strong>
</p>

由 [Simps](https://github.com/simps) 维护，使用官方 [`trek-plugin` CLI](https://github.com/liketrek/TREK/wiki/Plugin-Development) 校验每个 PR。合并版本 PR 后，自动创建 GitHub Release 并提交到 [TREK 插件市场](https://github.com/liketrek/TREK-Plugins)。

[快速开始](#快速开始) · [发布](#发布) · [命令](#命令) · [输入参数](#输入参数) · [输出](#输出)

## 快速开始

在插件的工作流中检出代码，完成项目所需的构建后，添加以下两步。校验和打包都无需密钥。

```yaml
- uses: simps/trek-plugin-action@v1
  with:
    command: validate
- uses: simps/trek-plugin-action@v1
  id: package
  with:
    command: pack
```

安装包默认生成在插件目录的 `plugin.zip`。后续步骤可以通过 `steps.package.outputs.artifact` 和 `steps.package.outputs.sha256` 读取文件路径和校验值。

<details>
<summary>完整 PR 工作流 · .github/workflows/check.yml</summary>

```yaml
name: Check plugin
on: [pull_request]

permissions:
  contents: read

jobs:
  check:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@v6
        with:
          persist-credentials: false
      - uses: simps/trek-plugin-action@v1
        with:
          command: validate
      - uses: simps/trek-plugin-action@v1
        id: package
        with:
          command: pack
      - name: Show package details
        env:
          ZIP_PATH: ${{ steps.package.outputs.artifact }}
          SHA256: ${{ steps.package.outputs.sha256 }}
        run: printf '%s  %s\n' "$SHA256" "$ZIP_PATH"
```

</details>

<details>
<summary>在本地运行校验和打包</summary>

将本项目和插件仓库放在同一父目录，安装 Node.js 24 和 npm，在插件根目录执行以下命令。校验和打包无需 GitHub 凭据。

```sh
INPUT_COMMAND=validate node ../trek-plugin-action/index.mjs
INPUT_COMMAND=pack node ../trek-plugin-action/index.mjs
```

首次运行会安装 SDK。打包成功后会生成 `plugin.zip`，并打印文件大小和 SHA-256。如果插件需要构建，请先完成构建。若使用工作区内的预处理目录，请为两条命令都设置 `INPUT_DIRECTORY`。

</details>

## 发布

假设 `trek-plugin.json` 中写着 `"version": "1.2.1"`，Action 默认使用标签 `v1.2.1`。下面的工作流只在本仓库的 `release/v` 开头的分支合并到 `main` 后运行，例如 `release/v1.2.1`。分支名决定是否触发，清单决定发布版本。

在仓库的 **Settings → Secrets and variables → Actions** 中配置以下密钥。只将密钥传给可信的发布任务。

| 密钥名 | 内容 |
| --- | --- |
| `TREK_RELEASE_TOKEN` | 发布账号的 GitHub 用户令牌。需能推送插件标签、创建 Release、更新该账号的市场 fork，并向市场仓库提交 PR。工作流内置令牌的权限仅覆盖当前仓库。 |
| `TREK_SIGNING_KEY` | 完整的 Ed25519 私钥 PEM，保留首尾标记和换行。更新已签名插件时请沿用原密钥，并妥善备份。 |

首次签名且尚无密钥时，可在本地执行 `trek-plugin keygen` 生成密钥。不要将私钥提交到仓库。Action 会在步骤退出时清理临时密钥文件。

<details>
<summary>合并版本 PR 后发布 · .github/workflows/publish.yml</summary>

将以下工作流保存为 `.github/workflows/publish.yml`。如果项目需要额外的构建和测试步骤，请放在检出代码和发布之间。

```yaml
name: Publish plugin
on:
  pull_request:
    branches: [main]
    types: [closed]

permissions:
  contents: read

jobs:
  publish:
    if: >-
      github.event.pull_request.merged &&
      github.event.pull_request.head.repo.full_name == github.repository &&
      startsWith(github.head_ref, 'release/v')
    runs-on: ubuntu-24.04
    concurrency:
      group: plugin-release
      cancel-in-progress: false
    steps:
      - uses: actions/checkout@v6
        with:
          ref: ${{ github.event.pull_request.merge_commit_sha }}
          fetch-depth: 0
          persist-credentials: false
      - uses: simps/trek-plugin-action@v1
        id: publish
        with:
          command: publish
          token: ${{ secrets.TREK_RELEASE_TOKEN }}
          signing-key: ${{ secrets.TREK_SIGNING_KEY }}
          require-signing: 'true'
      - name: Show release and registry PR
        env:
          RELEASE_URL: ${{ steps.publish.outputs.release-url }}
          PR_URL: ${{ steps.publish.outputs.pr-url }}
        run: printf '%s\n\n' "$RELEASE_URL" "$PR_URL" >> "$GITHUB_STEP_SUMMARY"
```

</details>

如果插件需要内联资源等预处理，可通过 `directory` 指定 Git 工作区内准备好的目录，例如 `directory: .trek-dev/release/my-plugin`。市场还会检查标签所指提交根目录下的 `trek-plugin.json`、`README.md` 和 `docs/screenshot.png`。

### 发布失败后重试

`publish` 会执行 `trek-plugin publish --keep-release`。如果安装包已上传，但预检或市场提交失败，可在原运行记录中选择 **Re-run failed jobs**，保持提交、SDK 版本和构建输入一致。

Action 会下载已发布的 ZIP，与新构建的包比对，重新预检并复用已有的市场 PR。遇到标签指向其他提交、包内容不一致或市场 PR 已关闭且未合并时，流程会停止。用户可以从 GitHub Release 直接下载，市场则要等维护者合并 PR 后才会显示新版本。

## 命令

| `command` | 功能 |
| --- | --- |
| `setup` | 安装 SDK，将 `trek-plugin` 加入 `PATH`，无需插件文件。 |
| `validate` | 执行 SDK 离线校验，默认使用此命令。 |
| `pack` | 将准备好的插件目录打包成 ZIP。 |
| `sign` | 使用 `signing-key` 为已有 ZIP 签名，返回签名和公钥。 |
| `preflight` | 对照本地 ZIP、Git 标签、线上安装包和市场记录执行预检。需要先检出标签。 |
| `submit` | 对已有 Release 执行预检，再创建或复用市场 PR。 |
| `publish` | 校验、打包、打标签、创建 Release 并提交市场。重试时复用匹配的 Release。 |

每个命令都会按需安装 SDK。如果只需在后续步骤直接调用其他 CLI 命令，可单独使用 `setup`。

```yaml
- uses: simps/trek-plugin-action@v1
  with:
    command: setup
    sdk-version: '1.10.3'
- run: trek-plugin status
```

## 输入参数

| 输入 | 默认值或要求 |
| --- | --- |
| `command` | 默认 `validate` |
| `sdk-version` | SDK 精确版本，默认 `1.10.3` |
| `directory` | 工作区内的插件目录，默认 `.` |
| `artifact` | 相对于插件目录的 ZIP 路径，默认 `plugin.zip`。`publish` 固定使用默认文件名。 |
| `repo` | 默认 `github.repository`。发布和提交时须与 Git 的 origin 一致。 |
| `registry` | 默认 `liketrek/TREK-Plugins`，其他市场使用 `owner/name` 格式。 |
| `tag` | 默认取清单版本号并在前面加 `v` |
| `token` | GitHub 用户令牌，也可通过 `GH_TOKEN` 提供。`publish` 和 `submit` 必填。 |
| `signing-key` | Ed25519 私钥 PEM。执行 `sign` 或更新已签名插件时必填。 |
| `require-signing` | 设置为 `true` 可阻止未签名的发布和提交，默认 `false`。 |
| `notes` | 新建 GitHub Release 时使用的说明，可选。 |

## 输出

| 输出 | 适用命令 |
| --- | --- |
| `sdk-version` | 所有命令 |
| `plugin-id`、`version`、`tag` | 读取插件清单的命令 |
| `artifact`、`size`、`sha256` | 涉及 ZIP 的命令。路径为绝对路径，大小以字节为单位。 |
| `signature`、`public-key` | `sign`，均为 Base64 编码 |
| `release-url`、`pr-url` | `publish` 和 `submit`。市场已收录该版本时，可能没有 PR 链接。 |

## 开发与测试

在安装了 Node.js 24、npm、Bash 和 Git 的 Linux 或 macOS 上运行 `node --test test/*.test.mjs`。[测试工作流](.github/workflows/test.yml) 使用真实 SDK、临时密钥、本地 Git 远端和模拟 GitHub 响应。正式发布还需安装 GitHub CLI（`gh`）。

## 许可证

[MIT](LICENSE) © 2026 Luffy
