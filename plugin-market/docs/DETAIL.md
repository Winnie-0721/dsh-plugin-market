# Plugin Market

Open **Plugin Market** from the built-in **Plugins** page to browse, search, install and update community plugins.

## Overview

- **Discover** searches names, package IDs, authors and descriptions. Filter by category and source. Searches default to relevance. Cards show the source, declared DSH requirements and installation status.
- **Details** shows the author, version, description, release notes or releases page, source and risk information. Review these before choosing Install and confirming the target. Missing compatibility information is marked as unknown.
- **Updates** shows the reason for each update and both versions. Update one, selected or all plugins, or snooze a specific version. Check the installed version and any restart or rollback notices in the results.
- **Tools** in the upper right offers read-only health checks, manifest export and comparison.
- **Plugins → Mine** in DSH handles enabling, disabling, configuration and removal.
- **Install queue**: installs run as asynchronous jobs — you do not have to wait for one before starting the next. Running and queued jobs are shown, and queued ones can be cancelled.
- **Honest restart notices**: changes that need a restart are tracked by the host, so refreshing the page does not lose them. `dsh web` / CLI offers a **Restart DSH** button; on desktop, close the window and reopen it.
- **Standalone sidebar entry** is off by default. Enable it in the market settings card.

## How it works

- **Host half**: registers one prefix route and owns catalog fetching, caching, retries, integrity checks and self-update downloads; the browser never touches the network or filesystem directly. The npm mirror is preferred with the official URL as fallback (override with `DSHM_NPM_MIRROR` / `DSHM_REGISTRY_URL`).
- **Client** uses the single-file bundle in `ui-market/lib/client.js` for **Discover** and **Updates**. Both tabs follow the host language.
- **Hot mount**: a freshly installed pure `id`/`name` patch plugin can take effect immediately without a restart; upgrades always require a restart to take effect.

## Good to know

- Only plugins from the catalog can be installed; catalog entries carrying `dist.integrity` are verified before use.
- Install, uninstall, enable and disable go through the host `pluginManager` only — the same path and build-script approval rules as the `dsh plugin` commands.
- Mutating operations accept same-origin POST only (64 KiB limit); GET never changes state. The market refuses to uninstall itself.
- Self-update trusts the manifest hash (path shape + `sha256` + artifact self-check): it stops corruption and truncation, but not a coordinated manifest-and-artifact swap; it is not claimed to be an independent signature.
- Without the host `pluginManager` service, the market degrades to read-only browsing; without the `layout` service the entry is unavailable.
- When the running host lacks a required interface, the market reports the failure honestly instead of pretending to succeed.

## More information

Full documentation (installation, UI tour, data sources, security boundary, development and acceptance) is in [README.md](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/plugin-market/README.md) and [README.zh.md](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/plugin-market/README.zh.md).

[API contract](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/API-CONTRACT.md) · [Release rules](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/RELEASING.md) · [Report an issue](https://github.com/Winnie-0721/dsh-plugin-market/issues)
