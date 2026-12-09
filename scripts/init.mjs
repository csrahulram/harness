// Bootstraps a fresh clone: checks tools, creates state, installs, builds and runs
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, copyFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const SKIP_RUN = process.argv.includes("--no-run");
const SKIP_MODEL = process.argv.includes("--no-model");
const MODEL = process.env.OLLAMA_MODEL ?? "qwen3:8b";

const run = (command, args, options = {}) =>
    spawnSync([command, ...args].join(" "), { stdio: "inherit", shell: true, ...options });

const quiet = (command, args) =>
    spawnSync(command, args, { encoding: "utf8" });

const ok = text => console.log(`  ok    ${text}`);
const warn = text => console.log(`  warn  ${text}`);
const step = text => console.log(`\n${text}`);

function has(command, args = ["--version"]) {
    const result = quiet(command, args);
    return result.status === 0 ? (result.stdout || result.stderr).trim().split("\n")[0] : null;
}

step("Checking tools");

const node = process.versions.node;
const major = Number(node.split(".")[0]);
if (major < 20) {
    console.error(`  Node ${node} is too old, need 20 or newer`);
    process.exit(1);
}
ok(`node ${node}`);

const docker = has("docker");
if (!docker) {
    console.error("  docker not found. Install Docker Desktop, then run npm run init again");
    process.exit(1);
}
ok(docker);

const gpu = quiet("docker", ["info", "--format", "{{json .Runtimes}}"]).stdout?.includes("nvidia");
gpu ? ok("nvidia container runtime available") : warn("no nvidia runtime, falling back to the cpu image");

const ollama = has("ollama");
ollama ? ok(ollama) : warn("ollama not found, the local onnx backend will be used instead");

step("Preparing state");

for (const folder of ["models", "workspace", "workspace/sessions", "workspace/memory"]) {
    if (!existsSync(folder)) {
        mkdirSync(folder, { recursive: true });
        ok(`created ${folder}/`);
    } else ok(`${folder}/ exists`);
}

if (!existsSync(".env")) {
    existsSync(".env.example")
        ? copyFileSync(".env.example", ".env")
        : writeFileSync(".env", 'LOCAL_MODEL_PATH="./models"\n');
    ok("created .env");
} else ok(".env exists");

step("Installing dependencies");
if (run("npm", ["ci"]).status !== 0) {
    console.error("  npm ci failed");
    process.exit(1);
}

if (ollama && !SKIP_MODEL) {
    step(`Pulling ${MODEL} (skip with --no-model)`);
    const tags = quiet("ollama", ["list"]).stdout ?? "";
    if (tags.includes(MODEL)) ok(`${MODEL} already pulled`);
    else if (run("ollama", ["pull", MODEL]).status !== 0) warn(`could not pull ${MODEL}, the local backend still works`);
}

const service = gpu ? "gpu" : "dev";

step(`Building the ${service} image`);
if (run("docker", ["compose", "build", service]).status !== 0) {
    console.error("  build failed");
    process.exit(1);
}

step("Ready");
console.log(`  backend  ${ollama ? `ollama (${MODEL})` : "local onnx"}`);
console.log(`  service  ${service}${gpu ? " with cuda" : " on cpu"}`);
console.log("  chat     http://localhost:5000");
console.log("  viewer   http://localhost:5100");
console.log("  api      http://localhost:5200\n");

if (SKIP_RUN) {
    console.log(`Start it with: npm run ${gpu ? "dev:gpu" : "dev"}\n`);
    process.exit(0);
}

const env = { ...process.env, AGENT_PROVIDER: ollama ? "ollama" : "local", OLLAMA_MODEL: MODEL };
run("docker", ["compose", "up", service], { env });
