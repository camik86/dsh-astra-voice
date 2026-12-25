import test from 'node:test'
import assert from 'node:assert/strict'
import { VoiceDraft } from '../src/draft.js'
import { makeRefinement } from '../src/refine.js'

const left = '前😀\uFFFC', right = '\uFFFC后'
function setup(original = '我😀想说') {
  let text = left + right, rev = 1, end = left.length
  const actions = {
    get text() { return text },
    captureInsertion: () => ({ start: 0, end, draftRev: rev }),
    insertText(value, span) {
      if (span.draftRev !== rev) return false
      text = text.slice(0, span.start) + value + text.slice(span.end)
      end = span.start + value.length
      rev++
      return true
    },
    submit() { text = ''; end = 0; rev++ },
  }
  const voice = new VoiceDraft(actions)
  assert.ok(voice.update({ committed: [original], partial: '' }))
  return { actions, voice, handle: makeRefinement(voice) }
}

test('only the dictated span changes; undo restores the exact original after successive refinements', () => {
  const { actions, handle } = setup()
  assert.equal(handle.original, '我😀想说')
  assert.equal(handle.undo(), false)
  assert.ok(handle.apply('我😁想说：\r\n你好！'))
  assert.equal(actions.text, left + '我😁想说：\n你好！' + right)
  assert.ok(handle.apply('你好！'))
  assert.ok(handle.valid())
  assert.ok(handle.undo())
  assert.equal(actions.text, left + '我😀想说' + right)
  assert.equal(handle.undo(), false)
})

test('edits and submission invalidate pending replacement and undo', () => {
  for (const refined of [false, true]) for (const submit of [false, true]) {
    const { actions, voice, handle } = setup()
    if (refined) assert.ok(handle.apply('精修'))
    if (submit) actions.submit()
    else actions.insertText('手写', { ...actions.captureInsertion(), end: 0 })
    const edited = actions.text
    assert.equal(makeRefinement(voice), null)
    assert.equal(handle.valid(), false)
    assert.equal(handle.apply('迟到'), false)
    assert.equal(handle.undo(), false)
    assert.equal(actions.text, edited)
  }
})

test('an unrelated write through the same VoiceDraft cannot renew an old handle', () => {
  const { voice, handle } = setup()
  assert.ok(voice.write('新识别'))
  assert.ok(voice.write(handle.original))
  assert.equal(handle.valid(), false)
  assert.equal(handle.apply('迟到'), false)
})

test('empty sources and malformed, unchanged or runaway output do not cause writes', () => {
  for (const text of ['', ' \t', '\u200b']) assert.equal(setup(text).handle, null)
  const { actions, handle } = setup()
  const before = actions.captureInsertion()
  for (const value of [undefined, null, {}, 1, '', '\n ', '\u200b', 'a\0', '\uFFFC', '\uD800', handle.original, 'a'.repeat(10000)]) {
    assert.equal(handle.apply(value), false)
  }
  assert.deepEqual(actions.captureInsertion(), before)
  assert.equal(actions.text, left + handle.original + right)
})

test('stale insertion at write time and unavailable actions fail without an unguarded retry', () => {
  const { actions, voice, handle } = setup()
  const insert = actions.insertText
  actions.insertText = (value, span) => { actions.submit(); return insert(value, span) }
  assert.equal(handle.apply('迟到'), false)
  assert.equal(actions.text, '')
  actions.captureInsertion = () => { throw new Error('disposed') }
  assert.equal(makeRefinement(voice), null)
  assert.equal(handle.valid(), false)
  const other = setup()
  assert.ok(other.handle.apply('已改'))
  other.actions.insertText = () => { throw new Error('disposed') }
  assert.equal(other.handle.undo(), false)
  assert.equal(other.actions.text, left + '已改' + right)
})
