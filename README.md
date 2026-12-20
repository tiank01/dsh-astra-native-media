# Astra 原生音视频 · Windows 预览

**AI 制作的非官方插件**，不由 DeepSeek 或 DeepSeek Harness 官方提供、维护或背书。`v0.2.2-dev.4` 是基于 `dev.3` 的 MIT 开源预发布，插件功能不变。离线验证适用于 Windows x64、DSH Desktop `0.3.0-rc.4` 的标准模式根会话；本版未复跑真实 API 线路，也未在干净电脑上通过 GUI 实测安装和卸载。

**先看隐私与费用。** 插件按需向你确认的服务商发送已授权 MP4 的画面和片内声音；独立 WAV / MP3 每次明确确认后会发送**整份原件（含文件内元数据）**。发送和回放可能计费，撤销不能收回已发数据。DSH 本地会话记录可包含命令结果（线路、文件名和用量统计）；请勿公开完整日志、会话截图、密钥或真实媒体，只分享脱敏信息。

## 开始使用

1. 在 Releases 下载对应的 Windows x64 ZIP 和 SHA-256 校验文件，核对后将 ZIP 解压到打算长期保留的位置。
2. 在 DSH「插件 → 添加插件」中选择解压出的 [`astra-native-media/`](astra-native-media/) 文件夹（包含 `package.json` 和 `cordis.patch.yml`），不要选择 ZIP 或整个仓库。保留旧版本以备回退，但不要同时启用同类插件。
3. 在本地主会话单独发送 `/astra check`。自检使用内置样本，不读取个人媒体、不调用模型。零配置情况下复用 DSH 随附的 Python 和 Windows Media Foundation，不需提前安装 Python、PyAV 或 FFmpeg。

已验证的媒体范围为常规 H.264 MP4（可含 AAC）、PCM WAV 和 MPEG Layer III MP3；系统解码路径上的 MP4 限 256 MiB。不支持所有编码、Windows 版本或线路。两种媒体均要求 Responses HTTP SSE，MP4 需要 `video_read`，独立录音需要 `input_audio`；请分别向服务商核实。[API 线路检测器](https://github.com/tiank01/astra-av-probe)可选，与本插件独立，联网测试可能计费。

仓库包含插件的 24 项发布文件及本页和根许可证。项目采用 [MIT 许可证](LICENSE)，保留[第三方通告](astra-native-media/NOTICE.txt)。包清单保留 `private: true` 以防误发 npm，不影响源码的 MIT 许可。详见[插件使用手册](astra-native-media/README.md)。
