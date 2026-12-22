import { randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import { audioIdentity, bind, bindSync, mentions, revoked } from '../media/index.js'

// This is the only user-facing recording format allowlist. Neither message
// text nor plugin settings can promote a decoder-supported format to it.
const publicAudioFormats = Object.freeze(['wav', 'mp3'])
const unopenedAudioFormats = Object.freeze(['m4a', 'webm', 'ogg', 'pcm', 'flac'])
const extension = name => typeof name === 'string' ? name.match(/\.([a-z0-9]+)$/iu)?.[1].toLowerCase() : undefined
export function publicAudioFormat(name) {
  const format = extension(name)
  return publicAudioFormats.includes(format) ? format : undefined
}
const grantable = name => extension(name) === 'mp4' || !!publicAudioFormat(name)
const recordingFormat = name => publicAudioFormat(name) ?? unopenedAudioFormats.find(format => extension(name) === format)
const referencePattern = suffix => String.raw`(?<![\w.@])@(?:"([^"\r\n]+)"|“([^”\r\n]+)”|([^@\s"“”\x60<>|?*，。；：！？、]+?\.${suffix})(?=$|[\s,，。；;:：!！?？)）、]|\p{Script=Han}))`
const refPattern = referencePattern(`(?:mp4|${[...publicAudioFormats, ...unopenedAudioFormats].join('|')})`)
const anyFileRef = referencePattern('[a-z0-9]+')
const fileChips = (text, pattern = refPattern) => Array.from(text.matchAll(new RegExp(pattern, 'giu')), m => ({marker:m[0], path:m[1] || m[2] || m[3]}))
const unopenedVideoFormats = new Set(['mov','mkv','webm'])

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
    if (raw || attachments.length !== 1 || part.type !== 'file' || !grantable(part.attachment?.name)) return
    return { name: basename(part.attachment.name), paths: [], files: [part.attachment] }
  }
  const [chip] = fileChips(raw)
  if (!chip || chip.marker !== raw || !grantable(chip.path)) return
  const {path} = chip
  return { name: basename(path), paths: [{path}], files: [] }
}

// Desktop appends these as user-role messages. Never infer the source from
// reminder text: a real user can also type <system-reminder> or paste a path.
export function desktopContext(message) {
  return ['runtime-context', 'skill-catalog', 'time-context'].includes(message?.source?.kind) &&
    Array.isArray(message.content) && message.content.length > 0 && message.content.every(part => part.type === 'text' && typeof part.text === 'string')
}

// Guidance is not permission. In particular, never resolve a directory, a
// pronoun, a past attachment or a model-discovered path into a new grant.
export function mediaQuestion(content) {
  const text = content.filter(p => p.type === 'text').map(p => p.text).join(' ')
  if (revoked(text) || /```|\/astra\b|插件|源码|代码|脚本|转码|改名|整理文件|删除|示例|仅本地|不要上传/u.test(text)) return
  if (/原生(?:音)?视频|视频.{0,16}原生|(?:目录|文件夹).{0,8}视频|视频(?:的)?(?:后半段|前半段|演示)|(?:看|分析|总结|对比|核对|理解)(?:一下|看)?(?:这个|这段|刚才的)?视频|(?:只|仅)(?:测|测试)原生(?!音频|录音)/u.test(text)) return 'video'
  if (/原生(?:音频|录音)|(?:听|转写|分析)(?:一下|听)?(?:这个|这份|这段|刚才的)?(?:音频|录音)/u.test(text)) return 'audio'
}

export function nativeOnly(content) {
  const text = content.filter(p => p.type === 'text').map(p => p.text).join(' ').replace(/@(?:"[^"]*"|“[^”]*”|\S+?\.mp4)/giu, '').replace(/\s+/g, '')
  return /(?:只|仅)(?:允许|使用|用|测|测试|尝试|走|限)(?:用)?原生|(?:只|仅)原生|原生.*(?:仅|只)(?:作|做)?测试|(?:仅|只)(?:作|做)?测试.*原生|(?:不要|不用|禁止)(?:回退|用普通工具|用脚本抽帧)/u.test(text)
}

const videoPath = /(?<![\w.])@(?:"([^"\r\n]+\.mp4)"|“([^”\r\n]+\.mp4)”|([^\s"“”`<>|?*，。；：！？、]+?\.mp4))(?=$|[\s,，。；;:：!！?？)）、]|\p{Script=Han})/iu
export const mediaReference = text => videoPath.test(text) || fileChips(text, anyFileRef).some(chip =>
  grantable(chip.path) || recordingFormat(chip.path) || unopenedVideoFormats.has(extension(chip.path)))

export function multipleVideos(content) {
  const text = content.filter(p => p.type === 'text').map(p => p.text).join('\n')
  const chips = fileChips(text).filter(chip => extension(chip.path) === 'mp4')
  const files = content.filter(p => p.type === 'file' && extension(p.attachment?.name) === 'mp4')
  if (chips.length + files.length < 2) return false
  const prose = chips.reduce((value, chip) => value.replace(chip.marker, ' '), text)
  return !videoNonTask(prose) && !videoFileTask(text) && !videoRefusal(prose)
}

// Bind read restrictions to their direct action (“不要猜测无法读取的片段”
// constrains the answer). For transmission, fail closed whenever a refusal
// precedes a transfer verb in the same clause, including qualified routes.
const mediaObject = '(?:(?:全部|整个|任何|本|该|[这那](?:个|段|份|部)?|(?:上面|刚才)的)?(?:MP4|视频|录音|音频|附件|文件|媒体|原件|原片|画面|片段|片子|音轨|数据|声画|声音|内容|它们?)(?:的(?:文件|原件|画面|音轨|内容|数据))?)'
const readModifiers = '(?:再|去|继续|直接|擅自|自行|自动|尝试|你们?)*'
const readAction = `(?:访问|读取|播放|观看|解码|抽帧|(?:用|使用)(?:原生视频(?:理解|读取|功能)?|${mediaObject}$)|(?:[看听读]|看到|分析|处理|识别)(?=$|${mediaObject}))`
const transferAction = new RegExp(`上传|发送|转发|外[传发]|分享|提交|转交|交给|传输|交(?:到|至)(?:云端|外部|线上)|离开(?:本[地机]|(?:这台|当前)?设备)|联网|发(?:给|出|走|到|至)|传(?:给|出|到|至)|[发传](?=$|${mediaObject})`, 'iu')
const mediaNegation = '(?:不要|不用|不必|无需|不许|不得|禁止|勿|不允许|不准|拒绝|不想|不希望|不同意|不让|不再|不能|不可(?:以)?|未授权|(?<![区识分差特类级个判辨告])别|部分别|不)'
const refusalStart = new RegExp(mediaNegation, 'gu')
const deniedRead = new RegExp(`${mediaNegation}${readModifiers}(?:(?:把|将)${mediaObject}${readModifiers})?${readAction}`, 'iu')
const deniedRemote = new RegExp(`${mediaNegation}${readModifiers}(?:(?:把|将|让)${mediaObject}${readModifiers})?(?:上网|联网|出境|对外提供|(?:在|用)?云端(?:分析|处理|读取|解码))`, 'iu')
const restrictedLocal = new RegExp(`^(?:请|要求|必须)?${mediaObject}?限(?:在|于)?(?:本[地机]|离线)(?:处理|读取|解码|运行|$)`, 'iu')
const refusedRemote = /\b(?:no\s+(?:network|internet|cloud)|(?:remotely|over (?:the )?network)\s+is\s+(?:not allowed|prohibited)|keep (?:this|the) (?:file|audio|recording|video|attachment) on (?:this|my) (?:machine|device))\b/iu
const readPoint = '第?[0-9一二两三四五六七八九十]{1,6}(?:[:：][0-9]{1,2}){0,2}(?:秒|分钟|段)?'
const readRegion = `(?:(?:视频|画面|录音|音频)的?)?(?:(?:前半|后半|中间)(?:这段|这一段|段|部分)?|前面|后面|开头|结尾|片头|片尾|(?:最前|最后|前|后|第)[0-9一二两三四五六七八九十]{1,6}(?:秒|分钟|段)|${readPoint}(?:[-–—至到]${readPoint}(?:之间|以外|内)?|内|前|后|以外)|(?:片内)?(?:声音|音轨|画面))(?:的?(?:视频|片段|内容|画面|声音))?`
const readVerb = '(?:读取|访问|观看|播放|解码|抽帧|分析|看|听|读)'
// Require an explicit prohibition directly governing a range or track. A
// positive remainder may follow immediately (不要读前半段只看后半段).
const rangeDenial = '(?:请)?(?:不要|禁止|不许|不得|不允许|勿|(?<!能)不能|(?<![区识分差特类级个判辨告])别)(?:去|尝试|再)?'
const nextReadClause = `(?=$|(?:但|而)?(?:只|仅)(?:需|要|能)?${readVerb})`
const readExclusion = new RegExp(`(?:${rangeDenial}${readVerb}${readRegion}|${readRegion}${rangeDenial}${readVerb})${nextReadClause}`, 'u')
const englishReadExclusion = /^(?:please\s+)?(?:do not|don['’]t|must not|never|cannot|can['’]t)\s+(?:read|access|watch|play|listen to|decode|analy[sz]e)\s+(?:the\s+)?(?:(?:first|last)\s+(?:\d{1,6}\s+(?:seconds?|minutes?)|half)|middle(?: section)?|audio track|sound|video frames)\.?$/iu
const refusalClauses = /[，,；;。！？!?\r\n]+/u

// Only discard exact fallback clauses, not a refusal in the same message.
export function videoRefusal(text) {
  text = text.replace(videoPath, ' ')
  if (text.split(refusalClauses).some(clause => englishReadExclusion.test(clause.trim()) || readExclusion.test(clause.replace(/\s+/gu, '')))) return true
  const clauses = text.replace(/\s+/gu, '').replaceAll('能不能', '能否').split(/[，,；;。！？!?]/u)
  return clauses.some(clause => {
    if (/^(?:不要|不用|禁止)(?:回退|用普通工具|用脚本抽帧)$/u.test(clause)) return false
    // “Do not omit the upload step” restricts the answer, not the action.
    for (const refusal of clause.matchAll(refusalStart)) {
      const after = clause.slice(refusal.index + refusal[0].length)
      if (/^(?:遗漏|省略|漏掉)/u.test(after)) continue
      if (transferAction.test(after)) return true
      break
    }
    return (
      deniedRead.test(clause) || deniedRemote.test(clause) || restrictedLocal.test(clause) || /^(?:请)?别$|(?:仅|只)(?:限|能|许|允许)?(?:在?本[地机]|离线)/u.test(clause) ||
      /(?:停止|停下|暂停|撤销)(?=$|观看|读取|上传|发送|播放|分析|处理|访问|授权)|收回授权|^(?:请|要求|必须|就)?(?:在?本[地机]|离线)处理|保持离线/u.test(clause))
  }) || refusedRemote.test(text) ||
    /\b(?:(?:do\s+not|don['’]t|never|must\s+not|cannot|can['’]t|without|no|not\s+(?:allowed\s+to|for))\s+(?:(?:ever|directly|automatically|actually|further|any|explicitly|externally|media|video|file|external|third-party|cloud|should\s+be|under\s+any\s+circumstances|for\s+any\s+reason)\s+)*(?:upload\w*|send\w*|shar\w*|read\w*|watch\w*|listen\w*|play\w*|process\w*|expos\w*|access\w*|transmi\w*|network)|(?:upload\w*|shar\w*|transmi\w*)\s+(?:is|are)\s+(?:not\s+allowed|forbidden|prohibited)|(?:local(?:ly)?|on-device)\s+only|only\s+(?:local(?:ly)?|on-device)|keep .{1,40} local|offline|revoke|stop\s+(?:reading|watching|uploading|sending))\b/iu.test(text)
}

// Keep file-management and plugin-development requests out of automatic
// access without treating words such as “整理” or “代码” as refusal signals.
const fileQuantity = '(?:这|那)?(?:[一二两三四五六七八九十多几]+|[0-9]+)[个份段部]'
const fileObject = `(?:它们?|(?:这[个段份部]|该|此|这些|${fileQuantity})?(?:MP4|视频文件|录音文件|文件夹?|附件|视频|录音))`
const fileOperation = '(?:重命名|改名|改个名字|换个名字|删除|删掉|移动|复制|转码|压缩|剪辑|提取音轨|抽帧)'
const fileAction = new RegExp(`^(?:(?:把|将|给|对)${fileObject})?(?:${fileOperation}(?:一下)?(?:${fileObject})?(?:$|[为成到].+)|整理(?:一下)?(?:${fileObject})?(?:$|到.*(?:目录|文件夹)$))`, 'iu')
// Calculating or checking these file properties does not ask to read media.
const fileDigest = '(?:(?:文件)?(?:校验[值和]|哈希(?:值)?)|SHA-?256)'
const fileAttribute = new RegExp(`^(?:这[个段份部]的?)?(?:(?:文件|附件|视频)的)?(?:文件名|文件大小|视频大小|文件格式|文件属性|元数据|${fileDigest}|码率|分辨率|时长)(?:(?:是|有)?(?:多少|什么|多大|多久))?$`, 'iu')
const groupedAttribute = new RegExp(`^${fileObject}的?(?:大小|名称|格式|属性|元数据|${fileDigest}|码率|分辨率|时长)(?:(?:是|有)?(?:多少|什么|多大|多久))?$`, 'iu')
const checksumAction = new RegExp(`^计算(?:一下)?(?:${fileObject}的?)?${fileDigest}$`, 'iu')
function fileQuestion(text, pattern) {
  // A list of adjacent chips is a single object for file management only.
  // Count every individual chip separately for the media eligibility limit.
  const groups = []
  for (const match of text.matchAll(new RegExp(pattern,'giu'))) {
    const start = match.index, end = start + match[0].length, last = groups.at(-1)
    if (last && /^\s*(?:和|与|以及?|、|，|,)?\s*$/u.test(text.slice(last.end,start))) last.end = end
    else groups.push({start,end})
  }
  let at = 0, prose = ''
  for (const {start,end} of groups) {
    const before = text.slice(at,start)
    prose += before + (/[把将给对]\s*$/u.test(before) || /^\s*的/u.test(text.slice(end)) ? '文件' : ' ')
    at = end
  }
  return prose + text.slice(at)
}
export function videoFileTask(text, pattern = refPattern) {
  // Use the same file-object normalization as recording requests. A chip can
  // own a file attribute without turning a question about its contents into one.
  const prompt = fileQuestion(text, pattern).trim()
  const clauses = prompt.replace(/\s+/gu, '').split(/[，,。；;：:！？!?]|并(?:且)?/u)
  if (clauses.some(clause => {
    const action = clause.replace(/^(?:请你?|帮我|麻烦你?|只(?:需|要)?|仅|先)+/u, '')
    const attribute = action.replace(/^(?:查(?:看|询)?|检查|看看?|获取|读取|提取|列出|对比|比较|告诉我)(?:一下)?/u, '')
    return fileAction.test(action) || checksumAction.test(action) || fileAttribute.test(attribute) || groupedAttribute.test(attribute) || /^(?:这个|这份|该|此)?(?:文件|附件|视频)(?:有多大|多大|多长|多久|占多少空间)$/u.test(action)
  })) return true
  const action = prompt.replace(/^(?:please\s+|(?:can|could|would) you\s+|(?:just|only)\s+)*/iu, '')
  return /^(?:rename|move|delete|copy|organize|convert|compress)(?:\s+(?:(?:this|the|that)\s+)?(?:file|video|attachment|it|mp4)|\s+[^\s]+\.mp4)?(?=$|[.!?,;]|\s+(?:to|as)\b)/iu.test(action) ||
    /^(?:check|show(?: me)?|tell me|read|extract|what(?:'s| is))\s+(?:the\s+)?(?:file size|file name|file properties|metadata|checksum|duration)(?=$|[.!?,;])/iu.test(action)
}

const greeting = /^(?:[你您]好(?:呀|啊)?|大家好|早安|晚安|在吗|谢谢[你您]?|多谢|再见|(?:hi|hey|hello)(?: there)?|thanks|thank you|bye|good (?:morning|evening|night))$/iu
function videoNonTask(prose) {
  const prompt = prose.trim()
  const bare = prompt.replace(/^[\s\p{P}\p{S}]+|[\s\p{P}\p{S}]+$/gu, '')
  if (!/[\p{L}\p{N}]/u.test(bare) || bare.split(/[，,。！？!?；;]+/u).every(part => greeting.test(part.trim()))) return true
  if (/^\s*[>/]|```|~~~|\/astra\b|^(?:"[^"\n]+"|“[^”\n]+”|'[^'\n]+'|‘[^’\n]+’|`[^`\n]+`)[\s\p{P}]*$/imu.test(prompt)) return true
  const task = bare.replace(/^(?:只测原生[，,。；;：:!?！？\s]+)?(?:请你?|帮我|麻烦你?)*/u, '').trim()
  return /^(?:示例|例如|举例|命令\s*[：:]|command\s*:|(?:for example|example|sample command)\b)/iu.test(task) ||
    /^(?:(?:修改|改进|开发|实现|调试|写|编写|讨论|分析)(?:Astra\s*|原生(?:音)?视频(?:理解|功能)?|视频转码)?(?:插件|源码|脚本|命令行|正则|触发词|测试用例|代码|的实现)|原生视频(?:理解|功能|插件)(?:是什[么麼]|怎么实现|如何实现|的实现))/iu.test(task)
}

// Desktop renders a chip but submits @path or @"path with spaces" in text.
// One explicit MP4 and a real task offer capability. The model, not a
// wording whitelist, decides whether the task needs any native video read.
export function autoVideo(content) {
  if (!Array.isArray(content) || content.some(p => p?.type !== 'file' && (p?.type !== 'text' || typeof p.text !== 'string'))) return
  const files = content.filter(p => p.type === 'file')
  const text = content.filter(p => p.type === 'text').map(p => p.text).join('\n').trim()
  let request, prose = text
  if (files.length) {
    if (files.length !== 1 || text.includes('@') || typeof files[0].attachment?.name !== 'string' || !/\.mp4$/i.test(files[0].attachment.name)) return
    request = submitted('', files)
  } else {
    if (text.indexOf('@') !== text.lastIndexOf('@')) return
    const match = videoPath.exec(text)
    if (!match) return
    // A reference displayed as literal code is not a Desktop file chip.
    if ((text.slice(0, match.index).match(/`/g)?.length ?? 0) % 2) return
    request = submitted(`@"${match[1] || match[2] || match[3]}"`, [])
    prose = text.slice(0, match.index) + ' ' + text.slice(match.index + match[0].length)
  }
  if (!request || /[\p{Cc}\p{Cf}]/u.test(request.name) || videoRefusal(prose) || videoNonTask(prose) || videoFileTask(text)) return
  return request
}

// A scoped explanation is allowed only for an otherwise eligible single MP4.
// The simplified text is a classification probe, never a grant or a rewrite.
export function restrictedVideoRead(content) {
  const text = content.filter(p => p.type === 'text').map(p => p.text).join('\n')
  if (!(text.includes('@') && /\.mp4/iu.test(text)) && !content.some(p => p.type === 'file' && extension(p.attachment?.name) === 'mp4')) return false
  if (/`|^\s*[>\/]/mu.test(text) || videoFileTask(text, anyFileRef)) return false
  const chips = fileChips(text, anyFileRef)
  const prose = chips.reduce((value, chip) => value.replace(chip.marker, ' '), text)
  if (!videoRefusal(prose) || /(?:普通|本地)工具|脚本|(?:在)?本[地机](?:裁剪|裁出|剪出|剪辑|截取)|\b(?:ordinary|local) tools?\b|\b(?:ffmpeg|script)\b/iu.test(prose)) return false
  let matched = false
  const remaining = prose.split(refusalClauses).map(clause => {
    if (englishReadExclusion.test(clause.trim())) { matched = true; return '' }
    // Remove only the range exclusion, keeping the actual task on either side.
    // Regex matching ignores spaces, but the remainder keeps its original words.
    const compact = clause.replace(/\s+/gu,'')
    const match = readExclusion.exec(compact)
    if (!match) return clause
    matched = true
    let first, last, at = 0
    for (let i = 0; i < clause.length; i++) {
      if (/\s/u.test(clause[i])) continue
      if (at === match.index) first = i
      if (++at === match.index + match[0].length) { last = i + 1; break }
    }
    return clause.slice(0, first) + ' ' + clause.slice(last)
  }).join('，')
  if (!matched || videoRefusal(remaining)) return false
  return !!autoVideo([...content.filter(p => p.type !== 'text'), {type:'text', text:[...chips.map(c => c.marker), remaining].join(' ')}])
}

export function audioRefusal(text) {
  // Remove chips so filenames such as “仅本地.wav” are not interpreted as prose.
  const prose = text.replace(new RegExp(refPattern, 'giu'), ' ')
  return revoked(prose) || videoRefusal(prose) || /(?:禁止|不要|不同意|未经许可|未授权|不许)[^，；。！？\r\n]{0,30}(?:出境|离开(?:本地|设备)|交[到付]|移交)/u.test(prose)
}

const listenTask = /听(?!说|课|觉)|转写|转(?:成)?文字|逐字稿|\b(?:listen|transcribe|transcript)\b/iu
const analysisTask = /总结|概括|分析|识别|翻译|(?:录音|音频)里(?:有什么|是什么)|\b(?:analy[sz]e|summari[sz]e|translate|identify)\b/iu
const recordingTarget = /录音|(?:独立|这个|这份|这段|单独的?)音频|原生音频|\b(?:recording|audio)(?!\s+track\b)\b/iu
const videoTarget = /视频|画面|影像|片内|\b(?:video|footage|frames?)\b/iu

// An otherwise eligible video task is refused rather than silently reducing
// the supplied sources to one file. This never creates a grant; valid MP4
// tasks still use autoVideo(), and explicit recording intent stays separate.
export function rejectedVideoInput(content) {
  const text = content.filter(p => p.type === 'text').map(p => p.text).join('\n')
  const sourceText = text.replace(/(?<!`)`[^`\r\n]*`(?!`)/gu, ' ')
  const chips = fileChips(sourceText, anyFileRef)
  const files = content.filter(p => p.type === 'file')
  const formats = [...chips.map(chip => extension(chip.path)), ...files.map(p => extension(p.attachment?.name))]
  if (!formats.some(format => format === 'mp4' || unopenedVideoFormats.has(format))) return
  const prose = chips.reduce((value, chip) => value.replace(chip.marker, ' '), sourceText)
  if (videoNonTask(prose) || videoFileTask(sourceText, anyFileRef)) return
  const mixed = formats.length > 1 || content.some(p => p.type !== 'text' && p.type !== 'file')
  if (mixed) {
    if (videoRefusal(prose)) return {refused:true}
    // Preserve the dedicated multi-MP4 guidance for its existing case.
    if (formats.length > 1 && formats.every(format => format === 'mp4') && content.every(p => p.type === 'text' || p.type === 'file')) return
    return {mixed:true}
  }
  const format = formats[0]
  if (!unopenedVideoFormats.has(format)) return
  if (videoRefusal(prose)) return {refused:true}
  // WebM is a container, not evidence of a video or a standalone recording.
  return {format, ambiguous:format === 'webm' && !videoTarget.test(prose)}
}

function recordingFileTask(question) {
  const generic = question.replace(/(?:录音|音频)(?:文件)?(?!文件|里|中)|\b(?:recording|audio(?: file)?)\b/giu,
    name => /^\w/u.test(name) ? 'file' : '文件')
  return videoFileTask(generic) || /^(?:请|请帮我|帮我)?\s*(?:只(?:需|要)?|仅)?\s*(?:查(?:看|询)?|检查|获取|分析)?(?:一下)?\s*(?:(?:这[份段个]|该)?文件\s*的?\s*)?(?:采样率|码率|元数据|文件格式|文件大小|文件名|属性)(?:是多少|是多少呀|是什么|是多少字节)?[？?。]?$/u.test(generic.trim())
}

// Classify the human's standalone-recording task, not the file's contents.
// An unsupported source has a distinct outcome from “no task”. In particular
// WebM can be video; never infer a recording request from that suffix alone.
export function recordingRequest(content) {
  if (!Array.isArray(content)) return
  const files = content.filter(p => p.type === 'file')
  const text = content.filter(p => p.type === 'text' && typeof p.text === 'string').map(p => p.text).join('\n')
  if (/`|^\s*[>/]|确认整份发送|^(?:请\s*)?(?:示例|例如|修改(?:插件|脚本)|(?:for example|example)\b)/imu.test(text)) return
  const chips = fileChips(text)
  const formats = [...new Set([...files.map(p => recordingFormat(p.attachment?.name)), ...chips.map(chip => recordingFormat(chip.path))].filter(Boolean))]
  if (!formats.length) return
  const question = text.replace(new RegExp(refPattern, 'giu'), '').trim()
  if (videoNonTask(question) || recordingFileTask(fileQuestion(text, refPattern)) || /^(?:(?:这[份段个]|该|此)?(?:录音|音频|附件|文件)|(?:this|the|a) (?:recording|audio|attachment|file))[\s。.!！]*$/iu.test(question)) return
  const hasVideoTarget = videoTarget.test(question), hasRecordingTarget = recordingTarget.test(question)
  const alsoVideo = files.some(p => extension(p.attachment?.name) === 'mp4') || chips.some(chip => extension(chip.path) === 'mp4')
  // A standalone audio suffix supplies context for a genuine task without
  // any special verbs. With ambiguous WebM or video alongside it, require a
  // clear recording target or a request to listen/transcribe without video cues.
  const standalone = !alsoVideo && (!hasVideoTarget || !formats.includes('webm')) && formats.some(f => f !== 'webm')
  const mixedComparison = alsoVideo && !hasVideoTarget && /比较|对比|区别|差异|\b(?:compare|contrast|differs?|differences?)\b/iu.test(question)
  if (!standalone && !mixedComparison && !(hasRecordingTarget && (analysisTask.test(question) || listenTask.test(question)) ||
        !hasVideoTarget && (hasRecordingTarget || listenTask.test(question)))) return
  const refused = audioRefusal(question)
  if (refused) return {refused:true}
  const unsupported = formats.filter(format => !publicAudioFormats.includes(format))
  if (unsupported.length) return {unsupported}
  if (files.length + chips.length !== 1 || (text.match(/@/g) ?? []).length !== chips.length ||
      content.some(p => !['text','file'].includes(p?.type))) return {mixed:true}
  const request = submitted(chips[0]?.marker ?? '', files)
  if (!request || !publicAudioFormat(request.name) || /[\p{Cc}\p{Cf}]/u.test(request.name)) return
  return {request,question}
}

// A candidate prompts the human; it does not authorize a recording or route.
export function audioCandidate(content) {
  const candidate = recordingRequest(content)
  if (candidate?.request) return candidate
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
    audioFormat: publicAudioFormat(name),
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

const wireText = item => typeof item?.content === 'string' ? item.content :
  Array.isArray(item?.content) ? item.content.filter(p => p.type === 'input_text').map(p => p.text).join('') : undefined

function userOccurrences(messages, input) {
  const users = input.filter(item => item.role === 'user'), pairs = new Map()
  let at = 0, leadingSystem = true
  for (const msg of messages) {
    if (msg.role === 'system') {
      // Some routes render in-history system updates as literal user notices.
      const notice = msg.content.filter(p => p.type === 'text').map(p => p.text).join('\n\n').trim()
      if (!leadingSystem && notice && wireText(users[at]) === `<system-reminder>\n${notice.replaceAll('</system-reminder>','<\\/system-reminder>')}\n</system-reminder>`) at++
      continue
    }
    leadingSystem = false
    if (msg.role !== 'user' || !msg.content.some(p => ['image','file'].includes(p.type) || p.type === 'text' && p.text.length)) continue
    const item = users[at++]
    if (!item || (item.id != null && item.id !== msg.id)) return new Map()
    pairs.set(msg,item)
  }
  return at === users.length ? pairs : new Map()
}

// DSH's file handle text includes the absolute read-only path and delegation
// guidance. Keep that information and one-time audio codes local, even on
// later ordinary turns after revocation. Never mutate the frozen Session.
export function redactHandles(ctx, session, body, keep, hideVideo = false, historicVideo = false) {
  if (!Array.isArray(body.input)) return false
  const markers = new Map()
  const scopedMarkers = new Map()
  const rejectedItems = new Map()
  const unmatchedRejected = new Map()
  const messages = session.deriveMessages?.() ?? []
  let occurrences
  for (const msg of messages) {
    if (msg.role !== 'user' || msg.source?.kind !== 'user') continue
    const explicit = command({type: 'user/message', surfaceOp: 'append', data: msg})?.files
    const recording = recordingRequest(msg.content)
    const rejected = rejectedVideoInput(msg.content)
    const restricted = !rejected && restrictedVideoRead(msg.content)
    const refused = !recording && audioRefusal(msg.content.filter(p => p.type === 'text').map(p => p.text).join('\n'))
    if (recording || refused || rejected || restricted) {
      // Scope these replacements to the recorded request text. A later normal
      // file operation on the same file must retain its own Desktop reference.
      const refs = new Map()
      const wire = msg.content.map(p => {
        if (p.type === 'text') {
          for (const {path,marker} of rejected || restricted ? fileChips(p.text, anyFileRef) : recording ? fileChips(p.text) : []) if (rejected || restricted || recordingFormat(path)) {
            refs.set(marker, rejected ? '[Rejected local file reference]' : restricted ? '[本轮未授权的本地 MP4 引用]' : '[Local audio reference; access requires a current grant.]')
          }
          return p.text
        }
        if (p.type !== 'file') return ''
        const marker = ctx.llm.fileRequestText(p.attachment)
        if (marker && (rejected || restricted || recordingFormat(p.attachment.name))) refs.set(marker,
          rejected ? '[Rejected local attachment]' : restricted ? '[本轮未授权的本地 MP4 附件]' : '[Local audio attachment; access requires a current grant.]')
        return marker
      }).join('')
      if (rejected || restricted) {
        occurrences ??= userOccurrences(messages,body.input)
        const item = occurrences.get(msg)
        if (item && wireText(item) === wire) rejectedItems.set(item,refs)
        else if (rejected && refs.size) unmatchedRejected.set(wire,refs)
      } else if (refs.size) scopedMarkers.set(wire,refs)
    }
    if ((historicVideo && autoVideo(msg.content)?.paths.length) || (hideVideo && multipleVideos(msg.content))) {
      // The adapter still serializes the original human prose. Hide just the
      // previous Desktop MP4 chip, without caching the path or rewriting chat.
      for (const part of msg.content) if (part.type === 'text') {
        for (const {marker, path} of fileChips(part.text)) if (extension(path) === 'mp4') {
          markers.set(marker, '[Local MP4 reference; access requires a current grant.]')
        }
      }
    }
    for (const {type, attachment: file} of msg.content) {
      if (type !== 'file') continue
      const kind = publicAudioFormat(file?.name) ? 'audio' : 'MP4'
      if (kind === 'MP4' && (!/\.mp4$/i.test(file?.name) || !(hideVideo || historicVideo || explicit?.includes(file)))) continue
      const marker = ctx.llm.fileRequestText(file)
      if (marker) markers.set(marker, `[Local ${kind} attachment; access requires a current grant.]`)
    }
  }
  let changed = false
  function hide(text, recording) {
    if (typeof text !== 'string') return text
    const original = text
    for (const [marker, replacement] of markers) text = text.replaceAll(marker, replacement)
    if (recording) for (const [marker, replacement] of recording) text = text.replaceAll(marker, replacement)
    text = text.replace(/确认整份发送 [0-9a-f]{32} /gu, '')
    changed ||= text !== original
    return text
  }
  for (const item of body.input) {
    if (item.role !== 'user' || item === keep) continue
    const rejected = rejectedItems.get(item)
    if (typeof item.content === 'string') item.content = hide(item.content,
      rejected ?? unmatchedRejected.get(item.content) ?? scopedMarkers.get(item.content))
    else if (Array.isArray(item.content)) {
      const parts = item.content.filter(part => part.type === 'input_text')
      const joined = parts.map(part => part.text).join('')
      const scoped = scopedMarkers.get(joined)
      const unmatched = unmatchedRejected.get(joined)
      if (rejected || (scoped && parts.length === item.content.length)) {
        // A reference may span several input_text parts. The adapter's
        // verified serialized text, not its incidental chunking, is the key.
        const cleaned = hide(joined, rejected ?? scoped)
        if (rejected && parts.length !== item.content.length) changed = true
        if (rejected || cleaned !== joined) item.content = [{type:'input_text', text:cleaned}]
      } else if (unmatched) {
        // Without a verified occurrence, sanitize exact combined text only.
        // Do not discard any image based on another message's matching words.
        const cleaned = hide(joined,unmatched)
        if (cleaned !== joined) item.content = item.content.flatMap(part =>
          part === parts[0] ? [{type:'input_text',text:cleaned}] : part.type === 'input_text' ? [] : [part])
      } else for (const part of parts) part.text = hide(part.text, scoped)
    }
  }
  return changed
}

// A rejected multi-video current turn may have no derived surface yet. The
// verified guidance path already removes native data; hide its literal chips too.
export function redactVideoChips(text) {
  return typeof text === 'string' ? fileChips(text).filter(chip => extension(chip.path) === 'mp4')
    .reduce((value, chip) => value.replaceAll(chip.marker, '[Unselected local MP4]'), text) : text
}

// Only a verified current user occurrence can describe its source as bound.
// This is a text hint, not an authorization; the existing reference is kept
// untouched. Do not infer selection from identical history or file names.
export function markAutomaticVideo(body, userItem, human, refs, original) {
  const attached = []
  for (const item of body.input) for (const part of Array.isArray(item.content) ? item.content : []) {
    if (part.type === 'input_video_reference') attached.push({item,part})
  }
  const ref = attached[0]
  if (attached.length !== 1 || refs.size !== 1 || ref.item !== userItem || userItem.role !== 'user' ||
      ref.part.execution !== 'client' || !refs.has(ref.part.video_id) || wireText(userItem) !== original ||
      !userItem.content.every(part => part.type === 'input_text' || part === ref.part)) return false
  const label = '[本轮已绑定的视频：使用同一消息中的原生视频引用。]'
  const {marker} = refs.get(ref.part.video_id)
  const files = human.content.filter(part => part.type === 'file')
  let text
  if (files.length) {
    const format = substitute => human.content.map(part => part.type === 'file' ? substitute : part.text).join('')
    if (files.length !== 1 || !marker || format(marker) !== original) return false
    text = format(label)
  } else {
    const chip = videoPath.exec(original)
    if (!chip || (chip[1] || chip[2] || chip[3]) !== marker) return false
    text = original.slice(0,chip.index) + label + original.slice(chip.index + chip[0].length)
  }
  userItem.content = [{type:'input_text',text}, ref.part]
  return true
}

export function redactAutomaticVideoPaths(messages, body, keep) {
  const candidates = new Set()
  for (const message of messages) {
    if (message.role !== 'user' || message.source?.kind !== 'user' || !autoVideo(message.content)?.paths.length) continue
    candidates.add(message.content.map(part => part.text).join(''))
  }
  for (const item of body.input) {
    if (item.role !== 'user' || item === keep) continue
    if (typeof item.content === 'string') {
      if (candidates.has(item.content)) item.content = redactVideoChips(item.content)
    } else if (item.content?.every(part => part.type === 'input_text' || part.type === 'input_video_reference')) {
      const text = item.content.filter(part => part.type === 'input_text').map(part => part.text).join('')
      if (candidates.has(text)) {
        item.content = [{type:'input_text', text:redactVideoChips(text)}, ...item.content.filter(part => part.type === 'input_video_reference')]
      }
    }
  }
}
