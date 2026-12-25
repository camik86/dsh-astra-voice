// Explicit setup only. The running plugin never downloads code or weights.
import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { modelName, modelDir, models, modelPresent, archiveHash, verify, checkModel } from '../lib/model.js'

await mkdir(models, { recursive: true })
if (!modelPresent()) {
  const stage = await mkdtemp(join(models, 'download-'))
  try {
    const archive = join(stage, 'x-asr.tar.bz2')
    const url = `https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/${modelName}.tar.bz2`
    execFileSync('curl', ['--fail', '--location', '--proto', '=https', '--max-time', '600', '--retry', '2', '-o', archive, url], { stdio: 'inherit' })
    await verify(archive, archiveHash)
    execFileSync('tar', ['-xjf', archive, '-C', stage], { stdio: 'inherit' })
    await checkModel(join(stage, modelName))
    await rename(join(stage, modelName), modelDir)
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}
await checkModel()
console.log('Verified:', modelName)
