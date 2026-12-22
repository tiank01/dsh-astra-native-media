# Astra 原生音视频 · DeepSeek Harness

让 GPT-6.3 Astra 在当前对话中看视频、听录音。附上一个 MP4，就能问「画面切换时，旁白说了什么？」

**[下载 Windows x64 版](https://github.com/tiank01/dsh-astra-native-media/releases/latest)** · [使用手册](astra-native-media/README.md) · [0.3.0-alpha.3 更新说明](RELEASE.md) · [后续计划](ROADMAP.md) · [反馈问题](https://github.com/tiank01/dsh-astra-native-media/issues)

适用于 **DeepSeek Harness Desktop `0.3.0-rc.4`** 的本地标准模式主会话。**主分支源码为 `0.3.0-beta.1`，未发布安装包；公开下载仍是 `0.3.0-alpha.3`**，不是稳定版。由 AI 制作，非 DeepSeek 或 DeepSeek Harness 官方插件。

beta.1 修复空白会话的本地自检反馈，以及已选视频被误提示为未选中的问题。混合媒体、明确禁止外发、仅要求计算文件校验值等场景不启动原生读取。会话压缩后需重新授权。[本次验证范围](ROADMAP.md#主分支验证范围)

## 哪些内容会发给服务商？

| 文件 | 如何使用 | 发送内容 |
| --- | --- | --- |
| MP4 视频 | 默认直接提问，仅本轮有效 | 按需发送画面和片内声音，不通过 Files API 上传整片 |
| WAV / MP3 录音 | 直接附一份提问，核对弹窗后确认 | **整份原件，包含文件内的元数据**，即使只问几秒钟 |

> [!IMPORTANT]
> 从 0.2.2 升级后，默认看视频不再单独确认线路。若希望每轮都由你放行，请先发送 `/astra manual`。发送和回放可能计费，撤销无法收回已发内容。

## 安装

1. 在发布页的 **Assets** 下载 Windows x64 安装 ZIP 和对应的 `.zip.sha256`，不要选 **Source code**。按[校验与升级说明](RELEASE.md#安装与回退)核对后解压。升级时先撤销授权并移除旧版注册。
2. 打开「插件 → 添加插件」，选择解压后的 `astra-native-media` 文件夹，里面应有 `package.json` 和 `cordis.patch.yml`。安装后不要移动它。
3. 安装后直接提问。**输入框下方的按钮默认隐藏**，可在插件详情打开。默认无需另装 Python、PyAV 或 FFmpeg。可发送 `/astra check` 检查本地解码，不调用模型。

## 第一次提问

**看视频**：在同一条消息里附一个 MP4，问「请看这个视频，开头出现了什么？旁白说了什么？」也可以直接引用工作区文件：

```text
请看 @"素材/演示 一.mp4"，比较开头和结尾的画面与声音。
```

不需要特定关键词。一次只附一个视频，下轮要再看请重新引用。打开面板或发送 `/astra status`，核对本轮提交帧数与音频区间。只有元数据不代表看过或听过。普通模式下遇到明确拒绝或本地解码失败，可能改用普通工具，增加耗时和费用；可写「只测原生」或在插件详情开启专测。

**只看几段**时可说「请比较 0–1 秒与 59–60 秒的画面和声音」。这是取样请求，不是对其余时段的访问限制。「不要读取中间部分」等禁读措辞可能使插件不介入，也不能约束 DSH 的普通工具。若有不能分享的片段，请先在本地裁掉。

**听录音**：附一份 WAV 或 MP3，也可用 `@` 引用，问「请把录音转成文字」。核对文件与服务商，选择「仅本次发送」才会发送整份原件。追问不会自动重发，重新核实原话需再次确认。[手动授权与预选录音](astra-native-media/README.md#手动视频与独立录音)

## 线路与格式

普通聊天和本地自检都不能证明线路支持音视频。请向服务商分别确认 HTTPS Responses 流式接口（HTTP SSE）是否支持：

- **客户端 `video_read`**：常规 H.264 MP4，可带 AAC 音轨。Windows 系统解码上限为 256 MiB。
- **`input_audio`**：PCM WAV 或 MPEG Layer III MP3。录音最长 20 分钟，编码后最多 50 MiB、解码后最多 64 MiB，服务商可能有更低限制。M4A 等其他录音格式尚未开放。

[独立线路检测器](https://github.com/tiank01/astra-av-probe)不是必装组件，联网测试可能计费。反馈时请隐去密钥、线路地址、文件名和确认码，不要上传真实媒体、完整日志或会话截图。

## 开发与许可

[插件源码](astra-native-media/)无需编译。用 Node.js 24 运行 `node --test tests/panel.test.mjs`，检查面板命令、视频意图识别和录音确认。[构建与校验](RELEASE.md#构建与校验)及现有打包脚本针对 alpha.3，请在对应发行标签使用，不适用于主分支的 beta.1。

[MIT 许可证](LICENSE) · [第三方通告](astra-native-media/NOTICE.txt)
