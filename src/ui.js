import { Dictation, request, watchPage, maxSeconds } from './session.js'
import { acceptsEscape } from './keys.js'
import { offer } from './polish.js'
import { messages } from './messages.js'
import styles from './style.css'

const command = 'astra-voice.toggle'
const idle = { phase: 'idle' }
const neutral = new Set(['cancelled', 'edited', 'hidden', 'limit'])
const pad = n => String(n).padStart(2, '0')

function bindShortcut(shortcuts, t, resolve) {
  const key = { code: 'KeyM', modifiers: ['primary', 'alt'] }
  const base = { id: command, label: () => t('toggle'), aliases: ['Astra Voice', '听写'], regions: ['page', 'editable'], modals: [], resolve }
  try {
    return shortcuts.register({ ...base, defaults: { 'desktop:windows': key, 'web:windows': key } })
  } catch {
    // Do not take a conflicting binding away from another plugin.
    return shortcuts.register({ ...base, defaults: {} })
  }
}

function getShortcut(shortcuts) {
  return shortcuts.catalog.getSnapshot().find(item => item.id === command && !item.conflicts.length && !item.issue)?.aria ?? ''
}

export function createPlugin(React) {
  const h = React.createElement
  return {
    inject: ['slots', 'connection', 'locale', 'shortcuts'],
    apply(ctx) {
      const { shortcuts, connection } = ctx
      ctx.effect(() => ctx.locale.register('astraVoice', messages))
      const t = ctx.locale.bind('astraVoice')
      const subscribers = new Set(), mounted = new Map(), docks = new Set()
      let snapshot = idle, current, noticeTimer, review, disposed = false
      function dismiss() {
        if (!review) return
        const id = review.target.id
        review.dispose()
        review = undefined
        publish(id,idle)
      }
      const subscribe = fn => { subscribers.add(fn); return () => subscribers.delete(fn) }
      const useVoice = id => React.useSyncExternalStore(subscribe, () => snapshot.id === id ? snapshot : idle)
      function publish(id, state) {
        clearTimeout(noticeTimer)
        snapshot = { ...state, id }
        if (state.phase === 'idle' && ['cancelled', 'edited'].includes(state.notice)) {
          noticeTimer = setTimeout(() => publish(id, idle), 3000)
        }
        for (const fn of subscribers) fn()
      }
      // Refinement is opt-in on the host. Ask before offering its controls, so a
      // default installation never shows a button that leads to an unconfigured route.
      async function polishStatus() {
        try {
          const value = await request(connection.rpc, 'status', {})
          return { available: value?.polishAvailable === true, label: typeof value?.polishModel === 'string' ? value.polishModel : '' }
        } catch { return { available: false, label: '' } }
      }
      function toggle(target) {
        if (current) {
          if (current.target === target) current.run.finish()
          return
        }
        if (!target?.allowed || !target.button?.isConnected || document.hidden) return
        dismiss()
        if (!connection.isLoopback) { publish(target.id, { ...idle, notice: 'owner' }); return }
        const run = new Dictation({ actions: target.actions, rpc: connection.rpc, publish(state) {
          if (current?.run !== run) return
          if (state.phase === 'idle') {
            current = undefined
            if (run.finished && state.heard && (!state.notice || state.notice === 'limit')) {
              publish(target.id, state)
              polishStatus().then(route => {
                if (disposed || !route.available || current || review) return
                if (snapshot.id !== target.id || snapshot.phase !== 'idle') return
                if (!target.allowed || mounted.get(target.id) !== target) return
                const next = offer(target, run.voice, connection.rpc, value => publish(target.id, value), state.notice === 'limit', route.label)
                if (next && next.valid()) { review = next; next.open() }
              })
              return
            }
          }
          publish(target.id, state)
        } })
        current = { target, run }
        run.begin()
      }
      const eligible = () => [...mounted.values()].filter(v => v.allowed && v.button?.getClientRects().length)
      ctx.effect(() => bindShortcut(shortcuts, t, context => {
        if (context.modal || context.region === 'terminal' || document.hidden) return { status: 'pass' }
        const visible = eligible()
        const target = current?.target ?? (visible.length === 1 ? visible[0] : undefined)
        return target ? { status: 'handled', run: () => toggle(target) } : { status: 'pass' }
      }))
      ctx.effect(() => {
        const unwatch = watchPage(document, window, () => current?.run.end('hidden'))
        const escape = e => {
          if (!current || e.key !== 'Escape' || !(e.target instanceof Element)) return
          const { target, run } = current
          const origin = e.target.closest('[data-conversation-session]')
          const inside = target.button?.contains(e.target) ||
            e.target.closest('[data-astra-voice]')?.dataset.astraVoice === target.id ||
            (!!e.target.closest('[data-composer-input]') && origin?.dataset.conversationSession === target.id)
          const modal = document.querySelector('[role="dialog"][aria-modal="true"], [data-menu-popup], [role="menu"]')
          if (!acceptsEscape(e, { inside, modal, finishing: run.stopping })) return
          e.preventDefault(); e.stopPropagation()
          run.cancel()
        }
        document.addEventListener('keydown', escape)
        return () => {
          disposed = true
          unwatch()
          document.removeEventListener('keydown', escape)
          current?.run.end()
          dismiss()
          clearTimeout(noticeTimer)
        }
      })

      function Wave({ stop }) {
        return h('svg', { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true },
          stop ? h('rect', { x: 5, y: 5, width: 14, height: 14, rx: 3.5, fill: 'currentColor' }) :
            h('path', { d: 'M2.5 10v4 M7.25 6v12 M12 2.75v18.5 M16.75 7v10 M21.5 10v4', stroke: 'currentColor', strokeWidth: 2.5, strokeLinecap: 'round' }))
      }
      function Key({ sessionId: id, inputActions: actions, useInput, useAccess }) {
        const state = useVoice(id)
        const phase = useInput(input => input.phase)
        const rev = useInput(input => input.draftRev)
        const canSend = useAccess('session/prompt')
        const enabled = canSend && phase === 'plain'
        const ref = React.useRef(null)
        const target = React.useMemo(() => ({ id, actions }), [id, actions])
        const key = React.useSyncExternalStore(shortcuts.catalog.subscribe, () => getShortcut(shortcuts))
        React.useLayoutEffect(() => {
          target.button = ref.current
          mounted.set(id, target)
          return () => {
            if (mounted.get(id) === target) mounted.delete(id)
            if (current?.target === target) current.run.end()
            if (review?.target === target) dismiss()
            target.button = null
          }
        }, [target, canSend])
        React.useLayoutEffect(() => {
          target.allowed = enabled
          if (review?.target === target && !review.valid()) dismiss()
          const run = current?.target === target && current.run
          if (!run || run.voice.writing) return
          if (!enabled) run.end()
          else if (!run.voice.unchanged()) run.end('edited')
        }, [target, enabled, rev])
        const running = state.phase !== 'idle'
        const label = t(!running ? 'start' : state.phase === 'preparing' ? 'cancel' : 'finishLabel')
        if (!canSend) return null
        return h(React.Fragment, null, h('style', null, styles),
          h('button', { type: 'button', ref, className: 'astra-voice-key', 'aria-pressed': running,
            disabled: !enabled || state.phase === 'finishing', 'aria-label': label, 'aria-keyshortcuts': key || undefined,
            title: label + (key ? ` · ${key.replace('Control', 'Ctrl')}` : ''),
            onMouseDown: e => e.preventDefault(), onClick: () => toggle(target),
          }, h(Wave, { stop: running })))
      }

      function Dock({ sessionId: id }) {
        const state = useVoice(id)
        React.useEffect(() => { docks.add(id); return () => { docks.delete(id) } }, [id])
        const { phase, notice, level, seconds } = state
        const [modelState, setModelState] = React.useState(null)
        const [modelBusy, setModelBusy] = React.useState(false)
        const readModel = React.useCallback(async () => {
          try {
            const value = await request(connection.rpc, 'status', {})
            setModelState({ model: value?.model === true, install: value?.modelInstall || null })
          } catch {}
        }, [])
        React.useEffect(() => { if (notice === 'model') void readModel() }, [notice, readModel])
        React.useEffect(() => {
          if (modelState?.install?.state !== 'running') return
          const timer = setInterval(() => { void readModel() }, 1000)
          return () => clearInterval(timer)
        }, [modelState?.install?.state, readModel])
        async function prepareModel() {
          setModelBusy(true)
          try {
            const value = await request(connection.rpc, 'prepareModel', {})
            setModelState({ model: value?.model === true, install: value?.modelInstall || null })
          } catch (error) {
            setModelState(previous => ({ ...(previous || {}), install: { state: 'failed', error: error?.message || 'request' } }))
          } finally { setModelBusy(false) }
        }
        const button = (text, action, cls, title, disabled = false) => h('button', { type: 'button', className: cls, onClick: action, disabled,
          title, 'aria-label': title, onMouseDown: e => e.preventDefault() }, text)
        const bar = (...children) => h('div', { className: 'astra-voice-area', 'data-astra-voice': id }, h('div', { className: 'astra-voice-bar' }, ...children))
        if (state.polish && review?.target.id === id) {
          const item = review, stage = state.polish
          const control = (key, action, primary=false, title=key) => button(t(key),()=>{
            if (review !== item || snapshot !== state) return
            if (!action || !item.valid()) dismiss()
            else item.act(action)
          },primary?'av-primary':'',t(title))
          const ready = stage === 'ready'
          return bar(
            h('div',{className:'av-copy av-review',role:'status'},
              ready && state.limit && h('span',null,t('limit')+' '),
              state.error && h('strong',null,t(state.error)+' '),
              h('span',{className:ready?'av-hint':''},t(stage), ready && state.polishModel ? ` · ${state.polishModel}` : '')),
            h('div',{className:'av-actions'},
              ready && control('correct','correct',false,'correctHint'),
              ready && control('tidy','tidy',false,'tidyHint'),
              stage==='pending' && control('cancel','cancel'),
              stage==='preview' && control('keep',null),
              stage==='preview' && control('apply','apply',true),
              stage==='applied' && control('restore','undo'),
              (ready || stage==='applied') && button('×',()=>{if(review===item)dismiss()},'',t('close'))),
            stage==='preview' && h('div',{className:'av-preview',tabIndex:0,role:'region','aria-label':t('preview')},state.candidate))
        }
        if (phase === 'idle') {
          if (!notice) return null
          if (notice === 'model') {
            const install = modelState?.install
            const running = modelBusy || install?.state === 'running'
            const ready = install?.state === 'ready' && modelState?.model === true
            const failed = install?.state === 'failed'
            const extracting = install?.phase === 'extracting' || install?.phase === 'verifying' || install?.phase === 'checking'
            const progress = install?.total && install?.received ? ` ${Math.min(100, Math.floor(install.received / install.total * 100))}%` : ''
            const text = failed ? `${t('modelFailed')}${install?.error ? `: ${install.error}` : ''}` : ready ? t('modelReady') : running
              ? (extracting ? t('modelExtracting') : t('modelDownloading') + progress)
              : `${t('model')} ${t('modelNote')}`
            return bar(
              h('span', { className: 'av-copy' + (!running && !ready ? ' av-error' : ''), role: failed ? 'alert' : 'status' }, text),
              !running && !ready ? button(t(failed ? 'retry' : 'modelPrepare'), () => { void prepareModel() }, 'av-primary', t('modelPrepare')) : null,
              button('×', () => publish(id, idle), '', t('close')))
          }
          const issue = !neutral.has(notice)
          return bar(h('span', { className: 'av-copy' + (issue ? ' av-error' : ''), role: issue ? 'alert' : 'status' }, t(notice)),
            issue && button(t('retry'), () => toggle(mounted.get(id)), 'av-retry'),
            button('×', () => publish(id, idle), '', t('close')))
        }
        const waiting = phase === 'preparing' || phase === 'finishing'
        const low = state.low && !state.heard
        const stopping = phase === 'finishing'
        const between = phase === 'listening' && state.between
        return bar(
          waiting ? h('progress', { className: 'av-progress', 'aria-label': t(phase) }) :
            h('span', { className: 'av-waves', 'aria-hidden': true }, [9,16,22,15,10].map((height, i) => h('i', {
              key: i, style: { height: Math.round(4 + (height - 4) * level) },
            }))),
          h('div', { className: 'av-copy' }, h('div', { className: 'av-title' },
            h('span', { role: 'status' }, t(between ? 'between' : phase)),
            !waiting && h('time', null, `${pad(Math.floor(seconds / 60))}:${pad(seconds % 60)} / ${maxSeconds / 60}:00`),
            phase === 'listening' && h('span', { className: 'av-hint' }, t(low ? 'low' : 'hint')))),
          h('div', { className: 'av-actions' },
            button(t(phase === 'preparing' ? 'cancel' : 'undo'), () => current?.target.id === id && current.run.cancel(), '', t('cancelLabel'), stopping),
            phase !== 'preparing' && button(t('finish'), () => current?.target.id === id && current.run.finish(), 'av-primary', t('finishLabel'), stopping)))
      }
      // The native activity slot follows the model picker, immediately before Send.
      const activity = 'conversation.input.activity'
      ctx.slots.inject(activity, () => ctx.slots.register({ name: activity, priority: -1, locale: 'astraVoice' }, Key))
      const dock = 'conversation.input.dock'
      ctx.slots.inject(dock, () => ctx.slots.register({ name: dock, id: 'astra-voice-status', order: 95, locale: 'astraVoice' }, Dock))

      // Diagnostics are deliberately read-only. No page text, audio, device identifiers,
      // session identifiers or command that can start the microphone are exposed.
      const inspect = ctx.get('cordisInspect')
      if (inspect) ctx.effect(() => inspect.register({
        manifest: { id: 'AstraVoice', description: 'Read-only local dictation readiness.', methods: [{
          name: 'snapshot', description: 'Mounted controls, audio APIs, shortcut and last local service check; never opens the mic.',
          inputSchema: { type: 'object', properties: {}, additionalProperties: false },
          outputSchema: { description: 'Aggregate availability and status, no transcript.' },
        }] },
        async query(method) {
          if (method !== 'snapshot') throw new Error('Invalid inspection')
          return { version: '0.2.0', build: 10, refinement: snapshot.polish || 'idle', activity, maxSeconds, mounted: mounted.size, visible: eligible().length, statusBars: docks.size,
            barWidths: [...document.querySelectorAll('.astra-voice-area .astra-voice-bar')].map(bar => bar.offsetWidth),
            buttonSize: eligible().map(v => [v.button.offsetWidth, v.button.offsetHeight]),
            composerScope: eligible().every(v => v.button.closest('[data-conversation-session]')?.dataset.conversationSession === v.id),
            runtime: shortcuts.runtime, local: connection.isLoopback, shortcut: getShortcut(shortcuts),
            capture: !!navigator.mediaDevices?.getUserMedia, audio: !!globalThis.AudioContext,
            worklet: !!globalThis.AudioWorkletNode, phase: snapshot.phase, notice: snapshot.notice || null,
            host: await request(connection.rpc, 'status', {}).catch(e => ({ error: e.message.slice(0, 120) })),
          }
        },
      }))
    },
  }
}
