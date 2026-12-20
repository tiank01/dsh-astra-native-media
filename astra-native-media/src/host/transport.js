// Transport scoping adapted from dsh-responses-media (MIT, see NOTICE.txt).
import { AsyncLocalStorage } from 'node:async_hooks'
import { desktopContext, redactHandles } from './grants.js'
import { focusRequested, step } from '../protocol/index.js'

export const offlineRoute = Object.freeze({provider: 'offline', model: 'gpt-6.3-astra', baseURL: 'https://offline.invalid/v1'})
export const selected = (route, target = offlineRoute) => route?.provider === target.provider && route.model === target.model &&
  (route.baseURL === undefined || route.baseURL === target.baseURL)
const retired = new WeakMap()

function hasMediaHistory(body) {
  const videoTool = tool => tool.name === step || tool.type === 'video_read'
  return body.tools?.some(videoTool) || body.input?.some(item =>
    item.name === step || item.type?.startsWith('video_') || item.tools?.some(videoTool) ||
    (Array.isArray(item.content) && item.content.some(part => ['input_video_reference', 'input_audio'].includes(part.type))))
}

// LOOP options are frozen; request-headers permits header edits only. Retain
// neither object. Scope the HTTP shim to the adapter's iterator, not consumers.
export function transport(ctx, isLoop, ensure, current, forget, target = offlineRoute, preview) {
  const storage = new AsyncLocalStorage()
  const previous = globalThis.fetch
  let stopped = false
  function failure(state, error) {
    if (state.error) return state.error
    state.error = Error(preview?.audioError?.(error) || 'Astra：请求中止，请核对授权、文件和线路。')
    if (preview && state.entry.grant) preview.failed(state.agent, state.entry, error)
    return state.error
  }
  ctx.on('llm/stream', (options, next) => {
    if (stopped || options.purpose || !options.sessionId || !isLoop(options)) return next()
    const agent = ctx.agents.get(options.sessionId)
    if (!agent || ctx.agents.currentInitiator() !== agent) return next()
    const audioEntry = preview?.audio(agent)
    const latest = options.messages?.findLast(message => ['user', 'assistant', 'tool'].includes(message.role) &&
      (audioEntry || message.role !== 'user' || !desktopContext(message)))
    if (audioEntry) {
      if (!selected(options, audioEntry.audio.route) || current(agent) !== audioEntry) {
        preview.mismatch(agent, audioEntry)
        throw Error('Astra：实际线路已变，独立音频未发送。请重新确认。')
      }
      // Claim this exact human confirmation before any await. A second
      // iterator for this session cannot acquire the same confirmation.
      if (audioEntry.audio.claimed) throw Error('Astra：本次独立音频确认已使用。')
      if (audioEntry.audio.messageId && (latest?.role !== 'user' || latest.id !== audioEntry.audio.messageId)) {
        const error = Error('Astra：目标消息已变，独立音频未发送。请重新确认。')
        preview.failed(agent, audioEntry, error)
        throw error
      }
      audioEntry.audio.claimed = true
    } else {
      if (latest?.role === 'user' && preview?.consumed(agent, latest.id)) throw Error('Astra：本次独立音频确认已使用，不自动重试。')
      if (preview ? !preview.accept(options) : !selected(options, target)) return next()
    }
    const entry = audioEntry ?? ensure(agent)
    if (!entry) return next()
    const state = { agent, entry, audio: entry.audio, latest, session: options.sessionId, signal: options.signal,
      provider: options.provider, model: options.model }
    return (async function* () {
      let iterator
      try {
        iterator = storage.run(state, () => next()[Symbol.asyncIterator]())
        while (true) {
          const result = await storage.run(state, () => iterator.next())
          if (state.error) throw state.error
          if (preview && state.active && entry.chain.interrupted) {
            preview.failed(agent, entry, Error('Media stream failed'))
          }
          if (result.done) break
          if (entry.grant && !state.sent && !['error', 'aborted'].includes(result.value.reason?.kind)) {
            if (state.audio) throw Error('Astra：未发现已确认的 Responses HTTP SSE 请求，独立音频未发送。')
            preview?.mismatch(agent, entry)
            throw Error('Astra：媒体要求已确认的 Responses HTTP SSE 线路。')
          }
          if (state.audio && result.value?.type === 'finish') preview.finishAudio(agent, entry)
          yield result.value
        }
      } catch (error) {
        if (state.audio) throw failure(state, error)
        throw error
      } finally {
        state.closed = true
        try { await storage.run(state, () => iterator?.return?.()) }
        finally { if (state.audio) preview.finishAudio(agent, entry) }
      }
    })()
  }, { global: true })
  ctx.on('llm-pi-ai/request-headers', (route, _headers, next) => {
    const state = storage.getStore()
    if (state) {
      const endpoint = preview ? preview.endpoint(route) : target.baseURL
      state.ready = !!endpoint && !route.purpose && route.provider === state.provider && route.model === state.model &&
        route.sessionId === state.session && route.baseURL === endpoint && (!state.audio || selected(route, state.audio.route))
      state.endpoint = endpoint
      if (!state.ready) {
        if (state.audio) {
          preview.mismatch(state.agent, state.entry)
          throw failure(state, Error('Audio route changed'))
        }
        preview?.mismatch(state.agent, state.entry)
        if (state.entry.grant) throw Error('Astra：线路有变，请重新确认。')
      }
    }
    return next()
  }, { global: true })

  async function scoped(input, init) {
    const state = !stopped && storage.getStore()
    const request = input instanceof Request ? input : undefined
    if (!state?.ready || state.closed || String(request?.url ?? input) !== state.endpoint + '/responses' ||
        (init?.method ?? request?.method)?.toUpperCase() !== 'POST') {
      if (state?.audio) throw failure(state, Error('Audio URL or method changed'))
      return previous(input, init)
    }
    const { agent, entry } = state
    const { chain } = entry
    try {
      if (state.error) throw state.error
      if (state.audio) {
        if (state.claimed) throw Error('Duplicate audio request')
        state.claimed = true
      }
      const original = init?.body ?? await request.clone().text()
      const body = JSON.parse(original)
      if (body.model !== state.model) {
        if (state.audio) throw Error('Audio model changed')
        return previous(input, init)
      }
      if (preview) {
        if (current(agent) !== entry || state.signal?.aborted || stopped) throw Error('Session changed')
        if (!state.audio) preview.observe(agent, entry, {provider: state.provider, model: state.model, baseURL: state.endpoint}, body, state.latest)
      }
      const grant = entry.grant
      // Leave clean chat untouched. Schema removal alone never attaches a
      // plugin cancellation signal to an otherwise unrelated HTTP request.
      const redacted = !grant && redactHandles(ctx, agent.session, body)
      if (!grant && !hasMediaHistory(body) && !entry.history.hasRetired(body) && !redacted) return previous(input, init)
      const staleTail = entry.history.filter(body, chain)
      const headers = new Headers(init?.headers ?? request?.headers)
      headers.delete('content-length')
      if (!grant) {
        chain.withoutMedia(body, false)
        redactHandles(ctx, agent.session, body)
        return previous(input, { ...init, headers, body: JSON.stringify(body) })
      }
      if (!state.audio) {
        if (state.claimed) throw Error('Duplicate dispatch')
        state.claimed = true
      }
      const signal = AbortSignal.any([state.signal, entry.cancel.signal, init?.signal ?? request?.signal].filter(Boolean))
      const check = async () => {
        signal.throwIfAborted()
        if (!await grant.valid()) {
          if (current(agent) === entry) forget(agent)
          throw Error('File identity changed')
        }
        signal.throwIfAborted()
        if (stopped || state.closed || !state.ready || ctx.agents.get(state.session) !== agent || current(agent) !== entry) {
          throw Error('Session changed')
        }
      }
      await check()
      if (state.audio && staleTail) throw Error('Stale media receipt')
      const firstVideo = entry.automatic && !chain.report().requests && state.latest?.role === 'user' && state.latest.id === entry.automatic.id
      // A clock update may follow the tool receipt. Only shorten the lookup
      // view after a verified tool tail; preserve every reminder on the wire.
      const lastOutput = entry.automatic && state.latest?.role === 'tool' ? body.input.findLastIndex(item => item.type === 'function_call_output') : -1
      const focus = lastOutput >= 0 && body.input.slice(lastOutput + 1).every(item => item.role === 'user')
        ? {input:body.input.slice(0, lastOutput + 1)} : body
      const active = !!state.audio || (!staleTail && (firstVideo || !chain.exclusive || focusRequested(focus)))
      state.active = active
      // Reconstruct from the adapter request, never from a partially prepared
      // media payload. One ordinary pass; do not retry an uncertain network send.
      async function ordinary(reason) {
        await check()
        const plain = JSON.parse(original)
        const cleanChain = preview.fallback(agent, entry, reason)
        state.active = false
        state.sent = true
        entry.history.filter(plain, cleanChain)
        cleanChain.withoutMedia(plain)
        redactHandles(ctx, agent.session, plain)
        plain.instructions = [plain.instructions, reason === 'decode' ? '本次原生视频解码失败。' : '当前线路未接受本次原生视频请求。',
          '请继续用现有普通工具处理用户明确要求的内容，例如本地按需抽帧；遵守用户限制，不额外上传原件，不把替代结果说成原生读取。'].filter(Boolean).join('\n')
        return previous(input, {...init, headers, body: JSON.stringify(plain), redirect: 'error'})
      }
      if (state.audio) {
        const {confirmation, question} = state.audio
        await chain.prepare(body, grant.refs, signal, {confirmation, question})
      } else if (active) {
        await chain.prepare(body, grant.refs, signal)
        if (firstVideo) body.instructions += '\n用户明确要求查看这条消息所附的视频。先调用 video_read 核实所需的声画再回答；若仅测试能力，取开头几秒即可。'
        if (entry.automatic && body.input.some(item => /^video_(read|metadata)_call_output$/.test(item.type) && typeof item.output === 'string') &&
            !body.input.some(item => item.type === 'video_read_call_output' && (item.output?.frames?.length || item.output?.audio?.audio_url))) {
          return await ordinary('decode')
        }
      } else chain.withoutMedia(body, !entry.automatic)
      redactHandles(ctx, agent.session, body, state.audio && body.input.findLast(item => item.role === 'user'), active && !!entry.automatic)
      const payload = JSON.stringify(body)
      await check()
      signal.throwIfAborted()
      state.sent = true
      if (!active) return previous(input, { ...init, headers, body: payload })
      if (preview) chain.dispatch(body)
      const response = await previous(input, { ...init, headers, body: payload, signal, redirect: 'error' })
      if (entry.automatic && [400, 413, 415, 422, 501].includes(response.status)) {
        await response.body?.cancel().catch(() => {})
        return await ordinary(response.status === 413 ? 'capacity' : 'request-rejected')
      }
      return chain.stream(response, signal)
    } catch (error) {
      if (state.audio) throw failure(state, error)
      if (preview && entry.grant) preview.failed(agent, entry, error)
      if (state.signal?.aborted) throw error
      state.error = Error('Astra：请求中止，请核对授权、文件和线路。')
      throw state.error
    }
  }
  globalThis.fetch = scoped
  return () => {
    stopped = true
    storage.disable()
    // Never overwrite a newer third-party wrapper. If it captured us, the
    // retired closure is a pure pass-through. Unwind our own stale layers.
    retired.set(scoped, previous)
    while (retired.has(globalThis.fetch)) globalThis.fetch = retired.get(globalThis.fetch)
  }
}
