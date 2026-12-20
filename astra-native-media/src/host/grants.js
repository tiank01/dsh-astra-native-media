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
export function redactHandles(ctx, session, body, keep) {
  if (!Array.isArray(body.input)) return false
  const markers = new Map()
  for (const msg of session.deriveMessages?.() ?? []) {
    if (msg.role !== 'user' || msg.source?.kind !== 'user') continue
    const request = command({type: 'user/message', surfaceOp: 'append', data: msg})
    const audio = msg.content.filter(p => p.type === 'file' && /\.(wav|mp3)$/i.test(p.attachment?.name))
    for (const [file, kind] of [...(request?.files ?? []).map(file => [file, 'MP4']), ...audio.map(p => [p.attachment, 'audio'])]) {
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
