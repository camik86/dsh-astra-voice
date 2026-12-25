import { createHash } from 'node:crypto'
import { createReadStream, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const modelName = 'sherpa-onnx-x-asr-160ms-streaming-zipformer-transducer-zh-en-punct-int8-2026-06-05'
export const archiveHash = '8a6fca056e1a342546edd78be4d50274e2c01898e7b8ae8fc336f6410319c399'
export const models = fileURLToPath(new URL('../models/', import.meta.url))
export const modelDir = join(models, modelName)
const files = {
  'encoder.int8.onnx': '68633dced8b8891be5b9309496cd939bbeba9188f1c1774957196f11a491aa25',
  'decoder.onnx': 'a1cbc9eac2d5e3fb6617a218c67ad6daaa7f4e0fd225f08b2c22ab0413c8c257',
  'joiner.int8.onnx': 'aedb7fa697b2ab43f20499826fff7c997eea7d67db77be97769aeeeb726e63b3',
  'tokens.txt': 'b818a60878b9aae978cbb8ad594acbd403d76d1af2e31ef4197c84e2dbdba27c',
}

export function modelPresent() {
  return Object.keys(files).every(name => statSync(join(modelDir, name), { throwIfNoEntry: false })?.isFile())
}

export async function verify(path, expected) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  if (hash.digest('hex') !== expected) throw new Error(`Unexpected SHA-256: ${path}`)
}

export async function checkModel(dir = modelDir) {
  for (const [name, expected] of Object.entries(files)) await verify(join(dir, name), expected)
}
