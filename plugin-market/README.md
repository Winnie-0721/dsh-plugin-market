<h1 align="center">deepseek-harness-market</h1>

<p align="center"><strong>English</strong> · <a href="https://github.com/Winnie-0721/dsh-plugin-market/blob/main/plugin-market/README.zh.md">简体中文</a></p>

<p align="center">
  <a href="https://www.npmjs.com/package/deepseek-harness-market"><img alt="npm version" src="https://img.shields.io/npm/v/deepseek-harness-market?label=npm" /></a>
  <a href="https://www.npmjs.com/package/deepseek-harness-market"><img alt="npm downloads" src="https://img.shields.io/npm/dt/deepseek-harness-market?label=downloads%20total" /></a>
  <a href="https://github.com/Winnie-0721/dsh-plugin-market/releases/latest"><img alt="GitHub release" src="https://img.shields.io/github/v/release/Winnie-0721/dsh-plugin-market" /></a>
  <a href="https://github.com/Winnie-0721/dsh-plugin-market/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/Winnie-0721/dsh-plugin-market" /></a>
  <a href="https://github.com/Winnie-0721/dsh-plugin-market/blob/main/LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-yellow.svg" /></a>
  <a href="https://github.com/deepseek-ai/deepseek-harness"><img alt="DeepSeek Harness 0.4.x" src="https://img.shields.io/badge/DeepSeek%20Harness-0.2.0--rc.2-blue" /></a>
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

- **Discover** searches names, package IDs, authors and descriptions. Filter by category and source. Searches default to relevance. Cards show the source, declared DSH requirements and installation status.
- **Details** shows the author, version, description, release notes or releases page, source and risk information. Review these before choosing Install and confirming the target. Missing compatibility information is marked as unknown.
- **Updates** shows the reason for each update and both versions. Update one, selected or all plugins, or snooze a specific version. Check the installed version and any restart or rollback notices in the results.
- **Tools** in the upper right offers read-only health checks, manifest export and comparison.
- **Plugins → Mine** in DSH handles enabling, disabling, configuration and removal.

- **A big catalog that loads fast.** The community-curated [awesome-dsh-plugin](https://awesome-dsh-plugin.com/plugins.json) catalog with 4400+ entries (updated daily); it reads **npm mirror first with the official URL as fallback**, and fetching, caching, retries and degradation all happen in the host process — the browser only talks to our own endpoints, so the list is always instant.
- **Update results.** Batch updates run in sequence. The market flags pending restarts, counts rollbacks as failures, and reports cancelled, skipped and unverified jobs separately. It also flags stale or missing catalog data.
- **The market updates itself — and no longer dies with a single route.** It checks for a new build once at startup; when one exists the button goes straight to “Update to x.y.z”. All four states are covered: Update the market → Updating… → Update succeeded → Check again; downloads pass three checks (path shape + `sha256` + artifact self-verification), and after installing it **never pretends it already took effect**. GitHub's transports fail independently (`api.github.com` rate-limits anonymously, `raw` comes and goes, jsDelivr's main host `ECONNRESET`s, public acceleration prefixes go down wholesale), so every request walks a per-service candidate list and **remembers the route that just worked**; a public prefix answering **200 with its own HTML error page** is caught on the spot rather than recorded as a working route. `DSHM_GITHUB_PROXY` supplies your own prefix, which is **put at the head of the list rather than replacing it** — replacing it would turn one mirror outage into a dead channel. Measured: before, `check()` cost 12.4 s and failed on every source; after, three consecutive runs all **succeeded** (5.8 s / 7.1 s / 8.4 s), and the worst case is no slower than before (the budget defaults to the per-call timeout, so that time is merely shared across routes). Written up in [API-CONTRACT §2.8.1](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/API-CONTRACT.md).
- **Fresh installs go live without a restart.** The host deliberately does *not* hot-apply an update to a package it already has — `pluginManager.installBundle` returns `restart-required` *before* it ever calls `reload()` — so the market does that step itself: it mounts the freshly installed plugin into the running composition through its own `Include` subtree (a throwaway file under `<profile>/.deepseek-harness-market/` (hot-<pid>-N.yml; this plugin's own directory, not shared with the reference dshmarket), wiped on every boot, because durable state stays with `dsh.profile.bundles`). The panel then says “no restart needed” and **no restart banner lights up**. Six honest limits, each one tested: plain-insert patches only (a `config:` block, an inline `config: {}`, or any key other than `id`/`name` voids it and you get the restart notice instead); the hot-mount directory and hot-<pid>-N.yml filename are this plugin's own and never touch dshmarket's .dsh-market seeds; **upgrades are never hot-mounted** (replacing a live package leaves Node's ESM cache serving the old module — the mount would be theatre); a hard timeout (10 s) so a plugin waiting on a service that never arrives cannot wedge the request; a failed mount rolls back — the half-mounted subtree is disposed and the input file removed; an unmount that cannot confirm teardown reports `false` rather than claiming success. Written up in [API-CONTRACT §2.4.1](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/API-CONTRACT.md); ported (in shape, not code) from the official [dsh-market](https://github.com/dsh-market/dsh-market) `src/hot.ts`.
- **“Restart required” is told the truth about.** When a change only takes effect after a host restart, the panel says so instead of quietly turning green — and it **survives a page refresh**, because the ledger lives in the host process (`/status.pendingRestart`), not in page memory. On CLI/`dsh web` installs it also offers a one-click **“Restart DSH”** (a detached waiter that relaunches only after the old process is really dead, and the page only reloads after observing the host die once). **Whether one-click restart is available is decided per deployment rather than refused or allowed outright**: under systemd the default `KillMode=control-group` takes the restart helper down with the unit (the service is killed and does not come back), in the desktop app the replacement is refused by the shell's single-instance lock (the shell's IPC whitelist also has no “restart yourself” message, exiting is treated as a fatal failure, and that failure dialog contains a *disable all third-party plugins* button — three independently sufficient reasons, written up in [API-CONTRACT §2.6](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/API-CONTRACT.md) and [ROADMAP item 6](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/ROADMAP.md)), and an attached `--inspect` session would be cut off. Each gets its **own next step** (`systemctl restart` / close the window and reopen / detach the debugger) — collapsing them into one sentence sends the user to try something that cannot work. Detecting systemd takes **two signals**: `INVOCATION_ID` is inherited, so that alone would also disable the button for ordinary terminals and CI runners, which is a worse bug than the one being fixed; the parent process has to be the unit's own main process. Written up in [API-CONTRACT §2.10](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/API-CONTRACT.md).
- **A tight boundary.** Only installs plugins **in the catalog**, only through the host `pluginManager`, write operations only accept same-origin POST (64 KiB), catalog bundles must pass `dist.integrity` checks, and the market refuses to uninstall itself.
- **It feels like part of the host.** Colors only use the host `--dsw-*` theme tokens (with fallbacks); copy is zh / en and follows the host language; dark / light, narrow viewports and `prefers-reduced-motion` are all handled honestly (the e2e watches every one of them).

## UI at a glance

**Open the market from the built-in Plugins page. The standalone sidebar entry is optional.**

<p align="center">
  <img src="https://raw.githubusercontent.com/Winnie-0721/dsh-plugin-market/main/docs/assets/market-entry-sidebar.png" alt="Optional plugin market entry in the sidebar, with an updates badge" width="640" />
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
3. Check the result and installed version. Open **Updates** to select newer versions, confirm the plan and verify the results. Use **Plugins → Mine** in DSH to configure, enable, disable or remove plugins.
4. One-shot Windows install (with profile backup and rollback):

   ```powershell
   pwsh -File scripts\install-into-profile.ps1 -Profile desktop
   ```

5. You can also install straight from the [GitHub Release](https://github.com/Winnie-0721/dsh-plugin-market/releases/latest) assets — every release page lists one copy-paste command.

> Compatible with DSH **0.4.x**; npm uses staged publishing (manual approval required), so a GitHub Release may appear before the npm version is public; versioning rules and the release process live in [docs/RELEASING.md](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/RELEASING.md).
> No DSH yet? `npx @deepseek-ai/dsh web` starts a local instance.

**Which restart applies to you** (the honest version — the panel tells you the same thing):

| You are running | After the market packages a host-side change | What you do |
|---|---|---|
| `dsh web` / CLI | the panel shows a “restart required” banner with a **Restart DSH** button | click it, or restart the command yourself |
| the **desktop app** | the panel shows the same banner **without** a button | **close the window and reopen it** — a page refresh will not load the new host code |

## How it works

One npm package carries both halves, installed into the host per the official plugin spec:

- **Host half (repo process)**: a Cordis function plugin that only named-exports `name` / `inject` / `apply`; `ctx.webServer` registers a single prefix route, and `ctx.get('pluginManager')` optionally bridges install capabilities. Catalog fetching, caching, retries, verification and self-update downloads all happen here — **the browser never touches the network or the filesystem**.
- **Client half (browser)**: `ui-market/lib/client.js`, a single-file bundle registered through `window.__ModuleLoader__.load({ id, factory })`, with zero dependencies beyond `require("react")`.
- **Seats and declarations**: the entry registers the official `sidebar.panellist`（排在已有面板之后、紧邻「更多」之上）, the panel registers the `plugin-market` key on `main`, navigation goes through `ctx.layout.selectPanel`; `package.json` declares `dsh.bundle.patch` (the bundle patch layer) and `dsh.client` (`platform: web` plus the `./client` export).
- **The contract is frozen**: host ↔ client endpoints, responses and error codes are governed by [docs/API-CONTRACT.md](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/API-CONTRACT.md) — update the docs and regression tests before changing the contract; the line-by-line comparison against the official spec is in [docs/PLUGIN-MARKET.md](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/PLUGIN-MARKET.md).

## Data sources

| Order | Source | Address | Measured locally |
|---|---|---|---|
| 1 | **npm mirror (preferred)** | the `dsh-plugin-catalog` package | **289 ms** |
| 2 | Official URL (fallback) | `awesome-dsh-plugin.com/plugins.json` | 25–93 s (times out) |

The fallback is necessary: DSH only honors the `HTTP(S)_PROXY` environment variables and ignores the Windows system proxy, while the official source sits on GitHub Pages.
Override the defaults with `DSHM_REGISTRY_URL` / `DSHM_NPM_MIRROR`.

This project **re-implements** the official plugin spec, taking catalog sources and product decisions from [dsh-market](https://github.com/dsh-market/dsh-market) as a reference but copying none of it: the feature surface is narrowed down to one loop — installing and managing plugins from the sidebar.

## Security boundary

- Only plugins **in the catalog** may be installed; catalog entries carrying `dist.integrity` must pass verification before use.
- Install / uninstall / enable / disable go only through the host `pluginManager` — the same path and the same build-script approval rules as `dsh plugin add`.
- Write operations only accept **same-origin POST** (64 KiB cap); no cross-origin requests, no GET that mutates state.
- The market **refuses to uninstall itself**.
- Self-update checks and installs the public npm registry version through the host's official `updateBundle` (so a GitHub Release that precedes npm staged approval never triggers a doomed update). Integrity comes from npm SRI and the lockfile; failures roll back to the previous version and are reported as not updated. See [API-CONTRACT §2.9](docs/API-CONTRACT.md).

[Design & security decisions](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/PLUGIN-MARKET.md) · [Known limitations](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/PLUGIN-MARKET.md#7-已知限制与后续工作) · [API contract](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/API-CONTRACT.md)

## Development and acceptance

The published package ships only the runtime (`lib/`, `cordis.patch.yml`, both READMEs, `CHANGELOG`, `LICENSE`) —
these commands run **in the repository**, not in an installed copy:

```sh
# Real-browser e2e: boots a scratch host + headless Edge, asserts on the real engine and saves screenshots
pwsh -File verify\ui-check.ps1

# Release gate: node --check + every verify/*.test.mjs (no version bump, no packing, no publishing)
pwsh -File scripts\release.ps1 -LocalOnly

# Official release (local stops here): gate → bump → commit → tag → push
# The pushed tag triggers GitHub Actions: pack → GitHub Release assets → npm,
# where publish-npm.yml is the single npm-publish implementation (see docs/RELEASING.md §4.2.1)
pwsh -File scripts\release.ps1 -Bump patch
```

The gate auto-discovers `verify/*.test.mjs` (including copy keys, state machines, install spec,
self-update channel, source classification, the OIDC/release-workflow regression…), and
[`release-workflow.test.mjs`](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/verify/release-workflow.test.mjs)
adds a **reverse assertion**: `pack-release.yml` must not contain `npm stage publish` — writing the publish
steps a second time is exactly the bug that broke releases twice
([root cause + what CI actually proved, RELEASING §4.2.1](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/RELEASING.md)).
Real-browser e2e stays out of the gate (it needs a browser and a scratch host).
The independent acceptance report is [verify/REPORT.md](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/verify/REPORT.md).

## Repository layout

| Path | Contents |
|---|---|
| [plugin-market/](https://github.com/Winnie-0721/dsh-plugin-market/tree/main/plugin-market) | The plugin package itself: host half (`lib/index.js` / `catalog.js` / `catalog-npm.js` / `http.js` / `self-update.js` / `github-routes.js` / `hot-mount.js` / `restart.js` / `restart-policy.js` / `restart-helper.cjs`) + web client half (`ui-market/lib/client.js`, single-file bundle) + `cordis.patch.yml` |
| [.github/workflows/](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/.github/workflows/publish-npm.yml) | `pack-release.yml` (tag → gate → pack → GitHub Release) and `publish-npm.yml` (**the only** npm-publish implementation, reused via `workflow_call`) |
| [docs/API-CONTRACT.md](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/API-CONTRACT.md) | The frozen host ↔ client contract (endpoints, response conventions, catalog fetching strategy) |
| [docs/PLUGIN-MARKET.md](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/PLUGIN-MARKET.md) | Design and line-by-line comparison with the official spec, data-source decisions, security decisions, limitations, acceptance results |
| [docs/RELEASING.md](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/RELEASING.md) | Version rules, the release chain, the three npm-publish root causes, distribution paths |
| [docs/ROADMAP.md](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/ROADMAP.md) | What to build next, what not to build, with measured evidence and cost |
| [docs/TEAM-BRIEF.md](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/TEAM-BRIEF.md) | Implementation-period environment facts and API signatures (for collaboration / reproduction) |
| [scripts/](https://github.com/Winnie-0721/dsh-plugin-market/tree/main/scripts) | Install / rollback and release scripts |
| [verify/](https://github.com/Winnie-0721/dsh-plugin-market/tree/main/verify) | Regression tests + real-browser e2e + the independent acceptance report |

## License

MIT. The catalog data and its source repository are licensed by [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin); this repository contains no third-party source code.
