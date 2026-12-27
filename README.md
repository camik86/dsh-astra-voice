# Astra Voice · 流式听写

在 [DeepSeek Harness（DSH）](https://github.com/deepseek-ai/deepseek-harness) 当前会话的输入框里做**本机流式中英文听写**的社区插件。

> **非官方项目。** 本项目与 DeepSeek 官方无关联，也不代表官方语音功能。DSH 的发行版可能自带官方或实验性的语音输入；本插件是独立实现，默认用本机模型识别，没有与官方语音输入做互斥或集成测试。

- 当前版本：`0.2.1`（包名 `dsh-astra-voice`）。
- 目标环境：**Windows x64 上的 DSH Desktop**（声明范围 `>=0.3.0-rc.1 <0.5.0-0`，已在 0.4.0-rc.1 上验证可加载；0.3.0-rc.5 为原开发版本）。其它操作系统、浏览器部署、远程连接和其它 DSH 版本均未验证。
- 识别在本机完成。AI 校对/整理是**默认关闭的可选项**，只使用你自行配置的 DSH 模型路由。

## 功能

- 在输入框附近点声波按钮，或按 `Ctrl + Alt + M` 开始/结束听写（快捷键可在 DSH 快捷键设置中调整）。
- 中文、英文和常见中英混说边识别边写入当前草稿；中间结果会修正，同音字、专名、数字和标点可能有误。
- 听写只改草稿，**不会自动发送，也不会执行口述的命令**。
- 切到别的窗口仍继续收音；切换会话、手动编辑、页面隐藏或页面退出时停止。单次最多 20 分钟（含停顿）。
- 听写中可按「撤回本次」或在输入框按 `Esc` 撤回本次文字，不动先前已有的草稿。
- 可选 AI 校对 / AI 整理：先看预览，再决定「采用」或「保留原文」；采用后仍可撤销。

## 使用

1. 先在系统中选好默认输入设备，把光标放在要写入的位置。
2. 点发送键旁的**声波**，或按 `Ctrl + Alt + M`。首次使用需要允许麦克风权限。看到「正在听写」即可开口；首次加载模型需要几秒。
3. 停止时点「完成」、再点声波位置的方块，或再按一次快捷键，等「正在收尾」消失后检查草稿。**确认后再用 DSH 原本的发送键。** 提前按回车可能发送尚未收尾的草稿。
4. 正在听写时，点「撤回本次」或按 `Esc`，只撤回本次听写；弹窗和菜单优先处理 `Esc`。已经点了完成、正在收尾时不能再撤回。选中文字时从选区末尾插入，不替换选区。

识别是流式听写，不是全双工语音通话：不会朗读回复、自动批准请求或接管正在运行的任务。识别出的文字与手动键入的草稿一样由 DSH 保存；你发送后由所选聊天模型处理。

### 可选 AI 校对 / 整理（默认关闭）

默认配置下不会显示 AI 按钮，也不会向任何模型发送听写文本。启用需要同时满足：

- 在 DSH 中已经配置好可用的模型路由（本插件**不添加 provider、模型或 API Key**；鉴权与凭据仍由 DSH 及其适配器管理）。
- 在 DSH 当前 profile 的 `cordis.patch.yml` 中，为 `astra-voice` 这一行覆盖配置。例如（把两个 ID 换成你 DSH 中实际可用的路由和模型）：

```yaml
- id: astra-voice
  config:
    polish:
      enabled: true
      provider: your-provider-id
      model: your-model-id
      # 可选；省略或留空则使用该 provider 的默认值
      reasoningEffort: ''
```

保存后按你所用 DSH 版本的方式重新加载插件（或重启 DSH）。`0.2.0` 没有单独的 AI 设置页面，也不在仓库中保存任何 provider 凭据。如果 `provider`、`model` 为空或路由不可用，AI 按钮不会出现；点击后请求失败也只会保留原文。

启用后：

- 只有你点 **AI 纠错**（保留语气，修正拼写、标点）或 **AI 整理**（去口癖、重复和改口，按原意分段）时，才会把**本次听写文本**和固定的编辑指令发给上面配置的 DSH 模型路由。可能产生该路由的费用。精修不读取聊天记录，也不会自行改用聊天模型或备用线路。**不要用云端精修处理敏感信息。**
- 精修不会发起对话。先对照原文查看预览，尤其检查专名、数字与否定词。点「采用」后可「撤销精修」。编辑、发送、关闭提示、切换会话或开始下次听写会结束本次精修操作；原文恢复只在这个操作期间有效。请求失败不改草稿。
- 输入上限 4000 个 UTF-16 单位，超时 30 秒；只接受纯文本输出。取消不能收回已经发出的请求。
- 若结尾是明确的纯字母文件名大小写口令（例如「写到 notes.md。这几个字母是大写的。」），「AI 纠错」会在本机直接生成预览「写到 NOTES.md。」，不调用模型，仍需你确认采用。

## 安装（从源码）

你可以从源码目录安装，也可以直接从 GitHub 安装（如 `dsh plugin add github:camik86/dsh-astra-voice`）。模型权重不随 git 仓库或 npm 包分发；安装后按界面提示点「准备模型」即可。

前置条件：

- Windows x64 与 DSH Desktop `>=0.3.0-rc.1 <0.5.0-0`。
- Node.js 24（含 npm），以及系统 `PATH` 中的 `tar`（解压模型需要；命令行 `npm run model` 也会使用 `curl`）。
- 首次准备需要访问 npm 与 GitHub Releases；插件运行时不调用云端语音服务，也不需要语音服务账号。

```powershell
git clone https://github.com/camik86/dsh-astra-voice.git
cd dsh-astra-voice
npm ci --ignore-scripts
npm run model
npm test          # 可选：使用模型发布包自带的语音样本，不需要麦克风
```

模型不需要提前用命令准备：安装后点 DSH 界面里的「准备模型」即可（上面保留了命令行方式）。

然后在 DSH 中打开「插件（Plugins）→ 添加插件（Add plugin）」，选择这个目录。**已安装后请保留该目录**（含 `models` 与 `node_modules`），因为这是链接安装。`client.js` 已作为预构建产物提交；修改 `src/` 后在本目录运行 `npm run build`。

### 准备模型

`npm run model`（即 `node scripts/model.mjs`）会：

1. 从 [k2-fsa/sherpa-onnx 的 `asr-models` 发布页](https://github.com/k2-fsa/sherpa-onnx/releases/tag/asr-models)下载 `sherpa-onnx-x-asr-160ms-streaming-zipformer-transducer-zh-en-punct-int8-2026-06-05.tar.bz2` 到临时目录；
2. 用 `curl` 下载，校验压缩包 SHA-256（`8a6fca056e1a342546edd78be4d50274e2c01898e7b8ae8fc336f6410319c399`），解压到 `models/`，再逐个校验四个权重/词表文件的 SHA-256（见 `lib/model.js`）；
3. 若文件已存在，仅重新校验，不重复下载。

四个被校验的权重/词表文件合计 **169,227,953 字节**（约 161.4 MiB）；含上游测试样本的整个模型目录约 162.4 MiB（170,272,292 字节）。这些文件不进入 git，也不在 `package.json` 的 `files` 中。插件运行时不会自动下载代码或权重；只有本机 owner 点击「准备模型」后才会从 GitHub 下载并校验模型。`models/` 已加入 `.gitignore`。

模型缺失或校验失败时，输入框上方会显示提示和「准备模型」按钮；点击后 Host 在后台下载约 160 MB、校验并解压，完成后即可开始听写。仍可在插件目录运行 `npm run model`（即 `node scripts/model.mjs`）手动准备。若目录损坏，插件会把旧目录改名备份后重新下载。首次识别需要加载模型，可能等待数秒；空闲约两分钟后识别子进程会释放模型。

## 隐私与数据流

- 只有你点击按钮或按快捷键后才访问麦克风。音频由浏览器音频管线转为 16 kHz 单声道小块，经当前 DSH 的**已认证本机 RPC 连接**送到本机的识别子进程；插件不监听端口、不开额外网络服务、不调用云端语音接口、不写录音文件。音频只在内存中处理。
- 只有已认证的本机会话 owner 可调用识别 RPC；识别子进程使用私有 IPC，不把原生识别库加载进 DSH 主进程或页面。可选 AI 仅在 `connection.allowsRemoteAuthorities === false` 且页面来源为本机回环地址时可用，仍要求 owner 身份。
- 听写文字直接进入 DSH 当前草稿，随后由 DSH 的保存与发送逻辑处理；发送后的用途取决于你选择的聊天模型和 DSH 配置。
- 启用并点击 AI 时，离开本机的是**本次已完成的听写文本**与固定编辑指令（含待校对原文），发往你在配置中指定的 DSH 模型路由及其上游服务；不含录音、聊天历史或周围草稿。是否收费、数据保留和训练使用规则由该路由的提供方决定。
- 本仓库不含任何 API Key、账号、令牌或个人服务地址；AI 使用 DSH 已配置的鉴权，插件自身不保存凭据。

## 边界与已知限制

- 已声明并面向 Windows x64 上的 DSH Desktop 用户界面；未在 macOS、Linux、仅 Web/headless 部署或移动端验证。快捷键默认只注册 Windows 桌面/网页绑定，麦克风采集依赖安全本机页面。
- 不是转写行业基准或实时性保证：160 ms 是音频分块长度，不代表首字延迟。识别结果会有错字、漏字、专名和标点错误，请在使用前检查。
- 仅支持听写进当前草稿；不朗读回复、不自动提交、不执行口述命令、不接管运行中的任务。
- 切换窗口继续收音；最小化等导致页面隐藏、切换会话或手动编辑会停止听写，尚未返回的尾音可能丢失。单次上限 20 分钟，包含停顿；到时自动结束并保留草稿，不自动重开。
- 本插件与官方语音输入相互独立，未测试两者同时启用时的按钮位置或快捷键冲突。
- 可选 AI 没有设置界面，需要手动编辑 profile 配置；模型路由的可用性、推理强度参数和计费由对应 provider 决定。
- 本仓库是社区项目，不是安全审计报告，也不对第三方模型/provider 的可用性或准确性作保证。

## 开发、构建与测试

- 源码：`src/`（浏览器端 UI/音频/草稿状态）、`lib/`（Host 识别引擎、模型校验、可选精修）、`index.js`（Host 入口）、`scripts/`（模型下载与构建）、`test/`（Node 测试）。
- `npm ci --ignore-scripts`：安装依赖。esbuild 的安装脚本被跳过；其 Windows 二进制来自可选依赖包。
- `npm run build`：用 esbuild 把 `src/ui.js` 打成 DSH 模块加载器格式的 `client.js`（模块 id 为 `dsh-astra-voice`，React 由 DSH 提供）。
- `npm test`：运行 `node --test test/*.test.js`。`input`、`polish-ui`、`refine` 不需要模型；`polish-host` 用替身流验证配置路由和默认关闭；`stream` 用模型自带的 WAV 样本驱动真实的 sherpa-onnx 子进程、实时部分结果、端点提交和收尾，不打开麦克风。
- 公开版本去掉了原先写死的个人 provider/model；Host 和页面只通过 status RPC 得知是否启用及显示用路由名。

## 许可证与第三方

本插件代码以 [MIT License](LICENSE) 发布。运行时依赖 `sherpa-onnx-node` 2.0.4（Apache-2.0，含平台二进制包）、`@deepseek-ai/schemastery`（MIT）；`esbuild` 0.25.12（MIT）仅用于构建。模型权重来自上游 X-ASR / sherpa-onnx 发布，项目上标注 Apache-2.0；权重不包含在本仓库或 npm 包中，下载与使用请遵守上游条款。详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

---

## English

**Unofficial community plugin** for local streaming Mandarin/English dictation into the current DeepSeek Harness (DSH) composer. It is not affiliated with or endorsed by DeepSeek, and is separate from any official or experimental voice-input feature that may ship with DSH.

- Version `0.2.1`, package `dsh-astra-voice`.
- Target and tested scope: **Windows x64 and DSH Desktop** (declared range `>=0.3.0-rc.1 <0.5.0-0`; verified to load on 0.4.0-rc.1, with 0.3.0-rc.5 as the original development version). Other operating systems, browser-only or remote deployments and other DSH versions are unverified.
- Recognition runs locally. Optional AI proofread/edit is **off by default** and uses only a DSH model route you configure.

### What it does

Click the waveform near Send, or press `Ctrl + Alt + M` inside DSH, allow microphone access and dictate in Mandarin or English. Recognition is streamed into the current draft and revised as you speak; check names, numbers and punctuation before sending. Dictation never sends the message or runs spoken commands. Switch windows and capture continues; hiding the page, editing manually or leaving the conversation stops it. Each session ends automatically after 20 minutes including pauses. Toggle again to finish; press `Esc` in the composer while listening to undo this dictation. Wait until “Finishing” clears before pressing Enter. The default input device is used.

### Install from source

You can install from source or directly from GitHub (for example `dsh plugin add github:camik86/dsh-astra-voice`). Model weights are not included in the repository or npm package; after installation, click **Prepare model** when the UI asks for it.

Requires Windows x64, DSH Desktop `>=0.3.0-rc.1 <0.5.0-0`, Node.js 24 with npm, and `tar` on `PATH` for extraction (the CLI `npm run model` also uses `curl`). Network access to npm and GitHub Releases is needed only for setup; no cloud speech account is used.

```powershell
git clone https://github.com/camik86/dsh-astra-voice.git
cd dsh-astra-voice
npm ci --ignore-scripts
npm run model
npm test          # optional; uses bundled WAV fixtures, no microphone
```

No manual command is needed: after installing, click **Prepare model** in DSH (the CLI path above remains available).

In DSH open **Plugins → Add plugin** and select this directory. Keep the linked directory (including `models` and `node_modules`) in place. `client.js` is committed prebuilt; run `npm run build` in this directory after editing `src/`.

`npm run model` downloads the X-ASR 160 ms streaming Zipformer INT8 model archive from the k2-fsa sherpa-onnx `asr-models` release, checks the archive SHA-256, extracts it under `models/`, and checks the SHA-256 of the four model/vocabulary files (listed in `lib/model.js`). Those four verified files total 169,227,953 bytes (about 161.4 MiB); the extracted directory including upstream test samples is 170,272,292 bytes (about 162.4 MiB). They are git-ignored and excluded from `files`. The plugin never downloads code or weights at runtime; only when the local owner clicks **Prepare model** does it download and verify the model from GitHub. The CLI above remains available. If the folder is corrupt, the plugin renames it to a backup before downloading again.

### Optional AI proofread/edit

Disabled by default: no AI buttons are offered and no dictation text is sent to a model. To enable it, configure an existing DSH model route and override the `astra-voice` row in your active profile's `cordis.patch.yml`:

```yaml
- id: astra-voice
  config:
    polish:
      enabled: true
      provider: your-provider-id
      model: your-model-id
      # optional; omit or leave empty to use the provider default
      reasoningEffort: ''
```

Reload the plugin (or restart DSH) using your DSH version's normal mechanism. There is no separate AI settings page in `0.2.0`; the plugin adds no provider, model or API key and stores no credentials. Empty or incomplete configuration keeps AI disabled. A failed or invalid route leaves the original draft unchanged.

Once enabled, clicking **AI Proofread** or **AI Edit** sends only the finished dictation and fixed editing instructions to that configured DSH route. The route may charge for the request. It does not read chat history or silently switch to another provider. Do not use cloud refinement for sensitive text. Review the preview before applying; undo is available until you edit, send, dismiss, switch sessions or start another dictation. Limit: 4,000 UTF-16 units and 30 seconds. Cancelling cannot retract a request already dispatched. An unambiguous trailing spoken filename-case correction can be previewed locally without a model call.

### Privacy

The microphone is opened only after a click or shortcut. Audio becomes small 16 kHz mono PCM chunks sent to a local recognition child process over DSH's authenticated loopback RPC. The plugin opens no extra network listener, calls no cloud speech API and writes no audio files. Only an authenticated local owner can call its RPCs. Transcription text enters the DSH draft and follows DSH's normal save/send behavior. When AI is enabled and you click it, only the finished dictation and fixed editing instructions leave the machine for your configured DSH route and that provider's upstream service; provider billing and retention rules apply. This repository contains no API keys, tokens, accounts or personal service endpoints.

### Limitations

Scope is Windows x64 and DSH Desktop; the declared range `>=0.3.0-rc.1 <0.5.0-0` is supported and verified to load on 0.4.0-rc.1 (0.3.0-rc.5 is the original development version); other platforms and DSH versions are unverified. Accuracy is not guaranteed; 160 ms is the audio chunk length, not first-token latency. It is dictation, not full-duplex voice chat: no spoken replies, auto-approval or command execution. Capture continues across window switches but stops when the page is hidden, the session changes or you edit manually; unsent tail audio may be lost. The 20-minute limit includes pauses. Coexistence with an official voice-input plugin is untested. AI configuration has no settings page in this version. No security audit or third-party availability warranty is implied.

### License

Plugin code: [MIT](LICENSE). Runtime dependencies: `sherpa-onnx-node` 2.0.4 (Apache-2.0, with platform binaries), `@deepseek-ai/schemastery` (MIT); build-only: `esbuild` 0.25.12 (MIT). The X-ASR / sherpa-onnx model weights are downloaded separately, are not redistributed here, and their upstream project marks Apache-2.0. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
