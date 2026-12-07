# Agent Codebase Overview

## 📁 Project Structure
```
harness-master/
├── models/
│   └── onnx-community/Qwen3-0.6B-ONNX/   (q4f16 weights only)
├── src/
│   ├── abstract/
│   │   └── Agent.ts            base class every agent extends
│   ├── api/
│   │   ├── main.ts             router: /status, /generate
│   │   └── modules/            cors.ts, generate.ts, status.ts
│   ├── chat/                   served on :3000
│   ├── dashboard/              served on :3100 (websocket commands)
│   ├── modules/                CreateServer, CreateSocket, HandleCommand,
│   │                           ModelLoader, ModelDownloader
│   ├── skills/
│   │   └── image/main.ts       text to image skill (sketch, not runnable)
│   └── init.ts                 entry point
├── workspace/                  agent output lands here
└── .env                        LOCAL_MODEL_PATH
```

## 🧠 Architecture

Agents replaced workflows. `src/abstract/Agent.ts` is the single base class:

- `model` / `dtype` / `device` default to Qwen3-0.6B, q4f16, webgpu
- `load()` loads the model once and caches it
- `ask(messages)` one model call, prepends `system` when set
- `connect(...mcp)` and `teach(...skills)` register mcp servers and skills, chainable
- `skill(name)` looks one up
- abstract: `name` and `run(prompt)`

`Skill` is `{ name, description, run(input) }`. `Mcp` is `{ name, url }` and is data
only, nothing dials it yet.

## ✅ Done this session

- Removed `abstract/Workflow.ts` and `workflows/` entirely
- Added `abstract/Agent.ts`
- Sketched `skills/image/main.ts` (SD-Turbo, one step, onnxruntime-node)
- Benchmarked devices on the local RTX 4070 SUPER (12 GB)

## 📊 Device benchmark (Qwen3-0.6B, q4f16, 64 tokens)

| device | tok/s |
| ------ | ----- |
| webgpu | 78.3  |
| cpu    | 24.0  |
| dml    | 4.2   |

WebGPU works in node and is ~3.3x cpu. Do not use dml. The first ~20 tokens are
shader compilation, so short runs read as a cpu fallback when they are not.
Supported devices on win32: dml, webgpu, cpu. No cuda (linux x64 only).

## 🎯 Model shortlist (smallest with a usable ONNX export)

| role           | model                                   | size    | status            |
| -------------- | --------------------------------------- | ------- | ----------------- |
| thinking       | onnx-community/Qwen3-0.6B-ONNX          | 557 MB  | on disk           |
| coding         | reuse Qwen3-0.6B                        | 0       | ok at this size   |
| tool use       | reuse Qwen3-0.6B (native tool calling)  | 0       | ok                |
| memory         | Xenova/all-MiniLM-L6-v2                 | 23 MB   | proven onnx       |
| vision to text | HuggingFaceTB/SmolVLM-256M-Instruct     | 250 MB  | official onnx     |
| prompt hacking | Llama-Prompt-Guard-2-22M                | 25 MB   | gated, no onnx    |
| guard rails    | small moderation classifier             | 65-110  | verify onnx       |
| text to image  | SD-Turbo (+ TAESD decoder)              | ~1 GB   | needs own runtime |

Seven of eight roles fit under ~1.2 GB. Hammer2.1-0.5b was rejected: cc-by-nc-4.0
and no onnx export.

## 🚧 Open items

1. Conversation state lives on the single shared agent instance, so every tab
   talks to the same conversation and Clear wipes it for all. Key history by
   session id to fix
2. `recall()` is keyword overlap, not semantic. Swap in all-MiniLM-L6-v2 later
9. Nothing calls `remember()` yet, long term memory stays empty
10. No streaming. The face fakes talking with a typewriter; ollama would give
    real token by token output
3. `skills/image/main.ts` is unverified. Four assumptions to check once weights
   land: onnx input/output names, timestep dtype (int64 vs float32), whether raw
   ort-node accepts the webgpu execution provider, and the sigma value for turbo
4. `onnxruntime-node` is imported directly but is only a transitive dependency,
   add it to package.json
7. Chat hardcodes port 3200 through `location.hostname`, alternate API ports
   break the UI
8. Requests are serial, one model and one `/api/generate` at a time
5. transformers.js has no diffusion pipeline, text to image needs onnxruntime-node
   wired by hand or an external backend
6. Device should become per role, not global, tiny classifiers may be faster on cpu

## 🚀 Fresh machine

`npm run init` does the whole bootstrap: checks node, docker, the nvidia runtime
and ollama, creates the gitignored state (`.env` from `.env.example`, `models/`,
`workspace/sessions/`, `workspace/memory/`), runs `npm ci`, pulls the ollama
model, builds the image that matches the hardware and starts it. Flags:
`--no-run`, `--no-model`. No gpu falls back to the cpu image, no ollama falls
back to the local onnx backend.

It uses node builtins only, it has to run before `npm ci` exists. Node, Docker
Desktop and ollama still have to be installed by hand.

## 🐳 Docker

Execution runs in docker, data stays on the host through volume mounts
(`models/`, `workspace/`). There is no database, those two folders are the state.

| command | does |
| ------- | ---- |
| `npm run dev` | cpu container, live reload |
| `npm run dev:gpu` | cuda container, live reload |
| `npm run dev:local` | host native, webgpu |
| `npm run build` / `build:gpu` | build images |
| `npm test` | typecheck inside the container |
| `npm run deploy` | production image, detached |
| `npm run backup` / `restore` | host state to and from `backups/<stamp>/` |

Ports are the 5000 family: chat 5000, dashboard 5100, api 5200, set in
`src/init.ts` and mapped one to one. Overridable with `CHAT_PORT`,
`DASHBOARD_PORT`, `API_PORT`. Both front ends read the api port from a
`<meta name="api-port">` tag.

`tsx watch` cannot see host edits inside a container, windows to linux bind
mounts deliver no inotify events, so the container runs `nodemon --legacy-watch`
while the host keeps `tsx watch`.

## ⚡ CUDA in docker

| path | tok/s |
| ---- | ----- |
| host native, webgpu | 78.3 |
| container, cuda | 77.1 |
| container, cpu | 27.6 |

Two traps. `onnxruntime-node` reports cuda as `bundled: false`, the EP binaries
need `ONNXRUNTIME_NODE_INSTALL=cuda12`. That variant is labelled cuda12 but links
`libcudart.so.13`, so the base image must be CUDA 13
(`nvidia/cuda:13.0.1-cudnn-runtime-ubuntu24.04`). WebGPU does not work in the
container, no vulkan adapter. `AGENT_DEVICE` and `AGENT_DTYPE` pick device and
dtype without a code edit.

## 🙂 Chat face

`src/chat/` renders the logo as five stacked svg layers at different `translateZ`,
traced out of `MyLogo.fla` (CS6 xfl, one layer, quadratic edges in twips, chained
into 15 closed loops). The glasses frame is one even-odd path so the lenses are
real holes and the pupils sit between glass and rim.

`face.js` exposes `Face.set(mood)` and `Face.speak(text, write)`. Moods: idle,
listening, thinking, talking, happy, confused. Pupil travel is measured from the
lens bounding boxes at runtime.

## 🧠 Backends

`ask(messages, onToken?)` is the seam. `AGENT_BACKEND=local` runs transformers.js
on onnx, `ollama` talks http to the host daemon. Both report the same telemetry,
so they compare on identical prompts.

| path | model | tok/s |
| ---- | ----- | ----- |
| local, cuda in docker | Qwen3-0.6B onnx | 77.1 |
| ollama | qwen3:8b gguf | 78.8 |
| claude | claude code cli | subscription |

`AGENT_BACKEND=claude` shells out to `claude -p --output-format json`, which runs
on the Claude subscription, no api key. Do not pass `--bare`, it forces
`ANTHROPIC_API_KEY` and reports "Not logged in". The trace gains `cost`.

Thirteen times the parameters at the same speed, and turns are about 1s because
ollama reuses the prefix cache instead of re-encoding the history.

Ollama runs on the host, no container needed; the app reaches it through
`host.docker.internal` with `extra_hosts: host-gateway`. Env: `OLLAMA_URL`,
`OLLAMA_MODEL`, `AGENT_THINK` (false skips reasoning, "say hello" costs 9 tokens
instead of 174).

## 📡 Streaming

`POST /api/stream` sends server sent events. Ollama streams `message.thinking`
and `message.content` as separate channels, so the ui fills a collapsible
thinking panel while the face holds its thinking face, then streams the answer
while the jaw moves on real tokens. The face exposes `open()`, `feed(chunk)` and
`close()`; `speak()` remains as the non streaming fallback. The local backend
accepts the same callback and emits one chunk at the end.

Counting to three cost 113 tokens, 100 of them reasoning.

## 🛠️ Coding agent

`src/agents/coder/main.ts` writes a patch inside a throwaway git worktree and
then has to prove it. The agent gets `Read Write Edit Glob Grep` and **no Bash**:
it writes code, the gate runner executes. Nothing commits, pushes or publishes
yet.

`Worktree.create()` branches to `agent/task-<stamp>` under `.worktrees/`.
`Gates.run()` returns five checks: changed, guarded paths, ignored guards,
secrets, typecheck.

Guarded paths live in `src/modules/Gates.ts`, which is itself guarded, together
with `.env`, `.git/`, `.github/` and `Worktree.ts`.

Three traps found by attacking it:

1. Trimming the whole of `git status --porcelain` strips the leading space of the
   first line only, shifting that one path by a character. A first file edit to
   `.env` would have read as `env` and slipped the `startsWith` guard. Use
   `git diff --name-only HEAD`.
2. Git based gates cannot see gitignored files, so a written `.env` was invisible.
   The `ignored guards` check treats the existence of such a file in a fresh
   worktree as a violation.
3. A `node_modules` junction inside a worktree is deleted through by
   `git worktree remove --force`, which wiped the real `node_modules`. No junction
   is created now, resolution walks up to the repo, and `remove()` refuses a
   worktree that holds a `node_modules`.

## 💬 Chat and viewer

Chat on 5000 keeps a running conversation: the agent feeds `history()` into
`ask()` and records every turn as an episode. `DELETE /api/history` clears it.

The dashboard on 5100 browses what is on disk, there is no database. It reads
`/api/sessions`, `/api/session?agent=&id=`, `/api/memory` and refreshes every
four seconds: sessions in the sidebar, turns as cards, and the full trace with
elapsed time, tokens, tokens per second and collapsible thinking blocks.

First turn carries the model load, about 10s, later turns about 2s.

## 📌 Conventions

- One comment line at the top of a file, none inside
- Minimal, single purpose functions
- Run with `npm run dev` (tsx watch). Ports: chat 3000, dashboard 3100, api 3200
