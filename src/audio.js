// Web Audio does the hardware-rate conversion when the 16 kHz context is
// supported. A running fractional accumulator handles 44.1/48 kHz fallbacks.
export function resampler(rate) {
  if (!Number.isFinite(rate) || rate < 16000 || rate > 384000) throw new Error('audio')
  let sum = 0, weight = 0
  return samples => {
    const result = new Int16Array(Math.ceil(samples.length * 16000 / rate) + 1)
    let n = 0
    for (let i = 0; i < samples.length; i++) {
      const used = Math.min(rate - weight, 16000)
      sum += samples[i] * used
      weight += used
      if (weight === rate) {
        result[n++] = Math.max(-32768, Math.min(32767, Math.round(sum * 32768 / rate)))
        weight = 16000 - used
        sum = samples[i] * weight
      }
    }
    return result.subarray(0, n)
  }
}

export function encode(pcm) {
  // The supported Windows hosts and Chromium both use little-endian PCM.
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength)
  let ascii = ''
  for (let i = 0; i < bytes.length; i += 4096) ascii += String.fromCharCode(...bytes.subarray(i, i + 4096))
  return btoa(ascii)
}

// The output is intentionally silent. A final port handshake drains the last
// incomplete block before Finish rather than throwing the end of the word away.
const captureModule = `
class AstraPCM extends AudioWorkletProcessor {
  constructor() {
    super(); this.active = true; this.allocate();
    this.port.onmessage = () => {
      this.active = false;
      if (this.at) this.port.postMessage(this.buffer.slice(0, this.at));
      this.port.postMessage(null);
    };
  }
  allocate() { this.buffer = new Float32Array(Math.ceil(sampleRate * 0.04)); this.at = 0; }
  process(inputs) {
    if (!this.active) return false;
    const a = inputs[0]?.[0];
    if (a) for (let i = 0; i < a.length; i++) {
      this.buffer[this.at++] = a[i];
      if (this.at === this.buffer.length) {
        this.port.postMessage(this.buffer, [this.buffer.buffer]); this.allocate();
      }
    }
    return true;
  }
}
registerProcessor('astra-pcm', AstraPCM);`

export class Microphone {
  constructor(onData, onFault) {
    this.onData = onData
    this.onFault = onFault
  }

  async open(onAuthorized) {
    if (!navigator.mediaDevices?.getUserMedia || !globalThis.AudioContext) throw new Error('unavailable')
    try { this.context = new AudioContext({ sampleRate: 16000, latencyHint: 'interactive' }) }
    catch { this.context = new AudioContext() }
    const ctx = this.context
    const convert = resampler(ctx.sampleRate)
    const deliver = a => {
      if (this.closed || !a.length) return
      const data = convert(a)
      let energy = 0
      for (let i = 0; i < data.length; i++) energy += data[i] ** 2
      this.onData(data, Math.sqrt(energy / Math.max(1, data.length)) / 32768)
    }
    // Resume in the user gesture, not after the first model load or permission dialog.
    const running = ctx.resume().then(() => true, () => false)
    const initialize = this.makeNode(ctx, deliver).then(() => true, () => false)
    const opening = navigator.mediaDevices.getUserMedia({ audio: {
      channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true,
    }, video: false })
    // Only after a user gesture, overlap cached permissions/device setup with
    // model startup. A permission query never asks for a second prompt.
    Promise.resolve().then(() => navigator.permissions?.query({ name: 'microphone' })).then(permission => {
      if (!this.closed && permission?.state === 'granted') onAuthorized()
    }).catch(() => {})
    const stream = await opening
    if (this.closed) { for (const track of stream.getTracks()) track.stop(); return }
    this.stream = stream
    onAuthorized()
    for (const track of stream.getAudioTracks()) track.onended = () => this.onFault('device')
    if (!await initialize || !await running) throw new Error('audio')
    if (this.closed) return
    if (document.hidden) { this.onFault('hidden'); return }
    this.source = ctx.createMediaStreamSource(stream)
    this.source.connect(this.node)
    this.node.connect(ctx.destination)
  }

  async makeNode(ctx, deliver) {
    if (ctx.audioWorklet && globalThis.AudioWorkletNode) {
      const url = URL.createObjectURL(new Blob([captureModule], { type: 'text/javascript' }))
      try {
        await ctx.audioWorklet.addModule(url)
        if (this.closed) return
        this.node = new AudioWorkletNode(ctx, 'astra-pcm', { channelCount: 1, channelCountMode: 'explicit' })
        this.node.port.onmessage = ({ data }) => data === null ? this.drained?.() : deliver(data)
        this.node.onprocessorerror = () => this.onFault('audio')
        return
      } catch { /* Some Desktop policies disallow blob modules. */ }
      finally { URL.revokeObjectURL(url) }
    }
    if (this.closed) return
    this.node = ctx.createScriptProcessor(1024, 1, 1)
    this.node.onaudioprocess = event => deliver(event.inputBuffer.getChannelData(0))
  }

  async drain() {
    if (this.node?.port && !this.closed) {
      await new Promise(resolve => {
        const timer = setTimeout(resolve, 220)
        this.drained = () => { clearTimeout(timer); resolve() }
        this.node.port.postMessage('end')
      })
    }
    this.close()
  }

  close() {
    if (this.closed) return
    this.closed = true
    this.drained?.()
    for (const track of this.stream?.getTracks() ?? []) { track.onended = null; track.stop() }
    this.source?.disconnect()
    if (this.node?.port) { this.node.port.close(); this.node.onprocessorerror = null }
    else if (this.node) this.node.onaudioprocess = null
    this.node?.disconnect()
    this.context?.close().catch(() => {})
  }
}
