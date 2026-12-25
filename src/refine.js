// Only the completed dictation is a refinement source, never the surrounding draft.
function usable(text) {
  return typeof text === 'string' && /[^\s\p{Cf}]/u.test(text) &&
    !/[\x00-\x08\x0b-\x1f\x7f-\x9f\uFFFC\uD800-\uDFFF]/u.test(text)
}

export function makeRefinement(voice) {
  if (!voice || !usable(voice.text) || voice.rev == null) return null
  const { text: original, start, actions } = voice
  let current = original, rev = voice.rev

  // Another writer may advance even the same VoiceDraft. Only adopt revisions
  // from this handle's own successful writes, not from late recognition results.
  function valid() {
    try {
      return !voice.writing && voice.actions === actions && voice.start === start &&
        voice.text === current && voice.rev === rev && voice.unchanged()
    } catch { return false }
  }

  function replace(text) {
    if (text === current || !valid()) return false
    try {
      if (!voice.write(text)) return false
      current = text
      rev = voice.rev
      return true
    } catch { return false }
  }

  if (!valid()) return null
  return {
    original,
    valid,
    apply(text) {
      if (typeof text !== 'string' || text.length > original.length * 4 + 256) return false
      const next = text.replace(/\r\n?/g, '\n')
      return usable(next) && replace(next)
    },
    undo: () => replace(original),
  }
}
