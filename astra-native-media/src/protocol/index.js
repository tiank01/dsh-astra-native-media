import { constants } from 'node:buffer'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { decode, hash, MiB, python, unavailable } from '../media/index.js'
import { configure, offerText, step } from './policy.js'
import { assertVideoCallId, projectStream } from './stream.js'
import { Diagnostics } from './diagnostics.js'
import { prepareAudio } from './audio.js'

export { step }
export const schema = {type: 'object', properties: {receipt: {type: 'string'}}, required: ['receipt'], additionalProperties: false}
export function videoHistoryInstructions(facts) {
  return `Astra 原生视频历史事实：${JSON.stringify(facts)}\n` +
    '这是本会话上一次自动 MP4 的客户端记录，仅作历史，不是当前媒体或授权。仅用于回答上次的读取方式和范围；当前没有工具不否定历史，与任务无关则忽略。' +
    'tool 是协议工具名，不代表实际调用。submitted 只统计收到完整有效 Responses 响应的请求中实际提交的画面或音轨，以非空项为准：video.ranges 是抽样帧的首末秒，audio 是实际音轨秒区间，不等于模型完整观看或听懂。' +
    'metadata_only 仅确认元数据；not_called 已发起但未调用；not_attempted 未发起。failed（失败或部分未返回）、uncertain（未确认）、fallback（转普通路径）是独立标记，可与部分成功并存；只把已确认部分算作原生提交。truncated 表示区间有省略。' +
    '可引用先前文字并注明来自上次回答，不得把摘要改写成原话、推断未记载细节或把未记录当作没发生。缺少证据时说现在无法确认；需重新核对时，请用户重新附上或明确引用视频，仅获取所需片段。拒绝、无原件、失败或仍看不清听不清时直说限制。'
}
export const audioHistoryInstructions = 'Astra 独立录音追问：这一次没有附上录音原件。可以依据对话中已有的文字，但不要把摘要写成原话、猜测未记录的细节，或把未记录当作没有说过。证据不足时明确说现在无法核实；需要重听时请用户重新附上或明确 @ 引用，并再次确认把整份录音发送到当前线路。拒绝、无原件、失败或仍听不清时直说限制。'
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
const readOptions = ({id, call_id, ...options}) => ({...options,
  ...(options.modalities && {modalities:[...options.modalities].sort()})})

async function checkDigest(file, digest, signal) {
  if (!digest) return
  const hasher = createHash('sha256')
  for await (const buffer of createReadStream(file, {signal})) hasher.update(buffer)
  if (hasher.digest('hex') !== digest) throw Error('Attachment digest changed')
}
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

// Automatic access has already entered the native phase. Only a new receipt
// issued by this chain can continue it; an ordinary/open/resume result or a
// retry of a previously submitted receipt must never send more video.
export function freshVideoCall(chain, body, callId) {
  const call = body.input.findLast(decision)
  if (!call || !local(call) || call.call_id !== callId) return false
  const value = valueOf(call)
  if (value === 'open' || value === 'resume') return false
  const issued = chain.issued.get(value)
  if (!issued || issued.proxy.call_id !== callId || chain.diagnostics.sent.has(issued.call.call_id)) {
    throw Error('Unknown or repeated video receipt')
  }
  return focusRequested(body)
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
function reference(input, refs, {excluded, userItem} = {}) {
  if (userItem !== undefined && (refs.size !== 1 || userItem?.role !== 'user' || !input.includes(userItem))) {
    throw Error('Missing verified user item')
  }
  const users = userItem === undefined ? input.filter(x => x.role === 'user' && !excluded?.has(x)) : [userItem]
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
    this.diagnostics.dispatchAudio(body)
  }
  fail(error) { this.cache.clear(); this.diagnostics.fail(error) }
  resume() { this.diagnostics.resume() }

  constructor({run, exclusive = true, trace = () => {}, audioFormat, notify} = {}) {
    this.audioFormat = audioFormat
    if (audioFormat) this.diagnostics.stats.audioOnly = true
    this.run = run
    this.exclusive = audioFormat ? false : exclusive
    this.trace = trace
    this.diagnostics.notify = notify
    this.cache = new Map()
    this.issued = new Map()
    this.reasoning = new Map()
    this.controlIds = new Set()
    this.reasonIds = new Set()
  }

  withoutMedia(body, offer = false) {
    this.cache.clear()
    const removedProxy = strip(body)
    const nativeTool = t => t.type === 'video_read'
    const removedNative = body.tools?.some(nativeTool) || body.input.some(x => x.tools?.some(nativeTool))
    const choice = body.tool_choice
    const videoChoice = tool => tool?.name === step || tool?.function?.name === step || tool?.type === 'video_read'
    if (videoChoice(choice)) {
      delete body.tool_choice
    } else if (choice?.type === 'allowed_tools' && Array.isArray(choice.tools) && choice.tools.some(videoChoice)) {
      const tools = choice.tools.filter(tool => !videoChoice(tool))
      if (tools.length) body.tool_choice = {...choice, tools}
      else delete body.tool_choice
    }
    if (body.tools) body.tools = body.tools.filter(t => t.type !== 'video_read')
    const hidden = new Set(body.input.filter(x => local(x) && !['open', 'resume'].includes(valueOf(x))).map(x => x.call_id))
    body.input = body.input.filter(x => !hidden.has(x.call_id) && !x.type?.startsWith('video_'))
    for (const x of body.input) {
      if (Array.isArray(x.content)) x.content = x.content.filter(textOrImage)
      if (Array.isArray(x.tools)) x.tools = x.tools.filter(t => t.type !== 'video_read')
    }
    if (choice === 'required' && (removedProxy || removedNative) && !offer && !body.tools?.length &&
        !body.input.some(x => x.tools?.length)) delete body.tool_choice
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
        this.diagnostics.phase('decode')
        try { await prepareAudio(this, body, refs, signal, approval) }
        finally { this.diagnostics.endPhase('decode') }
        this.audioPrepared = new WeakRef(body)
        return body
      } catch (error) {
        this.diagnostics.fail(error, error?.code === 'audio-limit' ? 'audio-limit' : 'audio-invalid')
        throw error
      }
    }
    if (!Array.isArray(body.input) || !strip(body)) throw Error('Missing receipt tool')
    configure(body, this.exclusive, this.nativeOnly)
    reference(body.input, refs, approval)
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
    const cache = new Map(), verified = new Map(), prior = this.cache
    for (const {call, value, index} of jobs.reverse()) {
      signal?.throwIfAborted()
      const ref = refs.get(call.video_id), options = readOptions(call)
      const same = entry => entry?.refs === refs && entry.ref === ref && entry.stamp === ref?.stamp && entry.digest === ref?.digest
      const exact = prior.get(value)
      const historical = this.diagnostics.sent.has(call.call_id)
      const saved = same(exact) ? exact : !historical && [...prior.values()].find(entry => same(entry) && isDeepStrictEqual(entry.options, options))
      if (historical && !saved) {
        // An old failed or evicted output is not permission to read again.
        // Only a freshly issued call may dispatch new media for this interval.
        replay[index] = unavailable(call, 'Historical media result unavailable. For a fresh read, request a new authorized call.')
        continue
      }
      this.diagnostics.phase('decode')
      let item
      try {
        item = await decode(refs, call, signal, async (file, request, readSignal, digest) => {
          if (saved) {
            if (!verified.has(ref)) verified.set(ref, checkDigest(file, digest, readSignal))
            await verified.get(ref)
            if (this.cache !== prior || !prior.size) throw Error('Decode cache no longer active')
            // Retain in-memory non-enumerable audio duration; bind the new ID on the wrapper only.
            return {...saved.item, call_id:request.call_id}
          }
          this.diagnostics.stats.decodeRuns++
          return (this.run ?? python)(file, request, readSignal, digest)
        })
      } finally { this.diagnostics.endPhase('decode') }
      signal?.throwIfAborted()
      const size = Buffer.byteLength(JSON.stringify(item))
      const audio = Math.ceil((item.output.audio?.audio_url?.length ?? 0) * 0.75)
      if (size > remaining || audio > audioRoom) {
        replay[index] = unavailable(call, 'Media offloaded at request limit. Reread a smaller interval.')
      } else {
        remaining -= size
        audioRoom -= audio
        replay[index] = item
        if (typeof item.output !== 'string') {
          if (saved && saved !== exact) this.diagnostics.stats.reuseHits++
          cache.set(value, {item, refs, ref, stamp:ref.stamp, digest:ref.digest, options})
        }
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
