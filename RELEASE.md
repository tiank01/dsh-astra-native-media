# Astra 原生音视频 0.3.0 · Windows x64

适用于 **DeepSeek Harness Desktop `0.3.0-rc.4`**、Windows x64、标准模式下的本地 GPT-6.3 Astra 主会话。需要适配的 HTTPS Responses 流式线路。非官方插件，由 AI 制作。[使用手册](https://github.com/tiank01/dsh-astra-native-media/blob/v0.3.0/astra-native-media/README.md) · [验证与维护范围](https://github.com/tiank01/dsh-astra-native-media/blob/v0.3.0/ROADMAP.md)

## 从 alpha.3 升级

- **一个 MP4，直接提问。** 附文件或用 `@` 引用，不用预先自检或检测线路。修正了本轮已选视频被误标为未选中的问题。模型可自行决定是否读取。默认只对本轮有效；要逐轮手动放行，先发 `/astra manual`。
- **未读到时看 `/astra status`。** 区分未调用、仅查元数据、读取失败和切回普通流程。面板分开列出已派发数据与有完整响应的声画；已切回普通流程不代表执行了工具。若结果不明，先核对状态，不要重复发送。空白会话首条 `/astra check` 现在也会显示本地结果，不代表服务商支持媒体。
- **减少不必要的普通工具尝试。** 明确拒绝或本地解码失败时，普通模式仍可有限回退。写「只测原生」可禁止这类回退，不会强制读取。收紧局部禁读识别，不把取样范围当作访问控制。若有不允许分享的部分，先在本地裁掉，不能依靠自然语言约束其他工具。
- **一份 WAV 或 MP3，核对后确认一次。** 发送整份原件，包含元数据。已确认线路不等于已批准这份录音。普通追问不重发；会话压缩后旧授权、预选和读取记录失效。

发送和视频回放可能计费，撤销不能收回已发内容。记录不含声画或逐字稿，不能用来核实没有写下的细节。

## 安装与回退

1. 下载 **Assets** 下的 `astra-native-media-0.3.0-win-x64.zip` 和同名 `.zip.sha256`，不要选 Source code。运行 `Get-FileHash .\astra-native-media-0.3.0-win-x64.zip -Algorithm SHA256`，校验值应为 `319434b6dc1c237a24213ad03d724909b5eaef1e7cdd472cb85ccda0178f3439`。不符请停止。
2. 解压到新的长期目录。升级先结束任务，发 `/astra unconfirm`，移除旧版注册，保留旧目录。
3. 在「插件 → 添加插件」选解压出的 `astra-native-media` 文件夹，不要移动它。升级后从托盘退出 DSH 再打开，核对偏好。输入框按钮默认隐藏，可在插件详情开启。
4. 恢复普通对话：撤销授权，停用或移除本包，新建会话发普通文字。回退时移除新版注册，重新选择保留的旧目录或安装 [alpha.3](https://github.com/tiank01/dsh-astra-native-media/releases/tag/v0.3.0-alpha.3)。

## 验证范围

- **桌面实测**：测试者确认旧版默认入口隐藏、升级并完整重启后偏好保留且旧授权未恢复、空白会话首条本地自检可见且通过，停用或卸载后普通对话正常。
- **离线**：开发套件 390/390，另有隔离宿主、双解码后端及 10 场零外发预演；公开测试 34/34。覆盖禁传、录音确认与取消、异常不重发、跨会话和线路隔离等。
- **单线路自动附件实测**：4 秒随机合成 MP4，3 次 HTTP 200，3 个完整原生响应，实际提交 4 帧、音轨 0–4 秒。画面与语音盲测各 2/2，耗时 18.58 秒。媒体阶段输入 2,437、输出 77 Token，不是纯媒体净增量。
- **边界**：只支持单个 MP4、WAV 或 MP3，不混用。Windows 系统解码支持常规 H.264 MP4，可带 AAC，上限 256 MiB；4K 解码可能占用大量内存。聊天成功不代表支持 `video_read` 或 `input_audio`。本版未复测其他服务商、独立录音付费链路、真实专业录像、全新电脑安装、实际回退或全部主题与窗口组合。

## 构建与校验

从 [v0.3.0](https://github.com/tiank01/dsh-astra-native-media/tree/v0.3.0) 干净检出，保留 LF 换行。使用 Node.js 24 运行 `node --test tests/panel.test.mjs`，再用 Python 3.12 运行 `python -IB scripts/package.py`。打包器核对 24 个插件文件、许可、版本与上面的 SHA-256，不覆盖已有同名产物。
