import { createRequire } from 'node:module'
import { join } from 'node:path'
import { preview } from './src/host/preview.js'

// Resolve the same Cordis schema and loop identity as the installed adapter.
const installation = process.env.DSH_INSTALL_DIR || (process.resourcesPath && join(process.resourcesPath, 'app.asar', 'dsh'))
if (!installation) throw Error('Astra 音视频预览需要 DSH Desktop 安装目录。')
const host = createRequire(join(installation, 'package.json'))
const z = host('@deepseek-ai/schemastery')
export const name = 'astra-native-media'
export const inject = ['llm', 'agents', 'tools', 'attachments', 'workingDirectory', 'commands']
export const Config = z.object({
  enabled: z.boolean().default(true),
  mode: z.union([z.const('auto'), z.const('manual')]).default('auto'),
  remind: z.boolean().default(true),
  // Optional tighter provider limits. The Host never raises the protocol caps.
  audioMaxSeconds: z.number().default(1200),
  audioMaxInlineBytes: z.number().default(50 * 1024 * 1024),
  python: z.string().default('')
})

export function apply(ctx, config) {
  if (process.platform !== 'win32' || process.arch !== 'x64' || host('@deepseek-ai/dsh/package.json').version !== '0.3.0-rc.4') {
    throw Error('Astra 音视频预览仅支持 Windows x64、DSH 0.3.0-rc.4。')
  }
  preview(ctx, host('@deepseek-ai/dsh-llm').isAgentLoopRequest, config)
}
