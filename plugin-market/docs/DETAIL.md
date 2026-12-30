# Plugin Market

Browse and search the community plugin catalog right inside the DeepSeek Harness sidebar, and install, update, enable, disable and remove plugins without leaving the UI.

## Overview

- **Discover**: search by plugin name, author or description, filter by category, sort by trending / newest / most downloaded / name, and page through results; hit **Install** and the host `pluginManager` takes over.
- **Installed**: inspect bundles in the current profile and their running rows, expand details, enable / disable, or uninstall after confirmation; packages managed by host infrastructure are shown read-only with the reason.
- **Updates**: see plugins with updates, run **Update all** one by one in order, or update a single row to a chosen version; each result stays on its own row and ends with an honest summary. Right-click manages updates for the market itself.
- **Install queue**: installs run as asynchronous jobs — you do not have to wait for one before starting the next. Running and queued jobs are shown, and queued ones can be cancelled.
- **Honest restart notices**: changes that need a restart are tracked by the host, so refreshing the page does not lose them. `dsh web` / CLI offers a **Restart DSH** button; on desktop, close the window and reopen it.
- **Entry point**: registered in the official sidebar panel list (`sidebar.panellist`), after existing panels and directly above **More**; the badge on the icon shows how many updates are available.

## How it works

- **Host half**: registers one prefix route and owns catalog fetching, caching, retries, integrity checks and self-update downloads; the browser never touches the network or filesystem directly. The npm mirror is preferred with the official URL as fallback (override with `DSHM_NPM_MIRROR` / `DSHM_REGISTRY_URL`).
- **Client half**: a single-file bundle in `lib/client.js` renders the **Discover / Installed / Updates** tabs, with copy following the host language.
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
