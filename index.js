import Schema from '@deepseek-ai/schemastery'
import { Engine } from './lib/engine.js'
import { Polisher } from './lib/polish.js'

export const inject = ['connection', 'webServer']

export const Config = Schema.object({
  polish: Schema.object({
    enabled: Schema.boolean().default(false).description('Enable optional AI proofread/edit through an already-configured DSH model route. Disabled by default.'),
    provider: Schema.string().default('').description('Provider id of the DSH LLM route used for AI proofread/edit.'),
    model: Schema.string().default('').description('Model id served by that provider.'),
    reasoningEffort: Schema.string().default('').description('Optional provider-specific reasoning effort. Leave empty for the provider default.'),
  }).default({ enabled: false, provider: '', model: '', reasoningEffort: '' }),
}).description('Astra Voice settings')

export function apply(ctx, config = {}) {
  const engine = new Engine()
  const polisher = new Polisher(ctx, config?.polish)
  ctx.effect(() => () => polisher.dispose(), 'astra-voice: cancel polish')
  ctx.effect(() => () => engine.dispose(), 'astra-voice: release recognizer')
  // Connection supplies the authenticated DSH Peer. Never expose this to guests.
  ctx.connection.rpc.handle('/astra-voice', async (op, payload, signal, peer) => {
    try {
      if (peer?.principal?.kind !== 'owner') throw new Error('owner')
      if (op === 'polish' || op === 'cancelPolish') {
        return { ok: true, value: await polisher.run(op, payload, signal, peer) }
      }
      signal.throwIfAborted()
      const value = await engine.run(op, payload, peer.id)
      if (op === 'status') {
        value.polishAvailable = polisher.available
        value.polishModel = polisher.label
      }
      return { ok: true, value }
    } catch (error) {
      const allowed = ['owner', 'model', 'busy', 'engine', 'timeout', 'expired', 'invalid', 'order', 'decode']
      if (op === 'polish' || op === 'cancelPolish') allowed.push('unavailable', 'tooLong', 'cancelled', 'polish', 'invalidResult')
      const code = allowed.includes(error?.message) ? error.message : 'engine'
      return { ok: false, error: { code, message: `Astra Voice: ${code}`, details: {} } }
    }
  })
}
