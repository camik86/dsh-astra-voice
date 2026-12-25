import { join } from 'node:path'
import { checkModel, modelDir } from './model.js'

const sampleRate = 16000

export async function loadRecognizer() {
  await checkModel()
  // Never load the native addon into the DSH process or the renderer.
  const { default: sherpa } = await import('sherpa-onnx-node')
  const model = name => join(modelDir, name)
  return new sherpa.OnlineRecognizer({
    featConfig: { sampleRate, featureDim: 80 },
    modelConfig: {
      transducer: {
        encoder: model('encoder.int8.onnx'), decoder: model('decoder.onnx'), joiner: model('joiner.int8.onnx'),
      },
      tokens: model('tokens.txt'), modelType: 'zipformer2', provider: 'cpu', numThreads: 2, debug: 0,
    },
    decodingMethod: 'modified_beam_search', maxActivePaths: 4,
    enableEndpoint: 1, rule1MinTrailingSilence: 3.2, rule2MinTrailingSilence: 1.25, rule3MinUtteranceLength: 60,
  })
}

function pcmSamples(b64) {
  const bytes = Buffer.from(b64, 'base64')
  const samples = new Float32Array(bytes.length / 2)
  for (let i = 0; i < samples.length; i++) samples[i] = bytes.readInt16LE(i * 2) / 32768
  return samples
}

function tidy(text) {
  return text.replace(/[\uFFFC\u0000-\u001F]/gu, '').replace(/\s+([，。！？、；：,.!?;:])/gu, '$1')
    .replace(/([，。！？、；：]) +/gu, '$1').trim()
}

// One OnlineStream per utterance series: no repeated decoding of a growing recording.
export function createDecoder(recognizer) {
  const stream = recognizer.createStream()
  let partial = ''
  return (pcm, finish) => {
    const committed = []
    if (pcm) stream.acceptWaveform({ sampleRate, samples: pcmSamples(pcm) })
    if (finish) {
      // Drain the transducer's right context, even when Stop follows the last syllable.
      stream.acceptWaveform({ sampleRate, samples: new Float32Array(24000) })
      stream.inputFinished()
    }
    while (recognizer.isReady(stream)) {
      recognizer.decode(stream)
      partial = tidy(recognizer.getResult(stream).text)
      if (!finish && recognizer.isEndpoint(stream)) {
        if (partial) committed.push(partial)
        recognizer.reset(stream)
        partial = ''
      }
    }
    if (finish && partial) { committed.push(partial); partial = '' }
    return { committed, partial }
  }
}
