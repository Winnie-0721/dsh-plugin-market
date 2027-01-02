import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// 直接 node verify/xxx.test.mjs 时也不能让模拟宿主回落到用户的 DSH_PROFILE。
export function withTestProfile(ctx) {
  const dir = mkdtempSync(join(tmpdir(), 'dshpm-fixture-'))
  process.once('exit', () => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }))
  const profile = { name: 'fixture', dir }
  return { ...ctx, get: key => key === 'profileContext' ? profile : ctx.get(key) }
}
