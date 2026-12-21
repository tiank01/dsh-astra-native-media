# 0.2.5 更新说明 · Windows x64

适用于 DeepSeek Harness Desktop `0.3.0-rc.4`，本地标准模式主会话。[下载此版本](https://github.com/tiank01/dsh-astra-native-media/releases/tag/v0.2.5) · [使用手册](astra-native-media/README.md)

## 从 0.2.2 升级

**视频默认自动读取。** 在 GPT-6.3 Astra 中附一个 MP4 或用 `@` 引用并提问，即可尝试原生读取，无需单独确认线路，仅本轮有效。若想每轮自行放行，请先发送 `/astra manual`。

- 修复 Desktop 追加环境、技能和时间提示后丢失视频引用的问题。部分接口拒绝或本地解码失败时可恢复普通工具，取消后不重试。
- 修复 Windows 因音轨略长而拒绝整个 MP4 的问题。经校验的连续音轨可比画面长至多 100 毫秒，纯音频尾段不再重复最后一帧。

视频按需发送画面和片内声音；独立 WAV / MP3 仍须逐次确认，发送的是**整份原件（含元数据）**。发送和回放可能计费，撤销无法收回已发内容。

## 安装与回退

1. 下载发布页 **Assets** 中的 ZIP 和 `.zip.sha256`，在下载目录运行：

   ```powershell
   Get-FileHash .\astra-native-media-0.2.5-win-x64.zip -Algorithm SHA256
   ```

   **发布包 SHA-256**：`cebfc77c3c37a860f6585aea6ac9ee4c59a804badb24a0e21d3c49c992a90b96`。与校验文件不一致时不要安装。
2. 解压到新目录。升级时先发 `/astra unconfirm` 并移除旧包注册，保留旧目录以便回退。
3. 在「插件 → 添加插件」选择 `astra-native-media` 文件夹。用 `/astra check` 检查本地解码。回退时撤销并移除新版注册，重新选择旧目录。

## 验证范围

- **本机**：从 0.2.4 升级并启用，输入区入口已注册。离线读取了音轨稍长样片的元数据、开头 1 秒的两帧画面和声音。
- **离线**：开发套件 186 项、公开测试 15 项通过。隔离 DSH 配合模拟服务验证了附件和路径引用、先查元数据再读声画、恢复普通工具和撤销。
- **尚未验证**：全新电脑安装和本版付费线路端到端测试。旧版盲测不能替代本版验证。见[后续计划](ROADMAP.md)。

## 构建与校验

在干净的仓库副本中使用 Python 3.12 运行 `python -IB scripts/package.py`，输出目录 `dist/` 中不能已有同名文件。要复现上方发布包，请检出 [v0.2.5 标签](https://github.com/tiank01/dsh-astra-native-media/tree/v0.2.5)。

文档修订版只改了包内手册，其余 23 个文件与标签一致。**本地重建摘要，不用于校验下载包**：`9fc2d78a46c8de66c6d0b5cd6a8fa8010d689d5059b1d06d1437be165b08b3d3`。
