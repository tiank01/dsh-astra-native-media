// Transport scoping adapted from dsh-responses-media (MIT, see NOTICE.txt).
import { AsyncLocalStorage } from 'node:async_hooks'
import { redactHandles } from './grants.js'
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
    const latest = options.messages?.findLast(message => ['user', 'assistant', 'tool'].includes(message.role))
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
    const state = { agent, entry, audio: entry.audio, session: options.sessionId, signal: options.signal,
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
      const body = JSON.parse(init?.body ?? await request.clone().text())
      if (body.model !== state.model) {
        if (state.audio) throw Error('Audio model changed')
        return previous(input, init)
      }
      if (preview) {
        if (current(agent) !== entry || state.signal?.aborted || stopped) throw Error('Session changed')
        if (!state.audio) preview.observe(agent, entry, {provider: state.provider, model: state.model, baseURL: state.endpoint}, body)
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
      const active = !!state.audio || (!staleTail && (!chain.exclusive || focusRequested(body)))
      state.active = active
      if (state.audio) {
        const {confirmation, question} = state.audio
        await chain.prepare(body, grant.refs, signal, {confirmation, question})
      } else if (active) await chain.prepare(body, grant.refs, signal)
      else chain.withoutMedia(body, true)
      redactHandles(ctx, agent.session, body, state.audio && body.input.findLast(item => item.role === 'user'))
      const payload = JSON.stringify(body)
      await check()
      signal.throwIfAborted()
      state.sent = true
      if (!active) return previous(input, { ...init, headers, body: payload })
      if (preview) chain.dispatch(body)
      const response = await previous(input, { ...init, headers, body: payload, signal, redirect: 'error' })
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
