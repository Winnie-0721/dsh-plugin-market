/** postpack：清理 prepack 暂存到 node_modules 下的内嵌子包副本（不影响打包产物）。 */
import { rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const pkgDir = dirname(dirname(fileURLToPath(import.meta.url)))
rmSync(join(pkgDir, 'node_modules', 'dsh-market-ui'), { recursive: true, force: true })
