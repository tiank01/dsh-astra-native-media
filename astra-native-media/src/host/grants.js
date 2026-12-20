import { randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import { audioIdentity, bind, bindSync, mentions, revoked } from '../media/index.js'

// Commands are read from one freshly appended human event, never reconstructed
// from conversation text, derived summaries, inherited nodes or replay history.
export function command(event) {
  if (event.type !== 'user/message' || event.data.source?.kind !== 'user' ||
      event.surfaceOp !== 'append' || event.sourceEventSeqs?.length) return
  const files = [], text = []
  for (const part of event.data.content) {
    if (part.type === 'file' && /\.mp4$/i.test(part.attachment?.name)) files.push(part.attachment)
    if (part.type !== 'text') continue
    if (revoked(part.text)) return null
    text.push(part.text)
  }
  const lines = text.join('\n').trim().split(/\r?\n/).map(line => line.trim())
  if (lines.includes('/astra revoke')) return null
  // A quoted example, a fenced block, or a request to edit this command must
  // not grant permissions. One command, one explicit source, no prose.
  if (lines[0] !== '/astra grant') return
  if (files.length) return files.length === 1 && lines.length === 1 ? { paths: [], files } : null
  if (lines.length !== 2) return null
  const [path] = mentions(lines[1])
  if (!path || !/\.mp4$/i.test(path) || ![`@${path}`, `@"${path}"`, `@“${path}”`].includes(lines[1])) return null
  return { paths: [{ path, marker: path }], files }
}

// Only the DSH human-command handler calls this entry point. An attachment
// receipt has already been resolved by the host for this exact agent.
export function submitted(raw, attachments) {
  if (attachments.length) {
    const [part] = attachments
    if (raw || attachments.length !== 1 || part.type !== 'file' || !/\.(mp4|wav|mp3)$/i.test(part.attachment?.name)) return
    return { name: basename(part.attachment.name), paths: [], files: [part.attachment] }
  }
  const [path] = mentions(raw)
  if (!path || ![`@${path}`, `@"${path}"`, `@“${path}”`].includes(raw)) return
  return { name: basename(path), paths: [{path}], files: [] }
}

// Desktop appends these as user-role messages. Never infer the source from
// reminder text: a real user can also type <system-reminder> or paste a path.
export function desktopContext(message) {
  return ['runtime-context', 'skill-catalog', 'time-context'].includes(message?.source?.kind) &&
    Array.isArray(message.content) && message.content.every(part => part.type === 'text')
}

// Desktop renders a chip but submits @path or @"path with spaces" in text.
// Never infer intent from the filename or pick among multiple sources.
export function autoVideo(content) {
  if (!Array.isArray(content) || content.some(p => !['text', 'file'].includes(p?.type))) return
  const files = content.filter(p => p.type === 'file')
  let text = content.filter(p => p.type === 'text').map(p => p.text).join('\n').trim()
  let request
  if (files.length) {
    if (text.includes('@') || !/\.mp4$/i.test(files[0].attachment?.name)) return
    request = submitted('', files)
  } else {
    if (text.indexOf('@') !== text.lastIndexOf('@')) return
    const match = /(?<![\w.])@(?:"([^"\r\n]+\.mp4)"|“([^”\r\n]+\.mp4)”|([^\s"“”`<>|?*，。；：！？、]+?\.mp4))(?=$|[\s,，。；;:：!！?？)）、]|\p{Script=Han})/iu.exec(text)
    if (!match) return
    request = submitted(`@"${match[1] || match[2] || match[3]}"`, [])
    text = text.replace(match[0], ' 视频 ')
  }
  if (!request || revoked(text) || /[`“”"]|^\s*[>\/]|\/astra\b|示例|举例|例如|命令|改名|重命名|整理|移动|删除|复制|转码|压缩|文件名|文件大小|视频大小|元数据|\b(?:example|rename|move|delete|organize|convert|compress|metadata)\b/imu.test(text)) return
  const prompt = text.replace(/\s+/g, '')
  if (/(?:不要|不用|不必|无需|不许|不得|别|禁止|勿|不允许|不准|拒绝|不想|不再|不能|不可以|不[发读看听传]|停止|暂停|撤销|仅本地|只在本地)(?!(?:深究|细讲|详细分析))/.test(prompt.replaceAll('能不能', '能否')) || /\b(?:not|never|without|don['’]t|no|offline|locally)\b/iu.test(text)) return
  if (/(?:看|听|读|播放|分析|描述|总结)(?:一下|看|听|下)?(?:这个|这段|视频的?)?(?:前|后|第|开头|结尾|最初|最后)(?:[\d.一二三四五六七八九十几]+(?:秒|分钟|帧)|部分|的?画面|的?声音)|(?:视频|画面|片中|片里|开头|结尾|旁白|字幕)(?:里|中|都|主要|到底|的|在|是|讲|说|放|有|出现|展示|演|了|着){0,8}(?:什么|啥|哪些|谁|哪种)|(?:请|帮我|直接)?(?:看一?看|看看|听听|总结一下|转写一下|讲解一下)(?:这个|这段|它)[。！？?！]*$/u.test(prompt)) return request
  if (/^(?:视频[，。；：、,]*)?(?:你能否?|请|请帮我|帮我)?(?:直接|原生)*(?:看一看|听一听|看看|听听|看一下|听一下|总结一下|看到|听到|看|听)(?:吗|么)?[。！？?！]*$/u.test(prompt)) return request
  if (/观看|看(?:看|一下|到|见|一看|下|完|懂)?(?:这(?:个|段)?|该|此|里面的|的)?(?:视频|画面|声画|音视频|内容)|听(?:听|一下|到|见|一听|下|懂)?(?:这(?:个|段)?|该|此|里面的|的)?(?:视频|声音|音频|旁白|录音|内容)|(?:总结|概括|描述|分析|解读|转写|识别)(?:一下|下)?(?:这(?:个|段)?|该|此)?(?:视频|画面|声画|音频|内容)|视频(?:里|中)?(?:讲了什么|说了什么|有什么|总结|内容是什么)|^(?:请|帮我|请帮我)?(?:看看|听听|看一下|听一下|总结一下)[。！？?！]*$/u.test(prompt) ||
      /\b(?:watch|listen to|summari[sz]e|describe|see|hear|transcribe)\s+(?:(?:this|the|that)\s+)?(?:video|audio|clip|视频)/iu.test(text)) return request
}

export function snapshot(ctx, session, { paths, files, name }) {
  const cwd = ctx.workingDirectory.get(session) || session.header.cwd
  const candidates = [...paths]
  for (const file of files) {
    if (!/^sha256:[a-f0-9]{64}$/.test(file.attachmentId)) return
    candidates.push({ path: ctx.attachments.fileHostPath(file), digest: file.attachmentId.slice(7),
      marker: ctx.llm.fileRequestText(file) })
  }
  // Even a re-grant of the same file must not reactivate old video IDs.
  const scope = `${session.id}:${randomUUID()}`
  const refs = bindSync(scope, cwd, candidates)
  if (refs.size !== candidates.length) return
  return {
    refs,
    audioFormat: name?.match(/\.(wav|mp3)$/i)?.[1].toLowerCase(),
    async valid() {
      const now = await bind(scope, cwd, candidates)
      return refs.size === now.size && [...refs].every(([id, ref]) => {
        const other = now.get(id)
        return other && other.file === ref.file && other.stamp === ref.stamp && other.digest === ref.digest
      })
    }
  }
}

// Preserve the original snapshot identity check, including the digest of a
// DSH attachment if present. Give the audio protocol a separate map sealed to
// the bytes selected here, rather than changing the refs captured by valid().
export async function snapshotAudio(ctx, session, { paths, files, name }, signal) {
  const binding = snapshot(ctx, session, {paths, files, name})
  if (!binding?.audioFormat || binding.refs.size !== 1) return
  const [[id, original]] = binding.refs
  const ref = {...original}
  const {digest, bytes, inlineBytes} = await audioIdentity(ref, binding.audioFormat, signal)
  ref.digest = digest
  if (!ref.digest || !await binding.valid()) return
  signal?.throwIfAborted()
  return {...binding, refs: new Map([[id, ref]]), audioInfo: {bytes, inlineBytes, source: files.length ? 'attachment' : 'path'}}
}

export const audioConfirmation = /^确认整份发送 ([0-9a-f]{32}) (.+)$/u

// DSH's file handle text includes the absolute read-only path and delegation
// guidance. Keep that information and one-time audio codes local, even on
// later ordinary turns after revocation. Never mutate the frozen Session.
export function redactHandles(ctx, session, body, keep, hideVideo = false) {
  if (!Array.isArray(body.input)) return false
  const markers = new Map()
  for (const msg of session.deriveMessages?.() ?? []) {
    if (msg.role !== 'user' || msg.source?.kind !== 'user') continue
    const explicit = command({type: 'user/message', surfaceOp: 'append', data: msg})?.files
    for (const {type, attachment: file} of msg.content) {
      if (type !== 'file') continue
      const kind = /\.(wav|mp3)$/i.test(file?.name) ? 'audio' : 'MP4'
      if (kind === 'MP4' && (!/\.mp4$/i.test(file?.name) || !(hideVideo || explicit?.includes(file)))) continue
      const marker = ctx.llm.fileRequestText(file)
      if (marker) markers.set(marker, `[Local ${kind} attachment; access requires a current grant.]`)
    }
  }
  let changed = false
  function hide(text) {
    if (typeof text !== 'string') return text
    const original = text
    for (const [marker, replacement] of markers) text = text.replaceAll(marker, replacement)
    text = text.replace(/确认整份发送 [0-9a-f]{32} /gu, '')
    changed ||= text !== original
    return text
  }
  for (const item of body.input) {
    if (item.role !== 'user' || item === keep) continue
    if (typeof item.content === 'string') item.content = hide(item.content)
    else for (const part of item.content ?? []) if (part.type === 'input_text') part.text = hide(part.text)
  }
  return changed
}
