/**
 * 插件说明本地化的守护测试（门禁执行）。
 *
 * 官方「插件 - 已安装」页的说明文案来自包内 `locale/<语言>.json` 的 `meta.description`，
 * 由宿主通过 `exports` 解析（`<pkg>/locale/en.json`）；缺 `exports` 或 `files` 里的 `locale`，
 * 说明会退回 package.json 里的英文原文。这里锁住：
 *   1. en/zh 两个 locale 文件存在且是合法 JSON，都带非空 `meta.description`；
 *   2. zh 说明必须含中文（不是把英文抄过来）；
 *   3. package.json 的 exports 暴露 `./locale/*.json`，files 收录 `locale`；
 *   4. `meta.detail` 指向的 Markdown 真实存在（详情页正文按语言切换）。
 *
 * 用法：node verify/plugin-locale.test.mjs
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const pkgDir = join(here, '..', 'plugin-market')
const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'))

let passed = 0
const failures = []
function check(name, fn) {
  try { fn(); passed += 1; console.log(`  ✓ ${name}`) }
  catch (error) { failures.push({ name, message: error.message }); console.log(`  ✗ ${name}\n      ${error.message}`) }
}

const readLocale = (lang) => JSON.parse(readFileSync(join(pkgDir, 'locale', `${lang}.json`), 'utf8'))

console.log('\n[1] locale 文件齐全且合法')
check('locale/en.json 存在且带非空 meta.description', () => {
  const meta = readLocale('en').meta
  assert.equal(typeof meta.description, 'string')
  assert.ok(meta.description.trim().length > 0, 'en 说明不能为空')
})
check('locale/zh.json 存在且带非空 meta.description', () => {
  const meta = readLocale('zh').meta
  assert.equal(typeof meta.description, 'string')
  assert.ok(meta.description.trim().length > 0, 'zh 说明不能为空')
})
check('zh 说明确实是中文（不能是英文原文）', () => {
  const zh = readLocale('zh').meta.description
  assert.match(zh, /[\u4e00-\u9fff]/, 'zh 说明里必须有中文')
  assert.notEqual(zh, readLocale('en').meta.description, 'zh 与 en 不能是同一段文字')
})
check('en/zh title 都非空且中文 title 是中文', () => {
  for (const lang of ['en', 'zh']) {
    const title = readLocale(lang).meta.title
    if (title === undefined) continue
    assert.ok(title.trim().length > 0, `${lang} title 不能为空`)
  }
  assert.match(readLocale('zh').meta.title, /[\u4e00-\u9fff]/, 'zh title 必须含中文')
})

console.log('\n[2] 包清单必须把 locale 暴露给宿主')
check('exports 含 ./locale/*.json（宿主解析 locale/en.json 的唯一通路）', () => {
  assert.ok(pkg.exports && typeof pkg.exports === 'object')
  assert.equal(pkg.exports['./locale/*.json'], './locale/*.json')
})
check('files 含 locale（npm 包内要带上）', () => {
  assert.ok(Array.isArray(pkg.files) && pkg.files.includes('locale'), 'files 必须含 locale')
})

console.log('\n[3] meta.detail 指向的正文存在')
for (const lang of ['en', 'zh']) {
  check(`${lang} 的 meta.detail 文件真实存在`, () => {
    const detail = readLocale(lang).meta.detail
    if (detail === undefined) return
    assert.ok(existsSync(join(pkgDir, detail)), `${lang}: meta.detail=${detail} 不存在`)
  })
}
check('meta.detail 指向 docs/DETAIL*.md，不是整份 README', () => {
  assert.equal(readLocale('zh').meta.detail, 'docs/DETAIL.zh.md')
  assert.equal(readLocale('en').meta.detail, 'docs/DETAIL.md')
})
check('中文详情文档是中文内容且包含核心章节', () => {
  const doc = readFileSync(join(pkgDir, 'docs', 'DETAIL.zh.md'), 'utf8')
  assert.match(doc, /[\u4e00-\u9fff]/, '详情文档必须有中文')
  assert.match(doc, /功能概览/, '要有功能概览章节')
  assert.match(doc, /注意事项/, '要有注意事项章节')
})
check('files 纳入两份详情文档（发布包里要带上）', () => {
  for (const f of ['docs/DETAIL.md', 'docs/DETAIL.zh.md']) {
    assert.ok(pkg.files.includes(f), `files 必须含 ${f}`)
  }
})

console.log('')
if (failures.length > 0) {
  console.log(`插件说明本地化回归：${passed}/${passed + failures.length} 通过，${failures.length} 失败`)
  process.exitCode = 1
} else {
  console.log(`插件说明本地化回归：${passed}/${passed} 全通过`)
}
