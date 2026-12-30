/**
 * 宿主共享依赖静态体检（P2-2，纯函数，无 IO）。
 *
 * 只陈述 package.json 里的声明事实：某个 dsh bundle 把宿主运行时共享的包声明在
 * `dependencies`（而不是 `peerDependencies`）。这里**不断言**它一定会崩溃或重复加载——
 * 是否出问题取决于包管理器与宿主解析方式，因此措辞只给「建议改为 peerDependencies」。
 */

/** 默认宿主共享依赖列表（宿主运行时提供同一份实例的包）。 */
export const DEFAULT_HOST_SHARED_DEPENDENCIES = Object.freeze([
  '@deepseek-ai/cordis',
  '@deepseek-ai/dsh-llm',
  '@deepseek-ai/dsh-tools',
  '@deepseek-ai/dsh-session',
  '@deepseek-ai/dsh-agent',
  '@deepseek-ai/schemastery'
])

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** 是否 dsh bundle：声明了非空 dsh 对象（含 dsh.bundle）即视为 bundle。 */
export function isDshBundleManifest(pkgJson) {
  if (!isPlainObject(pkgJson)) return false
  if (!isPlainObject(pkgJson.dsh) && pkgJson.dsh === null) return false
  return pkgJson.dsh !== undefined
}

/**
 * 体检 package.json，返回 warnings 数组（非 bundle 或无问题返回 []）。
 *
 * @param {object} pkgJson - 解析后的 package.json。
 * @param {object} [options] - 可选 `{ overrides: string[] }`：用 overrides 替换默认宿主共享依赖列表。
 * @returns {Array<{ code: string, pkg: string, field: string, basis: string, message: string }>}
 */
export function auditBundleManifest(pkgJson, options = {}) {
  if (!isDshBundleManifest(pkgJson)) return []
  const shared = Array.isArray(options?.overrides)
    ? options.overrides.filter((name) => typeof name === 'string' && name !== '')
    : DEFAULT_HOST_SHARED_DEPENDENCIES
  const dependencies = isPlainObject(pkgJson.dependencies) ? pkgJson.dependencies : {}
  const peerDependencies = isPlainObject(pkgJson.peerDependencies) ? pkgJson.peerDependencies : {}
  const warnings = []
  const seen = new Set()
  for (const pkg of shared) {
    if (seen.has(pkg)) continue
    seen.add(pkg)
    if (!Object.hasOwn(dependencies, pkg)) continue
    if (Object.hasOwn(peerDependencies, pkg)) continue
    warnings.push({
      code: 'host-shared-in-dependencies',
      pkg,
      field: 'dependencies',
      basis: 'manifest-declaration',
      message: `清单把宿主共享包 ${pkg} 声明在了 dependencies，建议改为 peerDependencies（声明依据：package.json）。`
    })
  }
  return warnings
}
