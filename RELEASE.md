# Astra 原生音视频 0.3.2 · Windows x64

升级到 DeepSeek Harness Desktop **`0.4.0-rc.1`** 后，旧插件可能显示「不兼容」。安装此版本即可恢复加载，无需版本豁免。仍支持 `0.3.0-rc.4` 和 `0.3.0-rc.5`。适用于 Windows x64、标准模式下的本地 GPT-6.3 Astra 主会话和兼容的 HTTPS Responses 流式线路。非官方插件，由 AI 制作。[使用手册](https://github.com/tiank01/dsh-astra-native-media/blob/v0.3.2/astra-native-media/README.md)

## 本版变化

- 插件清单、宿主入口和内置 Python 解码环境同步接受 `0.4.0-rc.1`。保留宿主与解码环境的版本配对检查，不自动放行其他 0.4 版本。
- 不改变媒体授权、发送或解码策略。MP4 按需发送画面和片内声音；WAV / MP3 经逐次确认后发送整份原件（包括元数据）。发送与回放可能计费，撤销无法收回已发内容。

## 安装与回退

1. 下载 **Assets** 下的 `astra-native-media-0.3.2-win-x64.zip` 和同名 `.zip.sha256`，不要选 Source code。运行 `Get-FileHash .\astra-native-media-0.3.2-win-x64.zip -Algorithm SHA256`，核对 SHA-256：`325ef58eb1ea81e2c2a9c2a9f0ebb93956d7d6b50db831a933799e7f33f9b2a8`。不符请停止。
2. 解压到新的长期目录。升级时先结束任务，若旧版可用，发送 `/astra unconfirm`。移除旧版注册，保留旧目录。
3. 在「插件 → 添加插件」选择解压出的 `astra-native-media` 文件夹。升级后从托盘退出 DSH 再打开，核对偏好。可用 `/astra check` 做离线自检。
4. 如要恢复普通聊天，停用或移除插件后新建会话。只有仍在使用 DSH `0.3.0-rc.4` 或 `0.3.0-rc.5` 时才可退回 [0.3.1](https://github.com/tiank01/dsh-astra-native-media/releases/tag/v0.3.1)，旧包不支持 `0.4.0-rc.1`。

## 验证范围

在 Windows x64 的 DSH `0.4.0-rc.1` 隔离宿主加载发行 ZIP，`/astra check` 使用内置 Python 和系统解码，MP4、WAV、MP3 均通过，联网尝试为 0。配置重载、状态订阅、运行时测试 7/7 和公开面板测试 34/34 通过。两个旧版只做了版本匹配测试，没有重装旧宿主。

未复测付费线路、全新电脑安装或全部界面组合。本地自检只验证内置样本和解码环境，不代表服务商支持 `video_read` 或 `input_audio`。

## 构建与校验

从 [v0.3.2](https://github.com/tiank01/dsh-astra-native-media/tree/v0.3.2) 干净检出，保留 LF 换行。使用 Node.js 24 运行 `node --test tests/panel.test.mjs`，再用 Python 3.12 运行 `python -IB scripts/package.py`。打包器核对 24 个插件文件、许可、版本与上面的 SHA-256，不覆盖已有同名产物。
