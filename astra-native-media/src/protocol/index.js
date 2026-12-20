import { constants } from 'node:buffer'
import { decode, hash, MiB, unavailable } from '../media/index.js'
import { configure, offerText, step } from './policy.js'
import { assertVideoCallId, projectStream } from './stream.js'
import { Diagnostics } from './diagnostics.js'
import { prepareAudio } from './audio.js'

export { step }
export const schema = {type: 'object', properties: {receipt: {type: 'string'}}, required: ['receipt'], additionalProperties: false}
export const ack = value => 'nv-ok:' + hash(value)
const local = x => x.type === 'function_call' && x.name === step
const output = x => x.type === 'function_call_output'
function valueOf(x) {
  try { return JSON.parse(x.arguments).receipt } catch { return null }
}
function replyText(item) {
  const out = item.output
  const text = Array.isArray(out) && out.length === 1 ? out[0].text : out
  return typeof text === 'string' ? text.trim() : undefined
}
const matched = (item, value) => replyText(item) === ack(value)
const decision = x => x.role === 'user' || x.role === 'assistant' || x.type === 'function_call'
// No audio content block exists on the supported DSH adapter. In a managed
// request, only this turn's decoder may introduce a native audio input.
const textOrImage = p => p.type !== 'input_video_reference' && p.type !== 'input_audio'
export function focusRequested(body) {
  const items = body.input
  const index = items.findLastIndex(decision)
  if (index < 0 || !local(items[index])) return false
  const call = items[index], value = valueOf(call)
  if (value === 'resume') return false
  if (typeof value !== 'string' || !call.call_id) throw Error('Malformed phase receipt')
  const replies = items.filter(x => output(x) && x.call_id === call.call_id)
  if (replies.length !== 1 || items.indexOf(replies[0]) <= index || !matched(replies[0], value)) {
    throw Error('Unconfirmed or duplicate phase receipt')
  }
  return true
}
function strip(body) {
  let registered = false
  const keep = t => {
    if (t.name !== step) return true
    registered = true
    return false
  }
  if (body.tools) body.tools = body.tools.filter(keep)
  for (const x of body.input) if (Array.isArray(x.tools)) x.tools = x.tools.filter(keep)
  body.input = body.input.filter(x => x.type !== 'additional_tools' || x.tools?.length)
  return registered
}
function reference(input, refs) {
  const users = input.filter(x => x.role === 'user')
  if (!users.length || !refs.size) throw Error('Missing authorized reference')
  for (const [video_id, ref] of refs) {
    const user = users.findLast(x => ref.marker && (typeof x.content === 'string' ? x.content.includes(ref.marker) :
      x.content?.some(p => p.type === 'input_text' && p.text.includes(ref.marker)))) ?? users.at(-1)
    if (typeof user.content === 'string') user.content = [{type: 'input_text', text: user.content}]
    user.content.push({type: 'input_video_reference', execution: 'client', video_id})
  }
}

// Per-session tombstones contain identifiers only, never media, paths or sealed
// reasoning. They can suppress stale history but cannot authorize any request.
export class History {
  controls = new Set()
  native = new Set()
  reasons = new Set()
  receipts = new Set()

  boundary(messages) {
    // Covers interrupted or denied calls that never made a round trip through
    // fetch. pi-ai's Responses tool ID may also carry an item ID after '|'.
    for (const message of messages) {
      if (message.role !== 'assistant') continue
      for (const block of message.content) {
        if (block.type === 'tool-call' && block.name === step && block.id) this.controls.add(block.id.split('|')[0])
      }
    }
  }

  retire(chain) {
    for (const id of chain.controlIds) this.controls.add(id)
    for (const id of chain.reasonIds) this.reasons.add(id)
    for (const id of chain.reasoning.keys()) this.reasons.add(id)
    for (const {proxy, call, value} of chain.issued.values()) {
      this.controls.add(proxy.call_id)
      this.native.add(call.call_id)
      this.receipts.add(ack(value))
    }
  }

  retired(x) {
    if (x.type === 'reasoning') return this.reasons.has(x.id)
    if (x.type?.startsWith('video_')) return this.native.has(x.call_id)
    return (local(x) || output(x)) && this.controls.has(x.call_id)
  }

  hasRetired(body) { return body.input?.some(x => this.retired(x) || (output(x) && this.receipts.has(replyText(x)))) }

  filter(body, chain) {
    const tail = body.input.findLast(decision)
    const stale = new Set(), ordinary = new Set(), controls = new Set()
    const issuedIds = new Set(Array.from(chain.issued.values(), entry => entry.proxy.call_id))
    for (const x of body.input) {
      if (x.type === 'function_call' && !local(x)) ordinary.add(x.call_id)
      if (!local(x) || !x.call_id) continue
      controls.add(x.call_id)
      chain.controlIds.add(x.call_id)
      const value = valueOf(x)
      if (this.controls.has(x.call_id) || (typeof value === 'string' && this.receipts.has(ack(value)))) {
        if (issuedIds.has(x.call_id) || chain.issued.has(value)) throw Error('Conflicting receipt generations')
        stale.add(x.call_id)
      }
    }
    for (const id of stale) if (ordinary.has(id)) throw Error('Ambiguous host call')
    body.input = body.input.filter(x => {
      if (output(x) && ordinary.has(x.call_id)) return true
      // A stale acknowledgement with a changed ID is inert only if unpaired.
      // Never hide a mismatched or duplicate result for a current call.
      if (output(x) && !controls.has(x.call_id) && !issuedIds.has(x.call_id) && this.receipts.has(replyText(x))) return false
      if (this.retired(x) || ((local(x) || output(x)) && stale.has(x.call_id))) return false
      // Only reference() can attach an authorized reference, never history.
      if (Array.isArray(x.content)) x.content = x.content.filter(textOrImage)
      return true
    })
    // Do not let removal of a replay at the tail expose an earlier valid open.
    return !!tail && !body.input.includes(tail)
  }
}

export class Chain {
  diagnostics = new Diagnostics()
  get interrupted() { return ['failed', 'stopped'].includes(this.diagnostics.stats.status) }
  report() { return this.diagnostics.report() }
  dispatch(body) {
    if (!this.audioFormat) return this.diagnostics.dispatch(body)
    if (this.audioPrepared?.deref() !== body) throw Error('Audio request not prepared')
    this.audioPrepared = undefined
    this.diagnostics.dispatchAudio()
  }
  fail(error) { this.diagnostics.fail(error) }
  resume() { this.diagnostics.resume() }

  constructor({run, exclusive = true, trace = () => {}, audioFormat} = {}) {
    this.audioFormat = audioFormat
    if (audioFormat) this.diagnostics.stats.audioOnly = true
    this.run = run
    this.exclusive = audioFormat ? false : exclusive
    this.trace = trace
    this.cache = new Map()
    this.issued = new Map()
    this.reasoning = new Map()
    this.controlIds = new Set()
    this.reasonIds = new Set()
  }

  withoutMedia(body, offer = false) {
    this.cache.clear()
    strip(body)
    if (body.tools) body.tools = body.tools.filter(t => t.type !== 'video_read')
    const hidden = new Set(body.input.filter(x => local(x) && !['open', 'resume'].includes(valueOf(x))).map(x => x.call_id))
    body.input = body.input.filter(x => !hidden.has(x.call_id) && !x.type?.startsWith('video_'))
    for (const x of body.input) {
      if (Array.isArray(x.content)) x.content = x.content.filter(textOrImage)
      if (Array.isArray(x.tools)) x.tools = x.tools.filter(t => t.type !== 'video_read')
    }
    if (offer && !this.audioFormat) {
      body.tools = [...(body.tools ?? []), {type: 'function', name: step, description: offerText,
        parameters: {...schema, properties: {receipt: {type: 'string', enum: ['open']}}}}]
      body.instructions = [body.instructions, offerText].filter(Boolean).join('\n')
    }
    return body
  }

  async prepare(body, refs, signal, approval) {
    signal?.throwIfAborted()
    if (this.audioFormat) {
      if (this.audioClaimed || this.interrupted) throw Error('Audio confirmation already consumed')
      this.audioClaimed = true
      try {
        strip(body)
        await prepareAudio(this, body, refs, signal, approval)
        this.audioPrepared = new WeakRef(body)
        return body
      } catch (error) {
        this.diagnostics.fail(error, error?.code === 'audio-limit' ? 'audio-limit' : 'audio-invalid')
        throw error
      }
    }
    if (!Array.isArray(body.input) || !strip(body)) throw Error('Missing receipt tool')
    configure(body, this.exclusive)
    reference(body.input, refs)
    const pending = new Map(), seen = new Set(), replay = [], jobs = []
    const outputs = new Set(), hostIds = new Set()
    for (const x of body.input) {
      if (x.type === 'function_call') {
        if (hostIds.has(x.call_id)) throw Error('Duplicate host call')
        hostIds.add(x.call_id)
      }
      if (output(x)) {
        if (outputs.has(x.call_id)) throw Error('Duplicate host output')
        outputs.add(x.call_id)
      }
      if (local(x) && !['open', 'resume'].includes(valueOf(x))) {
        const value = valueOf(x)
        if (typeof value === 'string' && value.startsWith('nv-ok:')) throw Error('Reused success code')
        const issued = this.issued.get(value)
        if (!issued || issued.proxy.call_id !== x.call_id || seen.has(issued.call.call_id) || !refs.has(issued.call.video_id)) throw Error('Invalid video receipt')
        assertVideoCallId(issued.call.call_id)
        seen.add(issued.call.call_id)
        pending.set(x.call_id, issued)
        for (const item of issued.before) if (!replay.some(r => r?.id === item.id)) replay.push(item)
        replay.push(issued.call)
      } else if (output(x) && pending.has(x.call_id)) {
        const {call, value} = pending.get(x.call_id)
        if (!matched(x, value)) throw Error('Video receipt not acknowledged')
        pending.delete(x.call_id)
        jobs.push({call, value, index: replay.length})
        replay.push(null)
      } else if (output(x) && x.call_id?.startsWith('call_nv_')) throw Error('Unpaired video output')
      else if (x.type?.startsWith('video_')) throw Error('Unexpected raw video history')
      else replay.push(x.type === 'reasoning' ? this.reasoning.get(x.id) ?? x : x)
    }
    if (pending.size) throw Error('Missing video receipt')
    body.input = replay
    let remaining = Math.min(512 * MiB - 1, constants.MAX_STRING_LENGTH) - Buffer.byteLength(JSON.stringify(body)) - 4096
    let audioRoom = 64 * MiB
    const cache = new Map()
    for (const {call, value, index} of jobs.reverse()) {
      signal?.throwIfAborted()
      const item = (refs.has(call.video_id) && this.cache.get(value)) || await decode(refs, call, signal, this.run)
      signal?.throwIfAborted()
      const size = Buffer.byteLength(JSON.stringify(item))
      const audio = Math.ceil((item.output.audio?.audio_url?.length ?? 0) * 0.75)
      if (size > remaining || audio > audioRoom) {
        replay[index] = unavailable(call, 'Media offloaded at request limit. Reread a smaller interval.')
      } else {
        remaining -= size
        audioRoom -= audio
        replay[index] = item
        if (typeof item.output !== 'string') cache.set(value, item)
      }
    }
    this.cache = cache
    this.trace({event: 'request', references: refs.size, paired: jobs.length})
    return body
  }

  stream(response, signal) {
    try { return projectStream(this, response, signal) }
    catch (error) { this.diagnostics.fail(error, 'invalid-stream'); throw error }
  }
}
