import { createDecoder, loadRecognizer } from './recognizer.js'

// A private IPC pipe, no network listener or audio files. Exits with its parent.
process.on('disconnect', () => process.exit(0))
let decoder
let recognizer
process.on('message', async ({ serial, op, pcm }) => {
  try {
    let value = {}
    if (op === 'start') {
      recognizer ??= await loadRecognizer()
      decoder = createDecoder(recognizer)
    } else if (op === 'cancel') {
      decoder = undefined
    } else {
      value = decoder(pcm, op === 'finish')
      if (op === 'finish') decoder = undefined
    }
    if (process.connected) process.send({ serial, value })
  } catch {
    if (process.connected) process.send({ serial, error: op === 'start' ? 'model' : 'decode' })
  }
})
