<h1 align="center">deepseek-harness-market</h1>

<p align="center"><strong>English</strong> · <a href="https://github.com/Winnie-0721/dsh-plugin-market/blob/main/README.zh.md">简体中文</a></p>

<p align="center">
  <a href="https://www.npmjs.com/package/deepseek-harness-market"><img alt="npm version" src="https://img.shields.io/npm/v/deepseek-harness-market?label=npm" /></a>
  <a href="https://www.npmjs.com/package/deepseek-harness-market"><img alt="npm downloads" src="https://img.shields.io/npm/dt/deepseek-harness-market?label=downloads%20total" /></a>
  <a href="https://github.com/Winnie-0721/dsh-plugin-market/releases/latest"><img alt="GitHub release" src="https://img.shields.io/github/v/release/Winnie-0721/dsh-plugin-market" /></a>
  <a href="https://github.com/Winnie-0721/dsh-plugin-market/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/Winnie-0721/dsh-plugin-market" /></a>
  <a href="https://github.com/Winnie-0721/dsh-plugin-market/blob/main/LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-yellow.svg" /></a>
  <a href="https://github.com/deepseek-ai/deepseek-harness"><img alt="DeepSeek Harness 0.4.x" src="https://img.shields.io/badge/DeepSeek%20Harness-0.4.x-blue" /></a>
</p>

<p align="center"><strong>A plugin market that lives inside DeepSeek Harness.</strong></p>
<p align="center">Find, review, install and update plugins in Plugin Market. Manage installed plugins in the built-in Plugins page.</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/Winnie-0721/dsh-plugin-market/main/docs/assets/market-discover.png" alt="Plugin market: Discover and Updates tabs inside the official Plugins page, with search and categories" width="880" />
</p>

<p align="center">
  <a href="#quick-start"><strong>Install</strong></a> ·
  <a href="#ui-at-a-glance">Gallery</a> ·
  <a href="https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/PLUGIN-MARKET.md">Design doc</a> ·
  <a href="https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/API-CONTRACT.md">API contract</a> ·
  <a href="https://github.com/Winnie-0721/dsh-plugin-market/releases/latest">Releases</a>
</p>

## Why it exists

- **Discover** searches names, package IDs, authors and descriptions, with filters by category and install source (npm / Git / tarball). Searches default to relevance. Duplicate catalog IDs are flagged and disabled for installation. Cards show the source, the author-declared DSH range, and a Details button.
- **Details** shows the author, version, description, release notes or releases page, source and risk information. Review these before choosing Install and confirming the target. Missing compatibility information is marked as unknown.
- **Updates** shows the reason for each update and both versions. Update one, selected or all plugins, or snooze a specific version. Check the installed version and any restart or rollback notices in the results.
- **Tools** in the upper right offers read-only health checks, manifest export and comparison.
- **Plugins → Mine** in DSH handles enabling, disabling, configuration and removal.

- **A big catalog that loads fast.** The community-curated [awesome-dsh-plugin](https://awesome-dsh-plugin.com/plugins.json) catalog with 18000+ entries (updated daily); it tries **sharded manifest first, npm mirror fallback, official monolithic URL last**, with shard SHA-256 incremental reuse, `ETag` conditional requests and stale-while-revalidate caching in the host process — the browser only talks to our own endpoints.
- **Update results.** Batch updates run in sequence. The market flags pending restarts, counts rollbacks as failures, and reports cancelled, skipped and unverified jobs separately. It also flags stale or missing catalog data.
- **The market updates itself — on the npm track.** It checks npm’s public registry once at startup (so a GitHub Release published before staged npm approval never shows a doomed “Update” button) and updates itself through the host’s official `updateBundle` (npm SRI + lockfile integrity, rollback on failure, and a build-script approval banner when needed). All four button states are covered, `requiresRestart` follows the host result instead of being hardcoded, and it **never pretends a change already took effect**.
- **“Restart required” is told the truth about.** When a change only takes effect after a host restart, the panel says so instead of quietly turning green — and it **survives a page refresh**, because the ledger lives in the host process (`/status.pendingRestart`), not in page memory. On CLI/`dsh web` installs it also offers a one-click **“Restart DSH”** (a detached waiter that relaunches only after the old process is really dead, and the page only reloads after observing the host die once). **The desktop app deliberately has no restart button** — three independently sufficient reasons (the shell's IPC whitelist has no “restart yourself” message, exiting is treated as a fatal failure, and that failure dialog contains a *disable all third-party plugins* button) are written up in [API-CONTRACT §2.6](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/API-CONTRACT.md); there the panel says “close the window and reopen it” instead. See [ROADMAP item 6](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/ROADMAP.md).
- **A tight boundary.** Only installs plugins **in the catalog**, updates and installs go through the host `pluginManager` (`updateBundle` for registry and pinned-commit git updates, falling back to `installBundle` only when the host lacks `updateBundle`), write operations only accept same-origin POST (64 KiB), catalog bundles must pass `dist.integrity` checks, and the market refuses to uninstall itself.
- **It feels like part of the host.** Colors only use the host `--dsw-*` theme tokens (with fallbacks); copy is zh / en and follows the host language; dark / light, narrow viewports and `prefers-reduced-motion` are all handled honestly (the e2e watches every one of them).

## UI at a glance

**The main entry lives in the built-in “Plugins” page as a tab (`plugins.tab`, `order: -1`, next to Mine); the sidebar row is an optional toggle (off by default):**

<p align="center">
  <img src="https://raw.githubusercontent.com/Winnie-0721/dsh-plugin-market/main/docs/assets/market-entry-sidebar.png" alt="Plugin market entry in the sidebar panel list, with an updates badge" width="480" />
</p>

**The Updates tab offers individual and batch updates. The screenshot uses two test entries.**

<p align="center">
  <img src="https://raw.githubusercontent.com/Winnie-0721/dsh-plugin-market/main/docs/assets/market-updates.png" alt="Individual and batch actions on the Updates tab" width="880" />
</p>

## Quick Start

```sh
dsh plugin --profile web add deepseek-harness-market
```

1. After installing, restart `dsh web` once (or let the desktop app recompose) and refresh — open the built-in **Plugins** panel and click the **Plugin market** tab at the top (or choose “Browse the plugin market” in the “Add plugin” dropdown). To use a standalone sidebar entry instead, turn it on in the market settings card on the market bundle page (at least one entry must stay enabled).
2. Search or filter by category and source in **Discover**. Open **Details**, review the source, version and risk information, then choose **Install** and confirm.
3. Check the install receipt and verify the result in Details. Open **Updates** to select newer versions, confirm the plan and verify the results. Use **Plugins → Mine** in DSH to configure, enable, disable or remove plugins.
4. One-shot Windows install (with profile backup and rollback):

   ```powershell
   pwsh -File scripts\install-into-profile.ps1 -Profile desktop
   ```

5. You can also install straight from the [GitHub Release](https://github.com/Winnie-0721/dsh-plugin-market/releases/latest) assets — every release page lists one copy-paste command.

### Repair legacy npm tarball sources

From the repository root, preview with `node scripts/migrate-npm-sources.mjs "$HOME/.dsh/profiles/desktop"`. Adjust the profile directory as needed. Review the list, then append `--apply` to write the changes. Avoid concurrent plugin operations.

The script matches exact npmjs.org tarball URLs against installed package names, versions and a pnpm lockfile in format 9.0. It backs up both manifests in the profile's `.plugin-manager/market-backup-*` directory and preserves versions and integrity hashes. Reopen Updates to check again. To restore, exit DSH and copy both files from the same backup into the profile directory.

> Compatible with DSH **0.4.x**; npm uses staged publishing (manual approval required), so a GitHub Release may appear before the npm version is public; versioning rules and the release process live in [docs/RELEASING.md](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/RELEASING.md).
> No DSH yet? `npx @deepseek-ai/dsh web` starts a local instance.

**Which restart applies to you** (the honest version — the panel tells you the same thing):

| You are running | After the market packages a host-side change | What you do |
|---|---|---|
| `dsh web` / CLI | the panel shows a “restart required” banner with a **Restart DSH** button | click it, or restart the command yourself |
| the **desktop app** | the panel shows the same banner **without** a button | **close the window and reopen it** — a page refresh will not load the new host code |

## How it works

One npm package carries both halves, installed into the host per the official plugin spec:

- **Host half (host process)**: a Cordis function plugin named-exporting `name` / `inject` / `apply` plus a `Config` schema (`allowRestart` optional boolean, `installConcurrency` 1–4 default 1, backed by `@deepseek-ai/schemastery`). `ctx.webServer` registers a single prefix route, `ctx.on('plugin-manager/update-state')` tracks update stages, and `ctx.get('pluginManager')` bridges install/update capabilities. Catalog fetching, incremental caching and self-update checks all happen here — **the browser never touches the filesystem or third-party registries directly**.
- **Client half (browser)**: `ui-market/lib/client.js`, a single-file bundle registered through `window.__ModuleLoader__.load({ id, factory, meta })`. It only requires platform modules (`react`, plus `@deepseek-ai/dsh-client-ui-primitives` with a native `title` fallback) and hands its styles to the host renderer via `meta.stylesheets`.
- **Seats and declarations**: the main entry registers the official `plugins.tab` (`order: -1`), plus `plugins.add.actions` menu item and `plugins.bundle.config` settings card; the optional standalone sidebar entry (`sidebar.panellist`, `order: 30`) and `main` panel are paired under one gate (default off, guarded so at least one entry stays enabled), navigation goes through `ctx.layout.selectPanel`; `package.json` declares `dsh.bundle.patch` (the bundle patch layer) and `dsh.client` (`platform: web` plus the `./client` export).
- **The contract is frozen**: host ↔ client endpoints, responses and error codes are governed by [docs/API-CONTRACT.md](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/API-CONTRACT.md) — update the docs and regression tests before changing the contract; the line-by-line comparison against the official spec is in [docs/PLUGIN-MARKET.md](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/PLUGIN-MARKET.md).

## Data sources

| Order | Source | Address | Measured locally |
|---|---|---|---|
| 1 | **Sharded manifest (preferred)** | `awesome-dsh-plugin.com/catalog.json` + `shards/*.json` (per-shard sha256) | Unchanged shards reused by hash; only changed shards downloaded |
| 2 | **npm mirror (fallback)** | the `dsh-plugin-catalog` package (npmmirror, then npmjs) | **289 ms** (measured earlier) |
| 3 | Official monolithic URL (last resort) | `awesome-dsh-plugin.com/plugins.json` | Slow where GitHub Pages is unreachable (fallback only) |

Only changed shards are fetched and parsed; cached entries are served immediately after TTL expiry while refreshing in the background (stale-while-revalidate), and `ETag` conditional requests short-circuit unchanged responses. The npm mirror fallback matters because DSH only honors the `HTTP(S)_PROXY` environment variables and ignores the Windows system proxy.
Override the defaults with `DSHM_REGISTRY_URL` / `DSHM_NPM_MIRROR`.

This repository **re-implements** the official plugin spec, taking catalog sources and product decisions from [dsh-market](https://github.com/dsh-market/dsh-market) as a reference but copying none of it: the feature surface is narrowed down to one loop — installing and managing plugins from the sidebar.

## Security boundary

- Only plugins **in the catalog** may be installed; catalog entries carrying `dist.integrity` must pass verification before use.
- Install / uninstall / enable / disable go only through the host `pluginManager` — the same path and the same build-script approval rules as `dsh plugin add`.
- Write operations only accept **same-origin POST** (64 KiB cap); no cross-origin requests, no GET that mutates state.
- The market **refuses to uninstall itself**.
- Read-only health checks and manifest comparison never auto-install, auto-repair, or modify settings. Private sources, `file:`/`link:` specs and local paths are marked non-portable and never exposed.
- Errors and install logs going to the UI pass through `lib/redact.js` redaction (home directory replaced with `~`, URL credentials and token prefixes masked, control characters stripped, bounded ring buffer), plus a one-click "Copy diagnostics" action that exports redacted context.
- Self-update checks and installs the public npm registry version through the host's official `updateBundle` (so a GitHub Release that precedes npm staged approval never triggers a doomed update). Integrity comes from npm SRI and the lockfile; failures roll back to the previous version and are reported as not updated. See [API-CONTRACT §2.9](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/API-CONTRACT.md).

[Design & security decisions](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/PLUGIN-MARKET.md) · [Known limitations](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/PLUGIN-MARKET.md#7-已知限制与后续工作) · [API contract](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/API-CONTRACT.md)

## Development and acceptance

```sh
# Real-browser e2e: boots a scratch host + headless Edge, asserts on the real engine and saves screenshots
pwsh -File verify\ui-check.ps1

# Release gate: node --check + every verify/*.test.mjs (no version bump, no packing, no publishing)
pwsh -File scripts\release.ps1 -LocalOnly

# Official release (local stops here): gate → bump → commit → tag → push
# The pushed tag triggers two parallel GitHub Actions workflows:
# pack-release.yml (gate → pack → GitHub Release) and publish-npm.yml (npm stage publish, manual 2FA approval)
# See docs/RELEASING.md §4.2.1 for why they do not call each other via workflow_call
pwsh -File scripts\release.ps1 -Bump patch
```

The gate auto-discovers `verify/*.test.mjs` (including copy keys, state machines, install spec,
self-update channel, source classification, the OIDC/release-workflow regression…), and
[`release-workflow.test.mjs`](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/verify/release-workflow.test.mjs) adds a **reverse assertion**: `pack-release.yml`
must not contain `npm stage publish` — writing the publish steps a second time is exactly the bug that broke
releases twice ([root cause + what CI actually proved, RELEASING §4.2.1](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/RELEASING.md)).
Real-browser e2e stays out of the gate (it needs a browser and a scratch host);
the independent acceptance report is [verify/REPORT.md](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/verify/REPORT.md).

## Repository layout

| Path | Contents |
|---|---|
| [plugin-market/](https://github.com/Winnie-0721/dsh-plugin-market/tree/main/plugin-market) | The plugin package itself: host half (`lib/index.js` / `catalog.js` / `catalog-npm.js` / `http.js` / `self-update.js` / `restart*.js`) + web client half (`ui-market/lib/client.js`, single-file bundle) + `cordis.patch.yml` |
| [.github/workflows/](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/.github/workflows/publish-npm.yml) | `pack-release.yml` (tag → gate → pack → GitHub Release) and `publish-npm.yml` (**the only** npm-publish implementation, triggered in parallel on the tag via staged publish — never via `workflow_call`) |
| [docs/API-CONTRACT.md](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/API-CONTRACT.md) | The frozen host ↔ client contract (endpoints, response conventions, catalog fetching strategy) |
| [docs/PLUGIN-MARKET.md](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/PLUGIN-MARKET.md) | Design and line-by-line comparison with the official spec, data-source decisions, security decisions, limitations, acceptance results |
| [docs/RELEASING.md](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/RELEASING.md) | Version rules, the release chain, the three npm-publish root causes, distribution paths |
| [docs/ROADMAP.md](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/ROADMAP.md) | What to build next, what not to build, with measured evidence and cost |
| [docs/TEAM-BRIEF.md](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/TEAM-BRIEF.md) | Implementation-period environment facts and API signatures (for collaboration / reproduction) |
| [scripts/](https://github.com/Winnie-0721/dsh-plugin-market/tree/main/scripts) | Install / rollback and release scripts |
| [verify/](https://github.com/Winnie-0721/dsh-plugin-market/tree/main/verify) | Regression tests + real-browser e2e + the independent acceptance report |

## License

MIT. The catalog data and its source repository are licensed by [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin); this repository contains no third-party source code.
