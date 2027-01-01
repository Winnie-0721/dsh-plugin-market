/**
 * npm dist-tag 分流（P0-3）：防止预发布版本在 2FA 批准后被挂到 latest。
 *
 * 规则（借鉴 dsh-market 的 channels 思路）：
 *   - 显式传入 override（非空）优先，但只接受白名单内的 tag 名；
 *   - ref 是 `vX.Y.Z`（无预发布后缀）→ `latest`；
 *   - ref 是 `vX.Y.Z-beta.N` / `vX.Y.Z-rc.N` 等含 `-` 的版本 → `beta`（绝不动 `latest`）；
 *   - 其它情况（分支手动触发等）→ `dev`。
 *
 * 纯函数导出供单测；作为脚本运行时向 stdout 打印所选 tag，供 workflow 捕获。
 */

import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const ALLOWED_DIST_TAGS = new Set(['latest', 'beta', 'dev', 'next'])

export function resolveDistTag(refName, override = '') {
  const custom = typeof override === 'string' ? override.trim() : ''
  if (custom !== '') {
    if (ALLOWED_DIST_TAGS.has(custom)) return custom
    // 拒绝任意未审的 tag（如 latest-bad 拼写或注入），防 workflow 参数误用
    throw new Error(`不支持的 dist-tag：${custom}（允许：${[...ALLOWED_DIST_TAGS].join(', ')}）`)
  }
  const ref = typeof refName === 'string' ? refName.trim() : ''
  if (/^v\d+\.\d+\.\d+$/.test(ref)) return 'latest'
  if (/^v\d+\.\d+\.\d+-[0-9A-Za-z.-]+$/.test(ref)) return 'beta'
  return 'dev'
}

// Junction 下 argv 保留入口路径，import.meta.url 通常已经解析到实际目录。
if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) {
  const ref = process.env.GITHUB_REF_NAME ?? process.argv[2] ?? ''
  const override = process.env.INPUT_DIST_TAG ?? process.argv[3] ?? ''
  process.stdout.write(resolveDistTag(ref, override) + '\n')
}
