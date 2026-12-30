/** 出前端的错误与日志统一脱敏：路径、URL 凭据、token 前缀、控制字符与限长。 */
import { homedir } from 'node:os'
export const MAX_LINE_CHARS = 600
export const DEFAULT_RING_SIZE = 200
const BOUNDARY_CHARS = new Set([' ', '"', "'", '(', ')', '[', ']', '/', '\\', ':', ',', ';', '=', '\t'])
function isBoundary(ch) { return ch === undefined || BOUNDARY_CHARS.has(ch) }

function redactHome(text) {
  let home = ''
  try { home = homedir() } catch { return text }
  if (typeof home !== 'string' || home.length <= 1) return text
  const trimmed = home.replace(/[\\/]+$/, '')
  const variants = Array.from(new Set([trimmed, trimmed.replace(/\\/g, '/'), trimmed.replace(/\//g, '\\')])).sort((x, y) => y.length - x.length)
  let out = text
  for (const v of variants) {
    const lowerOut = out.toLowerCase()
    const lowerV = v.toLowerCase()
    let cursor = 0
    let next = ''
    while (cursor < out.length) {
      const at = lowerOut.indexOf(lowerV, cursor)
      if (at < 0) { next += out.slice(cursor); break }
      const before = at === 0 ? undefined : out[at - 1]
      const after = out[at + v.length]
      if (isBoundary(before) && isBoundary(after)) {
        next += out.slice(cursor, at) + '~'
        cursor = at + v.length
      } else {
        next += out.slice(cursor, at + 1)
        cursor = at + 1
      }
    }
    out = next
  }
  return out
}


const RULES = [
  [/([a-z][a-z0-9+.-]*:\/\/)[^/\s:@]+(?::[^/\s@]*)?@/gi, '$1***@'],
  [/\b(bearer\s+)[A-Za-z0-9._~+/=-]{6,}/gi, '$1***'],
  [/\b((?:authorization|token|api[_-]?key|password|passwd|secret)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;}]+)/gi, '$1***'],
  [/\b(?:sk-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|npm_[A-Za-z0-9]{16,})\b/g, '***'],
  [/[\u0000-\u001f\u007f]/g, ' ']
]
export function redact(value, options = {}) {
  if (value === null || value === undefined) return ''
  let text = redactHome(typeof value === 'string' ? value : String(value))
  for (const [re, replacement] of RULES) text = text.replace(re, replacement)
  text = text.replace(/[ \t]{2,}/g, ' ').trim()
  const max = Number.isFinite(options.maxChars) && options.maxChars > 0 ? options.maxChars : MAX_LINE_CHARS
  if (text.length > max) text = text.slice(0, max - 1) + '…'
  return text
}
export function createRedactedRing(options = {}) {
  const size = Number.isSafeInteger(options.size) && options.size > 0 ? options.size : DEFAULT_RING_SIZE
  const maxChars = Number.isFinite(options.maxChars) && options.maxChars > 0 ? options.maxChars : MAX_LINE_CHARS
  const lines = []
  return {
    push(text) { const clean = redact(text, { maxChars }); if (clean === '') return; lines.push(clean); if (lines.length > size) lines.shift() },
    lines() { return lines.slice() },
    tail(count = 30) { const n = Number.isSafeInteger(count) && count > 0 ? Math.min(count, lines.length) : lines.length; return n === 0 ? [] : lines.slice(lines.length - n) },
    clear() { lines.length = 0 }
  }
}
export function diagnosticDigest(info = {}) {
  const parts = []
  for (const [label, value] of Object.entries(info)) {
    if (value === null || value === undefined || value === '') continue
    const clean = redact(Array.isArray(value) ? value.join('\n') : value)
    if (clean !== '') parts.push(label + ': ' + clean)
  }
  return redact(parts.join('\n'), { maxChars: MAX_LINE_CHARS * 10 })
}
