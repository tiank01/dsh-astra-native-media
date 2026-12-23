import { randomBytes } from 'node:crypto'
import { audioHistoryInstructions, Chain, History, step, videoHistoryInstructions } from '../protocol/index.js'
import { Diagnostics, wholeTurn } from '../protocol/diagnostics.js'
import { checkDecoder, decoder, MiB, revoked } from '../media/index.js'
import { audioConfirmation, audioRefusal, autoVideo, desktopContext, mediaQuestion, mediaReference, multipleVideos, nativeOnly, publicAudioFormat, recordingRequest, rejectedVideoInput, restrictedVideoRead, snapshot, snapshotAudio, submitted, videoFileTask, videoRefusal } from './grants.js'
import { registerTools } from './tools.js'
import { selected, transport } from './transport.js'

const model = 'gpt-6.3-astra'
const api = 'Responses HTTP SSE · MP4 画面与片内声音：客户端 video_read · 独立 WAV/MP3：input_audio'
const warning = '普通聊天不代表支持原生音视频。MP4 按需发送画面与片内声音，回看可能增加用量。独立音频需另行确认：整份原文件（含原有元数据）将发往当前已确认的供应商和模型，可能增加费用。停止、撤销不能收回已发送的数据。'
const probe = '可选检测（联网可能计费）：https://github.com/tiank01/astra-av-probe'
const error = text => ({kind: 'error', text})
const audioSize = bytes => bytes >= MiB && bytes % MiB === 0 ? `${bytes / MiB} MiB（${bytes} 字节）` : `${bytes} 字节`
const audioLimitInfo = (seconds, bytes) => seconds && bytes
  ? `当前上限：${seconds} 秒、${audioSize(bytes)}内联数据（含 Base64 和前缀）；接口另有每请求合计 64 MiB 解码音频上限。不自动分段。`
  : '独立音频上限配置无效，请核对时长和内联大小设置。'
export function audioError(reason, {sent, limits} = {}) {
  if (reason?.name === 'AbortError') return sent ? '录音请求已停止，已发送的数据无法收回，不会自动重试。' : '本次操作已取消，录音未发送。'
  if (reason?.code === 'audio-declined') return '未确认整份发送，录音未发送。'
  if (reason?.code === 'audio-ui') return '无法显示发送确认，录音未发送。请在本地标准主会话重试，或使用 /astra 手动授权。'
  if (reason?.code === 'audio-route') return '实际线路已变，独立音频未发送。请重新确认。'
  if (reason?.code === 'audio-limit') return `独立音频超过时长或大小限制，未发送。${limits ?? ''}请自行裁剪或转换后重新授权。`
  if (reason?.code === 'audio-invalid') return '无法核实独立音频的格式、内容或文件身份，未发送。请核对原件或自行转换后重新授权。'
}
const settings = new Map([['auto', {mode: 'auto'}], ['manual', {mode: 'manual'}],
  ['enable', {enabled: true}], ['disable', {enabled: false}], ['remind-on', {remind: true}], ['remind-off', {remind: false}]])
const limit = (value, max) => value === undefined ? max : Number.isSafeInteger(value) && value > 0 && value <= max ? value : null

// Only conventional, non-secret HTTPS base paths may appear in a command
// result (DSH records command results locally). No query, userinfo or fragment.
export function endpoint({baseURL}) {
  try {
    const u = new URL(baseURL)
    if (u.protocol === 'https:' && !u.username && !u.password && !u.search && !u.hash &&
        /^\/(?:api\/|openai\/|api\/openai\/)?v[1-9]\d*$/.test(u.pathname) && u.href === baseURL) return baseURL
  } catch { /* No fallback endpoint. */ }
}

function mediaReport(chain, running = false, automatic = false) {
  const report = chain.report()
  if (report.audioOnly) return report
  // Dispatch counters can include outputs whose responses never finished.
  const {outcome, video, audio, failed, uncertain, truncated} = chain.diagnostics.videoHistory()
  return {...report, running, automatic, nativeOnly:chain.nativeOnly === true, videoEvidence:{outcome, frames:video.frames, audio, failed, uncertain, truncated}}
}

function videoFeedback(report, mode, suggest = true) {
  if (!report || report.audioOnly) return
  const {outcome, frames, audio, failed, uncertain} = report.videoEvidence
  const observed = outcome === 'submitted' ? `已回传原生视频片段（${frames && audio.length ? '画面和声音' : frames ? '仅画面' : '仅声音'}）`
    : outcome === 'metadata_only' ? '仅提交了视频元数据，没有声画回传' : ''
  const detail = observed ? `${observed}；` : ''
  if (report.status === 'stopped') return `${detail}原生读取已停止；不会自动重发。`
  const next = !suggest ? '' : ({decode:'可先用 /astra check 核对本地解码。', 'video-rejected':'请向服务商核实 video_read 支持。',
    'request-rejected':'请核对当前线路和文件。', capacity:'可改用更短的片段。',
    authentication:'请检查当前线路的认证。', 'rate-limited':'请等待线路解除限流。'})[report.reason] ?? '请核对线路和文件状态。'
  if (report.nativeOnly && failed && !uncertain) return `只测原生：${detail}读取未完成，未切回普通工具。${next}`
  if (report.fallback) return `${detail}原生读取未完成；${report.ordinary?.requests > 0
    ? `已切回普通工具路径（不代表已执行工具）。${report.ordinary.status === 'failed' ? '普通请求也未完成，先核对线路。' : next}`
    : `尚未观察到普通请求。${next}`}`
  if (report.running && report.status !== 'failed') return '本轮原生视频处理中。'
  if (uncertain) return `${detail}原生结果未能确认；先核对线路和状态，不要立即重发。`
  if (failed) return `${detail}${observed ? '其余读取未完成' : '原生读取失败'}。${next}`
  if (observed && outcome === 'submitted') return observed + '；这不代表已完整看懂或听懂。'
  const retry = !suggest ? '' : mode === 'manual' ? '若需核对片段，请先确认授权并用 /astra watch 放行。' : report.automatic
    ? '若需核对片段，请重新附上 MP4 并指明时段。' : '若需核对片段，请先确认现有授权，再指明时段。'
  if (observed) return `${observed}。${retry}`
  if (outcome === 'not_called') return `本轮模型未调用原生视频工具，没有声画回传。${retry}`
  return `本轮未发起原生视频请求。${retry}`
}

const readRestrictedNotice = '本轮未调用原生视频：无法保证避开明确禁读范围。若允许分享，可在本地裁出允许处理的片段，或提供可用文字。'
const restrictedReadGuidance = `${readRestrictedNotice} 请简短说明限制。不要另用普通工具、脚本或安装依赖读取原片，不要上传、转交或要求重发整片；只根据已经提供且允许使用的内容回答。`

function render(view, action) {
  const {enabled, mode, route, nonce, confirmed, file, audioFormat, audioNonce, armed, notice, report: r, previousReport} = view
  const usage = n => n ?? '未知'
  const capable = value => ({unknown:'未验证', accepted:'请求已完成（不代表理解）', rejected:'线路明确拒绝'})[value] ?? '未验证'
  // The blank-session Client recognizes only these fixed terminal lines, never
  // the command details above them. Status reports history, not a new check.
  const check = view.lastCheck ? view.lastCheck.ok ? '通过' : '未通过' : undefined
  const checkSummary = action === 'check' && check ? `本地自检：${check}。` :
    action === 'status' ? check ? `上次本地自检：${check}。` : '本会话尚无本地自检结果。' : undefined
  // Keep local diagnostics first and the fixed UI outcome last. A decoder
  // check is not a request to display a route, a filename or a pending code.
  if (action === 'check') return [notice, checkSummary].filter(Boolean).join('\n')
  const manual = enabled && (mode === 'manual' || action !== 'status')
  const ranges = audio => audio.map(x => x.join('–')).join('、') || '无'
  const stage = {approval:'整份发送确认', request:'请求', decode:'本地解码', waiting:'等待响应', parameters:'准备参数',
    execute:'工具执行', answer:'组织答案', receipt:'回执', response:'响应'}
  return [`Astra 原生音视频 · ${enabled ? mode === 'auto' ? '自动' : '手动' : '已关闭'}`, notice,
    !view.reportNotice && videoFeedback(r, mode, !notice || /^本轮(?:已结束|放行已结束)/u.test(notice)),
    enabled && action === 'status' && mode === 'auto' && !r && !previousReport && !notice && !file && '附一个 MP4 直接提问；WAV / MP3 需确认一次才会整份发送。',
    enabled && mode === 'auto' && view.nativeOnlyVideo && '已开启“只测原生”：下次直接附上或 @引用 MP4 时，原生失败不回退。',
    enabled && !route && manual && '手动授权请先用当前 Astra 线路正常聊天，再查询状态。',
    route && `${route.provider} · ${route.model}${manual ? ` · ${route.baseURL}/responses\n${api}` : ''}`,
    route && `线路证据 · 聊天：${capable(view.capabilities.chat)}；视频：${capable(view.capabilities.video)}；录音：${capable(view.capabilities.audio)}`,
    nonce && `手动授权：核对 ${route.baseURL}/responses 和传输范围后，输入 /astra confirm ${nonce}（不授权文件）。`,
    nonce && (manual ? warning : '视频按需发送声画；独立录音整份发送（含元数据）。可能计费，撤销不能收回已发送的数据。'),
    confirmed && !file && '线路已确认。输入 /astra grant 并附一个 MP4、WAV 或 MP3，或用 @引用。',
    audioNonce && `已预选：${file} · 尚未授权整份发送。核对目标 ${route.baseURL}/responses、原件（含元数据）及可能费用后，另发一条普通消息：确认整份发送 ${audioNonce} <问题>`,
    file && !audioFormat && (view.automatic ? `本轮引用：${file}` : `当前授权：${file} · ${armed ? '已就绪' : '未放行，/astra watch 放行'}`),
    r?.reason && `未完成阶段：${stage[r.stage] ?? r.stage ?? '未知'} · ${r.reason}`,
    r && `${r.audioOnly ? '录音' : '媒体'}请求 ${r.requests} · 完整响应 ${r.completed} · ${r.audioOnly ? '整份提交' : '原生调用'} ${r.calls} · 输入/输出 Token ${usage(r.inputTokens)}/${usage(r.outputTokens)}（含回放）`,
    r?.videoEvidence && `完整响应确认：${r.videoEvidence.frames} 帧 · 音频(秒) ${ranges(r.videoEvidence.audio)}${r.videoEvidence.truncated ? '（区间可能有省略）' : ''}；派发：${r.frames} 帧 · 音频(秒) ${ranges(r.audio)}`,
    r?.videoEvidence && `主动回看 ${r.reviews} 次 · 回放请求 ${r.replayRequests} · 回放帧 ${r.replayedFrames}`,
    r?.ordinary?.requests > 0 && `普通回退请求 ${r.ordinary.requests} · 输入/输出 Token ${usage(r.ordinary.inputTokens)}/${usage(r.ordinary.outputTokens)}；整轮 ${r.total.requests} 次 · 输入/输出 Token ${usage(r.total.inputTokens)}/${usage(r.total.outputTokens)}`,
    previousReport && `上次媒体轮（仅历史，不是本轮结果） · ${previousReport.audioOnly ? '独立录音' : `已确认 ${previousReport.videoEvidence.frames} 帧 · 音频(秒) ${ranges(previousReport.videoEvidence.audio)}`}`,
    !audioFormat && view.remind && r?.requests >= 3 && '用量提醒：本轮已有多次媒体请求，历史回放可能增加用量。可用 /astra stop 暂停。',
    manual || r ? '/astra check 本地自检 · stop 暂停 · revoke 撤销 · auto/manual 模式 · disable/enable 启停' :
      enabled && '可选：/astra check 本地自检 · /astra manual 手动模式',
    manual && probe, checkSummary].filter(Boolean).join('\n')
}

export function preview(ctx, isLoop, config, run, attachWatch, hostVersion) {
  const {enabled, mode, remind, python} = config
  run ??= decoder(python, hostVersion)
  const nativeOnlyVideo = () => config.nativeOnlyVideo === true || config.nativeOnlyVideo?.get?.() === true
  const audioMaxSeconds = limit(config.audioMaxSeconds, 1200)
  const audioMaxInlineBytes = limit(config.audioMaxInlineBytes, 50 * MiB)
  const limits = audioLimitInfo(audioMaxSeconds, audioMaxInlineBytes)
  const describeAudioError = (reason, sent) => audioError(reason, {sent, limits})
  const audioRun = async (...args) => {
    const audio = await run(...args)
    if (!audioMaxSeconds || !audioMaxInlineBytes || audio?.duration > audioMaxSeconds ||
        (typeof audio?.audio_url === 'string' && Buffer.byteLength(audio.audio_url) > audioMaxInlineBytes)) {
      throw Object.assign(Error('Configured audio limit exceeded'), {code:'audio-limit'})
    }
    return audio
  }
  const live = new Map(), listeners = new Map(), lifetime = new AbortController()
  const ended = new WeakSet()
  const running = new WeakSet()
  const busy = agent => agent.status === 'running' || running.has(agent)
  const root = a => !!a && ctx.agents.get(a.session.id) === a && !a.session.header.origin &&
    !a.session.header.delegationDepth && !ctx.workingDirectory.host(a.session)
  const eligible = a => root(a) && a.model.current()?.model === model
  const global = {global: true}
  function state(agent) {
    if (!live.has(agent)) live.set(agent, {history: new History()})
    return live.get(agent)
  }
  function notify(agent) { for (const listener of listeners.get(agent?.session.id) ?? []) listener() }
  const chainFor = (agent, options = {}) => new Chain({run, ...options, notify:() => notify(agent)})
  const watch = async function* (sessionId, cancellation) {
    const signal = AbortSignal.any([lifetime.signal, cancellation])
    if (signal.aborted) return
    let agent
    const valid = candidate => root(candidate) && !ended.has(candidate)
    const initial = ctx.agents.get(sessionId)
    if (initial && !valid(initial)) throw Error('Astra status is available only in a local main session')
    if (!listeners.has(sessionId) && listeners.size >= 64) throw Error('Too many Astra status subscriptions')
    const subscribers = listeners.get(sessionId) ?? new Set()
    if (subscribers.size >= 16) throw Error('Too many Astra status subscribers')
    let update = true, wake, last
    const dirty = () => { update = true; wake?.() }
    signal.addEventListener('abort', dirty, {once:true})
    listeners.set(sessionId, subscribers)
    subscribers.add(dirty)
    try {
      while (!signal.aborted) {
        if (!update) await new Promise(resolve => { wake = resolve })
        if (signal.aborted) break
        wake = undefined
        update = false
        const active = ctx.agents.get(sessionId)
        if ((active && !valid(active)) || (agent && active !== agent)) break
        agent = active
        // Do not open, start or even distinguish an unknown ID from a cold
        // session. Only a live, eligible Agent can publish media state.
        const json = JSON.stringify(agent ? view(live.get(agent) ?? {}, undefined, busy(agent)) : {waitingForSession:true})
        if (last !== json) { last = json; yield JSON.parse(json) }
      }
    } finally {
      signal.removeEventListener('abort', dirty)
      subscribers.delete(dirty)
      if (!subscribers.size && listeners.get(sessionId) === subscribers) listeners.delete(sessionId)
    }
  }
  attachWatch?.(watch)
  function blockTurn(s, id, notice = '本次独立音频确认已使用，不自动重试。') {
    if (id) (s.blockedTurns ??= new Map()).set(id, notice)
  }
  function stopInput(s, id, notice) {
    clear(s)
    s.notice = notice
    blockTurn(s, id, notice)
  }
  function cancelRead(e) {
    const status = e.chain.report().status
    if (e.grant && (status === 'pending' || (e.audio && status === 'idle'))) e.chain.fail(new DOMException('Stopped', 'AbortError'))
    e.cancel.abort()
    e.chain.cache.clear()
  }
  function retire(s) {
    const e = s.entry
    if (!e) return
    s.entry = undefined
    cancelRead(e)
    s.history.retire(e.chain)
    if (e.chain.report().requests || e.grant) s.report = mediaReport(e.chain, false, !!e.automatic)
  }
  function forgetVideoHistory(agent) {
    const s = live.get(agent)
    if (s) s.videoHistory = s.audioHistory = s.followupId = undefined
  }
  function clear(s, resetRoute = false) {
    s.epoch = (s.epoch || 0) + 1
    s.selecting?.abort()
    s.selecting = undefined
    retire(s)
    s.file = s.binding = s.once = s.audioNonce = s.audioMessage = s.notice = undefined
    s.videoHistory = s.audioHistory = s.followupId = s.hint = s.reportNotice = undefined
    s.fallbackPhase = undefined
    s.paused = false
    if (resetRoute) s.route = s.nonce = s.confirmed = s.capabilities = undefined
  }
  function changed(s) {
    clear(s)
    s.notice = '文件已移动、被替换或无法访问，授权已撤销。请核对文件并重新授权。'
    s.hint = 'file-changed'
  }
  // Stat the original binding, not a new path. A concurrent stop, revoke,
  // or replacement must win over an older asynchronous watch command.
  async function verify(agent, s, signal, resume = false) {
    const binding = s.binding, epoch = s.epoch
    if (!binding) return false
    const valid = await binding.valid()
    signal.throwIfAborted()
    lifetime.signal.throwIfAborted()
    current(agent)
    if (live.get(agent) !== s || s.binding !== binding || epoch !== s.epoch) return false
    if (!valid) changed(s)
    else if (resume) {
      if (busy(agent)) return false
      s.entry?.chain.resume()
      s.once = true
      s.paused = false
      s.notice = mode === 'manual' ? '已放行下一轮提问。' : '已恢复自主读取。'
    }
    return valid
  }
  function current(agent) {
    const s = live.get(agent)
    if (!s) return
    if (!eligible(agent) || (s.route && !selected(agent.model.current(), s.route))) return clear(s, true)
    return s.entry
  }
  function ensure(agent) {
    if (!eligible(agent) || lifetime.signal.aborted) return
    const s = state(agent)
    if (!current(agent)) {
      s.entry = {history: s.history, chain: chainFor(agent), cancel: new AbortController()}
    }
    return s.entry
  }
  function ready(s) { return !!(s.confirmed && s.binding && !s.binding.audioFormat && !s.paused && (mode === 'auto' || s.once)) }
  function pause(s, notice) {
    s.videoHistory = s.followupId = undefined
    if (s.binding?.audioFormat || s.selecting || s.entry?.automatic) {
      clear(s)
      s.notice = notice
      return
    }
    s.epoch = (s.epoch || 0) + 1
    const e = s.entry
    if (e?.grant) {
      // Replace the request epoch, not the file generation. Keep committed
      // receipts for an explicit watch after interruption; drop media bytes.
      s.entry = {history:s.history, chain:e.chain, cancel:new AbortController()}
      cancelRead(e)
      s.report = mediaReport(e.chain)
    }
    s.once = false
    s.paused = true
    s.notice = notice
  }
  function mismatch(agent, entry) {
    const s = live.get(agent)
    if (s?.entry !== entry) return
    clear(s, true)
    s.notice = '实际线路或协议已变，旧授权已清除。请重新确认。'
    s.hint = 'route-unsupported'
    notify(agent)
  }
  function record(s, media, result) {
    if (!s?.route || result === 'unknown') return
    s.capabilities ??= {}
    s.capabilities[media] = result
  }
  function recordVideo(s, report) {
    if (report?.reason === 'video-rejected') record(s, 'video', 'rejected')
    else if (report?.completed) record(s, 'video', 'accepted')
  }
  function chat(agent, route) {
    const s = live.get(agent)
    if (s?.route && selected(route, s.route)) { record(s, 'chat', 'accepted'); notify(agent) }
  }
  function identifyRoute(s, route, agent) {
    if (!s.route) {
      s.route = Object.freeze(route)
      s.nonce = randomBytes(6).toString('hex')
      notify(agent)
    }
  }
  function audioRoute(agent, entry, route) {
    const s = live.get(agent)
    if (s?.entry === entry) identifyRoute(s, route, agent)
  }
  function ordinaryReport(agent, id, route) {
    const s = live.get(agent), phase = s?.fallbackPhase
    return phase?.id === id && phase && s.route && selected(route, s.route) ? phase : undefined
  }
  function observe(agent, entry, route, body, latest, human) {
    const s = live.get(agent)
    if (s.route && !selected(route, s.route)) mismatch(agent, entry)
    if (!Array.isArray(body.input) || body.stream !== true || body.store === true || body.previous_response_id ||
        body.conversation || !/^[\w.-]{1,80}$/.test(route.provider)) {
      if (s.entry === entry) mismatch(agent, entry)
      return
    }
    identifyRoute(s, route, agent)
    const historical = s.entry === entry && !entry.grant && !entry.automatic &&
      s.followupId && human?.source?.kind === 'user' && human.id === s.followupId
      ? s.videoHistory ? videoHistoryInstructions(s.videoHistory) : s.audioHistory ? audioHistoryInstructions : undefined : undefined
    if (s.entry === entry && !entry.grant && entry.guidance?.restricted && human?.source?.kind === 'user' && human.id === entry.guidance.id) {
      return {text:restrictedReadGuidance}
    }
    if (s.entry === entry && !entry.grant && entry.guidance && latest?.role === 'user' && latest.source?.kind === 'user' && latest.id === entry.guidance.id) {
      s.notice = entry.guidance.notice
      return {historical, blockedVideo:s.hint === 'multiple-video', text: `${s.notice} 请按实际记录说明，不要自行选文件、用普通工具替代原生测试，或从缺少工具推断线路不支持。`}
    }
    // Implicit video access belongs to this user turn only. Never promote it
    // to the persistent route confirmation used by /grant or original audio.
    if (s.entry === entry && entry.automatic && !entry.grant) {
      const expected = entry.automatic.route
      if (latest?.role !== 'user' || latest.source?.kind !== 'user' || latest.id !== entry.automatic.id ||
          route.provider !== expected.provider || route.model !== expected.model ||
          (expected.baseURL !== undefined && route.baseURL !== expected.baseURL) ||
          !selected(agent.model.current(), route) || !ctx.tools.getAll(agent).some(t => t.name === step)) {
        clear(s)
        s.notice = '未发起原生读取：用户消息、当前模型或回执工具不匹配。'
        s.hint = 'not-authorized'
        notify(agent)
        return {text: `${s.notice} 请提示核对标准模式、Astra 模型和本轮文件引用，不要改用普通工具替代原生测试。`}
      }
      entry.grant = entry.automatic.binding
      s.file = entry.automatic.name
      notify(agent)
    }
    if (historical) return {historical}
  }
  function endAutomatic(s) {
    const entry = s.entry
    // Keep only the latest structured result, not the Chain, binding or any
    // identifier from that turn. Explicit invalidation uses clear() alone.
    const facts = s.route && entry?.automatic && entry.grant && entry.chain.report().status !== 'stopped'
      ? entry.chain.diagnostics.videoHistory() : undefined
    const report = mediaReport(entry.chain, false, true)
    recordVideo(s, entry?.chain.report())
    clear(s)
    s.report = report
    s.videoHistory = facts
    s.reportNotice = true
  }
  function fallback(agent, entry, reason) {
    const s = live.get(agent)
    if (!entry.automatic || s?.entry !== entry || !entry.grant) throw Error('Video turn no longer active')
    entry.chain.diagnostics.fail(null, reason, reason === 'decode' ? 'decode' : 'request')
    if (entry.chain.nativeOnly) {
      endAutomatic(s)
      notify(agent)
      return
    }
    endAutomatic(s)
    s.report.fallback = true
    const report = s.report, diagnostic = new Diagnostics()
    const phase = s.fallbackPhase = {id:entry.automatic.id, diagnostic, tools:new Set(), executing:0}
    diagnostic.notify = () => {
      const {requests, completed, activeStage, timings, inputTokens, outputTokens, status} = diagnostic.report()
      report.ordinary = {requests, completed, activeStage, timings, inputTokens, outputTokens, status}
      report.total = wholeTurn(report, report.ordinary)
      if (requests && s.fallbackPhase === phase && s.videoHistory) s.videoHistory.fallback = true
      notify(agent)
    }
    diagnostic.changed()
    notify(agent)
    return ensure(agent).chain
  }
  function failed(agent, entry, reason) {
    const s = live.get(agent)
    if (s?.entry !== entry) return
    if (!entry.chain.interrupted && (!entry.audio || entry.chain.report().status !== 'completed')) entry.chain.fail(reason)
    if (entry.audio) return finishAudio(agent, entry, describeAudioError(reason, entry.chain.report().requests > 0) || '整份音频请求未完成；音频已解绑。请核对状态后重新授权。')
    if (entry.automatic) {
      endAutomatic(s)
      return notify(agent)
    }
    recordVideo(s, entry.chain.report())
    pause(s, '已暂停后续读取。')
    notify(agent)
  }
  function finishAudio(agent, entry, notice) {
    const s = live.get(agent)
    if (s?.entry !== entry) return
    const {status, reason} = entry.chain.report()
    if (status === 'completed') record(s, 'audio', 'accepted')
    else if (reason === 'audio-rejected') record(s, 'audio', 'rejected')
    clear(s)
    if (status === 'completed') s.audioHistory = true
    s.notice = notice || (status === 'completed' ? '整份音频请求已结束；音频已解绑。' : '整份音频请求未完成；音频已解绑。')
    notify(agent)
  }
  // Ask only on the exact outgoing Responses request. This grants neither
  // future turns nor a persistent destination. No timer or default approval.
  async function confirmOriginal(agent, entry, route, signal) {
    const {direct} = entry.audio
    const s = live.get(agent)
    const verifyRoute = () => {
      if (!selected(agent.model.current(),route)) throw Object.assign(Error(), {code:'audio-route'})
    }
    const check = async () => {
      signal.throwIfAborted()
      verifyRoute()
      if (current(agent) !== entry || s.binding !== entry.grant || s.audioMessage !== entry.audio.messageId ||
          !await entry.grant.valid()) throw Object.assign(Error(), {code:'audio-invalid'})
      signal.throwIfAborted()
      verifyRoute()
    }
    await check()
    if (!audioMaxSeconds || !audioMaxInlineBytes) throw Object.assign(Error(), {code:'audio-limit'})
    const sealed = await snapshotAudio(ctx, agent.session, direct.request, signal)
    if (!sealed || sealed.refs.values().next().value.file !== entry.grant.refs.values().next().value.file) throw Object.assign(Error(),{code:'audio-invalid'})
    if (sealed.audioInfo.inlineBytes > audioMaxInlineBytes) throw Object.assign(Error(),{code:'audio-limit'})
    await check()
    const id = 'astra-audio-' + randomBytes(8).toString('hex')
    const approve = '仅本次发送', reject = '取消'
    const {source, bytes, inlineBytes} = sealed.audioInfo
    const detail = `${direct.request.name} · ${source === 'attachment' ? '附件副本' : '本地路径引用'}\n原件：${audioSize(bytes)}；内联数据：${audioSize(inlineBytes)}\n${route.provider} · ${route.model}\n${route.baseURL}/responses\n将发送整份原件（含元数据），可能计费。普通追问不会重发。\n${limits}`
    let result
    entry.chain.diagnostics.phase('approval')
    try {
      const questions = agent.ctx?.get?.('userQuestions') || ctx.get('userQuestions')
      result = await questions.ask({agent, signal, questions:[{id,header:'Astra 音频',question:'将这份录音发送给当前服务商？',detail,
        options:[{label:approve},{label:reject}],intent:{kind:'approval',approve,reject}}]})
    } catch { signal.throwIfAborted(); throw Object.assign(Error(),{code:'audio-ui'}) }
    finally { entry.chain.diagnostics.endPhase('approval') }
    const answer = result?.answers?.[0]
    if (result?.answers?.length !== 1 || answer?.id !== id || answer.custom || answer.selected?.length !== 1 || answer.selected[0] !== approve) {
      throw Object.assign(Error(),{code:'audio-declined'})
    }
    await check()
    if (!await sealed.valid()) throw Object.assign(Error(), {code:'audio-invalid'})
    signal.throwIfAborted()
    verifyRoute()
    s.notice = '已确认整份发送，仅用于本次请求。'
    s.hint = 'audio-approved'
    notify(agent)
    return sealed
  }
  function view(s, notice, running = false) {
    const automatic = !!s.entry?.automatic
    const report = s.entry?.grant || automatic ? mediaReport(s.entry.chain, running, automatic) :
      s.fallbackPhase && s.report ? {...s.report, running} : s.report ?? null
    const reportNotice = notice === undefined && !s.notice && (automatic || s.reportNotice === true)
    return {enabled, mode, remind, nativeOnlyVideo: nativeOnlyVideo(), route: s.route ?? null, nonce: s.nonce ?? null, confirmed: !!s.confirmed,
      file: s.file ?? null, audioFormat: s.binding?.audioFormat ?? null, audioNonce: s.audioNonce ?? null,
      audioInfo: s.binding?.audioInfo ?? null,
      audioMaxSeconds, audioMaxInlineBytes, armed: ready(s), automatic, reportNotice,
      notice: notice ?? s.notice ?? (reportNotice ? videoFeedback(report, mode) : ''), hint:s.hint ?? null,
      capabilities:{chat:'unknown', video:'unknown', audio:'unknown', ...s.capabilities},
      report, previousReport:s.previousReport ?? null,
      lastCheck:s.lastCheck ?? null}
  }
  async function handle({agent, rawInput, attachments, signal}) {
    if (!root(agent) || lifetime.signal.aborted) return error('仅本机主智能体会话可使用 Astra 音视频。')
    signal.throwIfAborted()
    const text = rawInput.trim(), ui = text.startsWith('ui ')
    const action = (ui ? text.slice(3).trim() : text) || 'status'
    if (attachments.length && action !== 'grant') return error('请只输入 /astra grant 并附一个 MP4、WAV 或 MP3。')
    const s = state(agent)
    current(agent)
    const reply = data => ({kind: 'success', text: ui ? JSON.stringify(data) : render(data, action)})
    if (settings.has(action)) {
      if (action === 'disable' && (s.binding?.audioFormat || s.selecting)) clear(s)
      const editor = ctx.get('configEditor'), row = ctx.fiber.entry, patch = settings.get(action)
      if (!editor || !row) return error('此配置环境无法保存偏好。')
      if (Object.entries(patch).every(([k,v]) => config[k] === v)) return reply(view(s, '当前已使用该设置。'))
      try { await editor.edit(row, old => ({...old, ...patch})) }
      catch { return error('设置未保存，请检查 DSH 插件配置或覆盖项。') }
      return reply({...view({}, '偏好已保存，配置重载后需重新确认线路和文件。'), ...patch})
    }
    if (action === 'unconfirm') {
      clear(s)
      s.confirmed = false
      s.nonce = s.route && randomBytes(6).toString('hex')
      s.notice = '已撤销线路确认及文件授权。已发送的数据无法收回。'
    } else if (action === 'revoke') {
      clear(s)
      s.notice = '文件授权已撤销。已发送的数据无法收回。'
    } else if (action === 'stop') {
      pause(s, s.binding?.audioFormat || s.selecting ? '已停止；独立音频已解绑。已发送的数据无法收回。' :
        s.entry?.automatic ? '已停止，自动视频已解绑。' : s.file ? '已停止后续读取；当前文件仍获授权。' : '当前没有已授权文件。')
    } else if (action === 'status') {
      if (s.binding) await verify(agent, s, signal)
    } else if (action === 'check') {
      const result = await checkDecoder(python, AbortSignal.any([signal, lifetime.signal]), hostVersion)
      if (s.binding) await verify(agent, s, signal)
      const direct = enabled && eligible(agent) && ctx.tools.getAll(agent).some(t => t.name === step)
      const modeCheck = !enabled || !eligible(agent) ? '请启用插件并选择标准模式 Astra' :
        !s.route ? '识别线路后再核对工具模式' : direct ? '直接工具可用' : '未发现直接工具，请检查标准模式'
      const source = result.source || (python != null && (typeof python !== 'string' || python.trim()) ? '插件设置 python' :
        process.env.ASTRA_PYTHON?.trim() ? '环境变量 ASTRA_PYTHON' : '用户默认目录 .astra-media')
      const detail = [`本地自检 · 解释器来源：${source}`, result.message,
        `Windows x64 · DSH ${hostVersion ?? '未知'} · ${modeCheck} · ${s.route ? '观察到 Responses 流式请求' : '协议待识别'}`].filter(Boolean).join('\n')
      s.lastCheck = {ok:result.ok, detail}
      const snapshot = view(s, detail, busy(agent))
      return reply({...snapshot, localCheck: result.ok})
    } else {
      if (!enabled || !eligible(agent)) return error('请先启用音视频并选择 GPT-6.3 Astra。')
      if (!s.route) return error('请先用当前 Astra 线路正常聊天一次，再刷新并核对地址。')
      if (s.nonce && action === `confirm ${s.nonce}`) {
        s.confirmed = true
        s.nonce = undefined
        s.notice = '线路已确认；尚未授权文件。'
        s.hint = undefined
      } else if (!s.confirmed) return error('请刷新并确认当前供应商、目标地址、模型和协议。')
      else if (action === 'grant' || action.startsWith('grant ')) {
        if (busy(agent) && (s.binding?.audioFormat || s.selecting)) clear(s)
        if (busy(agent)) return error('请停止当前任务或等到本轮结束再授权。')
        clear(s)
        const request = submitted(action.slice(5).trim(), attachments)
        if (!request) return error('当前没有已授权文件。只允许一份 MP4、WAV 或 MP3。请附一个文件，或输入 /astra grant @"路径.wav"。')
        let grant
        if (publicAudioFormat(request.name)) {
          if (!audioMaxSeconds || !audioMaxInlineBytes) return error(limits)
          const selection = s.selecting = new AbortController()
          const selectedRoute = s.route
          const selectionSignal = AbortSignal.any([signal, lifetime.signal, selection.signal])
          try {
            grant = await snapshotAudio(ctx, agent.session, request, selectionSignal)
            if (grant?.audioInfo.inlineBytes > audioMaxInlineBytes) throw Object.assign(Error(), {code:'audio-limit'})
            selectionSignal.throwIfAborted()
            current(agent)
            if (live.get(agent) !== s || s.selecting !== selection || s.route !== selectedRoute || !s.confirmed || busy(agent)) {
              return error('会话或授权已变，请刷新后重新选择音频。')
            }
          } catch (reason) {
            return error(describeAudioError(reason) || '无法预选独立音频，或本次选择已取消。请重新选择。')
          } finally {
            if (s.selecting === selection) s.selecting = undefined
          }
        } else {
          if (!ctx.tools.getAll(agent).some(t => t.name === step)) return error('未发现直接视频工具，请使用标准模式。')
          grant = snapshot(ctx, agent.session, request)
        }
        if (!grant) return error('无法绑定本地媒体，当前没有已授权文件。请核对路径、附件和文件状态。')
        s.history.boundary(agent.session.deriveMessages())
        s.binding = grant
        s.file = request.name
        s.report = undefined
        if (grant.audioFormat) {
          s.audioNonce = randomBytes(16).toString('hex')
          s.notice = `已预选，尚未发送。确认后整份原文件（含元数据）将发往 ${s.route.provider} · ${s.route.model} · ${s.route.baseURL}/responses，可能产生费用。${limits}`
        } else s.notice = mode === 'manual' ? '已授权。先放行下一轮，再发问题。' : '已授权。请另发问题。'
      } else if (action === 'watch') {
        if (s.binding?.audioFormat) return error('独立音频不使用观看模式；请按一次性确认提示另发问题。')
        if (!s.binding || busy(agent)) return error('请先授权一个文件并等待会话空闲。')
        if (!await verify(agent, s, signal, true)) return error(!s.binding && s.notice || '状态有变，请刷新并重新核对文件。')
      } else return error('命令无效或确认已过期，请用 /astra 查看当前状态。')
    }
    return reply(view(s, undefined, busy(agent)))
  }
  ctx.commands.register({name: 'astra', description: 'Astra 原生音视频 · 查看线路、授权 MP4/WAV/MP3、自检或撤销',
    recordInput: false, input: {hint: 'check · grant + 单个 MP4/WAV/MP3 附件 · status · stop · revoke', attachments: true},
    async handler(invocation) {
      try { return await handle(invocation) }
      catch { return error('操作未完成，请检查会话、文件及本地配置。') }
      finally { notify(invocation.agent) }
    }})
  ctx.effect(() => () => {
    lifetime.abort()
    for (const s of live.values()) clear(s, true)
    live.clear()
  }, 'Release Astra session permissions')
  ctx.on('agent/created', ({agent}) => notify(agent), global)
  ctx.on('agent/disposed', ({agent}) => {
    ended.add(agent)
    if (live.has(agent)) clear(live.get(agent), true)
    live.delete(agent)
    notify(agent)
  }, global)
  if (!enabled) return
  function onUserEvent(session, event) {
    const agent = ctx.agents.get(session.id)
    if (agent?.session !== session) return
    if (event.type === 'model/selection') {
      if (live.has(agent)) clear(live.get(agent), true)
      return
    }
    if (event.type !== 'user/message') return
    if (event.surfaceOp?.op === 'replace' && event.data.source?.kind === 'compact-checkpoint') {
      const s = live.get(agent)
      if (s) {
        clear(s)
        s.notice = '会话已压缩，旧媒体授权与历史读取记录已失效。需要核实原件时请重新授权。'
      }
      return
    }
    if (event.surfaceOp === 'append' && !event.sourceEventSeqs?.length && desktopContext(event.data)) return
    const {source, content} = event.data
    const human = source?.kind === 'user' && event.surfaceOp === 'append' && !event.sourceEventSeqs?.length
    let s = live.get(agent)
    if (human && s?.blockedTurns?.has(event.data.id)) {
      // A duplicated/reused ID cannot re-arm (or leave active) its old attempt.
      if (s.entry?.audio?.messageId === event.data.id) clear(s)
      return
    }
    if (human && s?.videoTurns?.has(event.data.id)) {
      if (s.entry?.automatic?.id === event.data.id) clear(s)
      blockTurn(s,event.data.id,'本轮自动视频引用已使用，不自动重试。')
      return
    }
    if (s?.entry?.audio?.direct) clear(s)
    if (s?.entry?.automatic) {
      clear(s)
      s.notice = '有新的消息，本轮自动视频访问已取消。'
    }
    if (human && s) {
      if (s.entry && !s.entry.audio && (s.binding || s.entry.grant)) retire(s)
      if (s.report) { s.previousReport = s.report; s.report = undefined }
      s.notice = s.hint = s.reportNotice = undefined
      s.fallbackPhase = undefined
      if (s.entry?.guidance?.restricted) s.entry.guidance = undefined
    }
    const text = content.filter(p => p.type === 'text').map(p => p.text).join('\n')
    if (s?.videoHistory || s?.audioHistory) {
      current(agent)
      s.followupId = undefined
      if (human && (content.some(p => p.type !== 'text') || mediaReference(text) ||
          revoked(text) || videoRefusal(text))) s.videoHistory = s.audioHistory = undefined
      // This is only the active ordinary turn's routing gate; it is never in
      // the historical snapshot or serialized, and is reset on idle.
      else if (human && (s.videoHistory || s.audioHistory) && text.trim()) s.followupId = event.data.id
    }
    const recording = human && event.data.id && eligible(agent) && recordingRequest(content)
    const rejected = human && event.data.id && eligible(agent) && rejectedVideoInput(content)
    if (recording?.unsupported || recording?.mixed || recording?.refused || rejected) {
      const notice = recording?.refused || rejected?.refused ? '消息明确限制传输，不发送原件。' : recording?.unsupported
        ? `当前版本未开放 ${recording.unsupported.map(f => f.toUpperCase()).join('、')} 录音格式，不发送原件。独立录音仅支持 WAV、MP3；请自行转换后重新提交。`
        : rejected?.format ? `当前版本未开放 ${rejected.format.toUpperCase()} ${rejected.ambiguous ? '媒体' : '视频'}格式，不发送原件。原生视频仅支持 MP4；请自行转换后重新提交。`
        : rejected?.mixed ? '原生视频只接受一份 MP4，不与其他文件或媒体混合发送。请单独附一份并重新提问。'
        : '独立录音只接受本轮的一份 WAV 或 MP3，不与其他文件或媒体混合发送。请单独附一份并重新提问。'
      stopInput(state(agent), event.data.id, notice)
      return
    }
    if (human && (s?.binding?.audioFormat || s?.selecting) && audioRefusal(text)) {
      if (audioConfirmation.test(text)) stopInput(s, event.data.id, '消息明确限制传输，不发送原件；旧音频确认已撤销。')
      else {
        clear(s)
        s.notice = '已按消息要求撤销录音授权。已发送的数据无法收回。'
      }
      return
    }
    if (human && event.data.id && mode === 'auto' && eligible(agent) && !s?.binding?.audioFormat && !s?.selecting && restrictedVideoRead(content)) {
      s = state(agent)
      clear(s)
      s.hint = 'read-restricted'
      s.notice = readRestrictedNotice
      ensure(agent).guidance = {id:event.data.id, restricted:true}
      return
    }
    if (human && s?.binding && !s.binding.audioFormat && videoRefusal(text)) {
      clear(s)
      s.notice = '已按消息要求撤销文件授权。已发送的数据无法收回。'
      return
    }
    if (human && event.data.id && eligible(agent) && multipleVideos(content)) {
      s = state(agent)
      clear(s)
      s.hint = 'multiple-video'
      s.notice = '本轮未授权任何视频：一次仅支持一个 MP4，不能同时对比。请选一份重新附上或 @ 引用，不要任选文件。'
      ensure(agent).guidance = {id:event.data.id, notice:s.notice}
      return
    }
    if (human && mode === 'auto' && eligible(agent) && event.data.id && !s?.selecting && !s?.binding?.audioFormat) {
      const direct = recording?.request && recording
      if (direct) {
        s = state(agent)
        clear(s)
        blockTurn(s, event.data.id)
        try {
          const grant = snapshot(ctx, session, direct.request)
          if (!grant?.audioFormat) throw Error('Unbound recording')
          const original = content.map(p => p.type === 'text' ? p.text : ctx.llm.fileRequestText(p.attachment)).join('')
          const {provider,model,baseURL} = agent.model.current()
          const route = Object.freeze({provider, model, baseURL:baseURL ?? (s.route && selected({provider,model}, s.route) ? s.route.baseURL : undefined)})
          s.history.boundary(session.deriveMessages())
          s.entry = {history:s.history, chain:chainFor(agent, {run:audioRun,audioFormat:grant.audioFormat}),grant,cancel:new AbortController(),
            audio:{route,direct,original,question:direct.question,messageId:event.data.id,claimed:false}}
          s.audioMessage = event.data.id
          s.file = direct.request.name
          s.binding = grant
          s.report = undefined
          s.notice = '等待本次整份录音发送确认，尚未发送。'
          s.hint = 'audio-awaiting'
        } catch {
          stopInput(s, event.data.id, '无法绑定录音，尚未发送。请在同一条消息附一份 WAV 或 MP3 并提问。')
        }
        return
      }
      const request = autoVideo(content)
      if (request) {
        s = state(agent)
        clear(s)
        // Keep identifiers only, including a candidate stopped before opening.
        s.videoTurns ??= new Set()
        s.videoTurns.add(event.data.id)
        try {
          const binding = snapshot(ctx, session, request)
          if (!binding || binding.audioFormat) throw Error('Video not bound')
          const original = content.map(p => p.type === 'text' ? p.text : ctx.llm.fileRequestText(p.attachment)).join('')
          const {provider, model, baseURL} = agent.model.current()
          const route = Object.freeze({provider, model, baseURL:baseURL ?? (s.route && selected({provider,model}, s.route) ? s.route.baseURL : undefined)})
          // Keep the reference on the human path mention, not the last
          // user-role item (often a Desktop clock or skill reminder).
          const path = request.paths[0]?.path
          if (path) binding.refs = new Map([...binding.refs].map(([id, ref]) => [id, {...ref, marker:path}]))
          s.history.boundary(session.deriveMessages())
          const entry = ensure(agent)
          entry.automatic = {id:event.data.id, name:request.name, binding, original, route}
          entry.chain.nativeOnly = nativeOnly(content) || nativeOnlyVideo()
          s.report = undefined
        } catch {
          s.notice = '未能绑定本次 MP4，请检查路径、附件和文件状态后重新附上或 @引用。'
          s.hint = 'file-unavailable'
          ensure(agent).guidance = {id:event.data.id, notice:s.notice}
        }
        return
      }
    }
    const questionType = human && event.data.id && eligible(agent) && !s?.binding && !s?.selecting && (recording?.request ? 'audio' : mediaQuestion(content))
    if (questionType) {
      // Don't tell someone to reattach a file when their message refuses access.
      if (videoRefusal(text) || videoFileTask(text)) return
      const notice = questionType === 'audio' ? (mode === 'manual'
        ? '本轮没有录音授权。请用 /astra grant 预选一份 WAV 或 MP3，再确认整份发送。'
        : '请附一份 WAV 或 MP3 并提问；确认一次后才会整份发送。') : mode === 'auto'
        ? '本轮没有可用的 MP4 授权。请附一个 MP4 或 @引用后直接提问。'
        : '本轮没有手动视频授权。请用 /astra grant 选择文件，再用 /astra watch 放行。'
      s = state(agent)
      s.notice = notice
      s.hint = mode === 'manual' ? 'not-authorized' : 'no-file'
      ensure(agent).guidance = {id:event.data.id, notice}
      return
    }
    if (!s) return
    if (human && event.data.id !== s.audioMessage) s.audioMessage = undefined
    if (!(s.binding || s.selecting)) return
    if ((s.binding?.audioFormat || s.selecting) && !human && !s.entry?.audio) return
    if (revoked(text) || ((s.binding?.audioFormat || s.selecting) && /^(?:(?:暂停|停止)(?:发送|上传|读取|播放)?(?:音频|录音)?|\/astra stop)$/u.test(text.trim()))) {
      clear(s)
      s.notice = '已按消息要求撤销文件授权。已发送的数据无法收回。'
      return
    }
    // Never infer a switch of file from a mention, a drag or delegated work.
    const unrelated = content.some(p => p.type === 'file') || mediaReference(text) ||
      /只(?:需|要)?(?:整理|重命名|移动|改名)|仅(?:整理|重命名|移动|改名)/u.test(text)
    if (s.binding?.audioFormat || s.selecting) {
      if (s.entry?.audio || unrelated || /改名|重命名|\brename\b/iu.test(text)) {
        clear(s)
        s.notice = '会话已有新消息或文件任务；独立音频已解绑，请重新选择。'
        return
      }
      const match = audioConfirmation.exec(text)
      const question = match?.[2].trim()
      if (content.length !== 1 || content[0].type !== 'text' || match?.[0] !== text || !question || question !== match[2] ||
          !s.audioNonce || match[1] !== s.audioNonce) return
      current(agent)
      if (!s.confirmed || !s.route || !s.binding) return
      const grant = s.binding
      s.audioNonce = undefined
      s.audioMessage = event.data.id
      blockTurn(s, event.data.id)
      retire(s)
      s.entry = {history:s.history, chain:chainFor(agent, {run:audioRun, audioFormat:grant.audioFormat}), cancel:new AbortController(),
        grant, audio:{route:s.route, confirmation:text, question, messageId:s.audioMessage, claimed:false}}
      s.notice = '已确认整份发送，仅用于本次请求。'
      s.hint = 'audio-approved'
      return
    }
    if (!human || unrelated || videoFileTask(text)) {
      return pause(s, '新文件或非媒体任务，已暂停。请明确授权目标文件或恢复读取。')
    }
    if (ready(s)) {
      const e = ensure(agent)
      if (e) e.grant = s.binding
    }
  }
  ctx.on('session/event', (session, event) => {
    try { onUserEvent(session, event) }
    finally {
      if (event.type === 'user/message' || event.type === 'model/selection') notify(ctx.agents.get(session.id))
    }
  }, global)
  function agentStatus({agent, status}) {
    if (status === 'running') running.add(agent)
    else running.delete(agent)
    const s = live.get(agent)
    if (!s) return
    if (status === 'idle') {
      s.fallbackPhase = undefined
      s.followupId = undefined
      s.audioMessage = undefined
      if (s.entry?.audio) return finishAudio(agent, s.entry)
      if (s.entry?.automatic) {
        return endAutomatic(s)
      }
      if (s.entry?.guidance?.restricted) s.entry.guidance = undefined
      s.entry?.chain.cache.clear()
      if (s.entry?.grant) {
        recordVideo(s, s.entry.chain.report())
        if (s.entry.chain.interrupted) pause(s, '已暂停后续读取。')
        else if (mode === 'manual') pause(s, '本轮放行已结束。')
        else {
          s.report = mediaReport(s.entry.chain)
          s.entry.grant = undefined
          s.notice = '本轮已结束，文件授权仍有效。可继续提问，或撤销授权。'
        }
      }
    }
  }
  ctx.on('agent/status', event => { try { agentStatus(event) } finally { notify(event.agent) } }, global)
  // The loop freezes its executor registry before the first user event. Keep
  // the proxy resolvable; the guard still denies execution without a grant.
  registerTools(ctx, a => eligible(a) && (mode === 'auto' || !!live.get(a)?.route) && !live.get(a)?.binding?.audioFormat, a => {
    const entry = current(a)
    return !!entry?.grant && !entry.audio
  }, (agent, request) => {
    if (request.name === step) return current(agent)?.chain.diagnostics
    const phase = live.get(agent)?.fallbackPhase
    if (!phase || !phase.tools.delete(request.callId)) return
    if (!phase.executing++) phase.diagnostic.phase('execute')
    return () => { if (!--phase.executing) phase.diagnostic.endPhase('execute') }
  })
  const detach = transport(ctx, isLoop, ensure, current, agent => {
    const s = live.get(agent)
    if (s) changed(s)
    notify(agent)
  }, undefined, {accept: options => options.model === model, endpoint, observe, mismatch, failed, fallback, finishAudio, confirmOriginal, audioError:describeAudioError, forgetVideoHistory, chat, audioRoute, ordinaryReport,
    audio: agent => { const entry = live.get(agent)?.entry; if (entry?.audio) return entry },
    consumed: (agent, messageId) => messageId && live.get(agent)?.blockedTurns?.get(messageId)})
  ctx.effect(() => detach, 'Release Astra scoped transport')
}
