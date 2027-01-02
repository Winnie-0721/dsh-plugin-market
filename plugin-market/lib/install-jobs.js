/**
 * 安装作业队列（host 半）：**发起即返回，装完再报**。
 *
 * ## 为什么要有这一层（2026-11-11）
 *
 * 宿主的 `PluginManager.installBundle(spec, { requestId })` 本来就是**发起式**的：
 * 它一进函数就把 `control` 登记进 `this.installs`（`dsh-plugin-manager/lib/index.js:2720`）
 * 并返回 `result` promise，另有 `waitForInstall(requestId)` 取回结果、`cancelInstall` 取消。
 * 也就是说**异步能力宿主早就给了，是市场这一层把它 await 在 HTTP 请求里**。
 * 症状：点一个插件要等 pnpm 跑完才回来，期间那次 HTTP 挂着；换个插件装，界面上只有一个
 * 「安装中」，且 `busyKey` 只存一个 key，第二个按钮根本不显示转圈。
 *
 * ## 并发安全吗？安全，但要如实说清「串行的是谁」
 *
 * 宿主的 `change()` 用 `withFileLock(<profile>/package.json, …)` 把**整个安装过程**
 * （pnpm + 应用 + reload）包住，所以多个安装并发提交不会写坏 profile：它们在**宿主侧排队**。
 * 因此本模块的队列不是"为了防写坏"——宿主自己已经防了。队列解决的是另外两件事：
 *   1. **HTTP 请求不再等 pnpm**：立刻拿 jobId 回去，界面可以继续浏览/再装别的；
 *   2. **状态可查**：刷新页面、切页签、关掉面板之后再回来，作业还在，进度和结果都还在。
 *
 * ## 诚实边界（不许把"排队"说成"同时在装"）
 *
 *  - 队列里同时只**推进**一个安装（`concurrency` 默认 1）。看起来像"退回串行"，
 *    但这正是宿主的行为：并发提交只会让它们在 `withFileLock` 外面排队，
 *    而排队的那几个**没有**任何进度可言（pnpm 根本没启动）。由我们在这一侧排队，
 *    才能给每个作业一个诚实的 `queued` 状态，而不是让用户看到三个都"安装中"却只有一个在动。
 *  - 作业只在**当前进程**内存里。宿主重启后全部消失——这是刻意的：重启后 pnpm 的子进程
 *    已经不归我们管，把旧作业说成"还在进行"是撒谎。客户端拿到的应是"作业不存在"。
 *  - 同一个包重复提交返回**同一个作业**（按 bundle 键去重），不排两次队。
 */

import { randomUUID } from 'node:crypto'
import { createRedactedRing } from './redact.js'

/** 作业状态机：queued → running → (succeeded | failed | cancelled)。 */
/** 已完成作业的保留时长：够用户回来看结果，又不会让内存无限涨。 */
export const FINISHED_JOB_TTL_MS = 30 * 60 * 1000

/** 最多保留多少个**已完成**作业（先按 TTL 清，再按这个数兜底）。 */
export const MAX_FINISHED_JOBS = 40

/** 最多允许多少个未完成作业（防「连点 200 下」把宿主拖住）。 */
export const MAX_ACTIVE_JOBS = 24

function shortError(error) {
  if (error === null || error === undefined) return '未知错误'
  const message = typeof error.message === 'string' && error.message !== '' ? error.message : String(error)
  return message.length > 200 ? `${message.slice(0, 200)}…` : message
}

/**
 * 创建一个安装作业队列。
 *
 * @param options.runJob - **必填**。`async (job) => outcome`，真正干活的地方（在 index.js 里
 *   它就是原来 /install 的内联逻辑，含 captureBundles / installBundle / 热挂载 / 验证）。
 *   返回值应形如 `{ ok, status, payload }`：`payload` 原样回给客户端（就是原来 /install 的响应体）。
 *   抛错 = 该作业失败（错误文本进 job.error）。
 * @param options.now - 时钟（测试注入）
 * @param options.concurrency - 同时推进的作业数（默认 1，见模块注释的诚实边界）
 * @param options.finishedTtlMs / options.maxFinished / options.maxActive - 见上方常量
 */
/**
 * 宿主那份 ChangeResult 是否真的表示「装上了」。
 *
 * 这是「作业成功」之外的第二道，因为两者含义不同：
 *   作业 succeeded = runJob 跑完了（没抛错）；
 *   这里 true      = 宿主自己说应用生效了。
 * 只认三种：`applied` / `restart-required`（已落盘、待重启）/ 热挂载成功。
 * `pendingBuilds` 非空不算（那是在等用户批准），`failed`/`cancelled`/`unknown` 更不算。
 *
 * 与 index.js 的 runInstallJob 用**同一套判据**——两处各写一份，正是
 * 2026-11-18 那次「失败被当成已装好」的成因。
 */
function payloadReallyApplied(payload) {
  if (payload === null || typeof payload !== 'object') return false
  if (payload.hotMounted === true) return true
  if (Array.isArray(payload.pendingBuilds) && payload.pendingBuilds.length > 0) return false
  const application = typeof payload.application === 'string' ? payload.application : ''
  return application === 'applied' || application === 'restart-required'
}

export function createInstallJobQueue(options = {}) {
  const runJob = options.runJob
  if (typeof runJob !== 'function') throw new Error('createInstallJobQueue 需要 runJob')
  const now = typeof options.now === 'function' ? options.now : Date.now
  // N7：并发上限封顶 4（index.js 传入时也会钳制；直接构造队列同样受保护）。
  const concurrency = Math.min(4, Number.isSafeInteger(options.concurrency) && options.concurrency > 0
    ? options.concurrency
    : 1)
  const finishedTtlMs = Number.isFinite(options.finishedTtlMs) ? options.finishedTtlMs : FINISHED_JOB_TTL_MS
  const maxFinished = Number.isSafeInteger(options.maxFinished) ? options.maxFinished : MAX_FINISHED_JOBS
  const maxActive = Number.isSafeInteger(options.maxActive) ? options.maxActive : MAX_ACTIVE_JOBS

  /** jobId → job（插入顺序即提交顺序）。 */
  const jobs = new Map()
  /** 去重键（通常是 bundle 名）→ jobId，只记**未完成**的作业。 */
  const activeByKey = new Map()
  let running = 0
  let pumpScheduled = false

  function prune() {
    const cutoff = now() - finishedTtlMs
    let finishedSeen = 0
    // 从旧到新扫（Map 保留插入顺序），先删过期的，再按数量上限删最旧的。
    for (const [id, job] of jobs) {
      if (job.finishedAtMs === null || job.finishedAtMs > cutoff) continue
      jobs.delete(id)
      finishedSeen += 1
    }
    let extra = 0
    for (const [id, job] of jobs) {
      if (job.finishedAtMs === null) continue
      extra += 1
      if (extra <= maxFinished) continue
      jobs.delete(id)
    }
  }

  function publicView(job) {
    // 只暴露客户端需要的字段。**绝不**把内部 Promise / 函数带出去。
    return {
      id: job.id,
      key: job.key,
      name: job.name,
      label: job.label,
      spec: job.spec,
      kind: job.kind,
      expectedVersion: job.expectedVersion ?? null,
      packageName: job.npm ?? job.bundleName ?? job.label,
      state: job.state,
      queuedAt: new Date(job.queuedAtMs).toISOString(),
      startedAt: job.startedAtMs === null ? null : new Date(job.startedAtMs).toISOString(),
      finishedAt: job.finishedAtMs === null ? null : new Date(job.finishedAtMs).toISOString(),
      // 取消请求**已被接受** ≠ 已经停下：宿主要在 pnpm 退出后才真的取消，
      // 中间可能还会跑几秒（甚至进到 applying 阶段就 too-late）。如实区分这两个。
      cancelRequested: job.cancelRequested,
      // N7：官方 update-state 事件映射出的阶段（checking/removing/installing/restoring）；
      // 没有收到事件时为 null。取消按钮据此禁用「不可中断」的两个阶段。
      phase: job.phase ?? null,
      attempt: job.attempt ?? null,
      logTail: job.logs ? job.logs.tail(30) : [],
      // 已批准的构建脚本要随作业带上：页面刷新后重新订阅这个作业时，
      // 收尾逻辑要靠它判断「是带批准重提的还是首次提交」（见 handleInstallResult）。
      approvedBuilds: job.approvedBuilds,
      // 结果：完成后才有。`payload` 就是原来 /install 的响应体，客户端照旧渲染。
      // N4：成功和失败都保留 result（失败时客户端要读 payload.error / pendingBuilds），
      // 与同步 sendChangeResult 的响应对齐。
      result: job.state === 'succeeded' || (job.payload && job.payload.updated === false) ? job.payload : null,
      error: job.error
    }
  }

  /** 列表：未完成的在前（按提交顺序），然后是最近的已完成（新→旧）。 */
  function list() {
    prune()
    const active = []
    const finished = []
    for (const job of jobs.values()) {
      if (job.state === 'queued' || job.state === 'running') active.push(publicView(job))
      else finished.push(publicView(job))
    }
    finished.reverse()
    return { active, finished }
  }

  function get(id) {
    const job = jobs.get(String(id))
    return job === undefined ? null : publicView(job)
  }

  async function advance(job) {
    job.state = 'running'
    job.startedAtMs = now()
    job.phase = 'checking'
    try {
      const outcome = await runJob({
        id: job.id,
        key: job.key,
        name: job.name,
        label: job.label,
        spec: job.spec,
        kind: job.kind,
        requestId: job.requestId,
        approvedBuilds: job.approvedBuilds,
        // N2：这两个字段决定 runInstallJob 是否能走官方 updateBundle（officialUpdateTarget
        // 读 job.npm / job.expectedVersion），以及异步路径的版本回读对账。丢一个就退回旧路。
        npm: job.npm,
        expectedVersion: job.expectedVersion,
        gitSpec: job.gitSpec,
        bundleName: job.bundleName,
        // TRUST-01：身份与 expected 字段必须随作业进 runInstallJob，否则异步路径静默丢失。
        expectedNpm: job.expectedNpm ?? null,
        expectedNpmVersion: job.expectedNpmVersion ?? null,
        expectedInstalledVersion: job.expectedInstalledVersion ?? null,
        catalogId: job.catalogId ?? null,
        catalogFingerprint: job.catalogFingerprint,
        skipIfChanged: job.skipIfChanged === true,
        repoIdentity: job.repoIdentity ?? null,
        cancelRequested: job.cancelRequested
      })
      // runJob 的返回值有两种形状：`{ ok, payload }`（正常，payload 是原 /install 响应）
      // 或直接抛错。取消由 runJob 自己通过 outcome.state 报（它最清楚宿主回了什么）。
      if (outcome !== null && typeof outcome === 'object' && outcome.state === 'cancelled') {
        job.state = 'cancelled'
        job.payload = outcome.payload ?? null
      } else if (outcome !== null && typeof outcome === 'object' && outcome.ok === true) {
        job.payload = {
          ...outcome.payload,
          ...(outcome.activation ? { activation: outcome.activation } : {}),
          ...(outcome.hot?.attempted ? { hotMounted: outcome.hot.ok === true } : {})
        }
        // N3：官方回装旧版成功时 payload 可能带 application='applied' + error，
        // payloadReallyApplied 只拦「真回滚」这一种，避免误伤既有队列语义（runJob.ok
        // 表示跑完了，payload 层的已装判断由 alreadyDone 第二道承担）。
        const rolledBack = job.payload && job.payload.updated === false && job.payload.restored === true
        if (rolledBack) {
          job.state = 'failed'
          job.error = outcome.error ?? '更新未生效，已自动回装旧版本。'
        } else {
          job.state = 'succeeded'
        }
      } else if (outcome !== null && typeof outcome === 'object' && outcome.skipped === true) {
        // UPDATE-01：计划执行前重读发现版本/来源变化 → 明确标「跳过」，不冒充失败也不冒充成功。
        job.state = 'failed'
        job.payload = { ...(outcome.payload ?? {}), skipped: true, application: 'failed', changed: false, error: outcome.error ?? outcome.payload?.error ?? { code: 'target-changed', message: '目标已变化，已跳过' } }
        job.error = Object.assign({ code: 'target-changed' }, (outcome.error || job.payload.error || {}), { skipped: true })
      } else {
        job.state = 'failed'
        job.payload = outcome?.payload ?? null
        // 优先结构化错误对象（供客户端显示 code/hint），没有才退字符串。
        job.error = outcome?.error ?? (job.payload?.error ?? '安装没有完成')
      }
      // 清掉被回滚伪装的 payload.application，避免 publicView 把失败结果说成已应用。
      if (job.state === 'failed' && job.payload && job.payload.updated === false) {
        job.payload = { ...job.payload, application: 'failed', changed: false }
      }
    } catch (error) {
      job.state = 'failed'
      job.error = shortError(error)
    } finally {
      job.finishedAtMs = now()
      running -= 1
      if (activeByKey.get(job.key) === job.id) activeByKey.delete(job.key)
      // 让出下一格；用 queueMicrotask 而不是立刻递归，避免深调用栈。
      pump()
    }
  }

  function pump() {
    if (pumpScheduled) return
    pumpScheduled = true
    queueMicrotask(() => {
      pumpScheduled = false
      for (const job of jobs.values()) {
        if (running >= concurrency) break
        if (job.state !== 'queued') continue
        running += 1
        // 不 await：作业要脱离请求生命周期独立推进（这正是本模块存在的理由）。
        void advance(job)
      }
    })
  }

  /**
   * 提交一个安装作业。
   *
   * @returns `{ ok:true, job, deduped:boolean }` 或 `{ ok:false, code, message }`
   *   `deduped:true` 表示同一个包已经有一个未完成作业，返回的是那一个（不重复排队）。
   */
  function submit(input = {}) {
    prune()
    const key = typeof input.key === 'string' && input.key !== '' ? input.key : null
    if (key === null) return { ok: false, code: 'bad-request', message: '作业缺少 key。' }

    const existingId = activeByKey.get(key)
    if (existingId !== undefined) {
      const existing = jobs.get(existingId)
      if (existing !== undefined) return { ok: true, job: publicView(existing), deduped: true }
      activeByKey.delete(key)
    }

    // 刚刚成功过、且用户点的是**同一个包同一个 spec** ⇒ 不要重跑一遍 pnpm。
    // 这是「装完立刻又点一下」的常见情形：pnpm 真的会再跑一次（虽然宿主 lock 会串行化），
    // 而用户看到的是「怎么又在装」。返回那个已完成作业并标 `alreadyDone`，让客户端说
    // 「刚装好了」而不是假装刚发起一次。
    // 只认**成功**且 spec 完全一致：失败的、或 spec 变了的（=真的升级）都不该被吞。
    //
    // **「作业 succeeded」还不够**（v1.4.1 修的 bug）：作业 succeeded 只说明 runJob 跑完了，
    // 不代表宿主说装上去了。2026-11-18 真机实测：三个更新全部 pnpm EPERM 失败，
    // 作业层却因为上游 `ok:true` 一律记成 succeeded，于是这里对**没装上**的包回
    // 「刚刚已经装好了，不用重复安装」——比不给提示更坏。
    // 现在两道都要过：作业成功 **且** payload 里 application 真的生效。
    if (input.allowRecentlyDone !== false) {
      const recentWindowMs = Number.isFinite(options.recentlyDoneMs) ? options.recentlyDoneMs : 5 * 60 * 1000
      // 从**最新**往回找：同一个包可能装成功过多次（装 → 升级 → 又装回旧版），
      // 真正相关的是最近那一次。从旧往新找到的会是历史作业，语义就错了。
      const entries = [...jobs.values()].reverse()
      for (const job of entries) {
        if (job.state !== 'succeeded' || job.key !== key) continue
        if (job.spec !== (input.spec ?? null) || job.gitSpec !== input.gitSpec || job.expectedVersion !== input.expectedVersion) continue
        if (job.finishedAtMs === null || now() - job.finishedAtMs > recentWindowMs) continue
        if (!payloadReallyApplied(job.payload)) continue
        return { ok: true, job: publicView(job), deduped: true, alreadyDone: true }
      }
    }

    let activeCount = 0
    for (const job of jobs.values()) {
      if (job.state === 'queued' || job.state === 'running') activeCount += 1
    }
    if (activeCount >= maxActive) {
      return { ok: false, code: 'too-many-jobs', message: `同时进行的安装太多了（上限 ${maxActive}），等它们完成再试。` }
    }

    const job = {
      id: randomUUID(),
      key,
      name: input.name ?? key,
      label: input.label ?? input.name ?? key,
      spec: input.spec ?? null,
      kind: input.kind === 'update' ? 'update' : 'install',
      // N2：npm 名与目录版本只在作业内部使用，不放进 publicView；缺了它们
      // officialUpdateTarget 永远返回 null，异步更新会退回 installBundle。
      npm: typeof input.npm === 'string' && input.npm !== '' ? input.npm : undefined,
      expectedVersion: typeof input.expectedVersion === 'string' && input.expectedVersion !== '' ? input.expectedVersion : undefined,
      gitSpec: typeof input.gitSpec === 'string' && input.gitSpec !== '' ? input.gitSpec : undefined,
      bundleName: typeof input.bundleName === 'string' && input.bundleName !== '' ? input.bundleName : undefined,
      expectedNpm: typeof input.expectedNpm === 'string' && input.expectedNpm !== '' ? input.expectedNpm : null,
      expectedNpmVersion: typeof input.expectedNpmVersion === 'string' && input.expectedNpmVersion !== '' ? input.expectedNpmVersion : null,
      expectedInstalledVersion: typeof input.expectedInstalledVersion === 'string' && input.expectedInstalledVersion !== '' ? input.expectedInstalledVersion : null,
      catalogFingerprint: typeof input.catalogFingerprint === 'string' ? input.catalogFingerprint : null,
      catalogId: typeof input.catalogId === 'string' && input.catalogId !== '' ? input.catalogId : null,
      skipIfChanged: input.skipIfChanged === true,
      repoIdentity: input.repoIdentity !== null && typeof input.repoIdentity === 'object' ? input.repoIdentity : null,
      requestId: typeof input.requestId === 'string' && input.requestId !== '' ? input.requestId : randomUUID(),
      approvedBuilds: Array.isArray(input.approvedBuilds) ? input.approvedBuilds.filter((x) => typeof x === 'string' && x !== '') : [],
      state: 'queued',
      queuedAtMs: now(),
      startedAtMs: null,
      finishedAtMs: null,
      cancelRequested: false,
      phase: null,
      attempt: null,
      logs: createRedactedRing({ size: 200, maxChars: 600 }),
      payload: null,
      error: null
    }
    jobs.set(job.id, job)
    activeByKey.set(key, job.id)
    pump()
    return { ok: true, job: publicView(job), deduped: false }
  }

  /**
   * 请求取消一个作业。
   *
   * **只对排队中的作业能"立刻取消"**：它还没开始，直接标记为 cancelled 即可。
   * 正在跑的作业只能**转达**取消请求（`cancelJob` 回调，由 index.js 调宿主的
   * `cancelInstall(requestId)`），宿主可能回 `too-late`——那时应用阶段已经开始，
   * 取消不会生效。我们如实返回 `requested` 而不是假装已取消。
   */
  async function cancel(id, cancelJob) {
    const job = jobs.get(String(id))
    if (job === undefined) return { ok: false, code: 'job-not-found', message: '没有这个安装作业（宿主可能重启过）。' }
    if (job.state === 'queued') {
      job.state = 'cancelled'
      job.finishedAtMs = now()
      job.cancelRequested = true
      if (activeByKey.get(job.key) === job.id) activeByKey.delete(job.key)
      return { ok: true, status: 'cancelled', job: publicView(job) }
    }
    if (job.state !== 'running') {
      return { ok: false, code: 'job-finished', message: `作业已经结束（${job.state}），无需取消。`, job: publicView(job) }
    }
    // N7：removing / restoring 是官方 removeBundle / restore 阶段，不受 requestId 取消控制
    // （宿主源码明确说明回装不带 requestId）。此时允许取消只会让用户以为停下了，实际后台
    // 会继续装完目标版或回装完旧版——直接拒绝并说明原因。
    if (job.phase === 'removing' || job.phase === 'restoring') {
      return {
        ok: false,
        code: 'cancel-not-allowed',
        message: job.phase === 'removing'
          ? '正在替换插件文件，为保证依赖完整不可中断。'
          : '正在回装旧版本，为保证依赖完整不可中断。',
        job: publicView(job)
      }
    }
    job.cancelRequested = true
    let status = 'requested'
    if (typeof cancelJob === 'function') {
      try {
        const verdict = await cancelJob(job.requestId)
        // 宿主回 { status: 'cancelled' | 'too-late' | 'not-running' }（dsh-plugin-manager）。
        if (verdict !== null && typeof verdict === 'object' && typeof verdict.status === 'string') status = verdict.status
      } catch (error) {
        return { ok: false, code: 'cancel-failed', message: shortError(error), job: publicView(job) }
      }
    }
    return { ok: true, status, job: publicView(job) }
  }

  /** N7：按官方 update-state 事件更新作业阶段。返回是否命中某个运行中的作业。 */
  function notePhase(requestId, step) {
    if (typeof requestId !== 'string' || requestId === '') return false
    if (typeof step !== 'string' || step === '') return false
    for (const job of jobs.values()) {
      if (job.requestId === requestId && job.state === 'running') {
        job.phase = step
        return true
      }
    }
    return false
  }

  /** 仅供测试/诊断：清空。 */
  function reset() {
    jobs.clear()
    activeByKey.clear()
    running = 0
  }

  /** P0-1：处理官方 plugin-manager/install-state 事件。 */
  function noteInstallState(progress) {
    if (progress === null || typeof progress !== 'object' || typeof progress.requestId !== 'string') return false
    for (const job of jobs.values()) {
      if (job.requestId !== progress.requestId || job.state !== 'running') continue
      if (typeof progress.phase === 'string' && progress.phase !== '') job.phase = progress.phase
      if (progress.attempt !== null && typeof progress.attempt === 'object') {
        job.attempt = {
          ...(typeof progress.attempt.registry === 'string' ? { registry: progress.attempt.registry } : {}),
          ...(Number.isFinite(progress.attempt.index) ? { index: progress.attempt.index } : {}),
          ...(Number.isFinite(progress.attempt.total) ? { total: progress.attempt.total } : {})
        }
      }
      return true
    }
    return false
  }

  /** P0-1 + P0-2：处理官方 plugin-manager/install-log 事件（先脱敏入环形缓冲）。 */
  function noteInstallLog(chunk) {
    if (chunk === null || typeof chunk !== 'object' || typeof chunk.requestId !== 'string') return false
    if (typeof chunk.text !== 'string' || chunk.text.trim() === '') return false
    for (const job of jobs.values()) {
      if (job.requestId !== chunk.requestId || (job.state !== 'running' && job.state !== 'queued')) continue
      for (const line of chunk.text.split(/\r?\n/)) {
        if (line.trim() !== '') job.logs.push(line)
      }
      return true
    }
    return false
  }

  return { submit, list, get, cancel, notePhase, noteInstallState, noteInstallLog, reset, config: { concurrency, finishedTtlMs, maxFinished, maxActive } }
}
