window.__ModuleLoader__.load({
  id: '@local/dsh-astra-native-media',
  factory(require) {
    const React = require('react')
    const {createElement: h, useState, useRef, useId} = React
    const slot = 'conversation.composer.dock'
    const ns = 'astraNativeMedia'
    const copy = {
      title: ['Astra 原生音视频', 'Astra Native Media'], close: ['关闭', 'Close'],
      refresh: ['刷新状态', 'Refresh'], check: ['本地自检', 'Local check'],
      history: ['手动刷新。操作结果保存在 DSH 命令历史中。', 'Refresh manually. DSH records command results in session history.'],
      start: ['自动模式：附一个 MP4，直接提问', 'Automatic mode: attach one MP4 and ask'],
      modeHint: ['点「刷新状态」查看当前模式和本轮读取结果。', 'Refresh to check the current mode and the result of the last read.'],
      restored: ['原生未完成，已切回普通工具', 'Native read incomplete · normal tools restored'],
      exampleVideo: ['例如：请看 @"素材/演示 一.mp4"，总结画面和片内声音。也可添加一个 MP4 附件，只写观看问题。', 'Example: Please watch @"clips/my demo.mp4" and summarize what you see and hear. Or attach one MP4 and ask without typing a path.'],
      automatic: ['默认自动模式下，在本地标准主会话使用 GPT-6.3 Astra 和合适的 HTTPS Responses 线路，本轮优先使用原生视频，无需确认线路或运行 /astra grant。', 'In the default Automatic mode, GPT-6.3 Astra on a suitable HTTPS Responses route prioritizes native video for this turn only in a standard local main session. No route confirmation or /astra grant is needed.'],
      videoCost: ['画面和片内声音按需发给当前服务商；读取和回放可能计费，已经发送的内容无法收回。', 'Requested frames and embedded audio go to your current provider. Reads and replay may cost money; sent data cannot be recalled.'],
      videoFallback: ['线路拒绝视频或本地无法解码时可转普通工具，但不保证能看懂视频或从所有错误中恢复。取消后不会重试。', 'If the route rejects video or local decoding fails, Astra can fall back to normal tools. That does not guarantee video understanding or recovery from every error. Cancelling does not retry.'],
      more: ['手动授权、独立录音与排障', 'Manual access, recordings and troubleshooting'],
      otherFlows: ['手动模式或显式文件授权：刷新状态，核对并确认线路，再选择文件。手动视频每轮先放行；独立 WAV / MP3 每次仍须明确确认发送整份原件。', 'For Manual mode or an explicit file grant, refresh, verify and confirm the route, then select the file. Allow each manual video turn first. Standalone WAV / MP3 still requires explicit confirmation each time to send the entire original.'],
      optionalCheck: ['遇到解码问题可点「本地自检」；默认使用 DSH 内置 Python 和 Windows 媒体组件。', 'Use Local check if decoding fails. By default it uses the Desktop runtime and Windows media features.'],
      localPass: ['本地自检通过，线路能力需另行确认。', 'Local check passed. Verify provider support separately.'],
      localFail: ['本地自检未通过。请查看下方结果和安装说明。', 'Local check did not pass. Check your decoder settings, Windows media features and the installation guide.'],
      busy: ['正在处理…', 'Working…'], updated: ['状态快照', 'Snapshot'],
      fallback: ['也可在聊天框发送 /astra stop 或 /astra revoke。', 'You can also send /astra stop or /astra revoke in chat.'],
      missing: ['命令不可用，请检查插件是否已加载。', 'Command unavailable. Check the plugin is loaded.'],
      failed: ['结果未知。请检查连接并刷新状态，不要重复授权。', 'Result unknown. Check the connection and refresh before granting again.'],
      api: ['API 可用性说明', 'API requirements'],
      support: ['普通聊天成功不代表支持音视频。两种能力需分别确认：', 'Chat does not prove media support. Check each capability separately:'],
      protocol: ['Responses HTTP SSE\nMP4 画面与片内声音：客户端 video_read\n独立 WAV / MP3：input_audio', 'Responses HTTP SSE\nMP4 video and embedded audio: client video_read\nStandalone WAV / MP3: input_audio'],
      audioLimit: ['独立录音不转码、不切片。最长 20 分钟，编码后含前缀不超过 50 MiB。线路可能更严格。', 'Recordings are not transcoded or split. Maximum 20 minutes and 50 MiB including encoding and prefix. Provider limits may be lower.'],
      limits: ['本地发送上限（时长 / 编码后）', 'Local caps (duration / encoded size)'],
      privacy: ['MP4 按需发送画面和片内声音。WAV / MP3 需另行确认，整份原件（含元数据）会发给当前服务商。发送与视频回放可能计费，撤销不能收回已发内容。', 'MP4 sends requested frames and sound. WAV / MP3 requires separate confirmation to send the entire original, including metadata, to your provider. Sends and video replay may incur charges. Revocation cannot recall sent data.'],
      probe: ['查看可选线路检测工具 ↗', 'Optional API probe ↗'],
      probeHint: ['独立工具，实测可能计费，通过也不保证 DSH 兼容。', 'Separate tool. Live tests may cost money and do not guarantee DSH compatibility.'],
      route: ['手动授权 / 录音：本会话线路', 'Manual access / recordings: session route'], noRoute: ['尚未识别线路。如需手动授权或提交独立录音，请先用 GPT-6.3 Astra 正常聊天一次，再刷新并核对目标。', 'No route seen yet. For manual access or a standalone recording, chat with GPT-6.3 Astra once, then refresh and verify the destination.'],
      confirm: ['确认此线路', 'Confirm destination'], confirmed: ['已确认线路', 'Destination confirmed'],
      routeOnly: ['仅确认目标，不会发送文件。', 'This confirms the destination only. No file is sent.'],
      unconfirm: ['撤销线路确认', 'Revoke route confirmation'], unconfirmHint: ['同时中止读取并清除文件授权。', 'Also stops reads and clears file access.'],
      settings: ['插件设置', 'Plugin settings'], enable: ['启用', 'Enable'], disable: ['停用', 'Disable'], disabled: ['已停用', 'Disabled'],
      prefs: ['读取模式只用于视频。录音每次都须确认向所示线路发送整份原件（含元数据），可能计费。保存偏好可能重载插件并清除授权。', 'Modes apply only to video. Each audio submission requires confirmation to send the entire original including metadata to the shown route. Charges may apply. Saving can reload the plugin and clear grants.'],
      auto: ['视频自主读取', 'Automatic video'], manual: ['视频手动读取', 'Manual video'], remind: ['用量提醒', 'Usage reminders'],
      reminderRule: ['开启后，刷新时若媒体阶段已请求至少 3 次，将提示费用风险。', 'Show a cost reminder on refresh after at least 3 media requests.'],
      reminder: ['媒体阶段已请求至少 3 次。继续读取或回放可能增加费用，可停止读取。', 'At least 3 media requests. Further reads or replay may cost extra. Stop to pause reading.'],
      file: ['本会话文件授权 · 仅主智能体', 'Session grant · main agent only'],
      path: ['工作区相对路径（MP4 / WAV / MP3）', 'Workspace-relative path (MP4 / WAV / MP3)'], example: ['示例/我的 录音.wav', 'samples/my recording.wav'],
      grant: ['授权视频', 'Grant video access'], choose: ['预选录音', 'Select recording'], select: ['使用此路径', 'Use this path'],
      drop: ['使用聊天附件：关闭面板，在聊天框添加一个 MP4、WAV 或 MP3，只发送 /astra grant。再打开面板，点「刷新状态」。预选录音不会发送原件。', 'Chat attachment: close this panel, attach one MP4, WAV or MP3 and send only /astra grant. Reopen this panel and select Refresh. Selecting audio does not send it.'],
      reviewAudio: ['待确认 · 尚未发送', 'Awaiting confirmation · not sent'],
      recording: ['录音原件', 'Original recording'], destination: ['发送目标', 'Destination'],
      attachment: ['DSH 附件副本', 'DSH attachment copy'], pathSource: ['本地路径', 'Local path'],
      encoded: ['编码后', 'Encoded'],
      replacing: ['新路径尚未生效。请在下方选择新文件，或清空路径再核对原录音。请勿发送旧消息。', 'Select the new file below or clear the path to review the previous recording. Do not send an old confirmation.'],
      questionHint: ['只写一行问题。修改问题后请重新复制。', 'Enter one question. Copy again after editing.'],
      invalidQuestion: ['请移除控制字符或已有的确认消息。', 'Remove control characters or an existing confirmation message.'],
      copying: ['正在复制…', 'Copying…'],
      audioWarning: ['发送确认消息后，整份录音原件（含元数据）将随问题发给上述目标，可能计费，无法收回。', 'Sending the confirmation message will send the entire original recording including metadata with your question to the destination above. Charges may apply. This cannot be undone.'],
      question: ['听音问题', 'Listening question'], sample: ['例如：录音里提到了哪两组数字？', 'Which two numbers were spoken?'],
      line: ['一次性确认消息', 'One-time confirmation message'],
      copyLine: ['复制确认消息', 'Copy confirmation message'], copied: ['已复制，尚未发送。', 'Copied, not sent yet.'],
      manualCopy: ['无法自动复制，请选中上方整行手动复制。', 'Select and copy the full line above manually.'],
      processing: ['已确认，正在处理。请勿重复提交。', 'Confirmed and processing. Do not resubmit.'],
      submit: ['复制整行，关闭面板，只在本会话粘贴并单独发送，不附文件。换文件、线路或会话后请勿使用旧消息。', 'Copy the full line, close the panel and send it alone in this chat without attachments. Discard old messages after switching files, destinations or chats.'],
      staleAudio: ['暂无有效确认码。请刷新状态，必要时重新预选录音。', 'No active confirmation code. Refresh and select the recording again if needed.'],
      ready: ['已放行，请在聊天框提问。', 'Ready. Ask your question in chat.'], paused: ['未放行', 'Not armed'],
      watch: ['放行下一轮', 'Allow next turn'], resume: ['恢复读取', 'Resume'], stop: ['停止读取', 'Stop'], revoke: ['撤销文件授权', 'Revoke file access'],
      usage: ['媒体阶段用量', 'Media stage usage'], unknown: ['未知', 'Unknown'], empty: ['暂无读取记录', 'No media reads yet'],
      previous: ['上次读取 · 文件已解绑', 'Last read · access removed'], standalone: ['独立音频', 'Standalone audio'],
      requests: ['API 请求', 'API requests'], completed: ['完整响应', 'Complete responses'], calls: ['原生调用（含元数据）', 'Native calls incl. metadata'],
      originals: ['整份原件提交', 'Full-file submissions'],
      'audio-limit': ['录音超出限制。请自行裁剪或转换后重新预选。', 'Recording exceeds limits. Trim or convert it yourself and select it again.'],
      'audio-invalid': ['无法核实录音。请检查文件是否完整、格式是否正确，再重新预选。', 'Cannot verify the recording. Check its integrity and format, then select it again.'],
      frames: ['提交帧数', 'Frames submitted'], audio: ['提交音频（秒）', 'Audio submitted (s)'], none: ['无', 'None'], reviews: ['回看（含重叠）', 'Rereads incl. overlaps'],
      inputTokens: ['输入 Token', 'Input tokens'], outputTokens: ['输出 Token', 'Output tokens'],
      disclaimer: ['提交不代表上游已收到或模型已理解。Token 取自上游，可能含历史回放，不等于媒体净费用。', 'Submission proves neither receipt nor understanding. Provider tokens may include replay and are not the net media cost.'],
      idle: ['未开始', 'Idle'], pending: ['请求中', 'Pending'], done: ['响应完成', 'Response complete'], error: ['失败', 'Failed'], stopped: ['已停止', 'Stopped'],
      authentication: ['鉴权失败，请检查 DSH 认证。', 'Check DSH authentication.'], 'rate-limited': ['已限流，请稍后再试。', 'Rate limited. Try later.'],
      timeout: ['请求超时，请检查网络。', 'Timeout. Check the network.'], capacity: ['容量不足', 'Capacity exceeded'], upstream: ['上游服务异常', 'Provider error'],
      'request-rejected': ['请求被拒，尚不能判定线路不支持。', 'Request rejected. This alone does not establish incompatibility.'],
      'video-rejected': ['线路明确拒绝 video_read。请联系服务商或使用下方可选检测工具。', 'The provider rejected video_read. Check with your provider or use the optional probe below.'],
      'audio-rejected': ['线路明确拒绝 input_audio。请向服务商核实当前模型和线路是否支持 Responses HTTP SSE 的独立音频输入。', 'The provider rejected input_audio. Ask whether this model and route support standalone audio input over Responses HTTP SSE.'],
      'invalid-receipt': ['回执不匹配', 'Invalid receipt'], 'reused-success-code': ['重复使用成功回执', 'Reused receipt'], 'no-progress': ['重复调用无进展', 'No progress'],
      decode: ['本地解码失败，请运行自检并检查文件。', 'Local decode failed. Check the file and run the local check.'],
      'invalid-stream': ['响应流不完整或格式异常', 'Incomplete or invalid response stream'], network: ['网络连接异常', 'Connection error'], cancelled: ['已取消', 'Cancelled'],
    }

    // Keep user input in a single quoted argument; authority and path checks belong to the Host.
    function grantLine(raw) {
      const path = raw.trim().replace(/^@(?:"([^"]+)"|“([^”]+)”)$/, '$1$2')
      return /\.(?:mp4|wav|mp3)$/i.test(path) && !/["\x00-\x1f\u2028\u2029]/.test(path) ? `grant @"${path}"` : null
    }

    function reviewKey(data) {
      const {provider, model, baseURL} = data.route
      return JSON.stringify([data.file, provider, model, baseURL, data.audioNonce])
    }

    async function copyAudio(message, clipboard) {
      try {
        await clipboard().writeText(message)
        return 'copied'
      } catch { return 'manualCopy' }
    }

    function overLimit(data) {
      return Number.isSafeInteger(data?.audioMaxInlineBytes) && data.audioInfo?.inlineBytes > data.audioMaxInlineBytes
    }

    function audioLine(data, raw) {
      const question = raw.trim()
      if (!data?.enabled || !data.confirmed || !data.route || data.armed || overLimit(data) || !/\.(wav|mp3)$/i.test(data.file) ||
          ![data.file, data.route.provider, data.route.model, data.route.baseURL, question].every(value =>
            typeof value === 'string' && value.trim() && !/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/.test(value)) ||
          typeof data.audioNonce !== 'string' || !/^[a-f0-9]{32}$/.test(data.audioNonce) || /^确认整份发送\s/.test(question)) return ''
      return `确认整份发送 ${data.audioNonce} ${question}`
    }

    function shouldRemind(data) {
      return !!data?.file && !data.report?.audioOnly && data.remind === true && data.report?.requests >= 3
    }

    // Do not let a slow offline check hide the controls that stop media.
    // A newer safety action supersedes its read-only snapshot, never another write.
    function begin(lock, action) {
      if (!action) return
      if (lock.current && !(['status', 'check'].includes(lock.current.action) && ['stop', 'revoke'].includes(action))) return
      const token = {action}
      lock.current = token
      return () => {
        if (lock.current !== token) return false
        lock.current = null
        return true
      }
    }

    async function execute(ctx, sessionId, action, t) {
      try {
        const reply = await ctx.remote.commands.execute(sessionId, `/astra ui ${action}`, [])
        if (!reply.ok) return {error: t('failed')}
        const result = reply.value?.result
        if (!result) return {error: t('missing')}
        if (result.kind === 'error') return {error: result.text || t('failed')}
        if (result.kind !== 'success') return {error: t('failed')}
        const data = JSON.parse(result.text)
        if (typeof data.enabled !== 'boolean' || !['auto', 'manual'].includes(data.mode) ||
            typeof data.confirmed !== 'boolean' || typeof data.armed !== 'boolean' || typeof data.remind !== 'boolean' ||
            (data.route && ![data.route.provider, data.route.model, data.route.baseURL].every(x => typeof x === 'string' && x)) ||
            (data.audioInfo != null && (!['path', 'attachment'].includes(data.audioInfo.source) ||
              ![data.audioInfo.bytes, data.audioInfo.inlineBytes].every(n => Number.isSafeInteger(n) && n > 0))) ||
            (data.file != null && typeof data.file !== 'string') || typeof data.notice !== 'string') return {error: t('failed')}
        return {data, time: new Date().toLocaleString()}
      } catch {
        return {error: t('failed')}
      }
    }

    function reportRows(report, t) {
      const audioOnly = report.audioOnly === true
      const fields = audioOnly ? {calls: 'originals'} : {calls: 'calls', reviews: 'reviews', frames: 'frames', audio: 'audio'}
      const ranges = Array.isArray(report.audio) && report.audio.every(pair => Array.isArray(pair) && pair.length === 2 && pair.every(Number.isFinite))
        ? report.audio.map(([from, to]) => `${from}–${to}`).join(' · ') || t('none') : t('unknown')
      return Object.entries({requests: 'requests', completed: 'completed', ...fields, inputTokens: 'inputTokens', outputTokens: 'outputTokens'})
        .map(([key, label]) => [label, key === 'audio' ? ranges : Number.isFinite(report[key]) ? report[key] : t('unknown')])
    }

    function Report({report, previous, t}) {
      if (!report) return h('p', null, t('empty'))
      const label = {completed: 'done', failed: 'error', idle: 'idle', stopped: 'stopped', pending: 'pending'}
      return h('section', null,
        h('strong', null, t(previous ? 'previous' : 'usage'), ' · ', report.audioOnly === true && `${t('standalone')} · `, t(report.fallback ? 'restored' : Object.hasOwn(label, report.status) ? label[report.status] : 'unknown')),
        report.reason && h('p', null, t(Object.hasOwn(copy, report.reason) ? report.reason : 'unknown')),
        h('dl', null, ...reportRows(report, t).map(([key, value]) =>
          h('div', {key}, h('dt', null, t(key)), h('dd', null, value)))),
        h('p', null, t('disclaimer')))
    }

    function AudioReview({data, t, busy}) {
      const [question, setQuestion] = useState('')
      const [feedback, setFeedback] = useState(null)
      const hint = useId()
      const line = useRef(null)
      const copyButton = useRef(null)
      if (!data.audioNonce && data.report?.audioOnly && ['idle', 'pending'].includes(data.report.status)) return h('p', {role: 'status'}, t('processing'))
      if (overLimit(data)) return h('p', {role: 'alert', className: 'warning'}, t('audio-limit'), ` (${data.audioInfo.inlineBytes.toLocaleString()} B > ${data.audioMaxInlineBytes.toLocaleString()} B)`)
      if (!audioLine(data, '?')) return h('p', {role: 'status'}, t('staleAudio'))
      const message = audioLine(data, question)
      async function copyMessage() {
        if (!message || busy || feedback === 'copying') return
        setFeedback('copying')
        const result = await copyAudio(message, () => navigator.clipboard)
        setFeedback(result)
        if (result === 'manualCopy' && line.current && line.current.ownerDocument.activeElement === copyButton.current) {
          line.current.focus()
          line.current.select()
        }
      }
      const invalid = !!question.trim() && !message
      return h('section', {className: 'audio-review', 'aria-label': t('reviewAudio')},
        h('strong', null, t('reviewAudio')),
        h('dl', null,
          h('dt', null, t('recording')), h('dd', null, h('bdi', null, data.file),
            data.audioInfo && h('div', null, t(data.audioInfo.source === 'attachment' ? 'attachment' : 'pathSource'),
              ` · ${data.audioInfo.bytes.toLocaleString()} B · ${t('encoded')} ${data.audioInfo.inlineBytes.toLocaleString()} B`)),
          h('dt', null, t('destination')), h('dd', {dir: 'ltr'}, h('bdi', null, data.route.provider), ' · ', h('bdi', null, data.route.model), h('br'), `${data.route.baseURL}/responses`)),
        h('p', {className: 'warning'}, t('audioWarning')),
        Number.isSafeInteger(data.audioMaxSeconds) && Number.isSafeInteger(data.audioMaxInlineBytes) &&
          h('p', null, `${t('limits')}: ${data.audioMaxSeconds} s / ${data.audioMaxInlineBytes.toLocaleString()} B`),
        h('label', null, t('question'), h('input', {type: 'text', autoComplete: 'off', disabled: busy, readOnly: feedback === 'copying', 'aria-describedby': hint, 'aria-invalid': invalid, placeholder: t('sample'), value: question, onChange: e => { setFeedback(null); setQuestion(e.target.value) }})),
        h('p', {id: hint, role: invalid ? 'alert' : undefined}, t(invalid ? 'invalidQuestion' : 'questionHint')),
        message && !busy && h('label', null, t('line'), h('textarea', {ref: line, rows: 3, readOnly: true, spellCheck: false, dir: 'ltr', value: message, onFocus: e => e.target.select(), onClick: e => e.target.select()})),
        h('button', {type: 'button', ref: copyButton, disabled: busy || !message, 'aria-disabled': feedback === 'copying', className: 'primary', onClick: copyMessage}, t('copyLine')),
        h('p', {role: 'status', className: feedback === 'copied' ? 'success' : 'warning'}, feedback && !busy && t(feedback)),
        message && !busy && h('p', null, t('submit')))
    }

    const css = `
      .astra-media-open{border:none;background:none;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:20px;padding:1px 0;cursor:pointer;white-space:nowrap}
      .astra-media-open:hover,.astra-media-box a{color:var(--dsw-alias-brand-primary)}
      .astra-media-box{box-sizing:border-box;margin:auto;width:min(460px,94vw);max-height:82dvh;overflow:auto;overscroll-behavior:contain;padding:0 16px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:14px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:1.55;overflow-wrap:anywhere}
      .astra-media-box::backdrop{background:color-mix(in srgb,var(--dsw-alias-label-primary) 15%,transparent)}
      .astra-media-box header{position:sticky;top:0;background:inherit;padding:12px 0 8px;border-bottom:1px solid var(--dsw-alias-border-l1)}
      .astra-media-box .row{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
      .astra-media-box section{border-top:1px solid var(--dsw-alias-border-l1);padding-top:10px;margin-top:10px}
      .astra-media-box p{margin:5px 0;color:var(--dsw-alias-label-secondary);white-space:pre-wrap}
      .astra-media-box .warning{color:var(--dsw-alias-state-warn-primary);font-weight:600}
      .astra-media-box button,.astra-media-box input,.astra-media-box textarea{box-sizing:border-box;font:inherit;border-radius:8px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:inherit;padding:4px 9px}
      .astra-media-box textarea{display:block;width:100%;resize:vertical;margin:6px 0;overflow-wrap:anywhere}
      .astra-media-box .audio-review dd{text-align:start;margin:0;font-weight:600;white-space:pre-wrap}
      .astra-media-box .audio-review dt{color:var(--dsw-alias-label-secondary)}
      .astra-media-box .audio-review dd+dt{margin-top:6px}
      .astra-media-box .success{color:var(--dsw-alias-state-success-primary)}
      .astra-media-box input{min-width:0;flex:1 1 180px}
      .astra-media-box label,.astra-media-box label input{display:block;width:100%;margin-top:6px}
      .astra-media-box button{cursor:pointer}.astra-media-box button:hover:enabled{background:var(--dsw-alias-bg-layer-2)}
      .astra-media-box button[aria-pressed=true],.astra-media-box .primary{color:var(--dsw-alias-brand-primary);border-color:currentColor}
      .astra-media-box button:disabled{cursor:default;opacity:.55}
      .astra-media-box [role=alert]{color:var(--dsw-alias-state-error-primary)}
      .astra-media-box dl{margin:6px 0;padding:8px;border-radius:8px;background:var(--dsw-alias-bg-layer-2)}
      .astra-media-box dl div{display:flex;justify-content:space-between;gap:10px}
      .astra-media-box dd{margin:0;text-align:end;font-variant-numeric:tabular-nums}
      .astra-media-box summary{cursor:pointer;font-weight:600}
      .astra-media-box :focus-visible,.astra-media-open:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
    `

    function Panel({ctx, sessionId, Portal, t}) {
      const dialog = useRef(null)
      const opening = useRef(0)
      const lock = useRef(null)
      const title = useId()
      const [pending, setPending] = useState(null)
      const busy = !!pending
      const safetyDisabled = busy && !['status', 'check'].includes(pending)
      const [{data, error, time}, setView] = useState({})
      const [path, setPath] = useState('')
      const line = grantLine(path)
      async function run(action) {
        const finish = begin(lock, action)
        if (!finish) return
        const ticket = opening.current
        setPending(action)
        const result = await execute(ctx, sessionId, action, t)
        if (!finish()) return
        setPending(null)
        if (ticket !== opening.current) return
        setView(result)
        if (dialog.current) dialog.current.scrollTop = 0
        if (result.data && action === line) setPath('')
      }
      const button = (key, action, props) => h('button', {type: 'button', disabled: busy || !action, onClick: () => run(action), ...props}, t(key))
      const row = (...children) => h('div', {className: 'row'}, ...children)
      const p = key => h('p', null, t(key))
      const route = data?.route
      const manual = data?.mode === 'manual'
      const confirmed = data?.confirmed && route
      const validNonce = typeof data?.nonce === 'string' && /^[a-f0-9]{12}$/.test(data.nonce)
      return h(React.Fragment, null,
        h('style', null, css),
        h('button', {type: 'button', className: 'astra-media-open', 'aria-haspopup': 'dialog', onClick: () => {
          opening.current++
          setView({})
          dialog.current?.showModal()
          if (dialog.current) dialog.current.scrollTop = 0
        }}, t('title')),
        h(Portal, null, h('dialog', {ref: dialog, className: 'astra-media-box', 'aria-labelledby': title, onClose: () => setPath(''), onKeyDown: event => event.stopPropagation()},
          h('header', null,
            row(h('strong', {id: title, style: {marginInlineEnd: 'auto'}}, t('title')),
              button('check', 'check'),
              button('refresh', 'status'),
              h('button', {type: 'button', onClick: () => dialog.current.close()}, t('close'))),
            row(button('stop', 'stop', {disabled: safetyDisabled}), button('revoke', 'revoke', {disabled: safetyDisabled}))),
          !busy && typeof data?.localCheck === 'boolean' && h('strong', {role: 'status', className: data.localCheck ? undefined : 'warning'}, t(data.localCheck ? 'localPass' : 'localFail')),
          h('p', {role: 'status'}, busy ? t('busy') : data ? `${t('updated')} ${time} · ${t(data.enabled ? data.mode : 'disabled')}\n${data.notice}` : t('modeHint')),
          (!data || (data.enabled && !manual && !data.file && !data.report)) && h('div', null, h('strong', null, t('start')),
            p('exampleVideo'), p('automatic'), p('videoCost'), p('videoFallback')),
          h('details', null, h('summary', null, t('more')), p('otherFlows'), p('optionalCheck')),
          busy && h('progress', {'aria-label': t('busy')}), (busy || error) && p('fallback'),
          error && h('p', {role: 'alert'}, error),
          shouldRemind(data) && h('p', {className: 'warning', role: 'status'}, t('reminder')), p('history'),
          data && h('details', null, h('summary', null, t('settings')), p('prefs'),
            row(data.enabled && button('disable', 'disable'),
              button('auto', 'auto', {'aria-pressed': !manual}), button('manual', 'manual', {'aria-pressed': manual}),
              button('remind', data.remind ? 'remind-off' : 'remind-on', {'aria-pressed': data.remind})), p('reminderRule')),
          data && !data.enabled && button('enable', 'enable'),
          data?.enabled && confirmed && /\.(wav|mp3)$/i.test(data.file) && (path.trim()
            ? h('p', {role: 'status', className: 'warning'}, t('replacing'))
            : h(AudioReview, {key: reviewKey(data), data, t, busy})),
          data?.report && h(Report, {report: data.report, previous: !data.file, t}),
          data?.enabled && h('section', null, h('strong', null, t('route')),
            route ? h('p', {dir: 'ltr'}, `${route.provider} · ${route.model}\n${route.baseURL}/responses\nResponses HTTP SSE`) : p('noRoute'),
             confirmed ? row(t('confirmed'), button('unconfirm', 'unconfirm'), p('unconfirmHint')) : route && row(button('confirm', validNonce ? `confirm ${data.nonce}` : null), p('routeOnly'))),
          data?.enabled && confirmed && h('section', null, h('strong', null, t('file')),
            /\.mp4$/i.test(data.file) && h('p', null, h('bdi', null, data.file), ' · ', t(data.armed ? 'ready' : 'paused')),
            /\.mp4$/i.test(data.file) && !data.armed && button(manual ? 'watch' : 'resume', 'watch', {className: 'primary'}),
            p('drop'), h('p', null, t('path')),
            row(h('input', {type: 'text', spellCheck: false, autoComplete: 'off', disabled: busy, 'aria-label': t('path'), placeholder: t('example'), value: path, onChange: event => setPath(event.target.value)}),
              button(!line ? 'select' : /\.mp4"$/i.test(line) ? 'grant' : 'choose', line, {className: 'primary'}))),
          h('section', null, h('strong', null, t('api')), p('support'), p('protocol'), p('audioLimit'), p('privacy'),
            h('a', {href: 'https://github.com/tiank01/astra-av-probe', target: '_blank', rel: 'noopener noreferrer', referrerPolicy: 'no-referrer'}, t('probe')), p('probeHint')),
          data && !data.report && p('empty'))))
    }

    return {
      inject: ['slots', 'locale', 'remote', 'remote.commands'],
      apply(ctx) {
        const dictionary = index => Object.fromEntries(Object.entries(copy).map(([key, values]) => [key, values[index]]))
        ctx.effect(() => ctx.locale.register(ns, 'zh', dictionary(0)))
        ctx.effect(() => ctx.locale.register(ns, 'en', dictionary(1)))
        const t = ctx.locale.bind(ns)
        function Dock({sessionId, useDocumentPortal, useAccess}) {
          const Portal = useDocumentPortal()
          const allowed = useAccess('commands/execute')
          // A new key creates fresh hooks and discards late replies from a previous session.
          return sessionId && allowed ? h(Panel, {key: sessionId, ctx, sessionId, Portal, t}) : null
        }
        ctx.slots.inject(slot, () => ctx.slots.register({name: slot, id: 'astra-native-media', order: 5, label: () => t('title')}, Dock))
      },
    }
  },
})
