// On-demand model setup used by the plugin UI. Network access happens only
// after an explicit "prepare model" action from the local owner.
import { createWriteStream, existsSync } from 'node:fs'
import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { modelName, modelDir, models, modelPresent, archiveHash, verify, checkModel } from './model.js'

export const MODEL_URL =
  `https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/${modelName}.tar.bz2`

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function extract(archive, stage, signal) {
  return new Promise((resolve, reject) => {
    const child = spawn('tar', ['-xjf', archive, '-C', stage], {
      windowsHide: true,
      stdio: 'ignore',
      signal,
    })
    child.on('error', reject)
    child.on('exit', (code, term) => {
      if (code === 0) resolve()
      else reject(new Error(code === null ? `tar terminated (${term})` : `tar exited ${code}`))
    })
  })
}

/**
 * Download, verify and install the model when it is missing or corrupt.
 * Returns true when a download happened, false when an existing model was valid.
 */
export async function installModel({ signal, onProgress = () => {} } = {}) {
  await mkdir(models, { recursive: true })

  if (modelPresent()) {
    try {
      await checkModel()
      onProgress({ phase: 'ready', received: 0, total: null })
      return false
    } catch {
      // Corrupt or incomplete weights: keep the old folder as a backup.
      if (existsSync(modelDir)) {
        await rename(modelDir, `${modelDir}.invalid-${Date.now()}`)
      }
    }
  }

  const stage = await mkdtemp(join(models, 'download-'))
  const archive = join(stage, 'x-asr.tar.bz2')
  try {
    let lastError
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        onProgress({ phase: 'downloading', received: 0, total: null })
        const timeout = AbortSignal.timeout(600_000)
        const response = await fetch(MODEL_URL, {
          redirect: 'follow',
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
          headers: { 'user-agent': 'dsh-astra-voice' },
        })
        if (!response.ok || !response.body) throw new Error(`download HTTP ${response.status}`)
        const total = Number(response.headers.get('content-length')) || null
        let received = 0
        let reported = 0
        const meter = new Transform({
          transform(chunk, _encoding, callback) {
            received += chunk.length
            const now = Date.now()
            if (now - reported >= 250) {
              reported = now
              onProgress({ phase: 'downloading', received, total })
            }
            callback(null, chunk)
          },
        })
        await pipeline(Readable.fromWeb(response.body), meter, createWriteStream(archive))
        onProgress({ phase: 'downloading', received, total })
        onProgress({ phase: 'verifying', received, total })
        await verify(archive, archiveHash)
        onProgress({ phase: 'extracting', received, total })
        await extract(archive, stage, signal)
        await checkModel(join(stage, modelName))
        await rename(join(stage, modelName), modelDir)
        await checkModel()
        onProgress({ phase: 'ready', received: 0, total: null })
        return true
      } catch (error) {
        lastError = error
        if (signal?.aborted || attempt === 3) break
        await sleep(1500 * attempt)
      }
    }
    throw lastError ?? new Error('model download failed')
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}
