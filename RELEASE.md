# Astra 原生音视频 0.3.1 · Windows x64

如果升级 DeepSeek Harness Desktop 后 Astra 显示「不兼容」，请使用这个修复版。支持 **`0.3.0-rc.5` 和 `0.3.0-rc.4`**，不需要版本豁免。适用于 Windows x64、标准模式下的本地 GPT-6.3 Astra 主会话和兼容的 HTTPS Responses 流式线路。非官方插件，由 AI 制作。[使用手册](https://github.com/tiank01/dsh-astra-native-media/blob/v0.3.1/astra-native-media/README.md)

## 本版变化

- 同步修复插件管理器、宿主入口和内置 Python 解码环境的版本检查。`/astra check` 显示实际宿主版本。
- 不改变媒体授权、发送或解码策略。MP4 按需发送画面和片内声音；WAV / MP3 经逐次确认后发送整份原件（包括元数据）。发送与回放可能计费，撤销无法收回已发内容。

## 安装与回退

1. 下载 **Assets** 下的 `astra-native-media-0.3.1-win-x64.zip` 和同名 `.zip.sha256`，不要选 Source code。运行 `Get-FileHash .\astra-native-media-0.3.1-win-x64.zip -Algorithm SHA256`，核对 SHA-256：`b2807ed9918e6ccd439180a613b5515833f9690ea74356a939a6c8417f573d1a`。不符请停止。
2. 解压到新的长期目录。升级时先结束任务，若旧版可用，发送 `/astra unconfirm`。移除旧版注册，保留旧目录。
3. 在「插件 → 添加插件」选择解压出的 `astra-native-media` 文件夹。升级后从托盘退出 DSH 再打开，核对偏好。可用 `/astra check` 做离线自检。
4. 如要恢复普通聊天，停用或移除插件后新建会话。仅在 DSH `0.3.0-rc.4` 上可退回 [0.3.0](https://github.com/tiank01/dsh-astra-native-media/releases/tag/v0.3.0)，该旧包不支持 rc.5。

## 验证范围

在 Windows x64 的 DSH `0.3.0-rc.5` 隔离宿主加载发行 ZIP，`/astra check` 使用内置 Python 和系统解码，MP4、WAV、MP3 均通过，联网尝试为 0。运行时测试 6/6、公开面板测试 34/34 通过。rc.4 做了版本匹配测试，没有重装旧宿主。

未复测付费线路、全新电脑安装或全部界面组合。本地自检只验证内置样本和解码环境，不代表服务商支持 `video_read` 或 `input_audio`。

## 构建与校验

从 [v0.3.1](https://github.com/tiank01/dsh-astra-native-media/tree/v0.3.1) 干净检出，保留 LF 换行。使用 Node.js 24 运行 `node --test tests/panel.test.mjs`，再用 Python 3.12 运行 `python -IB scripts/package.py`。打包器核对 24 个插件文件、许可、版本与上面的 SHA-256，不覆盖已有同名产物。
