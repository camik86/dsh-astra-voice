import { fork } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { modelPresent } from './model.js'

function launch() {
  const env = { ELECTRON_RUN_AS_NODE: '1' }
  for (const name of ['SystemRoot', 'WINDIR', 'PATH', 'TEMP', 'TMP', 'HOME', 'LANG']) {
    if (process.env[name]) env[name] = process.env[name]
  }
  return fork(fileURLToPath(new URL('./worker.js', import.meta.url)), [], {
    env, execArgv: [], windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    cwd: fileURLToPath(new URL('..', import.meta.url)),
  })
}

// Only one microphone stream at a time. Each frame is acknowledged before the next
// can enter the worker, and cancellation can interrupt a cold model load.
export class Engine {
  #child
  #owner
  #pending
  #timer
  #serial = 0
  #closed = false

  get status() {
    return { model: modelPresent(), warm: !!this.#child && this.#pending?.op !== 'start', busy: !!this.#owner }
  }

  #expire(ms) {
    clearTimeout(this.#timer)
    this.#timer = setTimeout(() => this.#stop('timeout'), ms)
    this.#timer.unref()
  }

  #stop(reason) {
    clearTimeout(this.#timer)
    const child = this.#child
    this.#child = undefined
    this.#owner = undefined
    this.#pending?.reject(new Error(reason))
    this.#pending = undefined
    if (child && !child.killed) child.kill()
  }

  dispose() { this.#closed = true; this.#stop('closed') }

  #request(op, pcm) {
    if (!this.#child) {
      const child = launch()
      this.#child = child
      const failed = () => { if (this.#child === child) this.#stop('engine') }
      child.on('error', failed)
      child.on('exit', failed)
      child.on('disconnect', failed)
      child.on('message', msg => {
        const pending = this.#pending
        if (this.#child !== child || !pending || msg.serial !== pending.serial) return
        if (msg.error) { this.#stop(msg.error); return }
        this.#pending = undefined
        if (opEndsStream(pending.op)) this.#owner = undefined
        // Forget orphan streams promptly. Keep only the loaded model warm between uses.
        this.#expire(this.#owner ? 20000 : 120000)
        pending.resolve(msg.value)
      })
    }
    const serial = ++this.#serial
    this.#expire(op === 'start' ? 18000 : 7000)
    return new Promise((resolve, reject) => {
      this.#pending = { serial, op, resolve, reject }
      this.#child.send({ serial, op, pcm }, error => {
        if (error && this.#pending?.serial === serial) this.#stop('engine')
      })
    })
  }

  async run(op, data, peer) {
    if (this.#closed) throw new Error('closed')
    if (op === 'status') return this.status
    const { id, seq, pcm } = data ?? {}
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) throw new Error('invalid')
    if (op === 'start') {
      if (this.#owner || this.#pending) throw new Error('busy')
      if (!modelPresent()) throw new Error('model')
      const owner = { id, peer, seq: 0 }
      this.#owner = owner
      try { return await this.#request(op) } catch (error) {
        if (this.#owner === owner) this.#stop('engine')
        throw error
      }
    }
    if (this.#owner?.id !== id || this.#owner.peer !== peer) throw new Error('expired')
    if (op === 'cancel') {
      if (this.#pending) { this.#stop('cancelled'); return {} }
      return this.#request(op)
    }
    if (this.#pending || seq !== this.#owner.seq) throw new Error('order')
    if (op !== 'frame' && op !== 'finish') throw new Error('invalid')
    if (typeof pcm !== 'string' || pcm.length > 32768 || pcm.length % 4 ||
        !/^[A-Za-z0-9+/]*={0,2}$/.test(pcm) || Buffer.byteLength(pcm, 'base64') % 2 || (!pcm && op !== 'finish')) {
      throw new Error('invalid')
    }
    this.#owner.seq++
    return this.#request(op, pcm)
  }
}

function opEndsStream(op) { return op === 'cancel' || op === 'finish' }
