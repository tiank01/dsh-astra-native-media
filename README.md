# Astra 原生音视频 · DeepSeek Harness

让当前 Astra 主会话按需看 MP4、听片内声音，或在你逐次确认后听一份 WAV / MP3。无需另开问答程序，不通过 Files API 上传整段视频。

**[下载 Windows x64 版](https://github.com/tiank01/dsh-astra-native-media/releases) · [完整使用手册](astra-native-media/README.md) · [0.2.2 验收记录](RELEASE.md) · [反馈问题](https://github.com/tiank01/dsh-astra-native-media/issues)**

适用环境：Windows x64 · DeepSeek Harness Desktop `0.3.0-rc.4` · 标准模式 · 本地主会话。AI 制作的非官方插件，与 DeepSeek 和 DeepSeek Harness 官方无隶属关系。

**先看隐私与费用。** 插件按需向你确认的服务商发送已授权 MP4 的画面和片内声音；独立 WAV / MP3 每次明确确认后会发送**整份原件（含文件内元数据）**。发送和回放可能计费，撤销不能收回已发数据。DSH 本地会话记录可包含命令结果（线路、文件名和用量统计）；请勿公开完整日志、会话截图、密钥或真实媒体，只分享脱敏信息。

## 安装或升级

1. 在 Releases 的 **Assets** 下载 `astra-native-media-0.2.2-win-x64.zip` 和同名 `.sha256`，不是 GitHub 自动生成的 Source code。用 PowerShell 运行 `Get-FileHash .\astra-native-media-0.2.2-win-x64.zip -Algorithm SHA256` 并核对摘要。解压到独立、长期保留的目录。
2. **升级旧版**：先用 `/astra unconfirm` 撤销线路和文件授权。保留旧目录，在插件管理器中移除旧包注册；仅停用不能解决同名包冲突。初装跳过这步。
3. 进入 DSH「插件 → 添加插件」，选择包含 `package.json` 和 `cordis.patch.yml` 的 [`astra-native-media/`](astra-native-media/) 子目录，安装后不要移动。输入区下方会出现「Astra 原生音视频」。
4. 点击「本地自检」或单独发送 `/astra check`。默认复用 Desktop 随附 Python 和 Windows Media Foundation，无需预装 Python、PyAV 或 FFmpeg。自检不调用模型，也不证明服务商支持音视频。

## 在聊天框使用

先在当前 Astra 会话正常对话一次。打开「Astra 原生音视频 → 刷新状态」，核对供应商、模型和地址，再确认线路。关闭面板，在聊天框**只附一个文件、只发 `/astra grant`**，不要把问题和命令写在一起。

| 输入 | 下一步 | 线路需要支持 |
| --- | --- | --- |
| MP4 | 另发问题，例如「比较开头和结尾的画面与声音」。手动模式先 `/astra watch`。 | `video_read`（客户端） |
| WAV / MP3 | 刷新面板，核对附件副本、大小与发送目标，填写问题。复制确认消息，在同一聊天框单独粘贴发送，不再附文件。 | `input_audio`（整份原件） |

不用附件也可以在面板输入工作区相对路径。`/astra stop` 暂停视频或取消待发录音；`/astra revoke` 撤销文件授权。确认码只用于本次预选，换会话、文件或线路后请勿复用。

已验证的媒体范围为常规 H.264 MP4（可含 AAC）、PCM WAV 和 MPEG Layer III MP3；系统解码路径上的 MP4 限 256 MiB。不支持所有编码、Windows 版本或线路。两种媒体均要求 Responses HTTP SSE，MP4 需要 `video_read`，独立录音需要 `input_audio`；请分别向服务商核实。[API 线路检测器](https://github.com/tiank01/astra-av-probe)可选，与本插件独立，联网测试可能计费。

## 开发与许可

[`astra-native-media/`](astra-native-media/) 是可审查、无需编译的插件源码。使用 Node.js 24 执行 `node --test tests/panel.test.mjs` 检查面板命令与确认边界；使用 Python 3.12 执行 `python scripts/package.py` 在 `dist/` 重建 24 项安装包。测试与发布工具不进入安装包。

[MIT 许可证](LICENSE) · [第三方通告](astra-native-media/NOTICE.txt)。`private: true` 仅防止误发 npm。
