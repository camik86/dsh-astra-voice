# Third-party notices

Astra Voice's own source is licensed under the MIT License in [LICENSE](LICENSE).
The components below remain under their own licenses. None of their binaries or
model weights are committed to this repository; installed dependencies carry
their own license files.

## Runtime dependencies

| Component | Version | License | Project |
| --- | --- | --- | --- |
| `sherpa-onnx-node` | 2.0.4 | Apache-2.0 | <https://github.com/k2-fsa/sherpa-onnx> |
| `@deepseek-ai/schemastery` | ~3.20.1 | MIT | <https://github.com/deepseek-ai/deepseek-harness> (vendored schema library) |

`sherpa-onnx-node` installs its native runtime through a platform optional
dependency; on Windows x64 that is `sherpa-onnx-win-x64` 2.0.4 (Apache-2.0).
`schemastery` brings its own small transitive dependencies as listed in its
package manifest.

## Build-time dependency

| Component | Version | License | Project |
| --- | --- | --- | --- |
| `esbuild` | 0.25.12 | MIT | <https://github.com/evanw/esbuild> |

`esbuild` and its platform binary are development dependencies and are not
loaded by the installed plugin. The browser bundle `client.js` is built from
this project's own `src/` files.

## Speech recognition model (downloaded separately)

- **X-ASR zh-en** streaming Zipformer transducer, INT8, punctuation/case
  variant, 160 ms chunk: <https://github.com/Gilgamesh-J/X-ASR>.
  The upstream project's README states that it is released under the
  **Apache-2.0 License**; its acknowledgement names icefall and sherpa-onnx.
- The archive and ONNX files are downloaded from the
  [k2-fsa/sherpa-onnx `asr-models` release](https://github.com/k2-fsa/sherpa-onnx/releases/tag/asr-models).
  The model directory's own README points to the X-ASR repository.

The four verified model/vocabulary files total about 161.4 MiB (about 162.4 MiB
with the upstream test samples) and are not included in this repository or in
its npm package (`models/` is git-ignored and excluded from `files`). Running
`npm run model` fetches them directly from upstream after checking the archive
digest; the plugin's own MIT license does not replace or extend the upstream
model license or any provider terms. Review the upstream materials before
redistributing the weights.
