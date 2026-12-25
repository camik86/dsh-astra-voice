import { Microphone, encode } from './audio.js'
import { VoiceDraft } from './draft.js'

export const maxSeconds = 20 * 60
const maxSamples = 16000 * maxSeconds

// Focus changes are not recording boundaries. Only an actual page hide ends capture.
export function watchPage(page, lifecycle, stop) {
  const visibility = () => { if (page.hidden) stop() }
  page.addEventListener('visibilitychange', visibility)
  lifecycle.addEventListener('pagehide', stop)
  return () => {
    page.removeEventListener('visibilitychange', visibility)
    lifecycle.removeEventListener('pagehide', stop)
  }
}

const faultNames = { NotAllowedError: 'denied', SecurityError: 'denied', NotFoundError: 'noMic', NotReadableError: 'device', AbortError: 'device', TimeoutError: 'timeout' }
export function errorKey(error) {
  return faultNames[error.name] || (['owner', 'model', 'busy', 'engine', 'timeout', 'expired', 'decode', 'audio', 'unavailable'].includes(error.message) ? error.message : 'connection')
}

export async function request(rpc, op, data, signal) {
  const limit = AbortSignal.timeout(op === 'polish' ? 35000 : op === 'start' ? 21000 : 8500)
  const result = await rpc.call('/astra-voice', op, data, signal ? AbortSignal.any([signal, limit]) : limit)
  if (!result.ok) throw new Error(result.error.code)
  return result.value
}

// Detect a granted device early, but never wait for the model to start capture.
export class Dictation {
  constructor({ actions, rpc, publish, capture = Microphone }) {
    this.voice = new VoiceDraft(actions)
    this.id = crypto.randomUUID()
    this.abort = new AbortController()
    this.rpc = rpc
    this.publish = publish
    this.mic = new capture((pcm, rms) => this.accept(pcm, rms), code => this.end(code))
    this.state = { phase: 'preparing', seconds: 0, level: 0, heard: false, low: false }
    this.signalSamples = 0
    this.catchingUp = true
    this.blocks = []
    this.samples = 0
    this.total = 0
    this.seq = 0
  }

  show(changes) {
    if (!this.done) this.publish(this.state = { ...this.state, ...changes })
  }

  async begin() {
    this.show({})
    this.wait = setTimeout(() => this.end('micTimeout'), 45000)
    let startup, loaded = false
    const startDecoder = () => {
      if (this.done || this.sentStart) return
      this.sentStart = true
      startup = this.call('start', {}).then(() => { loaded = true }, e => this.end(errorKey(e)))
    }
    try {
      await this.mic.open(startDecoder)
      if (this.done) return
      clearTimeout(this.wait)
      this.opened = performance.now()
      this.deadline = setTimeout(() => this.finish('limit'), maxSeconds * 1000)
      startDecoder()
      if (!loaded) this.show({ phase: 'warming' })
      this.watch = setInterval(() => {
        if (!this.done && !this.stopping && performance.now() - (this.lastData ?? this.opened) > 5000) this.end('device')
      }, 1500)
      await startup
      if (this.done) return
      this.ready = true
      this.catchingUp = this.samples > 16000
      if (!this.stopping) this.show({ phase: 'listening' })
      this.pump()
    } catch (e) { this.end(errorKey(e)) }
  }

  call(op, payload) {
    return request(this.rpc, op, { id: this.id, ...payload }, this.abort.signal)
  }

  accept(pcm, rms) {
    if (this.done || this.drained) return
    this.lastData = performance.now()
    if (this.lastData - this.opened >= maxSeconds * 1000) { this.finish('limit'); return }
    if (pcm.length > maxSamples - this.total) pcm = pcm.subarray(0, maxSamples - this.total)
    if (!pcm.length) return
    this.blocks.push(pcm)
    this.samples += pcm.length
    this.total += pcm.length
    // Keep the cold-start bound until the decoder has actually caught up.
    if (this.samples > 16000 * (this.catchingUp ? 21 : 6)) { this.end('lag'); return }
    // A short pause after speech is not a broken device. Latch presence of a
    // meaningful signal for this session rather than testing a single frame.
    if (rms >= .002) this.signalSamples += pcm.length
    const low = this.total >= 80000 && this.signalSamples < 1600 && !this.state.heard
    if (!this.lastMeter || this.lastData - this.lastMeter >= 75 || this.state.low !== low) {
      this.lastMeter = this.lastData
      this.show({ level: Math.min(1, Math.sqrt(rms * 8)), seconds: Math.floor(this.total / 16000), low })
    }
    this.pump()
    if (this.total >= maxSamples) this.finish('limit')
  }

  async pump() {
    if (this.done || !this.ready || this.pumping) return
    this.pumping = true
    try {
      while (!this.done && (this.samples >= 2560 || this.drained)) {
        // Batch at most 480 ms while catching up. One outstanding call preserves order.
        const frame = new Int16Array(Math.min(this.samples, 7680))
        let pos = 0
        while (pos < frame.length) {
          const block = this.blocks[0]
          const n = Math.min(block.length, frame.length - pos)
          frame.set(block.subarray(0, n), pos)
          if (n === block.length) this.blocks.shift()
          else this.blocks[0] = block.subarray(n)
          pos += n
        }
        this.samples -= pos
        if (this.samples < 16000) this.catchingUp = false
        const last = this.drained && !this.samples
        const response = await this.call(last ? 'finish' : 'frame', { seq: this.seq++, pcm: encode(frame) })
        if (this.done) break
        if (last) this.finished = true
        if (!this.voice.update(response)) { this.end('edited'); break }
        const heard = Boolean(this.voice.text)
        const between = heard && !response.partial
        if (heard !== this.state.heard || between !== this.state.between) this.show({ heard, between })
        if (last) { this.end(this.reason ?? (heard ? undefined : 'empty')); break }
      }
    } catch (e) { this.end(errorKey(e)) }
    finally { this.pumping = false }
  }

  async finish(reason) {
    if (this.done || this.stopping) return
    if (this.state.phase === 'preparing') { this.cancel(); return }
    this.stopping = true
    clearTimeout(this.deadline)
    this.reason = reason
    this.show({ phase: 'finishing', level: 0, ...(reason === 'limit' ? { seconds: maxSeconds } : {}) })
    try {
      if (reason === 'limit') this.mic.close()
      else await this.mic.drain()
      this.drained = true
      this.pump()
    } catch { this.end('audio') }
  }

  cancel() {
    if (this.done || this.stopping) return
    let restored = false
    try { restored = this.voice.write('') } finally { this.end(restored ? 'cancelled' : 'edited') }
  }

  end(notice) {
    if (this.done) return
    this.done = true
    clearTimeout(this.wait)
    clearTimeout(this.deadline)
    clearInterval(this.watch)
    this.mic.close()
    this.blocks = []
    this.abort.abort()
    if (this.sentStart && !this.finished) request(this.rpc, 'cancel', { id: this.id }).catch(() => {})
    this.publish({ phase: 'idle', notice, heard: Boolean(this.voice.text) })
  }
}
