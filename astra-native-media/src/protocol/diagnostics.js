// Never expose raw provider text, request fields, file paths or credentials.
export function diagnose(status) {
  if ([401, 403].includes(status)) return 'authentication'
  if (status === 429) return 'rate-limited'
  if ([408, 504].includes(status)) return 'timeout'
  if (status === 413) return 'capacity'
  if (status >= 500) return 'upstream'
  return 'request-rejected'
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

export class Diagnostics {
  stats = {requests: 0, calls: 0, inputTokens: 0, outputTokens: 0, frames: 0, reviews: 0,
    completed: 0, status: 'idle', reason: null}
  sent = new Set()
  metadata = new Set()
  seen = new Map()
  failures = 0
  empty = 0

  report() {
    const audio = [...this.seen.values()].flatMap(seen => seen.audio)
    const result = structuredClone({...this.stats, audio})
    if (!result.requests || result.requests !== result.completed) result.inputTokens = result.outputTokens = null
    return result
  }

  fail(error, reason) {
    const s = this.stats
    if (s.status === 'failed' || s.status === 'stopped') return
    if (error?.name === 'AbortError') reason = 'cancelled'
    else if (error?.name === 'TimeoutError') reason = 'timeout'
    else if (error?.message === 'Reused success code') reason = 'reused-success-code'
    s.reason = reason ?? (s.status === 'pending' ? 'network' : 'invalid-receipt')
    s.status = reason === 'cancelled' ? 'stopped' : 'failed'
  }

  resume() {
    this.failures = this.empty = 0
    Object.assign(this.stats, {status: 'idle', reason: null})
  }

  review({video_id, start_seconds, end_seconds}, frames, span) {
    const seen = this.seen.get(video_id) ?? {ranges: new Set(), times: new Set(), audio: []}
    const key = `${start_seconds}:${end_seconds}`
    const audioRepeated = span && cover(seen.audio, span)
    const repeated = seen.ranges.has(key) || frames.some(f => seen.times.has(f.timestamp_seconds)) || audioRepeated
    seen.ranges.add(key)
    for (const f of frames) seen.times.add(f.timestamp_seconds)
    this.seen.set(video_id, seen)
    return repeated
  }

  dispatchAudio() {
    const s = this.stats
    if (!s.audioOnly || s.status !== 'idle' || s.requests) throw Error('Invalid audio dispatch')
    s.requests++
    s.calls++
    s.status = 'pending'
    s.reason = null
  }

  dispatch({input}) {
    const s = this.stats
    if (s.status === 'failed' || s.status === 'stopped') throw Error('Media chain ended')
    const calls = new Map()
    let frames = 0, reviews = 0, progress = false, fresh = false
    for (const item of input) {
      const {type, call_id, output} = item
      if (type === 'video_read_call' || type === 'video_metadata_call') calls.set(call_id, item)
      const call = calls.get(call_id)
      if (!call || this.sent.has(call_id) || type !== call.type + '_output') continue
      fresh = true
      this.sent.add(call_id)
      if (type === 'video_metadata_call_output') {
        if (Number.isFinite(output?.duration_seconds) && output.duration_seconds > 0 && !this.metadata.has(call.video_id)) {
          this.metadata.add(call.video_id)
          progress = true
        }
        continue
      }
      const images = Array.isArray(output?.frames) ? output.frames.filter(f => Number.isFinite(f?.timestamp_seconds) &&
        typeof f.image_url === 'string' && /^data:image\/jpeg;base64,\S/.test(f.image_url)) : []
      const span = interval(output?.audio)
      if (!images.length && !span) continue
      progress = true
      frames += images.length
      if (this.review(call, images, span)) reviews++
    }
    // A successful re-read is progress. Replaying earlier successes is not.
    if (fresh) this.empty = 0
    if (progress) this.failures = 0
    else if ((fresh && ++this.failures >= 3) || this.empty >= 3) {
      this.fail(null, 'no-progress')
      throw Error('No progress after repeated media calls')
    }
    s.requests++
    this.opening = !fresh
    s.status = 'pending'
    s.reason = this.failures ? 'decode' : null
    s.frames += frames
    s.reviews += reviews
  }

  complete(usage, calls) {
    const s = this.stats
    if (s.status !== 'pending') return
    s.completed++
    this.empty = this.opening && !calls ? this.empty + 1 : 0
    s.calls += calls
    s.inputTokens = add(s.inputTokens, usage?.input_tokens)
    s.outputTokens = add(s.outputTokens, usage?.output_tokens)
    s.status = 'completed'
  }
}
