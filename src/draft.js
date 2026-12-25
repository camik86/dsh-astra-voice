// Detect coordinates are UTF-16 offsets. A DSH reference/quote counts as ONE
// character here, not the length of its label or its serialized representation.
export class VoiceDraft {
  constructor(actions) {
    this.actions = actions
    const span = actions.captureInsertion()
    // Even if the user selected a block, do not erase it. Dictate after it.
    this.start = span.end
    this.rev = span.draftRev
    this.text = ''
    this.committed = ''
    this.writing = false
  }

  unchanged() { return this.actions.captureInsertion().draftRev === this.rev }

  update({ committed, partial }) {
    for (const segment of committed) this.committed = joinSentence(this.committed, segment)
    return this.write(joinSentence(this.committed, partial))
  }

  write(next) {
    if (!this.unchanged()) return false
    if (next === this.text) return true
    // Replace only the provisional tail, not the rest of the draft. Keep a
    // revision guard even on cancellation; never undo somebody else's edits.
    let prefix = 0
    while (prefix < next.length && this.text[prefix] === next[prefix]) prefix++
    if (prefix && /[\uD800-\uDBFF]/.test(next[prefix - 1])) prefix--
    const range = { start: this.start + prefix, end: this.start + this.text.length, draftRev: this.rev }
    this.writing = true
    try {
      if (!this.actions.insertText(next.slice(prefix), range)) return false
      this.text = next
      this.rev = this.actions.captureInsertion().draftRev
      return true
    } finally { this.writing = false }
  }
}

function joinSentence(left, right) {
  if (!left || !right) return left || right
  if (/^[，。！？、；：,.!?;:]/u.test(right)) return left + right
  if (/[，。！？、；：]$/u.test(left)) return left + right
  if (/[,.!?;:]$/u.test(left)) return left + ' ' + right
  return left + (/\p{Script=Han}/u.test(left.slice(-12) + right.slice(0, 12)) ? '，' : ' ') + right
}
