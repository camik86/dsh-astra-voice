import { request } from './session.js'
import { makeRefinement } from './refine.js'

// Only an unambiguous trailing correction of a simple filename. Never alter
// the source draft; this is a suggestion which can be rejected or undone.
export function spokenCase(text) {
  return text.replace(/(?<![\w./\\-])([A-Za-z]{2,64})(\.[A-Za-z][A-Za-z0-9]{0,9})[ \t]*[。，,][ \t]*这几个字母(?:是|改成|要用)(大|小)写(?:的)?[。.]?\s*$/u,
    (_,stem,ext,kind)=>(kind==='大'?stem.toUpperCase():stem.toLowerCase())+ext+'。')
}

// One ephemeral offer per completed dictation. Never keep a microphone or a recording.
export function offer(target, voice, rpc, show, limit, modelLabel = '') {
  const draft = makeRefinement(voice)
  if (!draft) return null
  let pending, candidate, disposed = false, stage = 'ready'
  const valid = () => !disposed && target.allowed && (voice.writing || draft.valid())
  function display(next, error) {
    if (disposed) return
    stage = next
    show({ phase:'idle', polish:next, candidate, error, limit, polishModel:modelLabel })
  }
  function cancel() {
    if (!pending) return
    const {job, abort} = pending
    pending = null
    abort.abort()
    request(rpc,'cancelPolish',{job}).catch(()=>{})
  }
  function dispose() {
    disposed = true
    candidate = undefined
    cancel()
  }
  async function act(action) {
    if (!valid()) return
    if (action === 'cancel') { cancel(); candidate = undefined; display('ready'); return }
    if (pending) return
    if (action === 'apply' && stage === 'preview') {
      const applied = draft.apply(candidate)
      candidate = undefined
      return display(applied ? 'applied' : 'ready',applied ? null : 'invalidResult')
    }
    if (action === 'undo' && stage === 'applied') {
      if (draft.undo()) display('ready','restored')
      else display('applied','stale')
      return
    }
    if (stage !== 'ready' || !['correct','tidy'].includes(action)) return
    const source = spokenCase(draft.original)
    if (source !== draft.original && action === 'correct') {
      candidate = source
      return display('preview')
    }
    if (draft.original.length > 4000) return display('ready','aiLong')
    const task = pending = { job:crypto.randomUUID(), abort:new AbortController() }
    display('pending')
    try {
      const result = await request(rpc,'polish',{sessionId:target.id,job:task.job,mode:action,text:source},task.abort.signal)
      if (task !== pending || !valid()) return
      pending = null
      if (!result?.text?.trim() || result.text.includes('\uFFFC')) return display('ready','invalidResult')
      if (result.text === draft.original) return display('ready','unchanged')
      candidate = result.text
      display('preview')
    } catch (e) {
      if (pending !== task) return
      cancel()
      const code = new Map([['tooLong','aiLong'],['busy','aiBusy'],['timeout','slowAI'],['unavailable','aiUnavailable'],['invalidResult','invalidResult']]).get(e.message)
      if (valid()) display('ready',e.name === 'TimeoutError' ? 'slowAI' : code || 'noAI')
    }
  }
  return { target, valid, dispose, act, open:()=>display('ready') }
}
