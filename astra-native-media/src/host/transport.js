// Transport scoping adapted from dsh-responses-media (MIT, see NOTICE.txt).
import { AsyncLocalStorage } from 'node:async_hooks'
import { desktopContext, markAutomaticVideo, redactAutomaticVideoPaths, redactHandles, redactVideoChips } from './grants.js'
import { focusRequested, freshVideoCall, step } from '../protocol/index.js'
import { httpRejection } from '../protocol/diagnostics.js'

export const offlineRoute = Object.freeze({provider: 'offline', model: 'gpt-6.3-astra', baseURL: 'https://offline.invalid/v1'})
export const selected = (route, target = offlineRoute) => route?.provider === target.provider && route.model === target.model &&
  (route.baseURL === undefined || route.baseURL === target.baseURL)
const retired = new WeakMap()

function inputText(item) {
  if (item?.role !== 'user') return
  if (typeof item.content === 'string') return item.content
  if (Array.isArray(item.content) && item.content.every(p => p?.type === 'input_text' && typeof p.text === 'string')) {
    return item.content.map(p => p.text).join('')
  }
}

function userText(ctx, message) {
  if (!Array.isArray(message.content) || !message.content.every(p => (p?.type === 'text' && typeof p.text === 'string') ||
      (p?.type === 'file' && p.attachment))) return
  return message.content.map(p => p.type === 'text' ? p.text : ctx.llm.fileRequestText(p.attachment)).join('')
}

const registryChange = m => m.role === 'developer' && m.source?.kind === 'tool-registry' && m.content?.length > 0 &&
  m.content.every(p => ['tool-addition', 'tool-removal'].includes(p.type))
const wireContext = item => ['developer', 'system'].includes(item?.role) ||
  ['additional_tools', 'configuration_update'].includes(item?.type)

// The Responses adapter drops host message IDs and serializes each user
// occurrence separately. Bind by host identity and its ordered wire occurrence,
// not by searching for a matching path or text anywhere in the conversation.
function anchoredInput(ctx, state, body, first, {id, original} = state.entry.automatic) {
  const {messages, latestIndex} = state
  const at = messages.findIndex(m => m.id === id)
  const human = messages[at]
  if (human?.role !== 'user' || human.source?.kind !== 'user' || at > latestIndex || (first && at !== latestIndex) ||
      messages.slice(at + 1).some(m => m.id === id || m.role === 'user' && !desktopContext(m)) ||
      userText(ctx, human) !== original) return

  const input = body.input
  if (!Array.isArray(input)) return
  const users = input.filter(item => item?.role === 'user')
  let index = 0, userItem, leadingSystem = true
  const validated = new Map()
  for (const m of messages) {
    if (m.role === 'system') {
      // Older route capabilities project in-history system text as a user
      // reminder. Recognize only the exact adapter rendering of this message.
      const text = m.content?.filter(p => p.type === 'text').map(p => p.text).join('\n\n').trim()
      if (!leadingSystem && text && inputText(users[index]) === `<system-reminder>\n${text.replaceAll('</system-reminder>', '<\\/system-reminder>')}\n</system-reminder>`) index++
      continue
    }
    leadingSystem = false
    if (m.role !== 'user') continue
    // Match the live text and Desktop context exactly. Older image/file
    // placeholders can change with route or offloading; only count their
    // serialized positions. Empty user messages do not appear on the wire.
    const verify = m === human || !!userItem
    if (!verify && !m.content?.some(p => p.type === 'image' || p.type === 'file' || p.type === 'text' && p.text.length)) continue
    const text = verify ? userText(ctx, m) : undefined
    const item = users[index++]
    if (!item || (item.id != null && item.id !== m.id) || (verify && (text === undefined || inputText(item) !== text))) return
    validated.set(m, item)
    if (m === human) userItem = item
  }
  if (!userItem || index !== users.length) return
  const tail = messages.slice(latestIndex + 1).filter(m => !registryChange(m))
  if (!tail.every(m => m.role === 'user' && desktopContext(m))) return
  const items = input.filter(item => !wireContext(item))
  const end = items.length - tail.length
  if (end <= 0 || !tail.every((m, i) => validated.get(m) === items[end + i])) return
  if (first) return items[end - 1] === userItem ? {userItem,human} : undefined
  const callId = state.latest?.id && state.latest.source?.kind === 'tool' && typeof state.latest.toolCallId === 'string' &&
    state.latest.toolCallId === state.latest.source.callId && state.latest.toolCallId.split('|')[0]
  const output = items[end - 1]
  if (!callId || output?.type !== 'function_call_output' || output.call_id !== callId || items.indexOf(userItem) >= end - 1) return
  return {userItem, human, callId, focus: {input: items.slice(0, end)}}
}

function automaticRoute(route, expected) {
  return expected && route.provider === expected.provider && route.model === expected.model &&
    (expected.baseURL === undefined || route.baseURL === expected.baseURL)
}

function hasMediaHistory(body) {
  const videoTool = tool => tool.name === step || tool.type === 'video_read'
  return body.tools?.some(videoTool) || body.input?.some(item =>
    item.name === step || item.type?.startsWith('video_') || item.tools?.some(videoTool) ||
    (Array.isArray(item.content) && item.content.some(part => ['input_video_reference', 'input_audio'].includes(part.type))))
}

const unreadVideoGuidance = '问题若依赖声画，未取得时请简短说明实际情况：未调用、仅取得元数据、读取失败或未返回所需内容。不要推测缺失内容或仅为补读而改用普通工具；若仍需核实，给出一个下一步，例如请用户重新附上 MP4 并指明片段。'

function fallbackGuidance(reason) {
  const [cause, next] = reason === 'decode' ? ['本次原生视频解码失败。', '重新提供可播放的 MP4'] :
    reason === 'capacity' ? ['本次原生视频请求超过线路容量。', '重新附上 MP4 并指定更短的片段'] :
      ['当前线路未接受本次原生视频请求。', '核对当前 Astra 线路']
  return `${cause}本轮已回到普通模式，不表示已经执行普通工具。请简述原因，依据已有资料回答；若仍需核实，可请用户${next}。` +
    '仅在用户明确要求使用普通工具且确有必要时，才有限使用现有工具。遵守用户限制，不自行安装依赖、不反复试探、不额外上传原件或衍生内容；普通工具结果不是原生声画。'
}

// LOOP options are frozen; request-headers permits header edits only. Retain
// neither object. Scope the HTTP shim to the adapter's iterator, not consumers.
export function transport(ctx, isLoop, ensure, current, forget, target = offlineRoute, preview) {
  const storage = new AsyncLocalStorage()
  // IDs only, scoped to the live Agent. Retiring a turn (even after a new
  // turn has opened) must not let an adapter retry dispatch that phase again.
  const videoAttempts = new WeakMap()
  const previous = globalThis.fetch
  let stopped = false
  function failure(state, error) {
    if (state.error) return state.error
    state.error = Error(preview?.audioError?.(error, state.sent) || 'Astra：请求中止，请核对授权、文件和线路。')
    if (preview && state.entry.grant) preview.failed(state.agent, state.entry, error)
    return state.error
  }
  ctx.on('llm/stream', (options, next) => {
    if (stopped || options.purpose || !options.sessionId || !isLoop(options)) return next()
    const agent = ctx.agents.get(options.sessionId)
    if (!agent || ctx.agents.currentInitiator() !== agent) return next()
    const audioEntry = preview?.audio(agent)
    const messages = options.messages ?? []
    const latestIndex = messages.findLastIndex(message => ['user', 'assistant', 'tool'].includes(message.role) &&
      (message.role !== 'user' || !desktopContext(message)))
    const latest = messages[latestIndex]
    let audioRoute
    if (audioEntry) {
      const expected = audioEntry.audio.route
      if (!selected(expected.baseURL === undefined ? {...options,baseURL:undefined} : options, expected) || current(agent) !== audioEntry) {
        preview.mismatch(agent, audioEntry)
        throw Error('Astra：实际线路已变，独立音频未发送。请重新确认。')
      }
      audioRoute = {...expected, baseURL:expected.baseURL ?? options.baseURL}
      // Claim this exact human confirmation before any await. A second
      // iterator for this session cannot acquire the same confirmation.
      if (audioEntry.audio.claimed) throw Error('Astra：本次独立音频确认已使用。')
      // Selecting audio hides our video proxy. DSH records its removal as
      // registry metadata after the user, not as a Responses input message.
      const tail = messages.slice(latestIndex + 1).filter(m => !(m.role === 'developer' && m.source?.kind === 'tool-registry' &&
        m.content?.length === 1 && m.content[0].type === 'tool-removal' && m.content[0].toolName === step))
      if (!tail.every(m => m.role === 'user' && desktopContext(m)) || (audioEntry.audio.messageId &&
          (latest?.role !== 'user' || latest.source?.kind !== 'user' || latest.id !== audioEntry.audio.messageId))) {
        const error = Error('Astra：目标消息已变，独立音频未发送。请重新确认。')
        preview.failed(agent, audioEntry, error)
        throw error
      }
      audioEntry.audio.context = tail.map(m => m.content.map(part => part.text).join(''))
      audioEntry.audio.claimed = true
    } else {
      const blocked = latest?.role === 'user' && latest.source?.kind === 'user' && preview?.consumed(agent, latest.id)
      if (blocked) throw Error(`Astra：${blocked}`)
      const attempts = videoAttempts.get(agent)
      if (latest?.id && attempts?.has(latest.id)) throw Error('Astra：本阶段视频请求已使用，不自动重试。')
      if (preview ? !preview.accept(options) : !selected(options, target)) {
        const entry = preview && current(agent)
        if (entry?.automatic) {
          preview.mismatch(agent, entry)
          throw Error('Astra：实际线路已变，视频未发送。')
        }
        preview?.forgetVideoHistory(agent)
        return next()
      }
    }
    const entry = audioEntry ?? ensure(agent)
    if (!entry) return next()
    const reminders = latest?.role === 'tool' ? messages.slice(latestIndex + 1) : []
    const state = { agent, entry, audio: entry.audio, audioRoute, latest, latestIndex, reminders, messages, session: options.sessionId, signal: options.signal,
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
          if (state.ordinary) {
            const chunk = result.value, phase = state.ordinary, diag = phase.diagnostic
            if (chunk?.type === 'usage') state.ordinaryUsage = chunk.usage
            else if (chunk?.type === 'tool-call-delta' || (chunk?.type === 'block-start' && chunk.blockType === 'tool-call')) diag.phase('parameters')
            else if (chunk?.type === 'text-delta' || (chunk?.type === 'block-start' && chunk.blockType === 'text')) diag.phase('answer')
            if (chunk?.type === 'block-end' && chunk.block?.type === 'tool-call' && chunk.block.name !== step) phase.tools.add(chunk.block.id)
            if (chunk?.type === 'finish') {
              if (['stop','tool-calls','max-tokens'].includes(chunk.reason?.kind)) {
                const usage = state.ordinaryUsage
                diag.complete({input_tokens:usage?.inputTokens, output_tokens:usage?.outputTokens}, 0)
              } else diag.fail(null, chunk.reason?.kind === 'aborted' ? 'cancelled' : 'invalid-stream', 'response')
            }
          }
          if ((entry.grant || entry.automatic) && !state.sent && !['error', 'aborted'].includes(result.value.reason?.kind)) {
            if (state.audio) throw Error('Astra：未发现已确认的 Responses HTTP SSE 请求，独立音频未发送。')
            preview?.mismatch(agent, entry)
            throw Error('Astra：媒体要求已确认的 Responses HTTP SSE 线路。')
          }
          if (state.audio && result.value?.type === 'finish') preview.finishAudio(agent, entry)
          if (state.chatRoute && !state.active && result.value?.type === 'finish' && ['stop','tool-calls','max-tokens'].includes(result.value.reason?.kind)) {
            preview.chat(agent, state.chatRoute)
          }
          yield result.value
        }
      } catch (error) {
        if (state.audio) throw failure(state, error)
        throw error
      } finally {
        state.closed = true
        try { await storage.run(state, () => iterator?.return?.()) }
        finally {
          if (state.ordinary?.diagnostic.stats.status === 'pending') state.ordinary.diagnostic.fail(state.signal?.reason, 'invalid-stream', 'response')
          if (state.audio) preview.finishAudio(agent, entry)
          if (entry.automatic && !state.sent && !state.duplicate) preview.failed(agent, entry, Error('Unverified video request'))
        }
      }
    })()
  }, { global: true })
  ctx.on('llm-pi-ai/request-headers', (route, _headers, next) => {
    const state = storage.getStore()
    if (state) {
      const endpoint = preview ? preview.endpoint(route) : target.baseURL
      state.ready = !!endpoint && !route.purpose && route.provider === state.provider && route.model === state.model &&
        route.sessionId === state.session && route.baseURL === endpoint && (!state.audio || automaticRoute(route, state.audioRoute)) &&
        (!state.entry.automatic || automaticRoute(route, state.entry.automatic.route))
      state.endpoint = endpoint
      if (!state.ready) {
        if (state.audio) {
          preview.mismatch(state.agent, state.entry)
          throw failure(state, Object.assign(Error(), {code:'audio-route'}))
        }
        preview?.mismatch(state.agent, state.entry)
        if (state.entry.grant || state.entry.automatic) throw Error('Astra：线路有变，请重新确认。')
      }
    }
    return next()
  }, { global: true })

  async function scoped(input, init) {
    const state = stopped ? undefined : storage.getStore()
    const request = input instanceof Request ? input : undefined
    if (!state?.ready || state.closed || String(request?.url ?? input) !== state.endpoint + '/responses' ||
        (init?.method ?? request?.method)?.toUpperCase() !== 'POST') {
      if (state?.audio) throw failure(state, Error('Audio URL or method changed'))
      if (state?.entry.automatic) throw failure(state, Error('Video URL or method changed'))
      if (state?.ready && !state.closed) preview?.forgetVideoHistory(state.agent)
      return previous(input, init)
    }
    const { agent, entry } = state
    const { chain } = entry
    try {
      if (state.error) throw state.error
      if (state.audio) {
        if (state.claimed) throw Error('Duplicate scoped request')
        state.claimed = true
      } else if (entry.automatic) {
        if (state.claimed || videoAttempts.get(agent)?.has(state.latest?.id)) {
          state.duplicate = true
          throw Error('Duplicate video phase')
        }
        state.claimed = true
      }
      const original = init?.body ?? await request.clone().text()
      const body = JSON.parse(original)
      if (body.model !== state.model) {
        if (state.audio || entry.automatic) throw Error('Media model changed')
        preview?.forgetVideoHistory(agent)
        return previous(input, init)
      }
      let guidance, anchor, firstVideo
      const route = {provider: state.provider, model: state.model, baseURL: state.endpoint}
      const human = ['user', 'tool'].includes(state.latest?.role) && state.messages.findLast(m => m.role === 'user' && !desktopContext(m))
      const ordinaryPhase = () => human?.source?.kind === 'user' && human.id ? preview?.ordinaryReport(agent, human.id, route) : undefined
      function startOrdinary(phase) {
        if (!phase) return
        state.ordinary = phase
        state.ordinaryUsage = undefined
        const diag = phase.diagnostic
        diag.stats.requests++
        diag.stats.status = 'pending'
        diag.phase('waiting')
      }
      if (preview) {
        state.signal?.throwIfAborted()
        if (current(agent) !== entry || stopped) throw Error('Session changed')
        if (state.audio?.direct && !anchoredInput(ctx, state, body, true, {id:state.audio.messageId, original:state.audio.original})) {
          throw Error('Unverified audio message')
        }
        if (entry.automatic) {
          firstVideo = !entry.grant && state.latest?.role === 'user'
          if (firstVideo || state.latest?.role === 'tool') anchor = anchoredInput(ctx, state, body, firstVideo)
          if (!anchor) {
            // Never upgrade an unverified candidate. A changed/replayed user
            // message may still proceed as ordinary chat, but has no grant.
            if (entry.grant) throw Error('Unverified video message')
            preview.mismatch(agent, entry)
          }
        }
        if (!state.audio && (!entry.automatic || anchor)) {
          guidance = preview.observe(agent, entry, route, body, state.latest, human)
          state.chatRoute = route
        }
      }
      const grant = entry.grant
      // Leave clean chat untouched. Schema removal alone never attaches a
      // plugin cancellation signal to an otherwise unrelated HTTP request.
      const redacted = !grant && redactHandles(ctx, agent.session, body, undefined, !!guidance?.blockedVideo, !!guidance?.historical)
      const phase = !grant && ordinaryPhase()
      const cleanOrdinary = !grant && !entry.automatic && !guidance && !hasMediaHistory(body) && !entry.history.hasRetired(body) && !redacted
      if (cleanOrdinary && !phase?.guidance) {
        startOrdinary(phase)
        return previous(input, init)
      }
      const staleTail = !cleanOrdinary && entry.history.filter(body, chain)
      const headers = new Headers(init?.headers ?? request?.headers)
      headers.delete('content-length')
      if (!grant) {
        if (!cleanOrdinary) chain.withoutMedia(body, false)
        if (guidance?.blockedVideo) for (const item of body.input) {
          if (item.role !== 'user') continue
          if (typeof item.content === 'string') item.content = redactVideoChips(item.content)
          else for (const part of item.content ?? []) if (part.type === 'input_text') part.text = redactVideoChips(part.text)
        }
        if (guidance || phase?.guidance) {
          body.instructions = [body.instructions, guidance?.text, guidance?.historical, phase?.guidance].filter(Boolean).join('\n')
        }
        if (guidance?.historical) body.store = false
        state.sent = true
        startOrdinary(phase)
        return previous(input, { ...init, headers, body: JSON.stringify(body), ...(guidance?.historical && {redirect:'error'}) })
      }
      if (!state.audio && !entry.automatic) {
        if (state.claimed) throw Error('Duplicate dispatch')
        state.claimed = true
      }
      const signal = AbortSignal.any([state.signal, entry.cancel.signal, init?.signal ?? request?.signal].filter(Boolean))
      const checkAudioRoute = () => {
        if (state.audio && (state.endpoint !== route.baseURL || !selected(agent.model.current(), route))) {
          preview.mismatch(agent, entry)
          throw Object.assign(Error(), {code:'audio-route'})
        }
      }
      const check = async () => {
        signal.throwIfAborted()
        if (!await grant.valid()) {
          if (current(agent) === entry) forget(agent)
          throw Object.assign(Error('File identity changed'), state.audio && {code:'audio-invalid'})
        }
        signal.throwIfAborted()
        checkAudioRoute()
        if (stopped || state.closed || !state.ready || ctx.agents.get(state.session) !== agent || current(agent) !== entry) {
          throw Error('Session changed')
        }
      }
      if (state.audio && staleTail) throw Error('Stale media receipt')
      // A clock update may follow the tool receipt. Only shorten the lookup
      // view after a verified tool tail; preserve every reminder on the wire.
      const tail = state.reminders
      const end = body.input.length - tail.length
      const focus = tail.length && end > 0 && body.input[end - 1].type === 'function_call_output' && tail.every((m,i) =>
        m.role === 'user' && desktopContext(m) && inputText(body.input[end + i]) === m.content.map(p => p.text).join(''))
        ? {input:body.input.slice(0, end)} : body
      const kept = entry.automatic && !firstVideo ? new Set(body.input) : undefined
      const active = !!state.audio || (!staleTail && (entry.automatic ? firstVideo || freshVideoCall(chain,
        {input:anchor.focus.input.filter(item => kept.has(item))}, anchor.callId) : !chain.exclusive || focusRequested(focus)))
      if (active && entry.automatic) {
        let attempts = videoAttempts.get(agent)
        if (!attempts) {
          attempts = new Set()
          videoAttempts.set(agent, attempts)
        }
        attempts.add(state.latest.id)
      }
      state.active = active
      await check()
      // Reconstruct from the adapter request, never from a partially prepared
      // media payload. One ordinary pass; do not retry an uncertain network send.
      async function ordinary(reason) {
        await check()
        const plain = JSON.parse(original)
        const cleanChain = preview.fallback(agent, entry, reason)
        if (!cleanChain) {
          state.error = Error(`Astra：只测原生，${reason === 'decode' ? '本地解码失败' : '线路未接受请求'}，未回退。请查看 /astra status。`)
          throw state.error
        }
        state.active = false
        state.sent = true
        entry.history.filter(plain, cleanChain)
        cleanChain.withoutMedia(plain)
        redactHandles(ctx, agent.session, plain)
        const guidance = fallbackGuidance(reason)
        plain.instructions = [plain.instructions, guidance].filter(Boolean).join('\n')
        const ordinarySignal = AbortSignal.any([state.signal, init?.signal ?? request?.signal].filter(Boolean))
        ordinarySignal.throwIfAborted()
        const phase = ordinaryPhase()
        // The existing ordinary phase is scoped to this human turn and route.
        if (phase) phase.guidance = guidance
        startOrdinary(phase)
        return previous(input, {...init, headers, body: JSON.stringify(plain), signal:ordinarySignal, redirect: 'error'})
      }
      if (state.audio) {
        const {confirmation, question, context, direct, original: humanText} = state.audio
        if (direct) {
          const at = body.input.length - context.length - 1
          if (body.stream !== true || body.store === true || body.previous_response_id || body.conversation ||
              !/^[\w.-]{1,80}$/.test(state.provider) || at < 0 || inputText(body.input[at]) !== humanText ||
              !context.every((text,i)=>inputText(body.input[at+1+i]) === text)) throw Error('Unverified audio message')
          const approved = await preview.confirmOriginal(agent, entry, route, signal)
          await check()
          await chain.prepare(body, approved.refs, signal, {approvedText:humanText,question,context})
        } else await chain.prepare(body, grant.refs, signal, {confirmation, question, context})
        preview.audioRoute(agent, entry, route)
      } else if (active) {
        // Manual grants have no inline path marker. Keep the video reference
        // off Desktop reminders even when a clock follows the tool receipt.
        const context = new Set(state.messages.filter(m => m.role === 'user' && desktopContext(m))
          .map(m => m.content.map(part => part.text).join('')))
        const excluded = new Set(body.input.filter(item => context.has(inputText(item))))
        await chain.prepare(body, grant.refs, signal, entry.automatic ? {userItem: anchor.userItem} : {excluded})
        if (entry.automatic && !firstVideo && body.input.some(item => /^video_(read|metadata)_call_output$/.test(item.type) &&
            !chain.diagnostics.sent.has(item.call_id) && typeof item.output === 'string') &&
            !body.input.some(item => /^video_(read|metadata)_call_output$/.test(item.type) &&
            !chain.diagnostics.sent.has(item.call_id) && typeof item.output !== 'string')) {
          return await ordinary('decode')
        }
      } else chain.withoutMedia(body, !entry.automatic)
      const automatic = active && entry.automatic
      if (automatic && !markAutomaticVideo(body, anchor.userItem, anchor.human, grant.refs, automatic.original)) {
        throw Error('Unverified automatic video source text')
      }
      redactHandles(ctx, agent.session, body, state.audio && body.input.at(-1 - state.audio.context.length), !!automatic)
      if (automatic) {
        redactAutomaticVideoPaths(state.messages, body, anchor.userItem)
        if (!chain.nativeOnly) body.instructions = [body.instructions, unreadVideoGuidance].filter(Boolean).join('\n')
      }
      const payload = JSON.stringify(body)
      await check()
      signal.throwIfAborted()
      checkAudioRoute()
      state.sent = true
      if (!active) return previous(input, { ...init, headers, body: payload })
      if (preview) chain.dispatch(body)
      const response = await previous(input, { ...init, headers, body: payload, signal, redirect: 'error' })
      const rejection = !response.ok && await httpRejection(response, !!state.audio, signal)
      signal.throwIfAborted()
      if (entry.automatic && [400, 413, 415, 422, 501].includes(response.status)) {
        void response.body?.cancel().catch(() => {})
        return await ordinary(rejection || (response.status === 413 ? 'capacity' : 'request-rejected'))
      }
      if (rejection) {
        chain.diagnostics.fail(null, rejection, 'request')
        return Response.json({error:{message:`Media HTTP ${response.status}: ${rejection}`}}, {status:response.status})
      }
      return chain.stream(response, signal)
    } catch (error) {
      if (state.audio) throw failure(state, error)
      if (preview && (entry.grant || entry.automatic) && !state.duplicate) preview.failed(agent, entry, error)
      if (state.signal?.aborted) throw error
      state.error ??= Error('Astra：请求中止，请核对授权、文件和线路。')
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
