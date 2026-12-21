import { isDeepStrictEqual } from 'node:util'
import { hash, MiB } from '../media/index.js'
import { diagnose, explicitRejection } from './diagnostics.js'
import { resume, step } from './policy.js'

const video = item => ['video_metadata_call', 'video_read_call'].includes(item?.type)
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const id = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,256}$/.test(value)
export function assertVideoCallId(value) {
  // The local decoder accepts at most 64 characters for a native call ID.
  if (!id(value) || value.length > 64) throw Error('Invalid video call ID')
}
const type = value => typeof value === 'string' && /^[a-zA-Z0-9_.-]{1,128}$/.test(value)
const nativeType = value => typeof value === 'string' && /^(?:input_)?video_/.test(value)
const eventLimit = 8 * MiB, deferredLimit = 32 * MiB, itemLimit = 1024
const snapshots = new Set(['response.created', 'response.queued', 'response.in_progress'])
const failures = new Set(['response.incomplete', 'response.failed', 'response.cancelled', 'response.canceled', 'response.error', 'error'])
function clean(item) {
  assertVideoCallId(item.call_id)
  if (!id(item.video_id) || (item.id != null && !id(item.id)) || item.file_id != null ||
      (item.execution ?? 'client') !== 'client' || (item.status ?? 'completed') !== 'completed') {
    throw Error('Invalid video call')
  }
  const call = { type: item.type, execution: 'client', call_id: item.call_id, video_id: item.video_id }
  if (id(item.id)) call.id = item.id
  if (item.type === 'video_metadata_call') return call
  call.status = 'completed'
  for (const key of ['start_seconds', 'end_seconds', 'compression']) {
    if (item[key] === undefined && key === 'compression') continue
    if (!Number.isFinite(item[key])) throw Error('Invalid numeric read parameter')
    call[key] = item[key]
  }
  if (!Array.isArray(item.modalities) || !item.modalities.length || item.modalities.length > 2 ||
      new Set(item.modalities).size !== item.modalities.length ||
      !item.modalities.every(x => ['audio', 'frames'].includes(x))) throw Error('Invalid modalities')
  call.modalities = item.modalities
  if (item.frames != null) {
    if (!object(item.frames)) throw Error('Invalid frame options')
    call.frames = {}
    if (item.frames.fps != null) {
      if (!Number.isFinite(item.frames.fps)) throw Error('Invalid frame rate')
      call.frames.fps = item.frames.fps
    }
    for (const key of ['size', 'crop']) if (item.frames[key] != null) {
      if (!object(item.frames[key])) throw Error('Invalid frame rectangle')
      call.frames[key] = {}
      for (const field of ['x', 'y', 'width', 'height']) if (Object.hasOwn(item.frames[key], field)) {
        const value = item.frames[key][field]
        if (value == null) continue
        if (!Number.isFinite(value)) throw Error('Invalid frame rectangle')
        call.frames[key][field] = value
      }
    }
  }
  return call
}
function proxy(value, tag) {
  return {type: 'function_call', name: step, id: 'fc_' + tag, call_id: 'call_' + tag,
    arguments: JSON.stringify({receipt: value}), status: 'completed'}
}

export function projectStream(chain, response, signal) {
  if (!response.ok) {
    chain.diagnostics.fail(null, diagnose(response.status), 'request')
    void response.body?.cancel().catch(() => {})
    if (response.status === 304) return new Response(null, {status: 304})
    return Response.json({error: {message: `Media HTTP ${response.status}: ${diagnose(response.status)}`}}, {status: response.status})
  }
  if (!response.body || !/^text\/event-stream$/i.test(response.headers.get('content-type')?.split(';')[0].trim())) {
    chain.diagnostics.fail(null, 'invalid-stream', 'response')
    void response.body?.cancel().catch(() => {})
    throw Error('Expected Responses SSE')
  }
  const reader = response.body.getReader(), decoder = new TextDecoder('utf-8', {fatal: true}), encoder = new TextEncoder()
  const indices = new Map(), delayed = []
  const separator = /(?:\r\n|\r(?!\n)|\n){2}/g
  let tail = '', search = 0, chunk, offset = 0, eof = false, terminal, sentinel = false, responseId, seq = 0
  let next = 0, held = false, delayedSize = 0, anchor = -1, closed = false, controller

  function wire(e) {
    const data = JSON.stringify({...e, sequence_number: seq++}, (key, value) => {
      if (key === 'encrypted_content') return undefined
      if ((nativeType(value?.type) && value.type !== 'video_read') ||
          (['audio_url', 'image_url'].includes(key) && typeof value === 'string' && /^data:/i.test(value))) {
        throw Error('Unexpected native media')
      }
      return value
    })
    return `event: ${e.type}\ndata: ${data}\n\n`
  }
  function callEvents(output_index, item) {
    const fields = { output_index, item_id: item.id }
    return [
      {type: 'response.output_item.added', output_index, item: {...item, status: 'in_progress', arguments: ''}},
      {type: 'response.function_call_arguments.delta', ...fields, delta: item.arguments},
      {type: 'response.function_call_arguments.done', ...fields, arguments: item.arguments},
      {type: 'response.output_item.done', output_index, item},
    ]
  }
  function verifyItem(item, final) {
    if (!object(item) || !type(item.type) || (item.id != null && !id(item.id))) throw Error('Invalid output item')
    if (item.type === 'reasoning' && item.encrypted_content != null &&
        (!id(item.id) || typeof item.encrypted_content !== 'string')) throw Error('Invalid sealed reasoning')
    if (final && ['message', 'function_call', 'reasoning'].includes(item.type) &&
        item.status != null && item.status !== 'completed') throw Error('Unfinished output item')
    if (item.type === 'message' && item.content != null && (!Array.isArray(item.content) ||
        !item.content.every(p => object(p) && type(p.type) && (p.type !== 'output_text' || typeof p.text === 'string')))) {
      throw Error('Invalid message content')
    }
    if (chain.audioFormat) {
      if (nativeType(item.type) || (item.type === 'function_call' && item.name === step)) throw Error('Unexpected media tool')
    } else if (!video(item) && (nativeType(item.type) || (item.type === 'function_call' && (chain.exclusive || item.name === step)))) {
      throw Error('Unexpected non-client tool')
    }
    if (video(item)) {
      if (item.call_id != null) assertVideoCallId(item.call_id)
      if ((item.video_id != null && !id(item.video_id)) || item.file_id != null ||
          (item.execution ?? 'client') !== 'client') throw Error('Invalid video item identity')
    }
    if (item.type === 'function_call' && (!id(item.call_id) || /^call_(?:nv|exit)_/.test(item.call_id) ||
        /^fc_(?:nv|exit)_/.test(item.id ?? '') || typeof item.name !== 'string' || !item.name ||
        typeof item.arguments !== 'string')) throw Error('Invalid ordinary function call')
  }
  function match(record, key, value) {
    if (value == null) return
    if (record[key] != null && record[key] !== value) throw Error('Contradictory Responses item')
    record[key] = value
  }
  function parse(raw) {
    const fields = []
    let event
    for (const line of raw.split(/\r\n|\r|\n/)) {
      if (line.startsWith('event:')) {
        const name = line.slice(6).replace(/^ /, '')
        if (event != null && event !== name) throw Error('Contradictory SSE event name')
        event = name
      } else if (line.startsWith('data:')) fields.push(line.slice(5).replace(/^ /, ''))
    }
    const data = fields.join('\n')
    if (!data) {
      if (failures.has(event) || event === 'response.completed') throw Error('Empty Responses terminal')
      return
    }
    if (data === '[DONE]') {
      if (!terminal || sentinel || (event && event !== 'done' && event !== 'message')) throw Error('Invalid SSE end marker')
      sentinel = true
      return
    }
    if (terminal) throw Error('Event after terminal')
    let e
    try { e = JSON.parse(data) } catch { throw Error('Malformed Responses SSE') }
    if (!object(e) || !type(e.type) || (event && event !== 'message' && event !== e.type)) throw Error('Invalid Responses event')
    if (/^response\.(?:video_|function_call_arguments\.)/.test(e.type) || video(e.item)) {
      chain.diagnostics.phase('parameters')
    } else if (e.type.startsWith('response.output_text.') || e.item?.type === 'message') {
      chain.diagnostics.phase('answer')
    } else if (chain.diagnostics.stats.activeStage === 'waiting' && !snapshots.has(e.type)) {
      chain.diagnostics.phase('response')
    }
    if (failures.has(e.type)) {
      const failure = e.response?.error ?? e.error ?? e
      const reason = explicitRejection(failure, !!chain.audioFormat)
      if (reason) chain.diagnostics.fail(null, reason, 'response')
      throw Error('Unsuccessful terminal')
    }
    const completed = e.type === 'response.completed'
    if (completed || snapshots.has(e.type)) {
      const r = e.response
      if (!object(r) || !id(r.id) || (responseId != null && responseId !== r.id)) throw Error('Invalid response identity')
      responseId = r.id
      if (completed) {
        if (r.status !== 'completed' || r.error != null || r.incomplete_details != null ||
            !Array.isArray(r.output) || r.output.length > itemLimit) throw Error('Invalid terminal')
        // Reject invalid native IDs on receipt; do not read on to EOF first.
        for (const item of r.output) if (video(item)) assertVideoCallId(item.call_id)
        terminal = e
        return
      }
      if ((r.status != null && r.status !== e.type.slice(9) &&
          !(e.type === 'response.created' && ['queued', 'in_progress'].includes(r.status))) ||
          r.error != null || r.incomplete_details != null ||
          (r.output != null && (!Array.isArray(r.output) || r.output.length))) throw Error('Invalid response snapshot')
    } else if (e.response != null) {
      throw Error('Unexpected response snapshot')
    }
    const added = e.type === 'response.output_item.added', done = e.type === 'response.output_item.done'
    const nativeEvent = e.type.startsWith('response.video_'), native = video(e.item) || nativeEvent
    const functionArgs = e.type.startsWith('response.function_call_arguments.')
    const messagePart = /^response\.(?:output_text|content_part|refusal)\./.test(e.type)
    const reasoningPart = /^response\.reasoning_(?:summary|text)(?:[._]|$)/.test(e.type)
    if (chain.audioFormat && native) throw Error('Unexpected video in audio response')
    if (functionArgs && chain.exclusive && !chain.audioFormat) throw Error('Unexpected ordinary function arguments')
    const index = e.output_index
    if (added || done || e.item != null) verifyItem(e.item, done)
    if (native && e.call_id != null) assertVideoCallId(e.call_id)
    if (index != null || added || done || functionArgs || messagePart || reasoningPart) {
      if (!Number.isSafeInteger(index) || index < 0 || index >= itemLimit) throw Error('Invalid output index')
      const record = indices.get(index) ?? {}
      if (record.done || (record.added && added)) throw Error('Duplicate or late output item')
      if (e.item_id != null && !id(e.item_id)) throw Error('Invalid stream item ID')
      match(record, 'id', e.item_id)
      match(record, 'id', e.item?.id)
      match(record, 'type', e.item?.type)
      match(record, 'type', functionArgs ? 'function_call' : messagePart ? 'message' : reasoningPart ? 'reasoning' : undefined)
      match(record, 'native', native)
      if (video(e.item) || e.item?.type === 'function_call') match(record, 'callId', e.item.call_id)
      if (native) match(record, 'callId', e.call_id)
      if (chain.audioFormat && record.type === 'function_call') {
        // Suppress executable deltas until EOF. Rebuild from the validated
        // terminal, including for routes that only return the final item.
        match(record, 'name', e.item?.name)
        if (done || e.type === 'response.function_call_arguments.done') match(record, 'args', e.item?.arguments ?? e.arguments)
        if (e.type === 'response.function_call_arguments.delta') {
          if (typeof e.delta !== 'string' || (delayedSize += e.delta.length) > deferredLimit) throw Error('Invalid arguments')
          record.delta = (record.delta ?? '') + e.delta
        }
        record.added ||= added
        record.done = done
        indices.set(index, record)
        held = true
        return
      }
      if (video(e.item)) match(record, 'videoId', e.item.video_id)
      if (added) record.added = true
      if (done) record.done = native ? clean(e.item) : true
      if (done && e.item.type === 'reasoning' && e.item.encrypted_content) record.sealed = hash(e.item.encrypted_content)
      indices.set(index, record)
      anchor = index
      // Preserve the ordinary streaming prefix. Gaps may be terminal-only video calls.
      if (native || index !== next) held = true
      else if (!held && done) next++
    }
    if (native) {
      if (!nativeEvent && !added && !done) throw Error('Unexpected native item event')
      return
    }
    if (!held) return encoder.encode(wire(e))
    delayedSize += raw.length
    if (delayed.length >= 8192 || delayedSize > deferredLimit) throw Error('Too much deferred SSE output')
    delayed.push({index: anchor, events: [e]})
  }
  function complete(ctrl) {
    if (!terminal) throw Error('Missing terminal event')
    const response = terminal.response
    for (const index of indices.keys()) if (index >= response.output.length) throw Error('Missing terminal output item')
    const callIds = new Set(), itemIds = new Set(), pending = [], reasoning = []
    let before = []
    response.output = response.output.map((item, index) => {
      verifyItem(item, true)
      const record = indices.get(index)
      if (record && (record.native !== video(item) || (record.type != null && record.type !== item.type) ||
          (record.id != null && record.id !== item.id) || (record.callId != null && record.callId !== item.call_id) ||
          (record.videoId != null && record.videoId !== item.video_id))) throw Error('Contradictory terminal item')
      if (item.id != null) {
        if (itemIds.has(item.id)) throw Error('Duplicate output item ID')
        itemIds.add(item.id)
      }
      if (video(item) || item.type === 'function_call') {
        if (callIds.has(item.call_id)) throw Error('Duplicate terminal call ID')
        callIds.add(item.call_id)
        if (chain.audioFormat) {
          if (!id(item.id) || chain.controlIds.has(item.call_id) || (record?.name && record.name !== item.name) ||
              (record?.args != null && record.args !== item.arguments) ||
              (record?.delta != null && record.delta !== item.arguments)) throw Error('Conflicting function call')
          delayed.push({index, events:callEvents(index, item)})
        }
      }
      if (!video(item)) {
        if (item.type === 'reasoning') {
          if (record?.sealed && item.encrypted_content && record.sealed !== hash(item.encrypted_content)) {
            throw Error('Contradictory sealed reasoning')
          }
          before.push(item)
          reasoning.push(item)
        } else before = []
        return item
      }
      const call = clean(item)
      if (chain.diagnostics.sent.has(call.call_id)) throw Error('Repeated native call ID')
      if (record?.done && !isDeepStrictEqual(record.done, call)) throw Error('Mismatched terminal call')
      const value = JSON.stringify(call), receipt = proxy(value, 'nv_' + hash(value).slice(0, 24))
      pending.push({index, call, value, proxy: receipt, before})
      delayed.push({index, events: callEvents(index, receipt)})
      before = []
      return receipt
    })
    if (chain.exclusive && !chain.nativeOnly && !chain.audioFormat && !pending.length && response.output.some(x => x.type === 'message' &&
        x.content?.some(p => p.type === 'output_text' && p.text.trim().endsWith(resume)))) {
      const exit = proxy('resume', 'exit_' + hash(response.id).slice(0, 20))
      delayed.push({index: response.output.length, events: callEvents(response.output.length, exit)})
      response.output.push(exit)
    }
    // Pre-serialize everything that could fail before publishing any executable receipt.
    const parts = delayed.sort((a, b) => a.index - b.index).flatMap(({events}) => events.map(wire))
    parts.push(wire(terminal), 'data: [DONE]\n\n')
    const final = encoder.encode(parts.join(''))
    signal?.throwIfAborted()
    ctrl.enqueue(final)
    for (const r of reasoning) if (id(r.id)) {
      chain.reasonIds?.add(r.id)
      if (r.encrypted_content) chain.reasoning.set(r.id, r)
    }
    for (const entry of pending) chain.issued.set(entry.value, entry)
    ctrl.close()
    chain.diagnostics.complete(response.usage, pending.length)
    stop(false)
    try { chain.trace({event: 'terminal', calls: pending.length}) } catch { /* Telemetry cannot undo a delivered terminal. */ }
  }
  function stop(cancel) {
    if (closed) return
    closed = true
    signal?.removeEventListener('abort', abort)
    if (cancel) void reader.cancel().catch(() => {})
    reader.releaseLock()
    indices.clear()
    delayed.length = 0
    tail = ''
    terminal = chunk = undefined
  }
  function abort() {
    chain.diagnostics.fail(signal.reason, 'cancelled')
    controller.error(signal.reason)
    stop(true)
  }
  function decode(bytes) {
    try { return decoder.decode(bytes, {stream: !eof}) } catch { throw Error('Invalid SSE text encoding') }
  }
  const stream = new ReadableStream({
    start(ctrl) {
      controller = ctrl
      if (signal?.aborted) abort()
      else signal?.addEventListener('abort', abort, {once: true})
    },
    async pull(ctrl) {
      try {
        while (!closed) {
          separator.lastIndex = search
          const boundary = separator.exec(tail)
          if (boundary && (eof || boundary.index + boundary[0].length < tail.length || !tail.endsWith('\r'))) {
            if (boundary.index > eventLimit) throw Error('SSE event too large')
            const raw = tail.slice(0, boundary.index)
            tail = tail.slice(boundary.index + boundary[0].length)
            search = 0
            const bytes = parse(raw)
            if (bytes) { ctrl.enqueue(bytes); return }
          } else {
            if (tail.length > eventLimit + 3) throw Error('SSE event too large')
            if (eof) {
              if (tail.trim()) throw Error('Unterminated SSE event')
              complete(ctrl)
              return
            }
            search = Math.max(0, tail.length - 4)
            if (!chunk || offset === chunk.length) {
              let read
              try { read = await reader.read() } catch { throw Error('Upstream SSE interrupted') }
              if (closed) return
              eof = read.done
              chunk = read.value
              offset = 0
              if (eof) { tail += decode(); continue }
              if (!(chunk instanceof Uint8Array)) throw Error('Invalid SSE body chunk')
            }
            const end = Math.min(chunk.length, offset + 64 * 1024)
            tail += decode(chunk.subarray(offset, end))
            offset = end
          }
        }
      } catch (error) {
        if (!closed) {
          chain.diagnostics.fail(error, 'invalid-stream', 'response')
          ctrl.error(error)
          stop(true)
        }
      }
    },
    cancel() {
      chain.diagnostics.fail(null, 'cancelled')
      stop(true)
    }
  }, {highWaterMark: 0})
  return new Response(stream, {headers: {'content-type': 'text/event-stream'}})
}
