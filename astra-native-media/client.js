window.__ModuleLoader__.load({
  id: '@local/dsh-astra-native-media',
  factory(require) {
    const React = require('react')
    const {createElement: h, useState, useRef, useId, useEffect} = React
    const slot = 'conversation.composer.dock'
    const ns = 'astraNativeMedia'
    const copy = {
      title: ['Astra 原生音视频', 'Astra Native Media'], close: ['关闭', 'Close'],
      showDock: ['在输入框下方显示「Astra 原生音视频」', 'Show Astra Native Media below the composer'],
      dockHint: ['默认隐藏。无需面板即可附 MP4 提问，或附 WAV / MP3 并确认发送。此开关只显示入口，不改变文件权限。', 'Hidden by default. Ask with an MP4, or attach a WAV / MP3 and confirm sending, without opening the panel. This changes only the shortcut, not file permissions.'],
      nativeOnlyVideo: ['自动视频只测原生', 'Native-only automatic video'],
      strictHint: ['默认关闭。开启后，从下一条直接附上或 @ 引用的 MP4 开始，原生请求被拒或解码失败时停止，不改用普通工具。普通聊天与录音不受影响。', 'Off by default. Starting with the next MP4 attachment or @mention, stop on native rejection or decode failure instead of falling back to ordinary tools. Chat and recordings are unaffected.'],
      dockUnavailable: ['当前无法更改偏好。', 'Preferences are unavailable.'],
      dockFailed: ['未能保存偏好，请重试。', 'Could not save this preference. Try again.'],
      refresh: ['刷新状态', 'Refresh'], check: ['本地自检', 'Local check'],
      history: ['如果首条命令结果未显示，请发 /astra status 或打开此面板查看。', 'If a first command result is not shown, send /astra status or open this panel.'],
      firstCheckPass: ['Astra 本地自检通过：MP4、WAV、MP3 可解码。未检查服务商或模型。', 'Astra local check passed: MP4, WAV and MP3 decode. The provider and model were not tested.'],
      firstCheckFail: ['Astra 本地自检未通过。请检查解码设置和 Windows 媒体组件。未检查线路。', 'Astra local check failed. Check decoder settings and Windows media features. The provider was not tested.'],
      firstStatusPass: ['Astra 上次本地自检通过。本次未重新检查。', 'Astra’s last local check passed. It was not run again.'],
      firstStatusFail: ['Astra 上次本地自检未通过。本次未重新检查。', 'Astra’s last local check failed. It was not run again.'],
      firstStatusNone: ['Astra 本会话尚无本地自检结果。可运行 /astra check。', 'No Astra local check result in this session. Run /astra check.'],
      start: ['自动模式开启时：附一个 MP4，直接提问', 'When Automatic mode is on: attach one MP4 and ask'],
      quickAudio: ['听录音：附一份 WAV / MP3 并提问。核对文件和服务商，每次确认后发送整份原件（含元数据），可能计费。', 'For audio, attach one WAV / MP3 and ask. Check the file and provider, then confirm once per send. The full original (including metadata) is sent and may incur charges.'],
      modeHint: ['正在连接本会话状态…', 'Connecting to this session’s media status…'],
      coldSession: ['此会话尚未激活。继续对话后，面板会自动更新；查看状态不会唤醒会话。', 'This session is not active. The panel updates when you resume it; viewing status does not start the session.'],
      liveUnavailable: ['实时状态不可用。请点「刷新状态」或发 /astra status；不会自动重试媒体请求。', 'Live status is unavailable. Select Refresh or send /astra status. Media requests are not retried automatically.'],
      restored: ['已转普通工具流程（未核实工具执行）', 'Switched to the ordinary tool flow (execution unverified)'],
      ordinaryIncomplete: ['普通请求未完成', 'Ordinary request did not complete'],
      exampleVideo: ['也可用路径：@"素材/演示 一.mp4" 里面演示了哪些步骤？', 'Or use a path: @"clips/my demo.mp4" What steps does it show?'],
      noSetup: ['Astra 按需读取视频；不用先自检或检测线路。', 'Astra reads video as needed. No local check or route probe is required first.'],
      automatic: ['适用于 GPT-6.3 Astra、本地标准主会话和 HTTPS Responses SSE。自动视频引用仅本轮有效，无需确认线路或运行 /astra grant。', 'Requires GPT-6.3 Astra, a standard local main session, and HTTPS Responses SSE. Automatic video access lasts for this turn only. No route confirmation or /astra grant is needed.'],
      videoCost: ['画面和片内声音按需发给当前服务商；读取和回放可能计费，已经发送的内容无法收回。', 'Requested frames and embedded audio go to your current provider. Reads and replay may cost money; sent data cannot be recalled.'],
      videoFallback: ['「只测原生」遇线路拒绝或解码失败即停止，不转普通工具；取消后不会重试。', 'Native-only mode (“只测原生”) stops on rejection or decode failure instead of using ordinary tools. Cancellation does not retry.'],
      more: ['手动授权与排障', 'Manual access and troubleshooting'],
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
      audioLimit: ['录音不转码、不分段。最长 20 分钟，编码后含前缀最多 50 MiB，解码后最多 64 MiB。线路可能更严格。', 'Recordings are not transcoded or split. Limits: 20 minutes, 50 MiB encoded including the prefix, 64 MiB decoded. Provider limits may be lower.'],
      unsupportedAudio: ['此版本只发送 WAV 或 MP3 录音。请先在本地转换格式，再选择转换后的文件。仅改后缀无效。', 'This version sends only WAV or MP3 recordings. Convert the file locally and select the new copy. Renaming the extension does not convert it.'],
      limits: ['本地发送上限（时长 / 编码后）', 'Local caps (duration / encoded size)'],
      privacy: ['MP4 按需发送画面和片内声音。WAV / MP3 需另行确认，整份原件（含元数据）会发给当前服务商。发送与视频回放可能计费，撤销不能收回已发内容。', 'MP4 sends requested frames and sound. WAV / MP3 requires separate confirmation to send the entire original, including metadata, to your provider. Sends and video replay may incur charges. Revocation cannot recall sent data.'],
      probe: ['查看可选线路检测工具 ↗', 'Optional API probe ↗'],
      probeHint: ['独立工具，实测可能计费，通过也不保证 DSH 兼容。', 'Separate tool. Live tests may cost money and do not guarantee DSH compatibility.'],
      route: ['手动授权：本会话线路', 'Manual access: session route'], noRoute: ['尚未识别线路。仅手动授权或预选录音需先用 GPT-6.3 Astra 正常聊天一次，再刷新并核对目标。', 'No route seen yet. Only for manual access or preselection, chat with GPT-6.3 Astra once, then refresh and verify the destination.'],
      confirm: ['确认此线路', 'Confirm destination'], confirmed: ['已确认线路', 'Destination confirmed'],
      routeOnly: ['仅确认目标，不会发送文件。', 'This confirms the destination only. No file is sent.'],
      unconfirm: ['撤销线路确认', 'Revoke route confirmation'], unconfirmHint: ['同时中止读取并清除文件授权。', 'Also stops reads and clears file access.'],
      settings: ['插件设置', 'Plugin settings'], enable: ['启用', 'Enable'], disable: ['停用', 'Disable'], disabled: ['已停用', 'Disabled'],
      prefs: ['自动模式可直接附文件提问；手动模式需先选择文件。录音每次都须确认整份发送（含元数据），可能计费。保存读取偏好可能重载插件并清除授权。', 'Attach a file and ask in Automatic mode. Select it first in Manual mode. Each recording requires confirmation of the full original including metadata. Charges may apply. Saving can reload the plugin and clear grants.'],
      auto: ['自动识别文件', 'Automatic media'], manual: ['手动选择文件', 'Manual selection'], remind: ['用量提醒', 'Usage reminders'],
      reminderRule: ['开启后，本轮媒体阶段请求达到 3 次会提示费用风险。', 'Show a cost reminder when this turn reaches 3 media requests.'],
      reminder: ['媒体阶段已请求至少 3 次。继续读取或回放可能增加费用，可停止读取。', 'At least 3 media requests. Further reads or replay may cost extra. Stop to pause reading.'],
      file: ['本会话文件授权 · 仅主智能体', 'Session grant · main agent only'], currentReference: ['本轮视频引用', 'Video reference for this turn'],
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
      usage: ['本轮媒体状态', 'This turn’s media'], unknown: ['未知', 'Unknown'], empty: ['本轮暂无媒体提交记录', 'No media submissions this turn'],
      previous: ['上次媒体轮（仅历史）', 'Previous media turn (history only)'], standalone: ['独立录音', 'Standalone recording'],
      notCalled: ['未调用视频工具', 'Video tool not called'], metadataOnly: ['仅提交元数据', 'Only metadata submitted'],
      notAttempted: ['未发起原生视频请求', 'No native video request started'],
      videoWorking: ['原生视频结果待定', 'Native video result pending'],
      readFailed: ['原生读取失败', 'Native read failed'],
      readIncomplete: ['原生读取未完成', 'Native read did not complete'],
      readUnknown: ['原生读取结果未能确认', 'Native read result unconfirmed'],
      fallbackUnconfirmed: ['尚未确认是否转入普通工具流程', 'Switch to ordinary tools not confirmed'],
      noOrdinary: ['只测原生，未转普通工具', 'Native-only: no ordinary fallback'],
      metadataConfirmed: ['已确认提交元数据', 'Metadata submission confirmed'],
      framesOnly: ['仅确认提交了画面', 'Only frame submission confirmed'],
      soundOnly: ['仅确认提交了音轨', 'Only audio submission confirmed'], bothTracks: ['确认提交了画面和音轨', 'Frame and audio submissions confirmed'],
      nextClip: ['如需核对，请重新附上 MP4 并指定要看的时段。', 'To verify a detail, attach the MP4 again and specify the time range.'],
      nextManualClip: ['下一轮已放行；提问时请指定要核对的时段。', 'The next turn is allowed. Ask about the time range you want to verify.'],
      nextGrantedClip: ['核对现有文件授权，再询问要核对的时段。', 'Check the existing file grant, then ask about the time range you want to verify.'],
      nextWait: ['请等本轮结束，不要重复提交。', 'Wait for this turn to finish. Do not resubmit.'],
      nextRefresh: ['请刷新状态，不要重复提交。', 'Refresh status. Do not resubmit.'],
      nextOrdinary: ['请查看普通工具流程的回答。', 'Check the answer from the ordinary tool flow.'],
      nextCheck: ['请运行本地自检。', 'Run the local check.'],
      nextAuth: ['请检查 DSH 认证。', 'Check DSH authentication.'],
      nextProvider: ['请向服务商核实 video_read 支持。', 'Ask your provider about video_read support.'],
      nextLater: ['请等限流解除。', 'Wait for the rate limit to clear.'],
      authReason: ['鉴权失败', 'Authentication failed'], limitedReason: ['已限流', 'Rate limited'], timeoutReason: ['请求超时', 'Request timed out'],
      decodeReason: ['本地解码失败', 'Local decoding failed'], rejectedVideoReason: ['线路明确拒绝 video_read', 'Provider explicitly rejected video_read'],
      audioLimitReason: ['录音超出限制', 'Recording exceeds limits'], audioInvalidReason: ['无法核实录音', 'Recording could not be verified'],
      rejectedAudioReason: ['线路明确拒绝 input_audio', 'Provider explicitly rejected input_audio'],
      requests: ['API 请求', 'API requests'], completed: ['完整响应', 'Complete responses'], calls: ['原生调用（含元数据）', 'Native calls incl. metadata'],
      originals: ['整份原件提交', 'Full-file submissions'],
      'audio-limit': ['录音超出限制。请自行裁剪或转换后重新预选。', 'Recording exceeds limits. Trim or convert it yourself and select it again.'],
      'audio-invalid': ['无法核实录音。请检查文件是否完整、格式是否正确，再重新预选。', 'Cannot verify the recording. Check its integrity and format, then select it again.'],
      'audio-awaiting': ['等待确认整份录音，尚未发送。请在确认框核对文件和服务商。', 'Recording not sent. Review the file and provider in the confirmation prompt.'],
      'audio-approved': ['已确认本次整份发送。请勿重复提交。', 'Full recording approved for this turn. Do not resubmit.'],
      frames: ['确认提交的新帧数', 'Confirmed new frames'], audio: ['确认提交的音轨区间（秒）', 'Confirmed audio intervals (s)'],
      attemptedFrames: ['尝试提交的新帧数', 'New frames attempted'], attemptedAudio: ['尝试提交的音轨区间（秒）', 'Audio intervals attempted (s)'],
      limitedIntervals: ['区间列表可能不完整', 'Interval list may be incomplete'],
      none: ['无', 'None'], reviews: ['主动回看（含重叠）', 'Requested rereads incl. overlaps'],
      inputTokens: ['累计输入 Token', 'Total input tokens'], outputTokens: ['累计输出 Token', 'Total output tokens'],
      replayRequests: ['含声画回放的请求', 'Requests replaying media'], replayedFrames: ['历史回放帧数', 'Frames replayed'],
      replayedAudioSeconds: ['历史回放音轨累计（秒）', 'Audio replayed (total s)'], mediaResults: ['新提交声画的读取', 'Reads submitting new media'],
      newMediaBytes: ['新媒体内联字节', 'New media inline bytes'], replayedMediaBytes: ['历史回放内联字节', 'Replay inline bytes'],
      decodeRuns: ['解码器调用', 'Decoder invocations'], reuseHits: ['同参回看复用', 'Identical rereads reused'],
      latestUsage: ['最近完整响应的输入/输出 Token', 'Last complete response’s input/output tokens'], latestReplay: ['（含声画回放）', ' (includes media replay)'],
      disclaimer: ['提交不代表上游已收到或模型已理解。主动回看是新读取；历史回放不算回看。上游 Token 可能含回放，无法从中分离媒体净费用。', 'Submission proves neither receipt nor understanding. A requested reread is a new read; replay is not. Provider tokens may include replay and cannot isolate incremental media cost.'],
      diagnostic: ['阶段与用量详情', 'Stages and usage details'], stages: ['阶段耗时（毫秒）', 'Stage timings (ms)'],
      waiting: ['等待线路响应', 'Waiting for provider'], parameters: ['模型生成参数', 'Model generating arguments'], execute: ['执行本机回执', 'Executing local receipt'],
      decodeStage: ['本地解码或复核缓存', 'Local decode or cache verification'], answer: ['生成回答', 'Generating answer'],
      response: ['接收与校验响应', 'Receiving and validating response'], request: ['线路请求', 'Provider request'], receipt: ['校验调用回执', 'Validating call receipt'],
      approval: ['等待整份录音确认', 'Awaiting recording approval'],
      nativeTimings: ['原生媒体阶段', 'Native media stages'], fallbackTimings: ['普通回退阶段', 'Ordinary fallback stages'],
      fallbackUsage: ['普通回退阶段 · 请求 / 输入 Token / 输出 Token', 'Ordinary fallback · requests / input tokens / output tokens'],
      wholeTurn: ['整轮观察值 · 请求 / 输入 Token / 输出 Token', 'Observed turn · requests / input tokens / output tokens'],
      routeCapabilities: ['当前线路的能力证据', 'Evidence for this route'], chat: ['普通聊天', 'Chat'], video: ['原生视频', 'Native video'], audioCapability: ['独立录音', 'Standalone recording'],
      accepted: ['请求完成 · 不保证理解', 'Request completed · understanding unverified'], rejected: ['线路明确拒绝此能力', 'Provider explicitly rejected this capability'], unverified: ['未验证', 'Not verified'],
      'multiple-video': ['一次仅支持一个 MP4。没有选择或发送任何视频。', 'Only one MP4 is supported at a time. No video was selected or sent.'],
      'route-unsupported': ['本次线路或协议不匹配。请核对模型和 HTTPS Responses SSE 线路。', 'The current route or protocol did not match. Check the model and HTTPS Responses SSE route.'],
      'no-file': ['本轮无媒体文件。请附一份 MP4、WAV 或 MP3 并提问。', 'No media file this turn. Attach one MP4, WAV or MP3 and ask.'],
      'read-restricted': ['未调用原生读取：无法保证避开禁止范围。若仍需分析，请仅附你在本地剪出的可处理片段。', 'Native read not called: it cannot guarantee staying outside the prohibited range. If you still want analysis, attach only a clip you trimmed locally to the allowed range.'],
      'file-unavailable': ['无法绑定 MP4。请核对文件后重新附上或引用。', 'Could not bind this MP4. Check it and attach or reference it again.'],
      'file-changed': ['文件身份已改变。请重新核对和授权。', 'The file changed. Check it and grant access again.'],
      'not-authorized': ['本轮未授权。请按手动授权流程放行或重新提供文件。', 'No grant for this turn. Follow the manual steps or provide the file again.'],
      manualNotAuthorized: ['本轮未授权。请展开「手动授权与排障」选择文件；视频每轮放行，录音每次确认。', 'No grant for this turn. Select the file under Manual access and troubleshooting. Allow each video turn and confirm each recording.'],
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
      return !data?.report?.audioOnly && data?.remind === true && data.report?.requests >= 3
    }

    function showAudioReview(data) {
      // A previously confirmed route doesn't approve a directly attached
      // recording; only the manual preselection has the review data or nonce.
      return !!(data?.enabled && data.confirmed && data.route && /\.(wav|mp3)$/i.test(data.file) && (data.audioInfo || data.audioNonce))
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
        if (!validStatus(data)) return {error: t('failed')}
        return {data, time: new Date().toLocaleTimeString()}
      } catch {
        return {error: t('failed')}
      }
    }

    const feedbackLabels = new Map([
      ['本地自检：通过。','firstCheckPass'], ['本地自检：未通过。','firstCheckFail'],
      ['上次本地自检：通过。','firstStatusPass'], ['上次本地自检：未通过。','firstStatusFail'],
      ['本会话尚无本地自检结果。','firstStatusNone'],
    ])
    const emptyCommandSource = {getSnapshot: () => null, subscribe: () => () => {}}
    function blankCommandSource(chat) {
      const key = chat?.order?.at(-1)
      return key === undefined ? emptyCommandSource : chat.nodes?.source(key) ?? emptyCommandSource
    }
    const commandSeq = node => node?.kind === 'command' && Number.isSafeInteger(node.data?.seq) ? node.data.seq : -1
    function blankFeedbackBaseline(node) {
      const seq = commandSeq(node)
      // Suppress already settled history, but accept the result of an Astra
      // run still pending when the blank slot first obtains its snapshot.
      const blocked = seq < 0 || node.data.name !== 'astra' || node.data.outcome !== null
      return {seq,blocked,label:null}
    }
    function blankFeedback(previous, node) {
      const seq = commandSeq(node)
      if (seq < previous.seq) return previous.label === null ? previous : {...previous,blocked:true,label:null}
      if (seq === previous.seq && previous.blocked) return previous
      const command = node?.data
      const outcome = command?.name === 'astra' && command.outcome
      const text = outcome?.kind === 'success' ? outcome.text : undefined
      const label = typeof text === 'string' ? feedbackLabels.get(text.slice(text.lastIndexOf('\n') + 1)) ?? null : null
      return seq === previous.seq && label === previous.label ? previous : {seq,blocked:false,label}
    }

    function validStatus(data) {
      return data && !(typeof data.enabled !== 'boolean' || !['auto', 'manual'].includes(data.mode) ||
            typeof data.confirmed !== 'boolean' || typeof data.armed !== 'boolean' || typeof data.remind !== 'boolean' ||
            (data.route && ![data.route.provider, data.route.model, data.route.baseURL].every(x => typeof x === 'string' && x)) ||
            (data.audioInfo != null && (!['path', 'attachment'].includes(data.audioInfo.source) ||
              ![data.audioInfo.bytes, data.audioInfo.inlineBytes].every(n => Number.isSafeInteger(n) && n > 0))) ||
            (data.file != null && typeof data.file !== 'string') || typeof data.notice !== 'string')
    }

    const waitingForSession = data => data?.waitingForSession === true && Object.keys(data).length === 1
    const reloadActions = new Set(['auto','manual','enable','disable','remind-on','remind-off'])
    const freshCommandView = result => ({...result, source:'command'})
    const disconnectedView = current => current.source === 'command' ? current : {}

    function watchStatus(open, deliver, failed) {
      let stream, disposed = false
      async function consume() {
        try {
          stream = open()
          for await (const data of stream) {
            if (disposed) return
            if (!waitingForSession(data) && !validStatus(data)) throw Error('Invalid Astra status frame')
            deliver(data)
          }
        } catch { /* A dropped connection is not a failed media request. */ }
        if (!disposed) { stream?.dispose(); failed() }
      }
      void consume()
      return () => { disposed = true; stream?.dispose(); stream = undefined }
    }

    function statusChannel(start) {
      let close, disposed = false
      return {
        connect(snapshot) {
          if (disposed) return
          close?.()
          close = start(snapshot)
        },
        dispose() { if (!disposed) { disposed = true; close?.(); close = undefined } },
      }
    }

    async function mountStatusRemote(ctx) {
      const service = 'astraMediaStatus'
      const codec = {mode:'strict', typeSymbol:'AstraMediaSessionId', create:() => ({parse(value) {
        if (typeof value !== 'string' || !value || value.length > 256) throw TypeError('Invalid session ID')
        return value
      }})}
      await ctx.remote.$mount({package:'@local/dsh-astra-native-media', descriptors:[{
        id:'@local/dsh-astra-native-media#status', service, namespace:service, method:'watch', mode:'stream',
        invocation:{kind:'direct'}, parameters:[{name:'sessionId', wire:'sessionId', source:'json', codec}],
        cancellation:{parameter:'signal'}, result:{mode:'src-json'},
      }]})
      return ctx.get(`remote.${service}`)
    }

    function audioRanges(audio) {
      return Array.isArray(audio) && audio.every(pair => Array.isArray(pair) && pair.length === 2 &&
        pair.every(Number.isFinite) && pair[0] >= 0 && pair[0] < pair[1]) ? audio : null
    }

    function formatRanges(audio, t) {
      const ranges = audioRanges(audio)
      return ranges ? ranges.map(([from, to]) => `${from}–${to}`).join(' · ') || t('none') : t('unknown')
    }

    function reportRows(report, t) {
      const audioOnly = report.audioOnly === true
      const fields = audioOnly ? {calls: 'originals'} : {calls: 'calls', reviews: 'reviews', frames: 'frames', audio: 'audio'}
      return Object.entries({requests: 'requests', completed: 'completed', ...fields, inputTokens: 'inputTokens', outputTokens: 'outputTokens'})
        .map(([key, label]) => {
          const value = key === 'audio' || key === 'frames' ? report.videoEvidence?.[key] : report[key]
          if (key === 'audio') {
            const ranges = formatRanges(value, t)
            return [label, report.videoEvidence?.truncated === true && audioRanges(value)?.length ? `${ranges} · ${t('limitedIntervals')}` : ranges]
          }
          return [label, Number.isFinite(value) ? value : t('unknown')]
        })
    }

    const responseLabels = {completed: 'done', failed: 'error', idle: 'idle', stopped: 'stopped', pending: 'pending'}
    const videoReasons = {
      authentication: ['authReason', 'nextAuth'], 'rate-limited': ['limitedReason', 'nextLater'],
      decode: ['decodeReason', 'nextCheck'], 'video-rejected': ['rejectedVideoReason', 'nextProvider'], timeout: ['timeoutReason', 'nextRefresh'],
    }
    const historicalAudioReasons = {'audio-limit':'audioLimitReason', 'audio-invalid':'audioInvalidReason', 'audio-rejected':'rejectedAudioReason'}

    function reportFeedback(report, {previous = false, manual = false, allowClip = true} = {}) {
      const unsettled = (report.running === true && !['failed','stopped'].includes(report.status)) || report.status === 'pending' ||
        !!report.activeStage || report.ordinary?.status === 'pending' || !!report.ordinary?.activeStage
      const active = !previous && unsettled
      const reasonInfo = Object.hasOwn(videoReasons, report.reason) ? videoReasons[report.reason] : []
      const historicalAudioReason = Object.hasOwn(historicalAudioReasons, report.reason) ? historicalAudioReasons[report.reason] : null
      const reason = (report.audioOnly && !previous ? report.reason : historicalAudioReason ?? reasonInfo[0] ?? report.reason) || null
      const result = (labels, next) => ({labels: labels.filter(Boolean), next: previous ? null : next ?? null, active, reason})
      if (report.audioOnly) {
        const label = previous && unsettled ? 'unknown' : Object.hasOwn(responseLabels, report.status) ? responseLabels[report.status] : 'unknown'
        return result([label])
      }
      // The raw counters include dispatched batches that may never have received
      // a complete response. Use only the verified evidence for outcome labels.
      const evidence = report.videoEvidence
      const frames = Number.isSafeInteger(evidence?.frames) && evidence.frames > 0
      const sound = audioRanges(evidence?.audio)?.length > 0
      const track = frames ? (sound ? 'bothTracks' : 'framesOnly') : sound ? 'soundOnly' : null
      const confirmed = track ?? (evidence?.outcome === 'metadata_only' ? 'metadataConfirmed' : null)
      const uncertain = evidence?.uncertain === true || evidence?.outcome === 'uncertain'
      const clip = !allowClip ? null : report.automatic === false ? (manual ? 'nextManualClip' : 'nextGrantedClip') : 'nextClip'
      const strict = report.nativeOnly === true && report.status === 'failed' && 'noOrdinary'

      if (report.fallback === true) {
        if (!(Number.isSafeInteger(report.ordinary?.requests) && report.ordinary.requests > 0)) {
          return result(['fallbackUnconfirmed', confirmed, uncertain && 'readUnknown'], 'nextRefresh')
        }
        const ordinaryActive = !previous && (active || report.running === true)
        const ordinaryNext = ordinaryActive ? 'nextWait' : report.ordinary.status === 'completed' ? 'nextOrdinary' : 'nextRefresh'
        const ordinaryIncomplete = ['failed','stopped'].includes(report.ordinary.status) && 'ordinaryIncomplete'
        return result(['restored', ordinaryIncomplete, confirmed, uncertain && !ordinaryActive && 'readUnknown'], ordinaryNext)
      }
      if (unsettled) return result([active ? 'videoWorking' : 'readUnknown', confirmed], 'nextWait')
      if (report.status === 'stopped') return result(['stopped', confirmed, uncertain && 'readUnknown'], 'nextRefresh')
      if (uncertain) return result(['readUnknown', confirmed, strict], 'nextRefresh')
      if (report.status === 'failed' || evidence?.failed === true || evidence?.outcome === 'failed') {
        return result([confirmed ? 'readIncomplete' : 'readFailed', confirmed, strict], reasonInfo[1] ?? 'nextRefresh')
      }
      if (track) return result([track])
      if (evidence?.outcome === 'metadata_only') return result(['metadataOnly'], clip)
      if (evidence?.outcome === 'not_called') return result(['notCalled'], clip)
      if (evidence?.outcome === 'not_attempted') return result(['notAttempted'], clip)
      return result(['readUnknown'], 'nextRefresh')
    }

    function panelNotice(data, t) {
      if (data.mode === 'manual' && data.hint === 'not-authorized') return t('manualNotAuthorized')
      if (data.hint && Object.hasOwn(copy, data.hint)) return t(data.hint)
      return data.reportNotice === true && data.report?.videoEvidence ? '' : data.notice
    }

    function showFirstUse(data) {
      return !data || (data.enabled && data.mode === 'auto' && !data.file && !data.report && !data.previousReport && !data.hint && !data.notice)
    }

    function allowClipSuggestion(data) {
      if (!data?.enabled || !data.report) return false
      // The Host may retain report evidence after a stop, revocation or route
      // change. Only suggest providing a clip for a current automatic outcome,
      // or asking about an explicitly granted file that is still ready.
      if (data.report.automatic === true) return data.reportNotice === true
      return data.report.automatic === false && data.confirmed === true && data.armed === true && /\.mp4$/i.test(data.file)
    }

    function Report({report, previous, manual, allowClip, snapshotOnly, nextCovered, t}) {
      if (!report) return h('p', null, t('empty'))
      const count = value => Number.isFinite(value) ? value.toLocaleString(undefined, {maximumFractionDigits:3}) : t('unknown')
      const label = key => Object.hasOwn(copy, key) ? t(key) : t('unknown')
      const stage = key => label(key === 'decode' ? 'decodeStage' : key)
      const {labels, next, reason, active} = reportFeedback(report, {previous, manual, allowClip})
      const row = ([key, value]) => h('div', {key}, h('dt', null, t(key)), h('dd', null, value))
      const details = ['mediaResults','replayRequests','replayedFrames','replayedAudioSeconds','newMediaBytes','replayedMediaBytes','decodeRuns','reuseHits']
      const timingRows = (value, name, keys) => h('div', {className:'timings'}, h('strong', null, t(name)),
        h('dl', {'aria-label':t('stages')}, ...keys.map(key => h('div', {key}, h('dt', null, stage(key)), h('dd', null,
          Number.isFinite(value?.[key]) ? `${count(value[key])} ms` : t('unknown'))))))
      const usage = data => `${count(data.requests)} / ${count(data.inputTokens)} / ${count(data.outputTokens)}`
      return h('section', null,
        h('strong', null, t(previous ? 'previous' : 'usage'), ' · ', report.audioOnly === true && `${t('standalone')} · `, labels.map(label).join(' · ')),
        reason && h('p', {className:'warning'}, [report.stage && stage(report.stage), label(reason)].filter(Boolean).join(' · ')),
        next && !snapshotOnly && !nextCovered && h('p', null, t(next)),
        active && !snapshotOnly && report.activeStage && h('p', {role:'status'}, stage(report.activeStage)),
        active && !snapshotOnly && report.ordinary?.activeStage && h('p', {role:'status'}, `${t('fallbackTimings')} · ${stage(report.ordinary.activeStage)}`),
        active && !snapshotOnly && (report.activeStage || report.ordinary?.activeStage) &&
          h('progress', {'aria-label':stage(report.activeStage || report.ordinary.activeStage)}),
        h('dl', null, ...reportRows(report, t).map(row)),
        h('details', null, h('summary', null, t('diagnostic')),
          h('dl', null, ...details.filter(key => Number.isFinite(report[key])).map(key => row([key, count(report[key])])),
             !report.audioOnly && row(['attemptedFrames', count(report.frames)]),
             !report.audioOnly && row(['attemptedAudio', formatRanges(report.audio, t)]),
            report.lastUsage && row(['latestUsage', `${count(report.lastUsage.inputTokens)} / ${count(report.lastUsage.outputTokens)}${report.lastUsage.replay ? t('latestReplay') : ''}`]),
            report.ordinary && row(['fallbackUsage', usage(report.ordinary)]), report.total && row(['wholeTurn',usage(report.total)])),
          timingRows(report.timings,'nativeTimings', ['decode','waiting','parameters','execute','answer','response', ...(report.audioOnly ? ['approval'] : [])]),
          report.ordinary && timingRows(report.ordinary.timings,'fallbackTimings',['waiting','parameters','execute','answer']),
          h('p', null, t('disclaimer'))))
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
      .astra-media-box header{position:sticky;top:0;z-index:1;background:inherit;padding:12px 0 8px;border-bottom:1px solid var(--dsw-alias-border-l1)}
      .astra-media-box .row{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
      .astra-media-box section{border-top:1px solid var(--dsw-alias-border-l1);padding-top:10px;margin-top:10px}
      .astra-media-box p{margin:5px 0;color:var(--dsw-alias-label-secondary);white-space:pre-wrap}
      .astra-media-box .warning,.astra-media-box [role=alert]{color:var(--dsw-alias-label-primary);font-weight:600;border-inline-start:3px solid var(--dsw-alias-state-warn-primary);padding-inline-start:8px}
      .astra-media-box [role=alert]{border-inline-start-color:var(--dsw-alias-state-error-primary)}
      .astra-media-box [role=alert] p{color:inherit}
      .astra-media-box button,.astra-media-box input,.astra-media-box textarea{box-sizing:border-box;font:inherit;border-radius:8px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:inherit;padding:4px 9px}
      .astra-media-box textarea{display:block;width:100%;resize:vertical;margin:6px 0;overflow-wrap:anywhere}
      .astra-media-box .audio-review dd{text-align:start;margin:0;font-weight:600;white-space:pre-wrap}
      .astra-media-box .audio-review dt{color:var(--dsw-alias-label-secondary)}
      .astra-media-box .audio-review dd+dt{margin-top:6px}
      .astra-media-box .success{color:var(--dsw-alias-state-success-primary)}
      .astra-media-box input{min-width:0;flex:1 1 180px}
      .astra-media-box label,.astra-media-box label input{display:block;width:100%;margin-top:6px}
      .astra-media-box button{cursor:pointer;color:var(--dsw-alias-label-primary)}.astra-media-box button:hover:enabled{background:var(--dsw-alias-bg-layer-2)}
      .astra-media-box button[aria-pressed=true],.astra-media-box .primary{color:var(--dsw-alias-brand-primary);border-color:currentColor}
      .astra-media-box button:disabled{cursor:default;opacity:.55}
      .astra-media-box dl{margin:6px 0;padding:8px;border-radius:8px;background:var(--dsw-alias-bg-layer-2)}
      .astra-media-box dl div{display:flex;justify-content:space-between;gap:10px}
      .astra-media-box dd{margin:0;text-align:end;font-variant-numeric:tabular-nums}
       .astra-media-box summary{cursor:pointer;font-weight:600}
       .astra-media-box details{margin-block:8px}
       .astra-media-box dt,.astra-media-box dd{min-width:0}
       .astra-media-box progress{max-width:100%}
        @media(max-width:400px){.astra-media-box{padding-inline:10px}.astra-media-box header .row{gap:4px}.astra-media-box button{max-width:100%}.astra-media-box dl div{flex-wrap:wrap;gap:2px 8px}}
      .astra-media-box :focus-visible,.astra-media-open:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
    `

    function Panel({ctx, sessionId, Portal, t, statusRemote}) {
      const dialog = useRef(null)
      const opening = useRef(0)
      const lock = useRef(null)
      const unsubscribe = useRef(null)
      const reconnect = useRef(null)
      const statusKind = useRef('loading')
      const title = useId()
      const [open, setOpen] = useState(false)
      const [pending, setPending] = useState(null)
      const busy = !!pending
      const safetyDisabled = busy && !['status', 'check'].includes(pending)
      const [{data, time}, setView] = useState({})
      const [statusState, setStatusState] = useState('loading')
      const statusError = statusState === 'error'
      const [actionFeedback, setActionFeedback] = useState(null)
      const [path, setPath] = useState('')
      const line = grantLine(path)
      function setStatus(kind) { statusKind.current = kind; setStatusState(kind) }
      async function run(action) {
        const finish = begin(lock, action)
        if (!finish) return
        const ticket = opening.current
        setPending(action)
        setActionFeedback(null)
        const result = await execute(ctx, sessionId, action, t)
        if (!finish()) return
        setPending(null)
        if (ticket !== opening.current) return
        if (result.error) {
          if (statusKind.current !== 'live' && action !== 'check') setView({})
          setActionFeedback({error:result.error})
        }
        else {
          if (action === 'status' || reloadActions.has(action)) {
            // Saving may have torn down the previous Host fiber. Use the
            // command's fresh snapshot and reconnect without sending a command.
            if (reconnect.current) reconnect.current(freshCommandView(result))
            else setView(freshCommandView(result))
          } else if (statusKind.current !== 'live') setView(freshCommandView(result))
          if (action !== 'status') setActionFeedback(result.data)
        }
        if (result.data && action === line) setPath('')
      }
      useEffect(() => {
        if (!open || !statusRemote) { if (open) setStatus('error'); return }
        const channel = statusChannel(snapshot => {
          setStatus('loading')
          setView(snapshot ?? {})
          return watchStatus(() => statusRemote.watch(sessionId), frame => {
            if (waitingForSession(frame)) {
              setStatus('cold')
              setView({})
            } else {
              setStatus('live')
              setView({data:frame, time:new Date().toLocaleTimeString(), source:'stream'})
            }
          }, () => { setStatus('error'); setView(disconnectedView) })
        })
        const connect = snapshot => channel.connect(snapshot)
        reconnect.current = connect
        const detach = ctx.on('connection/reset', () => connect())
        connect()
        let closed = false
        const close = () => {
          if (closed) return
          closed = true
          if (reconnect.current === connect) reconnect.current = null
          channel.dispose()
          detach()
        }
        unsubscribe.current = close
        return () => { if (unsubscribe.current === close) unsubscribe.current = null; close() }
      }, [ctx, open, sessionId, statusRemote])
      const button = (key, action, props) => h('button', {type: 'button', disabled: busy || !action, onClick: () => run(action), ...props}, t(key))
      const row = (...children) => h('div', {className: 'row'}, ...children)
      const p = key => h('p', null, t(key))
       const route = data?.route
       const manual = data?.mode === 'manual'
       const confirmed = data?.confirmed && route
       const validNonce = typeof data?.nonce === 'string' && /^[a-f0-9]{12}$/.test(data.nonce)
       const notice = data && panelNotice(data, t)
      return h(React.Fragment, null,
        h('style', null, css),
        h('button', {type: 'button', className: 'astra-media-open', 'aria-haspopup': 'dialog', onClick: () => {
          if (!dialog.current || dialog.current.open) return
          opening.current++
          setView({})
          setStatus('loading')
          setActionFeedback(null)
          dialog.current?.showModal()
          setOpen(true)
          if (dialog.current) dialog.current.scrollTop = 0
        }}, t('title')),
        h(Portal, null, h('dialog', {ref: dialog, className: 'astra-media-box', 'aria-labelledby': title, onClose: () => {
          opening.current++
          unsubscribe.current?.()
          setOpen(false)
          setPath('')
          setView({})
          setActionFeedback(null)
        }, onKeyDown: event => event.stopPropagation()},
          h('header', null,
            row(h('strong', {id: title, style: {marginInlineEnd: 'auto'}}, t('title')),
               h('button', {type: 'button', onClick: () => dialog.current.close()}, t('close'))),
             row(button('stop', 'stop', {disabled: safetyDisabled || statusState === 'cold'}), button('revoke', 'revoke', {disabled: safetyDisabled || statusState === 'cold'}))),
           !busy && typeof actionFeedback?.localCheck === 'boolean' && h('strong', {role: 'status', className: actionFeedback.localCheck ? undefined : 'warning'}, t(actionFeedback.localCheck ? 'localPass' : 'localFail')),
            (busy || data || !statusError) && h('p', {role: 'status'}, busy ? t('busy') : data ?
              [`${t('updated')} ${time} · ${t(data.enabled ? data.mode : 'disabled')}`, notice].filter(Boolean).join('\n') : t(statusState === 'cold' ? 'coldSession' : 'modeHint')),
           statusError && h('div', {role:'alert'}, p('liveUnavailable'), button('refresh', 'status')),
           actionFeedback?.notice && actionFeedback.notice !== data?.notice && h('p', {role:'status'}, actionFeedback.notice),
           actionFeedback?.error && h('p', {role:'alert'}, actionFeedback.error),
            showFirstUse(data) && h('div', null, h('strong', null, t('start')), p('exampleVideo'), p('noSetup'), p('quickAudio')),
           busy && h('progress', {'aria-label': t('busy')}), (busy || actionFeedback?.error) && p('fallback'),
           shouldRemind(data) && h('p', {className: 'warning', role: 'status'}, t('reminder')),
          data && h('details', null, h('summary', null, t('settings')), p('prefs'),
            row(data.enabled && button('disable', 'disable'),
              button('auto', 'auto', {'aria-pressed': !manual}), button('manual', 'manual', {'aria-pressed': manual}),
              button('remind', data.remind ? 'remind-off' : 'remind-on', {'aria-pressed': data.remind})), p('reminderRule')),
          data && !data.enabled && button('enable', 'enable'),
           showAudioReview(data) && (path.trim()
             ? h('p', {role: 'status', className: 'warning'}, t('replacing'))
             : h(AudioReview, {key: reviewKey(data), data, t, busy})),
            data?.automatic === true && data.file && h('p', null, t('currentReference'), ' · ', h('bdi', null, data.file)),
            data && h(Report, {report: data.report, manual, allowClip: allowClipSuggestion(data),
              snapshotOnly: statusError, nextCovered: Object.hasOwn(copy, data.hint), t}),
           data?.previousReport && h('details', null, h('summary', null, t('previous')), h(Report, {report:data.previousReport, previous:true, t})),
           data?.capabilities && h('section', null, h('strong', null, t('routeCapabilities')),
             h('dl', null, ...[['chat','chat'], ['video','video'], ['audio','audioCapability']].map(([key,label]) => h('div', {key},
               h('dt', null, t(label)), h('dd', null, t(['accepted','rejected'].includes(data.capabilities[key]) ? data.capabilities[key] : 'unverified')))))),
           h('details', null, h('summary', null, t('more')), p('otherFlows'), p('automatic'), p('videoCost'), p('videoFallback'), p('optionalCheck'), p('history'),
           row(button('check', 'check'), button('refresh', 'status')),
           data?.lastCheck && h('p', null, t(data.lastCheck.ok ? 'localPass' : 'localFail'), '\n', data.lastCheck.detail),
           data?.enabled && h('section', null, h('strong', null, t('route')),
            route ? h('p', {dir: 'ltr'}, `${route.provider} · ${route.model}\n${route.baseURL}/responses\nResponses HTTP SSE`) : p('noRoute'),
             confirmed ? row(t('confirmed'), button('unconfirm', 'unconfirm'), p('unconfirmHint')) : route && row(button('confirm', validNonce ? `confirm ${data.nonce}` : null), p('routeOnly'))),
          data?.enabled && confirmed && h('section', null, h('strong', null, t('file')),
             data.automatic !== true && /\.mp4$/i.test(data.file) && h('p', null, h('bdi', null, data.file), ' · ', t(data.armed ? 'ready' : 'paused')),
             data.automatic !== true && /\.mp4$/i.test(data.file) && !data.armed && button(manual ? 'watch' : 'resume', 'watch', {className: 'primary'}),
            p('drop'), h('p', null, t('path')),
            row(h('input', {type: 'text', spellCheck: false, autoComplete: 'off', disabled: busy, 'aria-label': t('path'), placeholder: t('example'), value: path, onChange: event => setPath(event.target.value)}),
              button(!line ? 'select' : /\.mp4"$/i.test(line) ? 'grant' : 'choose', line, {className: 'primary'})),
            !line && /\.(?:m4a|webm|ogg|pcm|flac)["”]?$/i.test(path.trim()) && h('p', {role: 'status'}, t('unsupportedAudio'))),
          h('section', null, h('strong', null, t('api')), p('support'), p('protocol'), p('audioLimit'), p('privacy'),
             h('a', {href: 'https://github.com/tiank01/astra-av-probe', target: '_blank', rel: 'noopener noreferrer', referrerPolicy: 'no-referrer'}, t('probe')), p('probeHint'))))))
    }

    return {
      inject: ['slots', 'locale', 'remote', 'remote.commands', 'configForms'],
      async apply(ctx) {
        let statusRemote
        try { statusRemote = await mountStatusRemote(ctx) }
        catch { /* Keep manual status available if the carrier cannot mount. */ }
        const dictionary = index => Object.fromEntries(Object.entries(copy).map(([key, values]) => [key, values[index]]))
        ctx.effect(() => ctx.locale.register(ns, 'zh', dictionary(0)))
        ctx.effect(() => ctx.locale.register(ns, 'en', dictionary(1)))
        const t = ctx.locale.bind(ns)
        const subscribeLocale = listener => ctx.locale.subscribe(listener)
        const localeSnapshot = () => ctx.locale.getSnapshot()
        const form = ctx.configForms.get('astra-native-media')
        const subscribe = listener => form.subscribe(listener)
        const snapshot = () => form.getSnapshot()
        const visible = () => snapshot().status === 'ready' && snapshot().value?.showDock === true
        function Preference({current, label, help, checked, save}) {
          const [saving, setSaving] = useState(false)
          const [failed, setFailed] = useState(false)
          const hint = useId()
          const available = current.status === 'ready' && current.writable
          async function toggle() {
            if (!available || saving) return
            setSaving(true)
            setFailed(false)
            try { setFailed(!await save()) }
            catch { setFailed(true) }
            finally { setSaving(false) }
          }
          return h('section', {style:{paddingBlock:'12px'}},
            h('label', {style:{display:'flex',alignItems:'center',justifyContent:'space-between',gap:'16px'}},
              h('span', null, t(label)),
               h('button', {type:'button',role:'switch',className:'astra-media-switch','aria-label':t(label),'aria-checked':checked,'aria-describedby':hint,
                disabled:!available || saving,onClick:toggle,
                style:{width:36,height:21,flexShrink:0,border:0,borderRadius:20,padding:3,
                   background:checked?'var(--dsw-alias-brand-primary)':'var(--dsw-alias-border-l3, var(--dsw-alias-border-l2))',
                  opacity:available && !saving?1:0.5,cursor:available && !saving?'pointer':'default'}},
                 h('span', {style:{display:'block',width:15,height:15,borderRadius:'50%',marginInlineStart:checked?15:0,background:'var(--dsw-alias-switch-thumb, var(--dsw-alias-label-primary-foreground, var(--dsw-alias-bg-layer-1)))'}}))),
            h('p', {id:hint,style:{color:'var(--dsw-alias-label-secondary)',fontSize:13,margin:'6px 0'}}, t(help)),
            failed ? h('span',{role:'alert'},t('dockFailed')) : (saving || !available) &&
              h('span',{role:'status'}, t(saving || current.status === 'loading' ? 'busy' : 'dockUnavailable')))
        }
        function DisplayPreference() {
          React.useSyncExternalStore(subscribeLocale, localeSnapshot)
          const current = React.useSyncExternalStore(subscribe, snapshot)
          const checked = current.status === 'ready' && current.value?.showDock === true
          const strict = current.status === 'ready' && current.value?.nativeOnlyVideo === true
          return h(React.Fragment, null,
            h('style', null, '.astra-media-switch:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}'),
            h(Preference, {current,label:'showDock',help:'dockHint',checked,save:() => form.set('showDock', !checked)}),
            h(Preference, {current,label:'nativeOnlyVideo',help:'strictHint',checked:strict,save:() => form.set('nativeOnlyVideo', !strict)}))
        }
        const configSlot = 'plugins.bundle.config'
        ctx.slots.inject(configSlot, () => ctx.slots.register({name:configSlot,key:'@local/dsh-astra-native-media'}, DisplayPreference))
        function BlankFeedback({useChat}) {
          React.useSyncExternalStore(subscribeLocale,localeSnapshot)
          const command = useChat(blankCommandSource) ?? emptyCommandSource
          const node = React.useSyncExternalStore(command.subscribe,command.getSnapshot)
          const [feedback,setFeedback] = useState(() => blankFeedbackBaseline(node))
          useEffect(() => setFeedback(previous => blankFeedback(previous,node)), [node])
          if (!feedback.label) return null
          return h('div',{style:{display:'flex',alignItems:'center',gap:4,minWidth:0,maxInlineSize:'min(32vi, 19rem)',
            padding:'4px 6px',borderRadius:'var(--dsw-radius-md)',background:'var(--dsw-alias-interactive-bg-hover)',
            color:'var(--dsw-alias-label-secondary)',fontSize:12,lineHeight:1.35}},
          h('span',{role:'status',style:{minWidth:0,overflowWrap:'anywhere'}},t(feedback.label)),
          h('button',{type:'button','aria-label':t('close'),style:{flexShrink:0},onClick:() =>
            setFeedback(previous => previous.seq !== feedback.seq ? previous : {...previous,blocked:true,label:null})},'×'))
        }
        function BlankCommandNotice({sessionId,useSession,useChat,useConversation,useAccess}) {
          const openBlank = useSession(s => s.openState === 'open' && s.blank && !s.promptAttempted && !s.running)
          const active = useConversation(s => s.activeTargets.size > 0)
          const allowed = useAccess('commands/execute')
          return sessionId && openBlank && !active && allowed ? h(BlankFeedback,{key: sessionId,useChat}) : null
        }
        const feedbackSlot = 'conversation.hero.options'
        ctx.slots.inject(feedbackSlot, () => ctx.slots.register({name:feedbackSlot,id:'astra-local-check-feedback'}, BlankCommandNotice))
        function Dock({sessionId, useDocumentPortal, useAccess}) {
          React.useSyncExternalStore(subscribeLocale, localeSnapshot)
          const Portal = useDocumentPortal()
          const allowed = useAccess('commands/execute')
          const show = React.useSyncExternalStore(subscribe, visible)
          // A new key creates fresh hooks and discards late replies from a previous session.
          return show && sessionId && allowed ? h(Panel, {key: sessionId, ctx, sessionId, Portal, t, statusRemote}) : null
        }
        ctx.slots.inject(slot, () => ctx.slots.register({name: slot, id: 'astra-native-media', order: 5, label: () => t('title')}, Dock))
      },
    }
  },
})
