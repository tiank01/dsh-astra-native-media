import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {autoVideo, desktopContext, submitted} from '../astra-native-media/src/host/grants.js'

// Test the command boundary of the actual browser script without rendering,
// installing a plugin, or emulating React, the DOM or a DSH session.
const source = readFileSync(new URL('../astra-native-media/client.js', import.meta.url), 'utf8')
const helpers = source.slice(source.indexOf('const copy ='), source.indexOf('function Report('))
const {copy, grantLine, audioLine, reviewKey, copyAudio, begin, execute, shouldRemind, reportRows} = runInNewContext(`${helpers}\n;({copy,grantLine,audioLine,reviewKey,copyAudio,begin,execute,shouldRemind,reportRows})`)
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

test('one explicit viewing request binds one MP4, not an unrelated file operation', () => {
  const ask = text => autoVideo([{type:'text', text}])
  assert.equal(ask('请看视频开头的画面\n@"演示 一.mp4"').paths[0].path, '演示 一.mp4')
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

test('automatic mode explains the scope, potential fees and separate recording consent', () => {
  for (const locale of [0, 1]) {
    assert.match(copy.start[locale], /MP4/)
    assert.match(copy.automatic[locale], /GPT-6\.3 Astra.*HTTPS Responses.*\/astra grant/)
    assert.match(copy.otherFlows[locale], /WAV \/ MP3/)
  }
  assert.match(copy.videoCost[0], /可能计费/)
  assert.match(copy.videoCost[1], /may cost money/)
  assert.match(copy.optionalCheck[0], /遇到解码问题/)
  assert.match(copy.localPass[0], /线路能力需另行确认/)
  assert.match(copy.localFail[1], /did not pass/)
  assert.match(copy.noRoute[0], /GPT-6.3 Astra/)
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

test('cost reminders require a current file, opt-in and at least three media requests', () => {
  assert.equal(shouldRemind(null), false)
  assert.equal(shouldRemind({remind: true, report: null}), false)
  assert.equal(shouldRemind({file: null, remind: true, report: {requests: 4}}), false)
  assert.equal(shouldRemind({file: 'a.mp4', remind: false, report: {requests: 4}}), false)
  assert.equal(shouldRemind({file: 'a.mp4', remind: true, report: {requests: 2}}), false)
  assert.equal(shouldRemind({file: 'a.mp4', remind: true, report: {requests: 3}}), true)
  assert.equal(shouldRemind({file: 'a.wav', remind: true, report: {audioOnly: true, calls: 1, requests: 3}}), false)
  assert.equal(shouldRemind({file: 'b.mp3', remind: true, report: {audioOnly: true, calls: 4, requests: 2}}), false)
})
