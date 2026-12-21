// Never expose raw provider text, request fields, file paths or credentials.
export function diagnose(status) {
  if ([401, 403].includes(status)) return 'authentication'
  if (status === 429) return 'rate-limited'
  if ([408, 504].includes(status)) return 'timeout'
  if (status === 413) return 'capacity'
  if (status >= 500) return 'upstream'
  return 'request-rejected'
}

export function explicitRejection(error, audio) {
  if (audio) return error?.code === 'unsupported_input_audio' ||
    (error?.code === 'unsupported_content_type' && error.param === 'input_audio') ? 'audio-rejected' : undefined
  return error?.code === 'unsupported_video_read' ||
    (error?.code === 'unsupported_tool' && error.param === 'video_read') ? 'video-rejected' : undefined
}

// Only classify a short, explicit structured provider rejection. Never expose
// its body or promote generic 4xx/5xx failures to a modality verdict.
export async function httpRejection(response, audio, signal) {
  if (![400, 415, 422, 501].includes(response.status) || !response.body ||
      !/^application\/(?:json|problem\+json)(?:;|$)/i.test(response.headers.get('content-type') ?? '')) return
  const reader = response.body.getReader()
  const chunks = [], maximum = 16 * 1024
  const window = signal ? AbortSignal.any([signal, AbortSignal.timeout(300)]) : AbortSignal.timeout(300)
  const cancel = () => { void reader.cancel().catch(() => {}) }
  window.addEventListener('abort', cancel, {once:true})
  let size = 0
  try {
    if (window.aborted) return
    while (true) {
      const part = await reader.read()
      if (window.aborted) return
      if (part.done) break
      if ((size += part.value.byteLength) > maximum) return
      chunks.push(Buffer.from(part.value))
    }
    const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    return explicitRejection(payload.error, audio)
  } catch { /* No capability verdict from an invalid error body. */ }
  finally { window.removeEventListener('abort', cancel); cancel(); reader.releaseLock() }
}

// The local decoder writes canonical PCM WAV. Read only its fixed header,
// not the requested end time (the recording may have ended sooner).
export function interval(audio) {
  const prefix = 'data:audio/wav;base64,'
  const start = audio?.start_seconds, url = audio?.audio_url
  if (!Number.isFinite(start) || start < 0 || typeof url !== 'string') return
  if (/^data:audio\/mp4;base64,\S/.test(url) && Number.isFinite(audio.pcmDuration) && audio.pcmDuration > 0) {
    return [start, start + audio.pcmDuration]
  }
  if (!url.startsWith(prefix)) return
  const head = Buffer.from(url.slice(prefix.length, prefix.length + 60), 'base64')
  if (head.length < 44 || head.toString('ascii', 0, 4) !== 'RIFF' || head.toString('ascii', 8, 12) !== 'WAVE' ||
      head.toString('ascii', 36, 40) !== 'data') return
  const bytes = head.readUInt32LE(40), rate = head.readUInt32LE(28)
  const size = (url.length - prefix.length) * 0.75 - (url.endsWith('==') ? 2 : url.endsWith('=') ? 1 : 0)
  if (bytes && rate && size === 44 + bytes) return [start, start + bytes / rate]
}

function add(total, value) {
  return total !== null && Number.isSafeInteger(value) && value >= 0 && Number.isSafeInteger(total + value) ? total + value : null
}

export function wholeTurn(report, ordinary) {
  const sum = (key) => ordinary?.requests ? add(report[key], ordinary[key]) : report[key]
  return {requests:report.requests + (ordinary?.requests ?? 0),
    inputTokens:sum('inputTokens'), outputTokens:sum('outputTokens')}
}

function cover(ranges, [start, end]) {
  // Ignore float round-off where two sample windows only touch.
  const epsilon = 1e-9
  let first = 0
  while (first < ranges.length && ranges[first][1] - start <= epsilon) first++
  let next = first
  while (next < ranges.length && end - ranges[next][0] > epsilon) {
    const [a, b] = ranges[next++]
    start = Math.min(start, a)
    end = Math.max(end, b)
  }
  ranges.splice(first, next - first, [start, end])
  return next > first
}

const historyLimit = 8
const definitiveRejection = new Set(['request-rejected', 'capacity', 'authentication', 'rate-limited', 'video-rejected'])
function rememberRange(record, key, [start, end]) {
  const ranges = record[key]
  // Frame bounds describe sampled timestamps, not continuous video coverage.
  if (key === 'audio') cover(ranges, [start, end])
  else if (!ranges.some(([a, b]) => a === start && b === end)) {
    ranges.push([start, end])
    ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  }
  if (ranges.length > historyLimit) {
    ranges.length = historyLimit
    record.truncated = true
  }
}

export class Diagnostics {
  stats = {requests: 0, calls: 0, inputTokens: 0, outputTokens: 0, frames: 0, reviews: 0,
    completed: 0, status: 'idle', reason: null, stage:null, activeStage:null, timings:{},
    replayRequests:0, replayedFrames:0, replayedAudioSeconds:0, mediaResults:0, decodeRuns:0, reuseHits:0,
    newMediaBytes:0, replayedMediaBytes:0, lastUsage:null}
  sent = new Set()
  metadata = new Set()
  seen = new Map()
  failures = 0
  empty = 0
  #pending
  #start
  #confirmed = {frames: 0, video: [], audio: [], metadata: false, calls: 0, failed: false, truncated: false}

  report() {
    const audio = [...this.seen.values()].flatMap(seen => seen.audio)
    const result = structuredClone({...this.stats, audio, metadataCount:this.metadata.size})
    if (!result.requests || result.requests !== result.completed) result.inputTokens = result.outputTokens = null
    return result
  }

  changed() { try { this.notify?.() } catch { /* Diagnostics cannot interrupt an authorized request. */ } }

  phase(name) {
    if (name === this.stats.activeStage) return
    if (this.stats.activeStage) this.endPhase(this.stats.activeStage, false)
    this.stats.activeStage = name
    this.#start = performance.now()
    this.changed()
  }

  endPhase(name, notify = true) {
    if (this.stats.activeStage !== name) return
    this.stats.timings[name] = (this.stats.timings[name] ?? 0) + Math.round(performance.now() - this.#start)
    this.stats.activeStage = null
    if (notify) this.changed()
  }

  videoHistory(fallback = false) {
    const {status, reason, requests, completed, calls} = this.stats
    const {frames, video, audio, metadata, calls: settled, failed: empty, truncated} = this.#confirmed
    const uncertain = requests !== completed && !definitiveRejection.has(reason)
    const failed = empty || settled < calls || status === 'failed' || status === 'stopped' || uncertain
    const outcome = frames || audio.length ? 'submitted' : metadata ? 'metadata_only' : uncertain ? 'uncertain' :
      failed ? 'failed' : requests ? 'not_called' : 'not_attempted'
    return {tool: 'video_read', outcome, video: {frames, ranges: video.map(span => [...span])},
      audio: audio.map(span => [...span]), fallback, failed, uncertain, truncated}
  }

  fail(error, reason, stage) {
    const s = this.stats
    if (s.status === 'failed' || s.status === 'stopped') return
    if (error?.name === 'AbortError') reason = 'cancelled'
    else if (error?.name === 'TimeoutError') reason = 'timeout'
    else if (error?.message === 'Reused success code') reason = 'reused-success-code'
    s.reason = reason ?? (s.status === 'pending' ? 'network' : 'invalid-receipt')
    s.status = reason === 'cancelled' ? 'stopped' : 'failed'
    s.stage = stage ?? s.activeStage ?? (s.reason === 'invalid-receipt' ? 'receipt' : 'response')
    if (s.activeStage) this.endPhase(s.activeStage, false)
    this.changed()
  }

  resume() {
    this.failures = this.empty = 0
    Object.assign(this.stats, {status: 'idle', reason: null, stage:null})
    this.changed()
  }

  review({video_id, start_seconds, end_seconds}, frames, span) {
    const seen = this.seen.get(video_id) ?? {frameRanges: new Set(), times: new Set(), audio: []}
    const key = `${start_seconds}:${end_seconds}`
    const audioRepeated = span && cover(seen.audio, span)
    const repeated = (frames.length > 0 && seen.frameRanges.has(key)) || frames.some(f => seen.times.has(f.timestamp_seconds)) || audioRepeated
    if (frames.length) seen.frameRanges.add(key)
    for (const f of frames) seen.times.add(f.timestamp_seconds)
    this.seen.set(video_id, seen)
    return repeated
  }

  dispatchAudio(body) {
    const s = this.stats
    if (!s.audioOnly || s.status !== 'idle' || s.requests) throw Error('Invalid audio dispatch')
    s.requests++
    s.calls++
    s.newMediaBytes += body?.input.flatMap(item => Array.isArray(item.content) ? item.content : [])
      .filter(item => item.type === 'input_audio').reduce((sum, item) => sum + Buffer.byteLength(item.audio_url ?? ''), 0) ?? 0
    s.status = 'pending'
    s.reason = null
    s.stage = null
    this.phase('waiting')
  }

  dispatch({input}) {
    const s = this.stats
    if (s.status === 'failed' || s.status === 'stopped') throw Error('Media chain ended')
    const calls = new Map()
    const batch = {frames: 0, video: [], audio: [], metadata: false, calls: 0, failed: false, truncated: false}
    let frames = 0, reviews = 0, progress = false, fresh = false, replayed = false
    let replayedFrames = 0, replayedAudioSeconds = 0, newMediaBytes = 0, replayedMediaBytes = 0, mediaResults = 0
    const counted = new Set()
    for (const item of input) {
      const {type, call_id, output} = item
      if (type === 'video_read_call' || type === 'video_metadata_call') calls.set(call_id, item)
      const call = calls.get(call_id)
      if (!call || counted.has(call_id) || type !== call.type + '_output') continue
      counted.add(call_id)
      const images = Array.isArray(output?.frames) ? output.frames.filter(f => Number.isFinite(f?.timestamp_seconds) && f.timestamp_seconds >= 0 &&
        typeof f.image_url === 'string' && /^data:image\/jpeg;base64,\S/.test(f.image_url)) : []
      const span = interval(output?.audio)
      const bytes = images.reduce((sum, f) => sum + Buffer.byteLength(f.image_url), 0) + (span ? Buffer.byteLength(output.audio.audio_url) : 0)
      if (this.sent.has(call_id)) {
        if (bytes) {
          replayed = true
          replayedFrames += images.length
          replayedAudioSeconds += span ? span[1] - span[0] : 0
          replayedMediaBytes += bytes
        }
        continue
      }
      fresh = true
      this.sent.add(call_id)
      batch.calls++
      if (type === 'video_metadata_call_output') {
        if (!Number.isFinite(output?.duration_seconds) || output.duration_seconds <= 0) batch.failed = true
        else if (!this.metadata.has(call.video_id)) {
          this.metadata.add(call.video_id)
          batch.metadata = progress = true
        }
        continue
      }
      if (!images.length && !span) {
        batch.failed = true
        continue
      }
      mediaResults++
      newMediaBytes += bytes
      progress = true
      frames += images.length
      if (this.review(call, images, span)) reviews++
      let frameEvidence = false
      if (images.length) {
        let first = Infinity, last = -Infinity
        for (const {timestamp_seconds: t} of images) if (t >= 0) {
          first = Math.min(first, t)
          last = Math.max(last, t)
          batch.frames++
        }
        frameEvidence = last >= first
        if (frameEvidence) rememberRange(batch, 'video', [first, last])
      }
      const audioEvidence = span && Number.isFinite(span[1]) && span[1] > span[0]
      if (audioEvidence) rememberRange(batch, 'audio', span)
      if ((!frameEvidence && call.modalities?.includes('frames')) || (!audioEvidence && call.modalities?.includes('audio'))) batch.failed = true
    }
    // A successful re-read is progress. Replaying earlier successes is not.
    if (fresh) this.empty = 0
    if (progress) this.failures = 0
    else if ((fresh && ++this.failures >= 3) || this.empty >= 3) {
      this.fail(null, 'no-progress', 'receipt')
      throw Error('No progress after repeated media calls')
    }
    s.requests++
    this.#pending = batch
    this.opening = !fresh
    s.status = 'pending'
    s.reason = !progress && batch.failed ? 'decode' : null
    s.stage = s.reason ? 'decode' : null
    s.frames += frames
    s.reviews += reviews
    s.mediaResults += mediaResults
    s.newMediaBytes += newMediaBytes
    if (replayed) s.replayRequests++
    s.replayedFrames += replayedFrames
    s.replayedAudioSeconds += replayedAudioSeconds
    s.replayedMediaBytes += replayedMediaBytes
    this.lastReplay = replayed
    this.phase('waiting')
  }

  complete(usage, calls) {
    const s = this.stats
    if (s.status !== 'pending') return
    const batch = this.#pending
    this.#pending = undefined
    if (batch) {
      // A prepared output, local receipt, or dispatched request is not proof
      // of acceptance. Commit only after the Responses stream validates EOF.
      const confirmed = this.#confirmed
      confirmed.frames += batch.frames
      confirmed.calls += batch.calls
      confirmed.metadata ||= batch.metadata
      confirmed.failed ||= batch.failed
      confirmed.truncated ||= batch.truncated
      for (const key of ['video', 'audio']) for (const range of batch[key]) rememberRange(confirmed, key, range)
    }
    s.completed++
    this.empty = this.opening && !calls ? this.empty + 1 : 0
    s.calls += calls
    s.inputTokens = add(s.inputTokens, usage?.input_tokens)
    s.outputTokens = add(s.outputTokens, usage?.output_tokens)
    s.lastUsage = {inputTokens:add(0,usage?.input_tokens), outputTokens:add(0,usage?.output_tokens), replay:!!this.lastReplay}
    s.status = 'completed'
    if (s.activeStage) this.endPhase(s.activeStage, false)
    this.changed()
  }
}
