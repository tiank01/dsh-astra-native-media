import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {autoVideo, desktopContext, markAutomaticVideo, rejectedVideoInput, submitted} from '../astra-native-media/src/host/grants.js'

// Exercise the command boundary of the actual browser script without rendering,
// installing a plugin, or emulating React, the DOM or a DSH session.
const source = readFileSync(new URL('../astra-native-media/client.js', import.meta.url), 'utf8')
const helpers = source.slice(source.indexOf('const copy ='), source.indexOf('function Report('))
const {copy, grantLine, audioLine, reviewKey, copyAudio, begin, execute, shouldRemind, reportRows, reportLabel, watchStatus, statusChannel, reloadActions, freshCommandView, disconnectedView} = runInNewContext(`${helpers}\n;({copy,grantLine,audioLine,reviewKey,copyAudio,begin,execute,shouldRemind,reportRows,reportLabel,watchStatus,statusChannel,reloadActions,freshCommandView,disconnectedView})`)
const client = executeFn => ({remote: {commands: {execute: executeFn}}})
const t = key => key

test('client is lazy, session-keyed, has a fixed optional link and no polling', () => {
  let module
  runInNewContext(source, {window: {__ModuleLoader__: {load: definition => { module = definition }}}})
  assert.equal(module.id, '@local/dsh-astra-native-media')
  assert.equal(typeof module.factory, 'function')
  assert.match(source, /key: sessionId/)
  assert.doesNotMatch(source, /\b(?:setInterval|setTimeout|fetch|XMLHttpRequest|localStorage|sessionStorage)\b/)
  assert.deepEqual(source.match(/https?:\/\/[^']+/g), ['https://github.com/tiank01/astra-av-probe'])
  assert.match(source, /referrerPolicy: 'no-referrer'/)
})

test('a blank session shows only fresh local check feedback, not raw command text', () => {
  const {blankFeedbackBaseline, blankFeedback} = runInNewContext(`${helpers}\n;({blankFeedbackBaseline, blankFeedback})`)
  const node = (seq, text) => ({kind:'command',data:{name:'astra',seq,outcome:text ? {kind:'success',text} : null}})
  const old = node(4,'本地自检：通过。')
  const baseline = blankFeedbackBaseline(old)
  assert.equal(blankFeedback(baseline,old).label,null)
  const pending = blankFeedback(baseline,node(5))
  const failed = blankFeedback(pending,node(5,'private details\n本地自检：未通过。'))
  assert.equal(failed.label,'firstCheckFail')
  assert.doesNotMatch(JSON.stringify(failed),/private details/)
  assert.equal(blankFeedback(failed,node(6,'上次本地自检：未通过。')).label,'firstStatusFail')
})

test('only the authorized occurrence of a repeated MP4 reference gets a selected hint', () => {
  const path = 'sample clip.mp4', original = `@"${path}" 请比较首尾画面`
  const human = {content:[{type:'text',text:original}]}
  const text = {type:'input_text', text:original}
  const ref = {type:'input_video_reference',video_id:'current',execution:'client'}
  const item = {role:'user',content:[text,ref]}, old = {role:'user',content:[text]}
  const body = {input:[old,item]}, refs = new Map([['current',{marker:path}]])
  assert.equal(markAutomaticVideo(body,old,human,refs,original),false)
  assert.equal(markAutomaticVideo(body,item,human,refs,original),true)
  assert.match(item.content[0].text,/本轮已绑定的视频/)
  assert.doesNotMatch(item.content[0].text,/sample clip|Unselected|requires a current grant/)
  assert.equal(item.content[1],ref)
  assert.equal(old.content[0].text,original)
})

test('file checks and explicit restrictions are not video requests; mixed tasks are refused', () => {
  const input = text => [{type:'text',text:`@sample.mp4 ${text}`}]
  for (const text of ['计算校验值','不要读取中间部分','仅本地处理，不要发送']) assert.ok(!autoVideo(input(text)))
  assert.ok(autoVideo(input('请对比开头与结尾的画面和声音')))
  assert.ok(rejectedVideoInput(input('@second.wav 请比较两份内容'))?.mixed)
})

test('both locales lead with one MP4 and a viewing request, not a command', () => {
  for (const locale of [0, 1]) {
    assert.match(copy.start[locale], /MP4/)
    assert.match(copy.exampleVideo[locale], /@"[^\"]+\.mp4"/)
    assert.match(copy.automatic[locale], /GPT-6\.3 Astra.*HTTPS Responses.*\/astra grant/)
    assert.match(copy.otherFlows[locale], /WAV \/ MP3/)
  }
  assert.match(copy.automatic[0], /本轮.*无需确认/)
  assert.match(copy.automatic[1], /this turn only.*No route confirmation/)
  assert.match(copy.videoCost[0], /可能计费/)
  assert.match(copy.videoCost[1], /may cost money/)
  assert.match(copy.videoFallback[0], /只测原生.*普通工具.*取消后不会重试.*刷新状态/)
  assert.match(copy.videoFallback[1], /normal tools.*Cancelling does not retry/)
  assert.match(copy.otherFlows[0], /每次.*明确确认/)
  assert.match(copy.otherFlows[1], /explicit confirmation each time/)
  const opening = source.slice(source.indexOf('opening.current++'), source.indexOf("}}, t('title'))"))
  assert.match(opening, /showModal/)
  assert.doesNotMatch(opening, /\b(?:run|execute)\(/)
})

test('local check stays optional and separate from provider support', () => {
  assert.match(copy.optionalCheck[0], /遇到解码问题/)
  assert.match(copy.optionalCheck[1], /if decoding fails/)
  assert.match(copy.localPass[0], /线路能力需另行确认/)
  assert.match(copy.localFail[1], /did not pass/)
  assert.match(copy.noRoute[0], /GPT-6.3 Astra/)
})

test('the bundle page keeps shortcut visibility independent of native-only policy and never grants media', () => {
  assert.match(source,/configForms\.get\('astra-native-media'\)/)
  assert.match(source,/plugins\.bundle\.config/)
  assert.match(source,/return show && sessionId && allowed/)
  const pref = source.slice(source.indexOf('const form = ctx.configForms'), source.indexOf('function Dock('))
  assert.match(pref,/showDock === true/)
  assert.match(pref,/form\.set\('showDock', !checked\)/)
  assert.match(pref,/form\.set\('nativeOnlyVideo', !strict\)/)
  assert.match(pref,/nativeOnlyVideo === true/)
  assert.doesNotMatch(pref,/commands\.execute|grantLine\(|audioLine\(|\.set\('enabled'/)
  for (const i of [0,1]) {
    assert.match(copy.quickAudio[i],/WAV.*MP3/)
    assert.match(copy.dockHint[i],/MP4.*WAV.*MP3/)
    assert.ok(copy.strictHint[i] && copy.nativeOnlyVideo[i])
  }
})

test('both locales distinguish explicit audio, video and generic request rejections', () => {
  for (const locale of [0, 1]) {
    assert.match(copy['audio-rejected'][locale], /input_audio/)
    assert.match(copy['audio-rejected'][locale], /Responses HTTP SSE/)
    assert.doesNotMatch(copy['audio-rejected'][locale], /video_read/)
    assert.match(copy['video-rejected'][locale], /video_read/)
    assert.doesNotMatch(copy['request-rejected'][locale], /input_audio|video_read/)
  }
})

for (const path of ['示例/我的 片段.MP4', '素材/录音 一.WaV', '访谈/my recording.Mp3']) test(`single quoted path survives the Host parser: ${path}`, async () => {
  assert.equal(grantLine(path), grantLine(`@"${path}"`))
  assert.equal(grantLine(path), grantLine(`@“${path}”`))
  const ctx = client(async (sessionId, line, attachments) => {
    assert.equal(sessionId, 'session-a')
    assert.equal(line, `/astra ui grant @"${path}"`)
    assert.equal(attachments.length, 0)
    assert.equal(submitted(line.slice('/astra ui grant '.length), attachments).paths[0].path, path)
    const data = {enabled: true, mode: 'manual', confirmed: true, armed: false, remind: true, notice: '已授权', file: path}
    return {ok: true, value: {result: {kind: 'success', text: JSON.stringify(data)}}}
  })
  assert.equal((await execute(ctx, 'session-a', grantLine(path), t)).data.file, path)
})

test('grant commands reject other formats, quotes and control characters', () => {
  assert.equal(grantLine('@literal.mp4'), 'grant @"@literal.mp4"')
  for (const value of ['', 'x.mkv', 'x.m4a', 'x.wav.bak', 'x.mp4" @"y.mp3', 'x\n/other.wav', 'a\u0000b.mp4', 'a\u2028b.mp3']) {
    assert.equal(grantLine(value), null)
  }
})

test('recording guidance distinguishes inline and decoded limits; pending formats cannot be selected or confirmed', () => {
  for (const locale of [0, 1]) {
    assert.match(copy.audioLimit[locale], /20 .*50 MiB.*64 MiB/)
    assert.match(copy.unsupportedAudio[locale], /WAV.*MP3/)
  }
  const route = {provider:'test', model:'astra', baseURL:'https://example.invalid'}
  for (const ext of ['M4A', 'webm', 'ogg', 'pcm', 'flac']) {
    const file = `访谈 01.${ext}`
    assert.equal(grantLine(`@"${file}"`), null)
    assert.equal(audioLine({enabled:true, confirmed:true, route, file, audioNonce:'a'.repeat(32)}, '听录音'), '')
  }
})

test('confirmation needs a selected recording, a confirmed route and a single question', () => {
  const route = {provider: 'test', model: 'astra', baseURL: 'https://example.invalid'}
  const data = {enabled: true, confirmed: true, route, armed: false, audioNonce: '123456abcdef7890'.repeat(2), file: '中文 录音.MP3'}
  for (const change of [{file: 'b.wav'}, {audioNonce: 'a'.repeat(32)}, ...Object.keys(route).map(key => ({route: {...route, [key]: 'other'}}))]) {
    assert.notEqual(reviewKey(data), reviewKey({...data, ...change}))
  }
  for (const change of [{file: 'x\u202e.wav'}, {route: {provider: 'test'}}, {route: {...route, model: ' '}}]) assert.equal(audioLine({...data, ...change}, 'test'), '')
  assert.equal(audioLine(data, ' 说了什么？ '), `确认整份发送 ${data.audioNonce} 说了什么？`)
  const capped = {...data, audioInfo: {source:'attachment', bytes:12, inlineBytes:39}, audioMaxInlineBytes:39}
  assert.ok(audioLine(capped, '听录音'))
  assert.equal(audioLine({...capped, audioMaxInlineBytes:38}, '听录音'), '')
  for (const invalid of [{file: '记录.mp4'}, {enabled: false}, {confirmed: false}, {route: null}, {armed: true}, {audioNonce: null}, {audioNonce: '123456abcdef'}, {audioNonce: '123456abcdef extra'}]) {
    assert.equal(audioLine({...data, ...invalid}, '听录音'), '')
  }
  for (const q of ['', ' ', '一\n二', 'a\u202eb', audioLine(data, 'old')]) assert.equal(audioLine(data, q), '')
  for (const key of ['audioWarning', 'prefs', 'privacy']) {
    assert.match(copy[key][0], /元数据.*计费/)
    assert.match(copy[key][1], /metadata.*charges/i)
  }
})

test('copy reports success only after writing, with manual fallback on unavailable or denied access', async () => {
  const writes = []
  assert.equal(await copyAudio('one line', () => ({writeText: async text => writes.push(text)})), 'copied')
  assert.deepEqual(writes, ['one line'])
  for (const get of [() => undefined, () => { throw Error() }, () => ({writeText: async () => { throw Error() }})]) {
    assert.equal(await copyAudio('one line', get), 'manualCopy')
  }
})

test('a completed response is not evidence of a video read', () => {
  const result = {status:'completed', calls:0, frames:0, audio:[], metadataCount:0}
  for (const [change, expected] of [[{},'notCalled'], [{calls:1,metadataCount:1},'metadataOnly'],
    [{calls:1},'noMedia'], [{calls:1,frames:1},'framesOnly'], [{calls:1,audio:[[0,1]]},'soundOnly'],
    [{calls:1,frames:1,audio:[[0,1]]},'bothTracks'], [{status:'failed'},'error'],
    [{status:'failed',fallback:true},'restored'], [{audioOnly:true,calls:1},'done']]) {
    assert.equal(reportLabel({...result,...change}), expected)
    assert.ok(copy[expected].every(Boolean))
  }
})

test('one usage card distinguishes full audio submissions from native video calls', () => {
  const stats = {requests: 3, completed: 2, calls: 2, reviews: 1, frames: 4, audio: [[5, 15], [8, 10]], inputTokens: null, outputTokens: 0}
  const common = {requests: 3, completed: 2, audio: '5–15 · 8–10', inputTokens: 'unknown', outputTokens: 0}
  assert.deepEqual(Object.fromEntries(reportRows({...stats, audioOnly: true, requests: 1, completed: 1, calls: 1}, t)),
    {requests: 1, completed: 1, originals: 1, inputTokens: 'unknown', outputTokens: 0})
  assert.deepEqual(Object.fromEntries(reportRows(stats, t)), {...common, calls: 2, reviews: 1, frames: 4})
  assert.equal(Object.fromEntries(reportRows({audio: []}, t)).audio, 'none')
  assert.equal(Object.fromEntries(reportRows({audio: [[0, null]]}, t)).audio, 'unknown')
})

test('failed or malformed replies never revive a previous grant; command errors remain readable', async () => {
  for (const result of [{ok: false}, {ok: true}, {ok: true, value: {result: {kind: 'success', text: 'not-json'}}},
    {ok: true, value: {result: {kind: 'success', text: '{"armed":true}'}}}]) {
    const output = await execute(client(async () => result), 'a', 'status', t)
    assert.ok(output.error)
    assert.equal(output.data, undefined)
  }
  const ctx = client(async () => ({ok: true, value: {result: {kind: 'error', text: '请刷新并确认线路'}}}))
  assert.equal((await execute(ctx, 'a', 'status', t)).error, '请刷新并确认线路')
})

test('stop or revoke supersedes a late snapshot, never races a write or another session', () => {
  for (const action of ['stop', 'revoke']) {
    const a = {}, b = {}
    const check = begin(a, 'check'), grant = begin(b, 'grant @"x.mp4"')
    assert.equal(begin(a, 'watch'), undefined)
    const stop = begin(a, action)
    assert.equal(begin(b, action), undefined)
    assert.equal(stop(), true)
    assert.equal(check(), false)
    assert.equal(grant(), true)
  }
})

test('cost reminders read only current turn media, even after unlinking its file', () => {
  assert.equal(shouldRemind(null), false)
  assert.equal(shouldRemind({remind: true, report: null}), false)
  assert.equal(shouldRemind({file: null, remind: true, report: {requests: 4}}), true)
  assert.equal(shouldRemind({file: null, remind: true, previousReport: {requests: 4}}), false)
  assert.equal(shouldRemind({file: 'a.mp4', remind: false, report: {requests: 4}}), false)
  assert.equal(shouldRemind({file: 'a.mp4', remind: true, report: {requests: 2}}), false)
  assert.equal(shouldRemind({file: 'a.mp4', remind: true, report: {requests: 3}}), true)
  assert.equal(shouldRemind({file: 'a.wav', remind: true, report: {audioOnly: true, calls: 1, requests: 3}}), false)
  assert.equal(shouldRemind({file: 'b.mp3', remind: true, report: {audioOnly: true, calls: 4, requests: 2}}), false)
})

test('only an open panel consumes its stream, rejects late replies and disposes immediately', async () => {
  const first = Promise.withResolvers(), next = Promise.withResolvers(), delivered = Promise.withResolvers()
  let disposed = 0, failed = 0
  const snapshot = {enabled:true, mode:'auto', confirmed:false, armed:false, remind:true, notice:''}
  const seen = []
  const close = watchStatus(() => ({dispose:() => disposed++, async *[Symbol.asyncIterator]() {
    yield await first.promise
    yield await next.promise
  }}), data => { seen.push(data); delivered.resolve() }, () => failed++)
  first.resolve(snapshot)
  await delivered.promise
  close()
  assert.equal(disposed, 1)
  next.resolve({...snapshot, notice:'late frame'})
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(seen, [snapshot])
  assert.equal(failed, 0)
})

test('a dormant session is a neutral status frame, not a transport failure', async () => {
  const delivered = Promise.withResolvers(), reported = Promise.withResolvers()
  const frame = {waitingForSession:true}
  const close = watchStatus(() => ({dispose() {}, async *[Symbol.asyncIterator]() { yield frame }}),
    data => delivered.resolve(data), () => reported.resolve('failed'))
  try { assert.deepEqual(await Promise.race([delivered.promise, reported.promise]), frame) }
  finally { close() }
})

test('each preference save reconnects once with no stale grant and after close cannot reopen', () => {
  const starts = [], stops = []
  const channel = statusChannel(value => { starts.push(value); return () => stops.push(value) })
  channel.connect()
  const updated = {data:{enabled:false, file:null, confirmed:false, nonce:null}}
  channel.connect(updated)
  channel.dispose()
  channel.connect({data:{file:'stale.mp4'}})
  assert.deepEqual(starts,[undefined, updated])
  assert.deepEqual(stops,[undefined, updated])
  assert.deepEqual([...reloadActions],['auto','manual','enable','disable','remind-on','remind-off'])
  assert.match(source,/reloadActions\.has\(action\)[\s\S]*?reconnect\.current\(freshCommandView\(result\)\)/)
  assert.match(source,/setStatus\('error'\); setView\(disconnectedView\)/)
})

test('a failed reconnect discards streamed grants but keeps a newly returned manual command snapshot', () => {
  const stale = {source:'stream',data:{nonce:'old-code',confirm:false}}
  assert.equal(disconnectedView(stale).data,undefined)
  const checked = freshCommandView({data:{nonce:null,confirmed:true,file:'grant.mp4'}})
  assert.equal(disconnectedView(checked),checked)
  assert.match(source,/statusKind\.current !== 'live'\) setView\(freshCommandView\(result\)\)/)
})

test('an explicit MP4 with a task works without viewing keywords, not unrelated file operations', () => {
  const ask = text => autoVideo([{type:'text', text}])
  for (const q of ['请看视频开头的画面', '为什么最后温度一直升高？', '列出参数和单位']) {
    assert.equal(ask(`${q} @"演示 一.mp4"`).paths[0].path, '演示 一.mp4')
  }
  for (const text of ['只改名 @a.mp4', '不要观看 @a.mp4', '看视频 @a.mp4 @b.mp4', '听一下 @a.mp3']) assert.equal(ask(text), undefined)
  const attachment = {name:'demo.mp4'}
  assert.equal(autoVideo([{type:'file', attachment}, {type:'text', text:'请看这个视频'}]).files[0], attachment)
})

test('Desktop reminders are identified by source, not by quoted content', () => {
  const content = [{type:'text', text:'<system-reminder>example</system-reminder>'}]
  for (const kind of ['runtime-context','skill-catalog','time-context']) assert.equal(desktopContext({source:{kind}, content}), true)
  assert.equal(desktopContext({source:{kind:'user'}, content}), false)
  assert.equal(desktopContext({source:{kind:'time-context'}, content:[{type:'file'}]}), false)
})
