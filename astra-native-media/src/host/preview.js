import { randomBytes } from 'node:crypto'
import { Chain, History, step } from '../protocol/index.js'
import { checkDecoder, decoder, mentions, MiB, revoked } from '../media/index.js'
import { audioConfirmation, autoVideo, desktopContext, snapshot, snapshotAudio, submitted } from './grants.js'
import { registerTools } from './tools.js'
import { selected, transport } from './transport.js'

const model = 'gpt-6.3-astra'
const api = 'Responses HTTP SSE · MP4 画面与片内声音：客户端 video_read · 独立 WAV/MP3：input_audio'
const warning = '普通聊天不代表支持原生音视频。MP4 按需发送画面与片内声音，回看可能增加用量。独立音频需另行确认：整份原文件（含原有元数据）将发往当前已确认的供应商和模型，可能增加费用。停止、撤销不能收回已发送的数据。'
const probe = '可选检测（联网可能计费）：https://github.com/tiank01/astra-av-probe'
const error = text => ({kind: 'error', text})
export function audioError(reason) {
  if (reason?.code === 'audio-limit') return '独立音频超过时长或大小限制，未发送。请自行裁剪或转换后重新授权。'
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

function render(view) {
  const {enabled, mode, route, nonce, confirmed, file, audioFormat, audioNonce, armed, notice, report: r} = view
  const usage = n => n ?? '未知'
  return [notice, `Astra 原生音视频 · ${enabled ? mode === 'auto' ? '自主' : '手动' : '已关闭'} · 仅本地主智能体`,
    route ? `${route.provider} · ${route.model} · ${route.baseURL}/responses\n${api}` : '尚未识别适配线路。请先用 Astra 正常聊天一次，再输入 /astra。',
    warning, probe,
    enabled && mode === 'auto' && '直接附一个 MP4 或 @引用视频并提问，自动尝试原生读取，仅本轮有效；失败可转普通工具。',
    nonce && `独立录音或手动授权：认可以上线路和传输说明后输入 /astra confirm ${nonce}（不授权文件）。`,
    confirmed && '线路已确认（/astra unconfirm 可清除）。输入 /astra grant 并附一个 MP4、WAV 或 MP3，或 /astra grant @"路径.wav"。',
    audioNonce && `已预选：${file} · 尚未授权整份发送。核对目标 ${route.baseURL}/responses、原件（含元数据）及可能费用后，另发一条普通消息：确认整份发送 ${audioNonce} <问题>`,
    file && (audioFormat ? !audioNonce && `独立音频：${file} · 一次性确认已使用` :
      `当前授权：${file} · ${armed ? '已就绪' : '已暂停，/astra watch 放行'}`),
    r && `${file ? '当前文件' : '上次请求（文件已解绑）'} · ${r.status} ${r.reason || ''} · ${r.audioOnly ? '独立音频' : `${r.frames} 帧 · 音频(秒) ${r.audio.map(x => x.join('–')).join('、') || '无'} · 回看 ${r.reviews} 次`}`,
    r && `媒体阶段请求 ${r.requests}，完整响应 ${r.completed}，${r.audioOnly ? '整份提交' : '原生调用'} ${r.calls}；输入/输出 Token ${usage(r.inputTokens)}/${usage(r.outputTokens)}（非媒体净费用）`,
    file && !audioFormat && view.remind && r?.requests >= 3 && '用量提醒：本次授权已有多次媒体请求，历史回放可能增加用量。可用 /astra stop 暂停。',
    '/astra check 本地自检 · stop 停止 · revoke 撤销 · auto/manual 模式 · disable/enable 启停'].filter(Boolean).join('\n')
}

export function preview(ctx, isLoop, config, run = decoder(config.python)) {
  const {enabled, mode, remind, python} = config
  const audioMaxSeconds = limit(config.audioMaxSeconds, 1200)
  const audioMaxInlineBytes = limit(config.audioMaxInlineBytes, 50 * MiB)
  const audioRun = async (...args) => {
    const audio = await run(...args)
    if (!audioMaxSeconds || !audioMaxInlineBytes || audio?.duration > audioMaxSeconds ||
        (typeof audio?.audio_url === 'string' && Buffer.byteLength(audio.audio_url) > audioMaxInlineBytes)) {
      throw Object.assign(Error('Configured audio limit exceeded'), {code:'audio-limit'})
    }
    return audio
  }
  const live = new Map(), lifetime = new AbortController()
  const root = a => !!a && ctx.agents.get(a.session.id) === a && !a.session.header.origin &&
    !a.session.header.delegationDepth && !ctx.workingDirectory.host(a.session)
  const eligible = a => root(a) && a.model.current()?.model === model
  const global = {global: true}
  function state(agent) {
    if (!live.has(agent)) live.set(agent, {history: new History()})
    return live.get(agent)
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
    if (e.chain.report().requests || e.grant) s.report = e.chain.report()
  }
  function clear(s, resetRoute = false) {
    s.epoch = (s.epoch || 0) + 1
    s.selecting?.abort()
    s.selecting = undefined
    retire(s)
    s.file = s.binding = s.once = s.audioNonce = s.notice = undefined
    s.paused = false
    if (resetRoute) s.route = s.nonce = s.confirmed = undefined
  }
  function changed(s) {
    clear(s)
    s.notice = '文件已移动、被替换或无法访问，授权已撤销。请核对文件并重新授权。'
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
      if (s.busy) return false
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
      s.entry = {history: s.history, chain: new Chain({run}), cancel: new AbortController()}
    }
    return s.entry
  }
  function ready(s) { return !!(s.confirmed && s.binding && !s.binding.audioFormat && !s.paused && (mode === 'auto' || s.once)) }
  function pause(s, notice) {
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
      s.report = e.chain.report()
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
  }
  function observe(agent, entry, route, body, latest) {
    const s = live.get(agent)
    if (s.route && !selected(route, s.route)) mismatch(agent, entry)
    if (!Array.isArray(body.input) || body.stream !== true || body.store === true || body.previous_response_id ||
        body.conversation || !/^[\w.-]{1,80}$/.test(route.provider)) {
      if (s.entry === entry) mismatch(agent, entry)
      return
    }
    if (!s.route) {
      s.route = Object.freeze(route)
      s.nonce = randomBytes(6).toString('hex')
    }
    // Implicit video access belongs to this user turn only. Never promote it
    // to the persistent route confirmation used by /grant or original audio.
    if (s.entry === entry && entry.automatic && !entry.grant) {
      if (latest?.role !== 'user' || latest.id !== entry.automatic.id ||
          !selected(agent.model.current(), route) || !ctx.tools.getAll(agent).some(t => t.name === step)) {
        clear(s)
        s.notice = '未发起原生读取：用户消息、当前模型或回执工具不匹配。'
        return
      }
      entry.grant = entry.automatic.binding
      s.file = entry.automatic.name
      s.notice = '本轮自动尝试原生视频；仅向当前 Astra 线路按需提供声画。'
    }
  }
  function endAutomatic(s, notice) {
    clear(s)
    s.notice = notice
  }
  function fallback(agent, entry, reason) {
    const s = live.get(agent)
    if (!entry.automatic || s?.entry !== entry || !entry.grant) throw Error('Video turn no longer active')
    entry.chain.diagnostics.fail(null, reason)
    endAutomatic(s, reason === 'decode' ? '原生视频解码失败，已切回普通工具。' : '线路拒绝原生视频请求，已切回普通工具。')
    s.report.fallback = true
    return ensure(agent).chain
  }
  function failed(agent, entry, reason) {
    const s = live.get(agent)
    if (s?.entry !== entry) return
    if (!entry.chain.interrupted && (!entry.audio || entry.chain.report().status !== 'completed')) entry.chain.fail(reason)
    if (entry.audio) return finishAudio(agent, entry, audioError(reason) || '整份音频请求未完成；音频已解绑。请核对状态后重新授权。')
    pause(s, '本次读取失败，已暂停。请核对状态后再放行。')
  }
  function finishAudio(agent, entry, notice) {
    const s = live.get(agent)
    if (s?.entry !== entry) return
    const status = entry.chain.report().status
    clear(s)
    s.notice = notice || (status === 'completed' ? '整份音频请求已结束；音频已解绑。' : '整份音频请求未完成；音频已解绑。')
  }
  function view(s, notice = s.notice || '') {
    return {enabled, mode, remind, route: s.route ?? null, nonce: s.nonce ?? null, confirmed: !!s.confirmed,
      file: s.file ?? null, audioFormat: s.binding?.audioFormat ?? null, audioNonce: s.audioNonce ?? null,
      audioInfo: s.binding?.audioInfo ?? null,
      audioMaxSeconds, audioMaxInlineBytes, armed: ready(s), notice, report: s.entry?.grant ? s.entry.chain.report() : s.report ?? null}
  }
  async function handle({agent, rawInput, attachments, signal}) {
    if (!root(agent) || lifetime.signal.aborted) return error('仅本机主智能体会话可使用 Astra 音视频。')
    signal.throwIfAborted()
    const text = rawInput.trim(), ui = text.startsWith('ui ')
    const action = (ui ? text.slice(3).trim() : text) || 'status'
    if (attachments.length && action !== 'grant') return error('请只输入 /astra grant 并附一个 MP4、WAV 或 MP3。')
    const s = state(agent)
    current(agent)
    const reply = data => ({kind: 'success', text: ui ? JSON.stringify(data) : render(data)})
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
        s.file ? '已停止后续读取；当前文件仍获授权。' : '当前没有已授权文件。')
    } else if (action === 'status') {
      if (s.binding) await verify(agent, s, signal)
    } else if (action === 'check') {
      const result = await checkDecoder(python, AbortSignal.any([signal, lifetime.signal]))
      if (s.binding) await verify(agent, s, signal)
      const direct = enabled && eligible(agent) && ctx.tools.getAll(agent).some(t => t.name === step)
      const modeCheck = !enabled || !eligible(agent) ? '请启用插件并选择标准模式 Astra' :
        !s.route ? '识别线路后再核对工具模式' : direct ? '直接工具可用' : '未发现直接工具，请检查标准模式'
      const source = result.source || (python != null && (typeof python !== 'string' || python.trim()) ? '插件设置 python' :
        process.env.ASTRA_PYTHON?.trim() ? '环境变量 ASTRA_PYTHON' : '用户默认目录 .astra-media')
      const snapshot = view(s, [`本地自检 · 解释器来源：${source}`, result.message,
        `Windows x64 · DSH 0.3.0-rc.4 · ${modeCheck} · ${s.route ? '观察到 Responses 流式请求' : '协议待识别'}`,
        s.notice].filter(Boolean).join('\n'))
      return reply({...snapshot, localCheck: result.ok})
    } else {
      if (!enabled || !eligible(agent)) return error('请先启用音视频并选择 GPT-6.3 Astra。')
      if (!s.route) return error('请先用当前 Astra 线路正常聊天一次，再刷新并核对地址。')
      if (s.nonce && action === `confirm ${s.nonce}`) {
        s.confirmed = true
        s.nonce = undefined
        s.notice = '线路已确认；尚未授权文件。'
      } else if (!s.confirmed) return error('请刷新并确认当前供应商、目标地址、模型和协议。')
      else if (action === 'grant' || action.startsWith('grant ')) {
        if (s.busy && (s.binding?.audioFormat || s.selecting)) clear(s)
        if (s.busy) return error('请停止当前任务或等到本轮结束再授权。')
        clear(s)
        const request = submitted(action.slice(5).trim(), attachments)
        if (!request) return error('当前没有已授权文件。只允许一份 MP4、WAV 或 MP3。请附一个文件，或输入 /astra grant @"路径.wav"。')
        let grant
        if (/\.(wav|mp3)$/i.test(request.name)) {
          if (!audioMaxSeconds || !audioMaxInlineBytes) return error('独立音频限制配置无效，请检查最大时长和内联大小设置。')
          const selection = s.selecting = new AbortController()
          const selectedRoute = s.route
          const selectionSignal = AbortSignal.any([signal, lifetime.signal, selection.signal])
          try {
            grant = await snapshotAudio(ctx, agent.session, request, selectionSignal)
            selectionSignal.throwIfAborted()
            current(agent)
            if (live.get(agent) !== s || s.selecting !== selection || s.route !== selectedRoute || !s.confirmed || s.busy) {
              return error('会话或授权已变，请刷新后重新选择音频。')
            }
          } catch (reason) {
            return error(audioError(reason) || '无法预选独立音频，或本次选择已取消。请重新选择。')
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
          s.notice = `已预选，尚未发送。确认后整份原文件（含元数据）将发往 ${s.route.provider} · ${s.route.model} · ${s.route.baseURL}/responses，可能产生费用。当前上限：${audioMaxSeconds} 秒、${audioMaxInlineBytes} 字节内联数据。`
        } else s.notice = mode === 'manual' ? '已授权。先放行下一轮，再发问题。' : '已授权。请另发问题。'
      } else if (action === 'watch') {
        if (s.binding?.audioFormat) return error('独立音频不使用观看模式；请按一次性确认提示另发问题。')
        if (!s.binding || s.busy) return error('请先授权一个文件并等待会话空闲。')
        if (!await verify(agent, s, signal, true)) return error(!s.binding && s.notice || '状态有变，请刷新并重新核对文件。')
      } else return error('命令无效或确认已过期，请用 /astra 查看当前状态。')
    }
    return reply(view(s))
  }
  ctx.commands.register({name: 'astra', description: 'Astra 原生音视频 · 查看线路、授权 MP4/WAV/MP3、自检或撤销',
    recordInput: false, input: {hint: 'check · grant + 单个 MP4/WAV/MP3 附件 · status · stop · revoke', attachments: true},
    async handler(invocation) {
      try { return await handle(invocation) }
      catch { return error('操作未完成，请检查会话、文件及本地配置。') }
    }})
  ctx.effect(() => () => {
    lifetime.abort()
    for (const s of live.values()) clear(s, true)
    live.clear()
  }, 'Release Astra session permissions')
  if (!enabled) return
  ctx.on('session/event', (session, event) => {
    const agent = ctx.agents.get(session.id)
    if (agent?.session !== session) return
    if (event.type === 'model/selection') {
      if (live.has(agent)) clear(live.get(agent), true)
      return
    }
    if (event.type !== 'user/message') return
    if (event.surfaceOp === 'append' && !event.sourceEventSeqs?.length && desktopContext(event.data)) return
    const {source, content} = event.data
    const human = source?.kind === 'user' && event.surfaceOp === 'append' && !event.sourceEventSeqs?.length
    let s = live.get(agent)
    if (s?.entry?.automatic) {
      clear(s)
      s.notice = '有新的消息，本轮自动视频访问已取消。'
    }
    if (human && mode === 'auto' && eligible(agent) && event.data.id && !s?.selecting && !s?.binding?.audioFormat) {
      const request = autoVideo(content)
      if (request) {
        s = state(agent)
        clear(s)
        try {
          const binding = snapshot(ctx, session, request)
          if (!binding || binding.audioFormat) throw Error('Video not bound')
          // Keep the reference on the human path mention, not the last
          // user-role item (often a Desktop clock or skill reminder).
          const path = request.paths[0]?.path
          if (path) binding.refs = new Map([...binding.refs].map(([id, ref]) => [id, {...ref, marker:path}]))
          s.history.boundary(session.deriveMessages())
          const entry = ensure(agent)
          entry.automatic = {id:event.data.id, name:request.name, binding}
          s.report = undefined
        } catch { s.notice = '未能绑定本次视频，保留普通工具。' }
        return
      }
    }
    if (!s) return
    if (human && event.data.id !== s.audioMessage) s.audioMessage = undefined
    if (!(s.binding || s.selecting)) return
    const text = content.filter(p => p.type === 'text').map(p => p.text).join('\n')
    if ((s.binding?.audioFormat || s.selecting) && !human && !s.entry?.audio) return
    if (revoked(text) || ((s.binding?.audioFormat || s.selecting) && /^(?:(?:暂停|停止)(?:发送|上传|读取|播放)?(?:音频|录音)?|\/astra stop)$/u.test(text.trim()))) {
      clear(s)
      s.notice = '已按消息要求撤销文件授权。已发送的数据无法收回。'
      return
    }
    // Never infer a switch of file from a mention, a drag or delegated work.
    const unrelated = content.some(p => p.type === 'file' && /\.(mp4|wav|mp3)$/i.test(p.attachment?.name)) ||
      mentions(text).length || /只(?:需|要)?(?:整理|重命名|移动|改名)|仅(?:整理|重命名|移动|改名)/u.test(text)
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
      retire(s)
      s.entry = {history:s.history, chain:new Chain({run:audioRun, audioFormat:grant.audioFormat}), cancel:new AbortController(),
        grant, audio:{route:s.route, confirmation:text, question, messageId:s.audioMessage, claimed:false}}
      s.notice = '已确认整份发送，仅用于本次请求。'
      return
    }
    if (!human || unrelated) {
      return pause(s, '新文件或非媒体任务，已暂停。请明确授权目标文件或恢复读取。')
    }
    if (ready(s)) {
      const e = ensure(agent)
      if (e) e.grant = s.binding
    }
  }, global)
  ctx.on('agent/disposed', ({agent}) => {
    if (live.has(agent)) clear(live.get(agent), true)
    live.delete(agent)
  }, global)
  ctx.on('agent/status', ({agent, status}) => {
    const s = live.get(agent)
    if (!s) return
    s.busy = status !== 'idle'
    if (!s.busy) {
      s.audioMessage = undefined
      if (s.entry?.audio) return finishAudio(agent, s.entry)
      if (s.entry?.automatic) {
        const {requests, frames, audio} = s.entry.chain.report()
        return endAutomatic(s, !requests ? '本轮未发起原生视频请求，文件已解绑。' :
          !frames && !audio.length ? '已提供原生视频工具，但没有声画回传。' : '本轮已回传原生视频片段，文件已解绑。')
      }
      s.entry?.chain.cache.clear()
      if (s.entry?.grant) {
        if (s.entry.chain.interrupted) pause(s, '本次读取未完成，请查看状态后手动放行。')
        else if (mode === 'manual') pause(s, '本轮放行已结束。')
        else {
          s.report = s.entry.chain.report()
          s.entry.grant = undefined
          s.notice = '本轮已结束，文件授权仍有效。可继续提问，或撤销授权。'
        }
      }
    }
  }, global)
  // The loop freezes its executor registry before the first user event. Keep
  // the proxy resolvable; the guard still denies execution without a grant.
  registerTools(ctx, a => eligible(a) && (mode === 'auto' || !!live.get(a)?.route) && !live.get(a)?.binding?.audioFormat, a => {
    const entry = current(a)
    return !!entry?.grant && !entry.audio
  })
  const detach = transport(ctx, isLoop, ensure, current, agent => {
    const s = live.get(agent)
    if (s) changed(s)
  }, undefined, {accept: options => options.model === model, endpoint, observe, mismatch, failed, fallback, finishAudio, audioError,
    audio: agent => { const entry = live.get(agent)?.entry; if (entry?.audio) return entry },
    consumed: (agent, messageId) => !!messageId && messageId === live.get(agent)?.audioMessage})
  ctx.effect(() => detach, 'Release Astra scoped transport')
}
