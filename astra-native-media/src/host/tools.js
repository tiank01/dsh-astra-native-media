import { step, schema, ack } from '../protocol/index.js'

const receiptTool = {
  name: step, description: 'Select an authorized video interval. This does not grant access.',
  parameters: schema,
  output: { schema: { type: 'string' }, render: (_, text) => [{ type: 'text', text }] },
  presentCall: ({ receipt }) => ({ card: 'generic', kind: 'fetch', title:
    receipt === 'open' ? 'Astra · 进入视频模式' : receipt === 'resume' ? 'Astra · 恢复普通工具' : 'Astra · 请求本机声画' }),
  async execute({ receipt }, { signal }) {
    signal.throwIfAborted()
    return ack(receipt)
  }
}

// DSH captures the tool registry before committing this turn's user event.
// Keep lookup stable; the transport hides the schema and the guard denies use.
export function registerTools(ctx, eligible, authorized, telemetry) {
  ctx.tools.include({
    getAll: agent => eligible(agent) ? [receiptTool] : [],
    get: (key, agent) => key === step && eligible(agent) ? receiptTool : undefined
  })
  ctx.tools.guard(({ name, agent }) => {
    if (name === step && !authorized(agent)) return 'Astra：未授权或授权已失效。'
  })
  if (telemetry) ctx.on('tools/execute', async (request, next) => {
    if (request.name === step && !authorized(request.agent)) return next()
    const diagnostics = telemetry(request.agent, request)
    if (!diagnostics) return next()
    if (typeof diagnostics !== 'function') diagnostics.phase('execute')
    try { return await next() }
    finally { if (typeof diagnostics === 'function') diagnostics(); else diagnostics.endPhase('execute') }
  }, {global:true})
}
