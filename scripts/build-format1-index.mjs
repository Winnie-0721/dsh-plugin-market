/**
 * MARKET-INDEX-01：从社区目录生成官方 format:1 静态索引文件并（可选）用官方 validator 校验。
 *
 * 用法：
 *   node scripts/build-format1-index.mjs --input <plugins.json> --out <index.json> \
 *     [--upstream-index <上游index.json>] [--limit 100] [--validator-module <@deepseek-ai/dsh-plugin-market-index/lib/index.js 或 types/index.js>]
 *
 * 数据可信度边界：
 *  - 社区目录的许可：上游 dsh-plugin-catalog 声明 CC0-1.0（README/LICENSE 已核实），可用于生成静态索引；
 *  - 每个条目只收精确 SemVer 版本；发布时间戳只取自上游同源 format:1 index.json 中已有的精确版本
 *    记录（不拿 added 日期冒充发布时间），取不到真实时间戳的条目跳过并记录原因；
 *  - 包名只取目录条目自身的 npm 字段，或上游 index.json 中同仓库同名条目的包名（精确匹配）。
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { normalizeCatalog } from '../plugin-market/lib/catalog.js'
import { buildFormat1Index } from './lib/format1-index.mjs'

function arg(flag, fallback = null) {
  const i = process.argv.indexOf(flag)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}

const inputPath = resolve(arg('--input'))
const outPath = resolve(arg('--out'))
const upstreamPath = arg('--upstream-index')
const limit = Number(arg('--limit', '1000000'))
const maxConverted = Number(arg('--target-plugins', '100'))
const validatorPath = arg('--validator-module')

if (!inputPath || !existsSync(inputPath)) { console.error('找不到输入 plugins.json: ' + inputPath); process.exit(2) }
const raw = JSON.parse(readFileSync(inputPath, 'utf8'))
const normalized = normalizeCatalog(raw, { source: inputPath })

const publishTimes = Object.create(null)
if (upstreamPath) {
  const upRaw = JSON.parse(readFileSync(resolve(upstreamPath), 'utf8'))
  if (upRaw.format === 1 && Array.isArray(upRaw.plugins)) {
    for (const p of upRaw.plugins) {
      if (!p || typeof p.name !== 'string' || !Array.isArray(p.versions)) continue
      for (const v of p.versions || []) {
        if (v?.source?.type === 'npm' && v.version && typeof v.publishTimestamp === 'number') {
          publishTimes['npm:' + p.name + '@' + v.version] = v.publishTimestamp
          publishTimes[p.name + '@' + v.version] = v.publishTimestamp
        } else if (v?.source?.type === 'git' && v.commit && typeof v.publishTimestamp === 'number') {
          publishTimes['git:' + String(v.source.url || '').replace(/\.git$/, '') + '@' + v.commit] = v.publishTimestamp
        }
      }
    }
  }
}

// 为 items 补齐 commit 字段（从 url #<40hex> 提取）和上游核对过的包名（对纯 git 条目仅在 packageName 与上游同源时采用）
const candidates = normalized.plugins.map((it) => {
  const m = typeof it.url === 'string' ? /#([0-9a-f]{40})(?:$|&)/i.exec(it.url) : null
  // 网页 tree/ 子目录路径转包名不在静态转换中猜测：只采用目录条目显式给出的 npm 包名。
  const pkg = it.npm ? String(it.npm).toLowerCase() : null
  return { ...it, commit: m ? m[1].toLowerCase() : null, packageName: pkg }
})

const categoriesRaw = raw.categories && typeof raw.categories === 'object' ? raw.categories : {}
const categories = {}
for (const [id, label] of Object.entries(categoriesRaw)) {
  if (label && typeof label === 'object' && label.en) categories[id] = { title: { en: label.en, ...(label.zh ? { zh: label.zh } : {}) } }
  else if (typeof label === 'string' && label) categories[id] = { title: { en: label } }
}

const { document: doc, stats } = buildFormat1Index(candidates, {
  limit,
  maxConverted,
  publishTimes,
  categories,
  title: { en: 'DSH Community Market (verified subset)', zh: 'DSH 社区市场（已核验子集）' },
  description: { en: 'Generated from the CC0-1.0 community catalog; only exact verified versions are included.', zh: '由 CC0-1.0 社区目录生成，仅收录精确且已核验发布时间的版本。' }
})

mkdirSync(dirname(outPath), { recursive: true })
writeFileSync(outPath, JSON.stringify(doc, null, 2) + '\n', 'utf8')

if (validatorPath) {
  const { parseMarketIndex } = await import(pathToFileURL(resolve(validatorPath)).href)
  const validated = parseMarketIndex(JSON.parse(readFileSync(outPath, 'utf8')), 'https://awesome-dsh-plugin.com/custom-index.json')
  console.log(JSON.stringify({ ok: true, out: outPath, validatedPlugins: validated.plugins.length, stats }, null, 2))
} else {
  console.log(JSON.stringify({ ok: true, out: outPath, plugins: doc.plugins.length, stats, note: '未传 --validator-module，仅完成生成，未跑官方 validator' }, null, 2))
}