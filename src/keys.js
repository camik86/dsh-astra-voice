// Run at document bubble time. The focused editor/menu gets first refusal,
// before the window's fixed double-Escape handler for the running DSH turn.
export function acceptsEscape(e, { inside, modal, finishing }) {
  return e.key === 'Escape' && inside && !modal && !finishing && !e.defaultPrevented &&
    !e.isComposing && !e.repeat && !e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey
}
