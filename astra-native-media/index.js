import { createRequire } from 'node:module'
import { join } from 'node:path'
import { preview } from './src/host/preview.js'
import { dshVersions } from './src/media/index.js'

// Resolve the same Cordis schema and loop identity as the installed adapter.
const installation = process.env.DSH_INSTALL_DIR || (process.resourcesPath && join(process.resourcesPath, 'app.asar', 'dsh'))
if (!installation) throw Error('Astra 原生音视频需要 DSH Desktop 安装目录。')
const host = createRequire(join(installation, 'package.json'))
const z = host('@deepseek-ai/schemastery')
export const name = 'astra-native-media'
export const inject = ['llm', 'agents', 'tools', 'attachments', 'workingDirectory', 'commands', 'typert']
const statusKey = 'astraMediaStatus'
const sessionCodec = {mode:'strict', typeSymbol:'AstraMediaSessionId', create:() => ({parse(value) {
  if (typeof value !== 'string' || !value || value.length > 256) throw TypeError('Invalid session ID')
  return value
}})}
const statusInvocation = {
  id:'@local/dsh-astra-native-media#status', service:statusKey, namespace:statusKey, method:'watch', mode:'stream',
  invocation:{kind:'direct'}, parameters:[{name:'sessionId', wire:'sessionId', source:'json', codec:sessionCodec}],
  cancellation:{parameter:'signal'}, result:{mode:'src-json'},
}
export const Config = z.object({
  enabled: z.boolean().default(true),
  showDock: z.boolean().default(false).volatile(),
  nativeOnlyVideo: z.boolean().default(false).volatile(),
  mode: z.union([z.const('auto'), z.const('manual')]).default('auto'),
  remind: z.boolean().default(true),
  // Optional tighter provider limits. The Host never raises the protocol caps.
  audioMaxSeconds: z.number().default(1200),
  audioMaxInlineBytes: z.number().default(50 * 1024 * 1024),
  python: z.string().default('')
})

export function apply(ctx, config) {
  const version = host('@deepseek-ai/dsh/package.json').version
  if (process.platform !== 'win32' || process.arch !== 'x64' || !dshVersions.includes(version)) {
    throw Error(`Astra 原生音视频仅支持 Windows x64、DSH ${dshVersions.join(' 或 ')}。`)
  }
  const {TypertRemoteService} = host('@deepseek-ai/dsh-typert-protocol')
  preview(ctx, host('@deepseek-ai/dsh-llm').isAgentLoopRequest, config, undefined, subscribe => {
    class MediaStatus extends TypertRemoteService {
      constructor() { super(ctx, statusKey) }
      watch(sessionId, signal) {
        if (this.ctx.invocation?.peer.principal.kind !== 'owner' || typeof sessionId !== 'string' || !sessionId || sessionId.length > 256) {
          throw Error('Astra status unavailable')
        }
        return subscribe(sessionId, signal)
      }
    }
    new MediaStatus()
    ctx.typert.register({package:'@local/dsh-astra-native-media', face:'host', schemas:[],
      model:{services:[], events:[], objects:[]}, invocations:[statusInvocation]})
  }, version)
}
