import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { modelDir } from '../lib/model.js'
import { apply } from '../index.js'
import { encode, resampler } from '../src/audio.js'
import { Dictation, request } from '../src/session.js'
import { VoiceDraft } from '../src/draft.js'

// The vendor's WAV convenience reader returns external buffers that Electron
// rejects. Read only these uncompressed test fixtures, as ordinary JS arrays.
// The actual speech recognizer still runs unchanged in its own worker.
function releaseSample(index) {
  const file = readFileSync(join(modelDir, 'test_wavs', `${index}.wav`))
  assert.equal(file.toString('ascii', 0, 4), 'RIFF')
  assert.equal(file.toString('ascii', 8, 12), 'WAVE')
  let sampleRate
  for (let p = 12; p + 8 <= file.length;) {
    const name = file.toString('ascii', p, p + 4)
    const length = file.readUInt32LE(p + 4), start = p + 8
    assert.ok(start + length <= file.length)
    if (name === 'fmt ') {
      assert.ok(length >= 16)
      assert.equal(file.readUInt16LE(start), 1)
      assert.equal(file.readUInt16LE(start + 2), 1)
      assert.equal(file.readUInt16LE(start + 14), 16)
      sampleRate = file.readUInt32LE(start + 4)
    } else if (name === 'data') {
      assert.equal(sampleRate, 16000)
      assert.equal(length % 2, 0)
      const samples = new Float32Array(length / 2)
      for (let i = 0; i < samples.length; i++) samples[i] = file.readInt16LE(start + 2 * i) / 32768
      return { samples, sampleRate }
    }
    p = start + length + (length & 1)
  }
  assert.fail('missing PCM samples')
}

function service(t) {
  let handler, dispose
  const context = { effect(fn) { dispose = fn() }, connection: { rpc: { handle(path, fn) {
    assert.equal(path, '/astra-voice'); handler = fn
  } } } }
  apply(context)
  t.after(() => dispose())
  return { call(channel, op, data, signal) {
    assert.equal(channel, '/astra-voice')
    return handler(op, data, signal, { id: 'local', principal: { kind: 'owner' } })
  } }
}

// Exercise the real RPC handler, isolated child process, audio conversion and
// incremental text merger, without opening a mic or touching any running chat.
test('four release samples, continuous pauses, segment commits and tail flush', { timeout: 150000 }, async t => {
  const rpc = service(t)
  const id = crypto.randomUUID()
  const send = (op, data = {}) => request(rpc, op, { id, ...data })
  const start = performance.now()
  await send('start')
  const ready = performance.now()
  t.diagnostic(`cold start: ${Math.round(ready - start)} ms`)
  assert.equal((await send('status')).busy, true)
  for (const [seq, pcm, code] of [[1, 'AAAA', 'order'], [0, 'xyz', 'invalid'], [0, 'AA==', 'invalid'], [0, '', 'invalid']]) {
    await assert.rejects(send('frame', { seq, pcm }), new RegExp(code))
  }
  let seq = 0, rev = 0, text = '', segments = 0, length = 0
  const voice = new VoiceDraft({
    captureInsertion() { return { start: text.length, end: text.length, draftRev: rev } },
    insertText(value, span) {
      assert.equal(span.draftRev, rev)
      text = text.slice(0, span.start) + value + text.slice(span.end)
      rev++
      return true
    },
  })
  async function push(data, last = false) {
    const result = await send(last ? 'finish' : 'frame', { seq: seq++, pcm: encode(data) })
    segments += result.committed.length
    assert.ok(voice.update(result)); assert.equal(text, voice.text)
    length += data.length
  }
  for (let i = 0; i < 4; i++) {
    const { samples, sampleRate } = releaseSample(i)
    const convert = resampler(sampleRate)
    const before = rev, prev = text
    let first
    for (let k = 0; k < samples.length; k += 2560) {
      const block = convert(samples.subarray(k, k + 2560))
      await push(block)
      if (!first && rev > before) first = (k + block.length) / sampleRate
    }
    assert.ok(first > 0 && first < samples.length / sampleRate)
    assert.ok(rev - before >= 4)
    t.diagnostic(`sample ${i}: ${first.toFixed(2)} s to first text, ${rev - before} visible revisions before end`)
    if (i !== 3) {
      for (let j = 0; j < 26; j++) await push(new Int16Array(2560))
      assert.equal(voice.text, voice.committed, 'pause should finalize without closing the stream')
      assert.ok(text.startsWith(prev) && text.length > prev.length)
    }
  }
  await push(new Int16Array(), true)
  const spent = (performance.now() - ready) / 1000
  t.diagnostic(`${(length / 16000).toFixed(2)} s of input including pauses decoded in ${spent.toFixed(2)} s; ${segments} segments; ${rev} revisions`)
  t.diagnostic(text)
  assert.ok(segments >= 4)
  assert.match(text, /昨天.*Monday.*星期三/i)
  assert.match(text, /always/i)
  assert.match(text, /frequently/i)
  assert.match(text, /第一句/)
  assert.equal((text.match(/昨天/g) || []).length, 1)
  assert.equal((await send('status')).busy, false)
  await assert.rejects(send('frame', { seq, pcm: 'AAAA' }), /expired/)
  await send('start')
  for (let i = 0; i < 6; i++) assert.deepEqual(await send('frame', { seq: i, pcm: encode(new Int16Array(2560)) }), { committed: [], partial: '' })
  assert.deepEqual(await send('finish', { seq: 6, pcm: '' }), { committed: [], partial: '' })
})

test('dictation from 40 ms capture blocks to a guarded draft, with a cold start, pause and immediate stop', { timeout: 100000 }, async t => {
  // This fixture pauses input until each batch is acknowledged; it is not a
  // real-time device. Freeze only its device heartbeat, not RPC deadlines.
  t.mock.timers.enable({ apis: ['setInterval'] })
  const rpc = service(t)
  const done = Promise.withResolvers(), phases = new Set()
  let closed = false, onBlock, tail, rev = 0, text = '保留\uFFFC：完'
  const actions = {
    captureInsertion: () => ({ start: text.length - 1, end: text.length - 1, draftRev: rev }),
    insertText(value, span) {
      assert.equal(span.draftRev, rev)
      text = text.slice(0, span.start) + value + text.slice(span.end)
      assert.ok(text.startsWith('保留\uFFFC：') && text.endsWith('完'))
      rev++
      return true
    },
  }
  class SampleCapture {
    constructor(deliver) { onBlock = deliver }
    open(ready) { ready() }
    drain() { onBlock(tail, .01); this.close() }
    close() { closed = true }
  }
  const state = new Dictation({ actions, rpc, capture: SampleCapture, publish(status) {
    phases.add(status.phase)
    if (status.phase === 'idle') done.resolve(status)
  } })
  t.after(() => state.end())
  // Acknowledge each batch before feeding more than a few seconds of pre-recorded
  // input. No wall-clock sleeps, polling or mutation of the dictation queue.
  const acknowledgements = []
  const raw = rpc.call
  rpc.call = async (...args) => {
    const result = await raw(...args)
    if (args[1] === 'frame') {
      setImmediate(() => { for (const notify of acknowledgements.splice(0)) notify() })
    }
    return result
  }
  const catchUp = async () => {
    while (!state.done && (state.pumping || state.samples >= 2560)) {
      await Promise.race([new Promise(resolve => acknowledgements.push(resolve)), done.promise])
    }
    assert.equal(state.done, undefined, `early termination: ${state.state.phase}`)
  }
  const block = samples => {
    for (let k = 0; k < samples.length; k += 640) onBlock(samples.subarray(k, k + 640), .03)
  }
  function recording(i) {
    const { samples, sampleRate } = releaseSample(i)
    return resampler(sampleRate)(samples)
  }
  const first = recording(0), next = recording(2)
  const start = state.begin()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(state.state.phase, 'warming')
  block(first.subarray(0, 32000))
  await start; await catchUp()
  assert.ok(rev > 0, 'the beginning should already be visible before stopping')
  for (let k = 32000; k < first.length; k += 16000) {
    block(first.subarray(k, k + 16000)); await catchUp()
  }
  for (let n = 0; n < 100; n++) onBlock(new Int16Array(640), 0)
  await catchUp()
  assert.ok(state.state.between && !closed, 'the microphone stays open between sentences')
  assert.match(text, /昨天.*Monday.*星期三/i)
  const before = rev
  for (let k = 0; k < next.length - 8000; k += 16000) {
    block(next.subarray(k, Math.min(k + 16000, next.length - 8000))); await catchUp()
  }
  assert.ok(!state.state.between && rev > before)
  block(next.subarray(-8000, -311))
  tail = next.subarray(-311)
  await state.finish()
  assert.ok(closed, 'release capture before waiting for final recognition')
  const final = await done.promise
  assert.ok(final.heard && !final.notice)
  assert.equal(state.total, first.length + 64000 + next.length)
  assert.deepEqual([...phases], ['preparing', 'warming', 'listening', 'finishing', 'idle'])
  assert.match(text, /^保留\uFFFC：昨天.*Monday.*星期三.*frequently.*频繁的完$/i)
  assert.equal((text.match(/昨天/g) ?? []).length, 1)
  assert.equal((await request(rpc, 'status', {})).busy, false)
  t.diagnostic(`${rev} guarded live draft updates; all ${state.total} input samples reached the session`)
})
