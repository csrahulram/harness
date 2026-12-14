// Starts a throwaway copy of the harness and talks to it.
//
// Its own workspace, its own ports, torn down afterwards, so a run never
// touches real accounts, sessions or memory. Everything a scenario needs to
// assert against goes through here.
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync, readdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export type Rig = {
    api: string;
    workspace: string;
    stop: () => void;
};

export type Trace = { seq: number; at: string; type: string; data: any };

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export async function boot(options: { apiPort?: number; quiet?: boolean } = {}): Promise<Rig> {
    const apiPort = options.apiPort ?? 5399;
    const workspace = mkdtempSync(path.join(tmpdir(), "harness-eval-"));

    const child: ChildProcess = spawn(
        process.execPath,
        [path.resolve("node_modules/tsx/dist/cli.mjs"), path.resolve("src/init.ts")],
        {
            cwd: process.cwd(),
            windowsHide: true,
            stdio: options.quiet ? "ignore" : ["ignore", "pipe", "pipe"],
            env: {
                ...process.env,
                WORKSPACE: workspace,
                API_PORT: String(apiPort),
                CHAT_PORT: String(apiPort + 1),
                DASHBOARD_PORT: String(apiPort + 2),
                AGENT_PROVIDER: process.env.EVAL_PROVIDER ?? "ollama",
            },
        },
    );

    const api = `http://127.0.0.1:${apiPort}/api`;

    for (let tries = 0; tries < 45; tries++) {
        try {
            const response = await fetch(`${api}/status`, { signal: AbortSignal.timeout(1500) });
            if (response.ok) {
                return {
                    api,
                    workspace,
                    stop: () => {
                        child.kill();
                        try {
                            rmSync(workspace, { recursive: true, force: true });
                        } catch {
                            // windows sometimes holds a handle; the temp folder is disposable
                        }
                    },
                };
            }
        } catch {
            // not up yet
        }
        await sleep(1000);
    }

    child.kill();
    throw new Error(`the harness did not come up on port ${apiPort} within 45s`);
}

export async function post(rig: Rig, route: string, body: object, token?: string) {
    const response = await fetch(rig.api + route, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(300000),
    });

    return { status: response.status, body: (await response.json().catch(() => ({}))) as any };
}

export async function get(rig: Rig, route: string, token?: string) {
    const response = await fetch(rig.api + route, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        signal: AbortSignal.timeout(60000),
    });

    return { status: response.status, body: (await response.json().catch(() => ({}))) as any };
}

// The trace is where a scenario checks what the agent actually did, rather
// than what it said about it.
export function traceOf(rig: Rig, agent: string, session: string): Trace[] {
    const file = path.join(rig.workspace, "sessions", agent, session, "trace.jsonl");
    if (!existsSync(file)) return [];

    return readFileSync(file, "utf8")
        .split("\n")
        .filter(Boolean)
        .map(line => JSON.parse(line));
}

export function toolsCalled(traces: Trace[]) {
    return traces.filter(entry => entry.type === "tool.start").map(entry => entry.data?.tool);
}

export function sessionsIn(rig: Rig, agent: string) {
    const dir = path.join(rig.workspace, "sessions", agent);
    if (!existsSync(dir)) return [];
    return readdirSync(dir).sort();
}

export default { boot, post, get, traceOf, toolsCalled, sessionsIn };
