/**
 * 市场入口偏好持久化（P0-3 配套，默认读写 <profileDir>/market-prefs.json）。
 *
 * 字段约定：
 *   - pluginsTab（默认 true）、sidebarEntry（默认 false）；
 *   - channel（默认 undefined）：未显式设置时**不写入存储**，由 self-update 按当前已装版本推导；
 *   - 最后一扇门不能关：pluginsTab 与 sidebarEntry 不允许同时为 false。
 *
 * IO 可注入（options.readFile / options.writeFile）以便离线测试；纯函数 validateMarketPrefs
 * 不碰磁盘，直接给合并后的校验结论。
 */

import { mkdir, readFile as fsReadFile, writeFile as fsWriteFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export const MARKET_PREF_CHANNELS = Object.freeze(['stable', 'beta', 'dev'])
export const DEFAULT_MARKET_PREFS = Object.freeze({ pluginsTab: true, sidebarEntry: false })

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function sanitizeKnown(input, base) {
  const source = isPlainObject(input) ? input : {}
  const value = { pluginsTab: base.pluginsTab, sidebarEntry: base.sidebarEntry }
  if (typeof source.pluginsTab === 'boolean') value.pluginsTab = source.pluginsTab
  if (typeof source.sidebarEntry === 'boolean') value.sidebarEntry = source.sidebarEntry
  if (MARKET_PREF_CHANNELS.includes(source.channel)) value.channel = source.channel
  else if (isPlainObject(base) && MARKET_PREF_CHANNELS.includes(base.channel)) value.channel = base.channel
  return value
}

/**
 * 校验并合并偏好：input 覆盖 current（缺省字段回落到默认值），保护「最后一扇门」。
 * channel 传 null 表示清除显式通道（回到按版本自动推导），未传则保留 current 里的显式值。
 */
export function validateMarketPrefs(input, current = DEFAULT_MARKET_PREFS) {
  const base = sanitizeKnown(current, DEFAULT_MARKET_PREFS)
  const value = sanitizeKnown(input, base)
  if (isPlainObject(input) && input.channel === null) delete value.channel
  if (value.pluginsTab === false && value.sidebarEntry === false) {
    return {
      ok: false,
      code: 'last-door-closed',
      message: '最后一扇门不能关：pluginsTab 与 sidebarEntry 至少要保留一个入口。'
    }
  }
  return { ok: true, value }
}

/**
 * 创建偏好读写器。
 *
 * @param {object} [options]
 * @param {string} [options.filePath] - 显式指定 JSON 文件路径（优先级最高）。
 * @param {string} [options.dir] - 目录（默认 `~/.dsh/plugin-market` 或传入的 profileDir），文件名 market-prefs.json。
 * @param {string} [options.profileDir] - 同 dir，语义为 profile 目录。
 * @param {Function} [options.readFile] - 注入读文件函数 `(path, encoding) => Promise<string>`。
 * @param {Function} [options.writeFile] - 注入写文件函数 `(path, content, encoding) => Promise<void>`。
 */
export function createMarketPrefs(options = {}) {
  const dir = options.dir ?? options.profileDir ?? join(homedir(), '.dsh', 'plugin-market')
  const filePath = typeof options.filePath === 'string' && options.filePath !== ''
    ? options.filePath
    : join(dir, 'market-prefs.json')
  const readFileImpl = typeof options.readFile === 'function' ? options.readFile : fsReadFile
  const writeFileImpl = typeof options.writeFile === 'function' ? options.writeFile : fsWriteFile
  const useDefaultIo = readFileImpl === fsReadFile && writeFileImpl === fsWriteFile

  async function read() {
    try {
      const text = await readFileImpl(filePath, 'utf8')
      const raw = typeof text === 'string' ? JSON.parse(text) : text
      const checked = validateMarketPrefs(raw, DEFAULT_MARKET_PREFS)
      return checked.ok ? checked.value : { ...DEFAULT_MARKET_PREFS }
    } catch {
      // 文件不存在、损坏或结构不合法都回落默认（不抛异常阻断市场加载）。
      return { ...DEFAULT_MARKET_PREFS }
    }
  }

  /** 合并并写入；校验不过（最后一扇门关闭）时不落盘，原样返回校验结果。 */
  async function write(patch) {
    const current = await read()
    const checked = validateMarketPrefs(patch, current)
    if (!checked.ok) return checked
    if (useDefaultIo) await mkdir(dirname(filePath), { recursive: true })
    await writeFileImpl(filePath, JSON.stringify(checked.value, null, 2) + '\n', 'utf8')
    return { ok: true, value: checked.value }
  }

  return { filePath, read, write, update: write }
}
