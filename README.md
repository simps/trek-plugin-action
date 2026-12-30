<p align="center">
  <a href="https://github.com/simps"><img src="https://cdn.jsdelivr.net/gh/sy-records/staticfile@master/images/simps.png" alt="Simps" width="156" align="middle"></a>
  &nbsp;&nbsp;&nbsp;
  <a href="https://github.com/features/actions"><img src="https://cdn.simpleicons.org/githubactions/2088FF" alt="GitHub Actions" width="42" height="42" align="middle"></a>
  &nbsp;&nbsp;&nbsp;
  <a href="https://github.com/liketrek/TREK"><img src="https://raw.githubusercontent.com/liketrek/TREK/d8f2df83dbb661d329d0cb172f151bc7f3481b80/docs/trek-icon.png" alt="TREK" width="50" height="50" align="middle"></a>
</p>

<h1 align="center">TREK Plugin Action</h1>

<p align="center">
  Validate, pack, sign and publish TREK plugins with GitHub Actions.
</p>

<p align="center">
  <a href="action.yml"><img src="https://img.shields.io/badge/Node-24-2088FF?logo=nodedotjs&amp;logoColor=white" alt="Node.js 24"></a>
  <a href="https://github.com/liketrek/TREK/wiki/Plugin-Development"><img src="https://img.shields.io/badge/TREK_SDK-1.10.3-CB3837?logo=npm&amp;logoColor=white" alt="TREK SDK 1.10.3"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-238636?logo=opensourceinitiative&amp;logoColor=white" alt="MIT License"></a>
</p>

<p align="center">
  <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a>
</p>

Maintained by [Simps](https://github.com/simps) and powered by the official [`trek-plugin` CLI](https://github.com/liketrek/TREK/wiki/Plugin-Development). Check a plugin on each pull request, then publish a GitHub Release and open a [TREK registry PR](https://github.com/liketrek/TREK-Plugins) after merge.

[Start](#quick-start) · [Publish](#publish) · [Commands](#commands) · [Inputs](#inputs) · [Outputs](#outputs)

## Quick start

After checkout and any required build steps, add these two steps to your workflow. Neither needs credentials.

```yaml
- uses: simps/trek-plugin-action@v1
  with:
    command: validate
- uses: simps/trek-plugin-action@v1
  id: package
  with:
    command: pack
```

The ZIP is written to `plugin.zip` in the plugin directory. Later steps can read its path and checksum from `steps.package.outputs.artifact` and `steps.package.outputs.sha256`.

<details>
<summary>Full PR workflow · .github/workflows/check.yml</summary>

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
<summary>Run the same checks locally</summary>

Place this project beside the plugin checkout. With Node.js 24 and npm, run these commands from the plugin root. No GitHub credentials are needed.

```sh
INPUT_COMMAND=validate node ../trek-plugin-action/index.mjs
INPUT_COMMAND=pack node ../trek-plugin-action/index.mjs
```

The first run installs the SDK. A successful build writes `plugin.zip` and prints its size and SHA-256. If your plugin needs a build step, run it first. Set `INPUT_DIRECTORY` on both commands to use a prepared directory inside the checkout.

</details>

## Publish

For a plugin with `"version": "1.2.1"` in `trek-plugin.json`, the action defaults to tag `v1.2.1`. The example below runs when a branch such as `release/v1.2.1` from the same repository merges into `main`. The branch name selects the workflow. The manifest determines the version.

Configure these repository secrets under **Settings → Secrets and variables → Actions**. Only pass them to trusted release jobs.

| Secret | Value |
| --- | --- |
| `TREK_RELEASE_TOKEN` | A GitHub user token that can push plugin tags, create releases, update the user's registry fork and open registry PRs. The workflow's built-in token is scoped to the current repository. |
| `TREK_SIGNING_KEY` | The complete Ed25519 private key in PEM format, including the header, footer and line breaks. Use the original key for updates to a signed plugin. Keep a secure backup. |

For a first signed release, generate a key locally with `trek-plugin keygen` if you do not have one. Never commit the private key. The action removes its temporary key file when the step exits.

<details>
<summary>Publish after merging a version PR · .github/workflows/publish.yml</summary>

Save the following workflow as `.github/workflows/publish.yml`. Insert any required build and test steps between checkout and publication.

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

For custom builds, pass `directory` to the action, for example `directory: .trek-dev/release/my-plugin`. Keep that directory inside the Git checkout. The registry also checks `trek-plugin.json`, `README.md` and `docs/screenshot.png` at the root of the tagged commit.

### Retry a failed release

`publish` runs `trek-plugin publish --keep-release`. If the upload succeeds but preflight or submission fails, choose **Re-run failed jobs** on the original run. Use the same commit, SDK version and build inputs.

The action compares the published ZIP with a fresh build, repeats preflight and reuses an existing registry PR. It stops if the tag points elsewhere, the ZIP differs or a prior PR was closed without merging. A GitHub Release is downloadable immediately. The registry lists the version after its maintainers merge the PR.

## Commands

| `command` | What it does |
| --- | --- |
| `setup` | Install the SDK and add `trek-plugin` to `PATH`. No plugin files required. |
| `validate` | Run the SDK's offline checks. This is the default. |
| `pack` | Build the ZIP from the prepared plugin directory. |
| `sign` | Sign an existing ZIP with `signing-key` and return its signature and public key. |
| `preflight` | Check a local ZIP against the Git tag, published asset and registry. Fetch tags first. |
| `submit` | Run preflight for an existing release, then open or reuse the registry PR. |
| `publish` | Validate, pack, tag, release and submit. Resume a matching release on retry. |

Every command installs the requested SDK if needed. Use `setup` on its own to run other CLI commands in subsequent steps.

```yaml
- uses: simps/trek-plugin-action@v1
  with:
    command: setup
    sdk-version: '1.10.3'
- run: trek-plugin status
```

## Inputs

| Input | Default or requirement |
| --- | --- |
| `command` | `validate` |
| `sdk-version` | Exact SDK version, default `1.10.3` |
| `directory` | Plugin directory inside the checkout, default `.` |
| `artifact` | ZIP path relative to `directory`, default `plugin.zip`. `publish` requires the default. |
| `repo` | Defaults to `github.repository`. Must match Git origin for `publish` and `submit`. |
| `registry` | Defaults to `liketrek/TREK-Plugins`. Use `owner/name` for another registry. |
| `tag` | Defaults to `v` followed by the manifest version |
| `token` | GitHub user token or `GH_TOKEN`. Required for `publish` and `submit`. |
| `signing-key` | Ed25519 PEM. Required for `sign` and for updates to signed plugins. |
| `require-signing` | Set to `true` to block unsigned publication and submission. Default `false`. |
| `notes` | Optional release notes for a new GitHub Release |

## Outputs

| Outputs | Available from |
| --- | --- |
| `sdk-version` | All commands |
| `plugin-id`, `version`, `tag` | Commands that read the plugin manifest |
| `artifact`, `size`, `sha256` | ZIP operations. The path is absolute and size is in bytes. |
| `signature`, `public-key` | `sign`, both Base64-encoded |
| `release-url`, `pr-url` | `publish` and `submit`. The PR URL is optional when the version is already registered. |

## Development

Run `node --test test/*.test.mjs` with Node.js 24, npm, Bash and Git on Linux or macOS. The [test workflow](.github/workflows/test.yml) uses the real SDK with temporary keys, local Git remotes and simulated GitHub responses. Live publishing requires the GitHub CLI (`gh`).

## License

[MIT](LICENSE) © 2026 Luffy
