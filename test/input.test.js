import test from 'node:test'
import assert from 'node:assert/strict'
import { VoiceDraft } from '../src/draft.js'
import { resampler, encode } from '../src/audio.js'
import { Dictation, maxSeconds, watchPage } from '../src/session.js'
import { acceptsEscape } from '../src/keys.js'
import { Engine } from '../lib/engine.js'
import { apply } from '../index.js'

// A deliberately tiny revision-guarded text port; no browser, user data or editor DOM.
function draft(text = '前\uFFFC后', start = 2, end = 2) {
  let rev = 3
  return {
    get text() { return text },
    captureInsertion: () => ({ start, end, draftRev: rev }),
    insertText(value, span) {
      if (span.draftRev !== rev) return false
      assert.ok(span.start <= span.end && span.end <= text.length)
      text = text.slice(0, span.start) + value + text.slice(span.end)
      start = end = span.start + value.length
      rev++
      return true
    },
  }
}

test('partial revisions update in place; a segment boundary does not duplicate its provisional text', () => {
  const actions = draft()
  const voice = new VoiceDraft(actions)
  for (const partial of ['请发', '请帮', '请帮我', '请帮我']) {
    assert.ok(voice.update({ partial, committed: [] }))
    assert.equal(actions.text, `前\uFFFC${partial}后`)
  }
  voice.update({ committed: ['请帮我'], partial: '' })
  voice.update({ committed: [], partial: '检查代码' })
  voice.update({ committed: ['检查代码。'], partial: '再测试' })
  assert.equal(actions.text, '前\uFFFC请帮我，检查代码。再测试后')
  assert.ok(voice.write(''))
  assert.equal(actions.text, '前\uFFFC后')
})

test('selection, existing quote, emoji and text around the caret survive cancellation', () => {
  const actions = draft('ab\uFFFC☑后', 0, 3)
  const voice = new VoiceDraft(actions)
  voice.write('😀测试'); voice.write('😁测试')
  assert.equal(actions.text, 'ab\uFFFC😁测试☑后')
  voice.write('')
  assert.equal(actions.text, 'ab\uFFFC☑后')
})

test('manual edits, stale completions and cancel never overwrite one another', () => {
  const actions = draft()
  const voice = new VoiceDraft(actions)
  voice.write('临时')
  actions.insertText('用户输入', actions.captureInsertion())
  assert.equal(voice.write('最终'), false)
  assert.equal(voice.write(''), false)
  assert.equal(actions.text, '前\uFFFC临时用户输入后')
})

test('resampling is independent of block boundaries at 16, 44.1 and 48 kHz', () => {
  for (const rate of [16000, 44100, 48000]) {
    const samples = new Float32Array(rate).fill(0.25)
    samples.fill(-1, 0, 20); samples.fill(1, 200, 500)
    const convert = resampler(rate)
    const out = []
    for (let i = 0; i < samples.length; i += 127) out.push(...convert(samples.subarray(i, i + 127)))
    assert.equal(out.length, 16000)
    assert.deepEqual(out, Array.from(resampler(rate)(samples)))
    assert.equal(out[0], -32768); assert.equal(out.at(-1), 8192)
    assert.equal(Math.max(...out), 32767)
    assert.equal(Buffer.from(encode(new Int16Array(out)), 'base64').length, 32000)
  }
})

function session(handle, open) {
  let released = false
  const actions = draft()
  const states = []
  const calls = []
  class Capture {
    open(onAuthorized) { return open?.(onAuthorized) }
    drain() { this.close() }
    close() { released = true }
  }
  const run = new Dictation({ actions, capture: Capture, publish: state => states.push(state), rpc: {
    async call(channel, op, payload, signal) {
      assert.equal(channel, '/astra-voice')
      calls.push({ op, payload, signal })
      const value = await handle?.(op, payload)
      return { ok: true, value: value ?? { committed: [], partial: '' } }
    },
  } })
  return { run, actions, states, calls, get released() { return released } }
}

const tick = () => new Promise(resolve => setImmediate(resolve))

test('focus loss keeps capture alive; hidden pages and page exit stop it', () => {
  const page = new EventTarget(), lifecycle = new EventTarget()
  let stops = 0
  const off = watchPage(page, lifecycle, () => stops++)
  lifecycle.dispatchEvent(new Event('blur'))
  page.dispatchEvent(new Event('visibilitychange'))
  assert.equal(stops, 0)
  page.hidden = true
  page.dispatchEvent(new Event('visibilitychange'))
  assert.equal(stops, 1)
  lifecycle.dispatchEvent(new Event('pagehide'))
  off(); lifecycle.dispatchEvent(new Event('pagehide'))
  assert.equal(stops, 2)
})

test('20 minutes includes pauses and closes capture before flushing the last result', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const s = session(op => op === 'finish' ? { committed: ['最后一句'], partial: '' } : undefined)
  await s.run.begin()
  try {
    assert.equal(maxSeconds, 1200)
    t.mock.timers.tick(1199999); assert.equal(s.released, false)
    t.mock.timers.tick(1); assert.equal(s.released, true)
    await tick()
    assert.equal(s.states.at(-1).notice, 'limit')
    assert.equal(s.actions.text, '前\uFFFC最后一句后')
    assert.deepEqual(s.calls.map(x => x.op), ['start','finish'])
  } finally { s.run.end() }
})

test('the final PCM block is clipped exactly at 20 minutes even if the timer is late', async () => {
  const s = session()
  await s.run.begin()
  try {
    s.run.total = 1200 * 16000 - 17
    s.run.accept(new Int16Array(640), .1)
    s.run.accept(new Int16Array(640), .1)
    await tick()
    assert.ok(s.released)
    assert.equal(s.run.total, 1200 * 16000)
    assert.equal(Buffer.from(s.calls.at(-1).payload.pcm, 'base64').length, 34)
    assert.equal(s.states.at(-1).notice, 'limit')
  } finally { s.run.end() }
})

test('already-granted microphone can prepare the decoder during device initialization, exactly once', async () => {
  const device = Promise.withResolvers()
  const s = session(null, authorized => { authorized(); authorized(); return device.promise })
  const begin = s.run.begin()
  try {
    await tick()
    assert.deepEqual(s.calls.map(c => c.op), ['start'])
    assert.equal(s.states.at(-1).phase, 'preparing')
    device.resolve(); await begin
    assert.equal(s.run.state.phase, 'listening')
    assert.ok(!s.states.some(v => v.phase === 'warming'))
    assert.equal(s.calls.length, 1)
  } finally { s.run.cancel() }
  assert.ok(s.released)
  assert.deepEqual(s.calls.map(c => c.op), ['start', 'cancel'])
})

test('cancel and a device error while starting both release the local decoder', async () => {
  const device = Promise.withResolvers()
  const s = session(null, authorized => { authorized(); return device.promise })
  const begin = s.run.begin()
  s.run.cancel(); device.resolve(); await begin
  assert.equal(s.states.at(-1).notice, 'cancelled')
  assert.deepEqual(s.calls.map(c => c.op), ['start', 'cancel'])
  const broken = session(null, authorized => { authorized(); throw new DOMException('busy', 'NotReadableError') })
  await broken.run.begin()
  assert.ok(broken.released)
  assert.deepEqual(broken.calls.map(c => c.op), ['start', 'cancel'])
  assert.equal(broken.states.at(-1).notice, 'device')
})

test('leaving a session keeps the latest visible text but never applies late recognition', async () => {
  const late = Promise.withResolvers()
  const s = session((op, data) => op === 'frame' && data.seq === 0 ? { committed: [], partial: '保留内容' } : op === 'frame' ? late.promise : undefined)
  await s.run.begin(); s.run.accept(new Int16Array(2560), .04); await tick()
  s.run.accept(new Int16Array(2560), .05); s.run.end('hidden')
  late.resolve({ committed: ['过期回复'], partial: '' }); await tick()
  assert.equal(s.actions.text, '前\uFFFC保留内容后')
  assert.equal(s.states.at(-1).notice, 'hidden'); assert.ok(s.released)
  assert.equal(s.calls.at(-1).op, 'cancel')
})

test('Escape gives dialogs, other regions, composition and already-handled keys priority', () => {
  const event = { key: 'Escape' }
  assert.equal(acceptsEscape(event, { inside: true }), true)
  for (const flags of [{ inside: false }, { modal: true }, { finishing: true }]) {
    assert.equal(acceptsEscape(event, { inside: true, ...flags }), false)
  }
  for (const key of ['repeat', 'isComposing', 'defaultPrevented', 'shiftKey', 'ctrlKey', 'altKey', 'metaKey']) {
    assert.equal(acceptsEscape({ ...event, [key]: true }, { inside: true }), false)
  }
})

test('slow cold start can catch up; sustained silence is distinct from a pause after speech', async () => {
  const start = Promise.withResolvers(), firstFrame = Promise.withResolvers()
  const s = session((op, data) => op === 'start' ? start.promise : data.seq === 0 ? firstFrame.promise : undefined)
  const opening = s.run.begin(); await tick()
  try {
    for (let i = 0; i < 200; i++) s.run.accept(new Int16Array(640), 0)
    assert.equal(s.run.state.low, true)
    start.resolve({}); await opening
    for (let i = 0; i < 6; i++) s.run.accept(new Int16Array(640), .05)
    s.run.accept(new Int16Array(640), 0)
    assert.equal(s.run.state.low, false)
    assert.ok(!s.run.done)
    firstFrame.resolve({ partial: '', committed: [] }); await tick()
    assert.ok(!s.run.catchingUp && s.run.samples < 2560)
    assert.equal(s.run.state.phase, 'listening')
  } finally { s.run.end() }
})

test('double Finish and even a delayed cancel cannot retract an accepted dictation', async () => {
  const gate = Promise.withResolvers()
  const s = session(op => op === 'finish' ? gate.promise : { committed: [], partial: '保存' })
  await s.run.begin(); s.run.accept(new Int16Array(2560), .04); await tick()
  await s.run.finish(); await s.run.finish(); s.run.cancel()
  assert.equal(s.actions.text, '前\uFFFC保存后')
  gate.resolve({ committed: ['保留尾字'], partial: '' }); await tick()
  assert.equal(s.actions.text, '前\uFFFC保留尾字后')
  assert.deepEqual(s.calls.map(c => c.op), ['start', 'frame', 'finish'])
})

test('stopping during cold start keeps both the first chunk and the short tail', async () => {
  const gate = Promise.withResolvers()
  const s = session(op => op === 'start' ? gate.promise : op === 'finish' ? { committed: ['首尾'], partial: '' } : undefined)
  const beginning = s.run.begin()
  await tick()
  s.run.accept(new Int16Array(9600).fill(-1), .1)
  s.run.accept(new Int16Array([1234]), .1)
  await s.run.finish()
  assert.equal(s.released, true)
  gate.resolve({}); await beginning; await tick()
  assert.deepEqual(s.calls.map(c => c.op), ['start', 'frame', 'finish'])
  const joined = Buffer.concat(s.calls.slice(1).map(c => Buffer.from(c.payload.pcm, 'base64')))
  assert.equal(joined.length, 9601 * 2)
  assert.equal(joined.readInt16LE(0), -1)
  assert.equal(joined.readInt16LE(joined.length - 2), 1234)
  assert.equal(s.actions.text, '前\uFFFC首尾后')
  assert.equal(s.states.at(-1).phase, 'idle')
})

test('cancelling pending permission or an outstanding frame releases resources and ignores late results', async () => {
  const grant = Promise.withResolvers()
  const first = session(null, () => grant.promise)
  const opening = first.run.begin()
  first.run.cancel(); grant.resolve(); await opening
  assert.equal(first.released, true); assert.equal(first.calls.length, 0)
  const late = Promise.withResolvers()
  const s = session((op, data) => op === 'frame' && data.seq === 0 ? { committed: [], partial: '撤回我' } : op === 'frame' ? late.promise : undefined)
  await s.run.begin(); s.run.accept(new Int16Array(2560), .1); await tick()
  assert.equal(s.actions.text, '前\uFFFC撤回我后')
  s.run.accept(new Int16Array(2560), .1); s.run.cancel()
  late.resolve({ committed: [], partial: '迟到结果' }); await tick()
  assert.equal(s.actions.text, '前\uFFFC后'); assert.equal(s.released, true)
  assert.equal(s.calls.at(-1).op, 'cancel')
  assert.equal(s.calls[2].signal.aborted, true)
})

test('denied microphone and concurrent edits leave the user in control', async () => {
  const denied = session(null, () => { throw new DOMException('denied', 'NotAllowedError') })
  await denied.run.begin()
  assert.equal(denied.states.at(-1).notice, 'denied'); assert.equal(denied.calls.length, 0); assert.ok(denied.released)
  const s = session(op => op === 'frame' ? { committed: [], partial: '识别' } : undefined)
  await s.run.begin(); s.actions.insertText('手打', s.actions.captureInsertion())
  s.run.accept(new Int16Array(2560), .1); await tick()
  assert.equal(s.actions.text, '前\uFFFC手打后'); assert.equal(s.states.at(-1).notice, 'edited'); assert.ok(s.released)
})

test('teardown and ownership checks isolate streams, including cancelled startup', async () => {
  const e = new Engine()
  const id = crypto.randomUUID()
  try {
    const start = e.run('start', { id }, 'owner1')
    await assert.rejects(e.run('start', { id }, 'owner2'), /busy/)
    await assert.rejects(e.run('cancel', { id }, 'owner2'), /expired/)
    await assert.rejects(e.run('cancel', { id: crypto.randomUUID() }, 'owner1'), /expired/)
    await e.run('cancel', { id }, 'owner1')
    await assert.rejects(start, /cancelled/)
    assert.equal(e.status.busy, false)
  } finally { e.dispose() }
  await assert.rejects(e.run('start', { id }, 'owner1'), /closed/)
})

test('host rejects non-owners before reading or starting a model', async () => {
  let handle, dispose
  apply({ effect(fn) { dispose = fn() }, connection: { rpc: { handle(name, handler) { handle = handler } } } })
  const result = await handle('status', {}, new AbortController().signal, { principal: { kind: 'guest' } })
  assert.equal(result.ok, false); assert.equal(result.error.code, 'owner')
  dispose()
})
