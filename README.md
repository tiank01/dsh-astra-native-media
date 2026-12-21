# Astra 原生音视频 · DeepSeek Harness

让 GPT-6.3 Astra 在当前对话中看视频、听录音。附上一个 MP4，就能问「画面切换时，旁白说了什么？」

**[下载 Windows x64 版](https://github.com/tiank01/dsh-astra-native-media/releases/latest)** · [使用手册](astra-native-media/README.md) · [0.2.5 更新说明](RELEASE.md) · [后续计划](ROADMAP.md) · [反馈问题](https://github.com/tiank01/dsh-astra-native-media/issues)

适用于 **DeepSeek Harness Desktop `0.3.0-rc.4`** 的本地标准模式主会话。由 AI 制作，非 DeepSeek 或 DeepSeek Harness 官方插件。

## 哪些内容会发给服务商？

| 文件 | 如何使用 | 发送内容 |
| --- | --- | --- |
| MP4 视频 | 默认直接提问，仅本轮有效 | 按需发送画面和片内声音，不通过 Files API 上传整片 |
| WAV / MP3 录音 | 先预选，再逐次确认 | **整份原件，包含文件内的元数据**，即使只问几秒钟 |

> [!IMPORTANT]
> 从 0.2.2 升级后，默认看视频不再单独确认线路。若希望每轮都由你放行，请先发送 `/astra manual`。发送和回放可能计费，撤销无法收回已发内容。

## 安装

1. 在发布页的 **Assets** 下载 Windows x64 安装 ZIP 和对应的 `.zip.sha256`，不要选 **Source code**。按[校验与升级说明](RELEASE.md#安装与回退)核对后解压。升级时先撤销授权并移除旧版注册。
2. 打开「插件 → 添加插件」，选择解压后的 `astra-native-media` 文件夹，里面应有 `package.json` 和 `cordis.patch.yml`。安装后不要移动它。
3. 输入区下方出现「Astra 原生音视频」即可使用。默认无需另装 Python、PyAV 或 FFmpeg。可发送 `/astra check` 检查本地解码，不调用模型。

## 第一次提问

**看视频**：在同一条消息里附一个 MP4，问「请看这个视频，开头出现了什么？旁白说了什么？」也可以直接引用工作区文件：

```text
请看 @"素材/演示 一.mp4"，比较开头和结尾的画面与声音。
```

下轮要再看，请重新引用。点「刷新状态」查看提交帧数和音频区间。只有元数据记录，不能说明模型看到了画面或听到了声音。原生读取失败后，模型可能改用普通工具，增加耗时和费用。

**听录音**：先正常对话一次，刷新面板并确认线路。附一个 WAV 或 MP3，只发 `/astra grant`。再刷新面板，核对文件和发送目标，填写问题并复制确认消息。回到原对话单独发送这条消息，不再附文件。[分步操作](astra-native-media/README.md#手动视频与独立录音)

## 线路与格式

普通聊天和本地自检都不能证明线路支持音视频。请向服务商分别确认 HTTPS Responses 流式接口（HTTP SSE）是否支持：

- **客户端 `video_read`**：常规 H.264 MP4，可带 AAC 音轨。Windows 系统解码上限为 256 MiB。
- **`input_audio`**：PCM WAV 或 MPEG Layer III MP3。录音最长 20 分钟，编码后最多 50 MiB，服务商可能有更低限制。

[独立线路检测器](https://github.com/tiank01/astra-av-probe)不是必装组件，联网测试可能计费。反馈时请隐去密钥、线路地址、文件名和确认码，不要上传真实媒体、完整日志或会话截图。

## 开发与许可

[插件源码](astra-native-media/)无需编译。用 Node.js 24 运行 `node --test tests/panel.test.mjs`，检查面板命令、视频意图识别和录音确认。重建 ZIP 见[构建与校验](RELEASE.md#构建与校验)。

[MIT 许可证](LICENSE) · [第三方通告](astra-native-media/NOTICE.txt)
