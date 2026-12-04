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

1. `api/modules/generate.ts` returns 503, it is a stub waiting for the default agent
2. No default agent yet. Create `src/agents/default/main.ts` extending `Agent`,
   point `generate.ts` at it, wire the chat enter key
3. `skills/image/main.ts` is unverified. Four assumptions to check once weights
   land: onnx input/output names, timestep dtype (int64 vs float32), whether raw
   ort-node accepts the webgpu execution provider, and the sigma value for turbo
4. `onnxruntime-node` is imported directly but is only a transitive dependency,
   add it to package.json
5. transformers.js has no diffusion pipeline, text to image needs onnxruntime-node
   wired by hand or an external backend
6. Device should become per role, not global, tiny classifiers may be faster on cpu

## 📌 Conventions

- One comment line at the top of a file, none inside
- Minimal, single purpose functions
- Run with `npm run dev` (tsx watch). Ports: chat 3000, dashboard 3100, api 3200
