import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { constants, realpathSync, statSync } from 'node:fs'
import { access, lstat, open, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, extname, isAbsolute, join, parse, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import manifest from '../../package.json' with { type: 'json' }

export const hash = value => createHash('sha256').update(value).digest('hex')
export const MiB = 1024 ** 2
const audioInlineLimit = 50 * MiB
const audioDurationLimit = 20 * 60
const audioTimeout = 30_000
const videoTimeout = 120_000
// Decoder and Responses wire capability only. The host owns the public list.
const audioPrefixes = Object.freeze({wav:'data:audio/wav;base64,', mp3:'data:audio/mpeg;base64,', m4a:'data:audio/mp4;base64,'})
export const audioPrefix = format => typeof format === 'string' && Object.hasOwn(audioPrefixes, format) ? audioPrefixes[format] : undefined
// These helpers do not authorize files. The host calls them only on human input.
export const revoked = text => /(?:不许|不得|不要|禁止|别|不允许|请勿|勿|不准|无需|不能|不再)(?:再|去|对外|向外|给模型|擅自|直接|自动|继续|(?:将此|把)(?:视频|音频|录音))*\s*(?:发[送给]|上传|读取|听|收听|复听|播放|(?:看|处理|分析|读)(?:视频|音频|录音))|\b(?:do not|don['’]t|never)\s+(?:send|upload|read|watch|listen|play|replay|process)\b/iu.test(text)
export function mentions(text) {
  return Array.from(text.matchAll(/(?:^|[\s（(：:，,])@(?:"([^"\r\n]+\.(?:mp[34]|wav))"|“([^”\r\n]+\.(?:mp[34]|wav))”|([^@\s"<>|?*`，：；。]+?\.(?:mp[34]|wav))(?=$|[\s,，。；;:：!！?？)）]|[\u4e00-\u9fff]))/giu), m => m[1] || m[2] || m[3])
}

const remoteOrDevice = /^[\\/]{2}/
function localPath(path) {
  return typeof path === 'string' && path.length > 0 && !remoteOrDevice.test(path) &&
    !path.replace(/^[A-Za-z]:[\\/]/, '').includes(':')
}

function stampFor(s) {
  if (!s.isFile()) throw Error('Not a regular file')
  return [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(':')
}

async function fingerprint(file) {
  return stampFor(await stat(file, { bigint: true }))
}

function candidatePath(cwd, path) {
  if (!localPath(path) || (!isAbsolute(path) && !localPath(cwd))) return undefined
  const absolute = resolve(cwd || '.', path)
  return localPath(absolute) ? absolute : undefined
}

function addRef(refs, session, file, stamp, { digest, marker }) {
  const id = 'vid_' + hash(JSON.stringify([session, file, stamp, digest])).slice(0, 30)
  refs.set(id, { file, stamp, digest, marker })
}

export async function bind(session, cwd, candidates) {
  const refs = new Map()
  for (const candidate of candidates) {
    try {
      const path = candidatePath(cwd, candidate.path)
      if (!path) continue
      const file = await realpath(path)
      if (!localPath(file)) continue
      addRef(refs, session, file, await fingerprint(file), candidate)
    } catch { /* Missing input cannot authorize another file. */ }
  }
  return refs
}

// The human-submit hook can take this snapshot before yielding. Recheck it
// with bind (never replacing a mismatched grant) before sending any media.
export function bindSync(session, cwd, candidates) {
  const refs = new Map()
  for (const candidate of candidates) {
    try {
      const path = candidatePath(cwd, candidate.path)
      if (!path) continue
      const file = realpathSync.native(path)
      if (!localPath(file)) continue
      addRef(refs, session, file, stampFor(statSync(file, { bigint: true })), candidate)
    } catch { /* Missing input cannot authorize another file. */ }
  }
  return refs
}

const script = fileURLToPath(new URL('./decode.py', import.meta.url))
const childEnvKeys = ['SystemRoot', 'WINDIR', 'TMP', 'TEMP', 'TMPDIR']
const windows = process.platform === 'win32'
const checkTimeout = 10_000
// Exact alternatives only: never interpret a range or coerce host/runtime metadata.
export const dshVersions = Object.freeze(manifest.engines.dsh.split('||').map(value => value.trim()))
const dshSource = 'DSH 内置 Python + Windows 系统解码'

class DecoderFailure extends Error {
  constructor(code, source) {
    super('Local decoder unavailable')
    this.code = code
    this.source = source
  }
}

function audioFailure(code, message = 'Cannot verify standalone audio') {
  const error = Error(message)
  error.code = code
  return error
}

function audioFormat(format) {
  if (!audioPrefix(format)) throw audioFailure('audio-invalid', 'Unknown original audio format')
  return format
}

const inlineLength = (bytes, format) => audioPrefix(format).length + 4 * Math.ceil(bytes / 3)
const validDigest = digest => typeof digest === 'string' && /^[0-9a-f]{64}$/i.test(digest)

function throwIfAudioAborted(signal) {
  if (!signal?.aborted) return
  if (signal.reason?.name === 'AbortError') throw signal.reason
  throw new DOMException('The operation was aborted.', 'AbortError')
}

function absoluteLocal(path) {
  return localPath(path) && isAbsolute(path) && !/[\x00-\x1f\x7f]/.test(path) &&
    (!windows || (/^[A-Za-z]:[\\/]/.test(path) && !/["<>|?*]/.test(path)))
}

function audioSize(stat, format) {
  const bytes = Number(stat.size)
  if (!stat.isFile() || bytes <= 0) throw audioFailure('audio-invalid')
  if (inlineLength(bytes, format) > audioInlineLimit) throw audioFailure('audio-limit', 'The original audio exceeds the inline size limit')
  return bytes
}

async function audioStat(file, format) {
  if (!absoluteLocal(file) || (extname(file) && extname(file).toLowerCase() !== '.' + format) ||
      await realpath(file) !== file) throw audioFailure('audio-invalid')
  return stat(file, { bigint: true })
}

// Only call on references already selected by the human. This binds the exact
// bytes; format and decode evidence are checked again before any submission.
export async function audioDigest(ref, format, signal) {
  return (await audioIdentity(ref, format, signal)).digest
}

export async function audioIdentity(ref, format, signal) {
  throwIfAudioAborted(signal)
  try {
    audioFormat(format)
    const { file, stamp, digest } = ref
    if (digest != null && !validDigest(digest)) throw audioFailure('audio-invalid')
    const before = await audioStat(file, format)
    if (stampFor(before) !== stamp) throw audioFailure('audio-invalid')
    const bytes = audioSize(before, format)
    throwIfAudioAborted(signal)
    const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
    try {
      if (stampFor(await handle.stat({ bigint: true })) !== stamp) throw audioFailure('audio-invalid')
      const hash = createHash('sha256')
      const chunk = Buffer.allocUnsafe(Math.min(bytes, 256 * 1024))
      for (let pos = 0; pos < bytes;) {
        throwIfAudioAborted(signal)
        const { bytesRead } = await handle.read(chunk, 0, Math.min(bytes - pos, chunk.length), pos)
        if (!bytesRead) throw audioFailure('audio-invalid')
        hash.update(chunk.subarray(0, bytesRead))
        pos += bytesRead
      }
      const value = hash.digest('hex')
      if (stampFor(await handle.stat({ bigint: true })) !== stamp ||
          stampFor(await audioStat(file, format)) !== stamp ||
          (digest != null && digest.toLowerCase() !== value)) throw audioFailure('audio-invalid')
      throwIfAudioAborted(signal)
      return { digest: value, bytes, inlineBytes: inlineLength(bytes, format) }
    } finally {
      await handle.close()
      throwIfAudioAborted(signal)
    }
  } catch (error) {
    throwIfAudioAborted(signal)
    if (error?.code === 'audio-limit' || error?.code === 'audio-invalid') throw error
    throw audioFailure('audio-invalid')
  }
}

async function windowsFile(exe, signal) {
  const { root } = parse(exe)
  const names = exe.slice(root.length).split(sep)
  let current = root
  let entry
  // Check each segment before descending; do not follow Windows symlinks or junctions.
  for (const [i, name] of names.entries()) {
    signal?.throwIfAborted()
    if (/[. ]$/.test(name)) throw new DecoderFailure('path')
    current = join(current, name)
    entry = await lstat(current, { bigint: true })
    if (entry.isSymbolicLink() || !(i === names.length - 1 ? entry.isFile() : entry.isDirectory())) {
      throw new DecoderFailure('path')
    }
  }
  return entry
}

function canonicalWindows(path) {
  return absoluteLocal(path) && !path.includes('/') && resolve(path) === path &&
    !path.slice(3).split('\\').some(name => /[. ]$/.test(name) ||
      /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu.test(name))
}

async function canonicalFile(path, signal) {
  if (!canonicalWindows(path)) throw new DecoderFailure('path')
  const entry = await windowsFile(path, signal)
  if (entry.nlink !== 1n || realpathSync.native(path) !== path) throw new DecoderFailure('path')
  return entry
}

async function desktopInterpreter(signal, hostVersion) {
  // Only the Electron host can supply this provenance. Do not use PATH,
  // workspace, DSH_HOME, or a separately downloaded per-user runtime.
  if (process.arch !== 'x64' || !process.versions.electron) throw new DecoderFailure('unconfigured')
  const resources = process.resourcesPath
  if (!canonicalWindows(resources) || !canonicalWindows(process.execPath) ||
      join(dirname(process.execPath), 'resources') !== resources) throw new DecoderFailure('dsh-runtime', dshSource)
  const runtime = join(resources, 'runtime', 'primary-runtime')
  const manifest = join(runtime, 'runtime.json')
  const exe = join(runtime, 'dependencies', 'python', 'python.exe')
  try {
    const before = await canonicalFile(manifest, signal)
    if (before.size < 1n || before.size > 16_384n) throw new DecoderFailure('dsh-runtime')
    const handle = await open(manifest, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
    let data
    try {
      if (stampFor(await handle.stat({ bigint: true })) !== stampFor(before)) throw new DecoderFailure('dsh-runtime')
      const buffer = Buffer.alloc(Number(before.size) + 1)
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
      if (bytesRead !== Number(before.size) || stampFor(await handle.stat({ bigint: true })) !== stampFor(before)) {
        throw new DecoderFailure('dsh-runtime')
      }
      data = JSON.parse(buffer.toString('utf8', 0, bytesRead))
    } finally { await handle.close() }
    const version = value => typeof value === 'string' && value === value.trim() && /^\d+\.\d+\.\d+$/.test(value)
    if (!dshVersions.includes(data?.desktopVersion) || (hostVersion !== undefined && data.desktopVersion !== hostVersion) ||
        data.platform !== 'win32' || data.arch !== 'x64' ||
        !version(data.python) || !data.python.startsWith('3.12.') ||
        !version(data.pythonPackages?.Pillow) || !version(data.pythonPackages?.numpy)) {
      throw new DecoderFailure('dsh-runtime')
    }
    await canonicalFile(exe, signal)
    signal?.throwIfAborted()
    return { exe, source: dshSource }
  } catch {
    signal?.throwIfAborted()
    throw new DecoderFailure('dsh-runtime', dshSource)
  }
}

async function interpreter(configured, signal, hostVersion) {
  signal?.throwIfAborted()
  if (configured != null && typeof configured !== 'string') throw new DecoderFailure('path')
  let path = configured?.trim() || process.env.ASTRA_PYTHON?.trim()
  const explicit = !!path
  if (!explicit) {
    if (!windows) throw new DecoderFailure('unconfigured')
    // Never resolve a relative home against the workspace or assume an inaccessible default is absent.
    const home = homedir()
    if (!absoluteLocal(home)) throw new DecoderFailure('unconfigured')
    path = join(home, '.astra-media', 'Scripts', 'python.exe')
  }
  if (!absoluteLocal(path) || (windows && !/\.exe$/i.test(path))) throw new DecoderFailure('path')
  const exe = resolve(path)
  try {
    if (windows) await windowsFile(exe, signal)
    else {
      // Keep the configured spelling: a normal POSIX venv may link to its base Python.
      if (!(await stat(exe)).isFile()) throw new DecoderFailure('path')
      await access(exe, constants.X_OK)
    }
  } catch (error) {
    signal?.throwIfAborted()
    if (error instanceof DecoderFailure) throw error
    if (!explicit && error?.code === 'ENOENT') return desktopInterpreter(signal, hostVersion)
    throw new DecoderFailure('missing')
  }
  signal?.throwIfAborted()
  return { exe }
}

async function worker(configured, args, payload, signal, { limit = 512 * MiB, timeout, hostVersion } = {}) {
  const { exe, source } = await interpreter(configured, signal, hostVersion)
  signal?.throwIfAborted()
  const env = Object.fromEntries(childEnvKeys.flatMap(key => {
    const value = process.env[key]
    return value ? [[key, value]] : []
  }))
  const result = await new Promise((ok, fail) => {
    let child
    try {
      child = spawn(exe, ['-IB', script, ...(source === dshSource ? ['--windows'] : []), ...args], {
        cwd: dirname(script), windowsHide: true, shell: false, signal, env, stdio: ['pipe', 'pipe', 'ignore'],
      })
    } catch {
      signal?.throwIfAborted()
      throw new DecoderFailure('launch', source)
    }
    const parts = []
    let size = 0, overflow = false, error, timedOut = false
    const timer = timeout && setTimeout(() => {
      timedOut = true
      child.kill()
    }, timeout)
    child.on('error', reason => { error = reason })
    child.stdin.on('error', () => {})
    child.stdout.on('error', reason => { error = reason })
    child.stdout.on('data', part => {
      if (overflow) return
      if ((size += part.length) >= limit) {
        overflow = true
        parts.length = 0
        child.kill()
      } else parts.push(part)
    })
    // Wait for close, including on abort, to reap the worker and its stdio.
    child.on('close', code => {
      clearTimeout(timer)
      try {
        signal?.throwIfAborted()
        if (timedOut) throw new DecoderFailure('timeout', source)
        if (error || overflow || code !== 0) throw new DecoderFailure('launch', source)
        try { ok(JSON.parse(Buffer.concat(parts, size).toString('utf8'))) }
        catch { throw new DecoderFailure('launch', source) }
      } catch (reason) { fail(reason) }
    })
    child.stdin.end(payload)
  })
  signal?.throwIfAborted()
  return { result, source }
}

const standaloneHelp = '不需要修改 DSH 宿主。可按离线说明准备独立解码环境，然后在插件设置的 python 字段填写其完整 python.exe 路径，再运行 /astra check。'
const checkMessages = {
  ok: '本地解码自检通过。未检查 API 或模型能力。',
  cancelled: '本地解码自检已取消。',
  unconfigured: `未找到默认解码环境。${standaloneHelp}`,
  'dsh-runtime': `DSH 内置运行时不存在或未通过本地校验。请核对是否为 Windows x64 的 DSH Desktop ${dshVersions.join(' 或 ')}，且内置运行时与宿主版本一致。${standaloneHelp}`,
  path: '解码器只接受指向本地 Python 的完整可执行文件路径；请勿使用命令、参数、网络路径或 Windows 链接。',
  missing: '找不到或无法访问所选 Python。请检查路径和权限，或重新准备独立解码环境。',
  timeout: '本地解码自检超时。请检查所选 Python，或按离线说明重建解码环境。',
  python: '所选 Python 版本不满足解码要求。请使用已验证的 CPython 3.12 x64 解码环境。',
  dependencies: '所选 Python 无法加载 PyAV 或 Pillow。请在同一独立环境按离线说明准备 av 16.1.0 和 Pillow 12.3.0，再运行 /astra check。',
  codecs: '部分样本未通过。请核对该环境的 PyAV 编解码支持和 Pillow，再运行 /astra check。未检查 API 或模型能力。',
  launch: '无法运行本地解码器。请确认所选文件为可信的 Python，再按离线说明检查依赖。',
}

const dshCheckMessages = {
  python: 'DSH 内置 Python 未通过 CPython 3.12 x64 校验。',
  dependencies: 'DSH 内置 Python 无法加载解码依赖。请核对 Desktop 版本和内置运行时。',
  codecs: '部分样本未通过 Windows 系统解码。请先核对系统媒体组件。未检查 API 或模型能力。',
  timeout: 'Windows 系统解码自检超时。',
  launch: '无法运行 Windows 系统解码自检。',
}

function checkMessage(code, source) {
  return source === dshSource && dshCheckMessages[code] ? dshCheckMessages[code] + standaloneHelp : checkMessages[code]
}

export function decoderReport(result, source) {
  const code = result?.check
  if (code === 'python' || code === 'dependencies') return {ok:false, message:checkMessage(code, source)}
  const names = ['mp4', 'wav', 'mp3']
  const values = names.map(name => result?.formats?.[name])
  // Never echo child output, paths or unverified success from a legacy worker.
  if (!values.every(value => typeof value === 'boolean') || code !== (values.every(Boolean) ? 'ok' : 'codecs')) {
    return {ok:false, message:checkMessage('launch', source)}
  }
  const rows = names.map((name, i) => `${name.toUpperCase()}：${values[i] ? '通过' : '未通过'}`)
  return {ok:code === 'ok', formats:Object.fromEntries(names.map((name, i) => [name, values[i]])),
    message:rows.join(' · ') + '\n' + checkMessage(code, source)}
}

export async function checkDecoder(executable, signal, hostVersion) {
  try {
    const { result, source } = await worker(executable, ['--check'], undefined, signal, { limit: 4096, timeout: checkTimeout, hostVersion })
    return { ...decoderReport(result, source), ...(source && { source }) }
  } catch (error) {
    if (signal?.aborted) return { ok: false, message: checkMessages.cancelled }
    const { code, source } = error instanceof DecoderFailure ? error : { code: 'launch' }
    return { ok: false, message: checkMessage(code, source), ...(source && { source }) }
  }
}

export function decoder(executable, hostVersion) {
  return async (file, call, signal, sha256) => {
    if (call?.type === 'audio_original') {
      throwIfAudioAborted(signal)
      try {
        const format = audioFormat(call.format)
        if (!validDigest(sha256)) throw audioFailure('audio-invalid')
        const before = await audioStat(file, format)
        const bytes = audioSize(before, format)
        const { result } = await worker(executable, [], JSON.stringify({ path: file, call: { type: call.type, format }, sha256 }),
          signal, { limit: audioInlineLimit + 1024, timeout: audioTimeout, hostVersion })
        throwIfAudioAborted(signal)
        if (stampFor(await audioStat(file, format)) !== stampFor(before)) throw audioFailure('audio-invalid')
        if (result?.error_code === 'audio-limit') throw audioFailure('audio-limit', 'The original audio exceeds the duration or size limit')
        const { audio_url, duration, bytes: verifiedBytes } = result?.output ?? {}
        if (result?.error_code != null || verifiedBytes !== bytes || !Number.isFinite(duration) ||
            duration <= 0 || duration > audioDurationLimit || typeof audio_url !== 'string' ||
            !audio_url.startsWith(audioPrefix(format)) || audio_url.length !== inlineLength(bytes, format)) throw audioFailure('audio-invalid')
        throwIfAudioAborted(signal)
        return { audio_url, duration, bytes }
      } catch (error) {
        throwIfAudioAborted(signal)
        if (error?.code === 'audio-limit' || error?.code === 'audio-invalid') throw error
        throw audioFailure('audio-invalid')
      }
    }
    signal?.throwIfAborted()
    const { result } = await worker(executable, [], JSON.stringify({ path: file, call, sha256 }), signal, { timeout: videoTimeout, hostVersion })
    const audio = result?.output?.audio
    if (audio && Object.hasOwn(audio, 'pcm_duration')) {
      // Keep decoder evidence available to local accounting, off the wire.
      const duration = audio.pcm_duration
      delete audio.pcm_duration
      if (Number.isFinite(duration) && duration > 0) Object.defineProperty(audio, 'pcmDuration', {value:duration})
    }
    return result
  }
}

export const python = decoder()

export function unavailable(call, output) {
  return { type: call.type + '_output', execution: 'client', call_id: call.call_id,
    ...(call.type === 'video_read_call' ? { status: 'completed' } : {}), output }
}

async function verify(ref) {
  if (await realpath(ref.file) !== ref.file || await fingerprint(ref.file) !== ref.stamp) {
    throw Error('Recording changed')
  }
}

export async function decode(refs, call, signal, run = python) {
  signal?.throwIfAborted()
  const ref = refs.get(call.video_id)
  if (!ref) return unavailable(call, 'Recording not bound to this session or changed. Ask for the original reference.')
  try {
    await verify(ref)
    signal?.throwIfAborted()
    const result = await run(ref.file, call, signal, ref.digest)
    signal?.throwIfAborted()
    await verify(ref)
    signal?.throwIfAborted()
    if (result?.call_id !== call.call_id || result.type !== call.type + '_output' || result.execution !== 'client' ||
        result.output == null || refs.get(call.video_id) !== ref) throw Error('Result no longer matches binding')
    return result
  } catch {
    signal?.throwIfAborted()
    return unavailable(call, 'Cannot verify or decode this recording. Check the source and local decoder; do not infer missing content.')
  }
}
