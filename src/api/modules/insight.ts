// Reads every trace on disk and answers the question the dashboard exists for:
// what is going wrong often enough to be worth fixing?
//
// Counting is easy; grouping is the useful part. One build failing on a
// typescript error is noise. The same error code failing four builds is a
// line missing from the brief we hand the coding model.
import type { Request, Response } from "express";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import tools from "../../tools/index.js";

import { SESSIONS as ROOT, PROJECTS } from "../../modules/Workspace.js";

type Entry = { type: string; at: string; data: any };

async function lines(file: string): Promise<Entry[]> {
    try {
        const raw = await readFile(file, "utf8");
        return raw.split("\n").filter(Boolean).map(line => JSON.parse(line));
    } catch {
        return [];
    }
}

async function folders(dir: string) {
    try {
        const entries = await readdir(dir, { withFileTypes: true });
        return entries.filter(entry => entry.isDirectory()).map(entry => entry.name);
    } catch {
        return [];
    }
}

type Walk = { agent: string; id: string; meta: any; traces: Entry[]; votes: any[] };

async function walk(): Promise<Walk[]> {
    const all: Walk[] = [];

    for (const agent of await folders(ROOT)) {
        for (const id of await folders(path.join(ROOT, agent))) {
            const dir = path.join(ROOT, agent, id);
            all.push({
                agent,
                id,
                meta: JSON.parse(await readFile(path.join(dir, "session.json"), "utf8").catch(() => "{}")),
                traces: await lines(path.join(dir, "trace.jsonl")),
                votes: await lines(path.join(dir, "feedback.jsonl")),
            });
        }
    }

    return all;
}

async function projects() {
    try {
        return JSON.parse(await readFile(PROJECTS, "utf8")).projects ?? [];
    } catch {
        return [];
    }
}

// What actually went wrong, reduced to something countable
function signature(text: string) {
    const raw = String(text ?? "");

    const ts = raw.match(/error (TS\d+)/);
    if (ts) return `typescript ${ts[1]}`;

    const gate = raw.match(/^(\w[\w ]+):/);
    if (gate) return gate[1]!.trim();

    return raw.slice(0, 60) || "unknown";
}

// One line of advice per failure we understand. Anything unrecognised is
// reported as itself rather than dressed up.
const ADVICE: Record<string, string> = {
    "typescript TS2834": "Relative imports need a .js extension under node16 resolution. Add it to the pitfalls in Builder's brief.",
    "typescript TS2769": "An options object of string literals widened to string. The pitfalls list covers this: check the model is being shown it.",
    "typescript TS7006": "A parameter had an implicit any. The pitfalls list covers this.",
    "typescript TS2307": "An import could not be resolved. Usually the worktree is missing an uncommitted file.",
    typecheck: "The generated file did not compile. Read the attempt on its branch.",
    "ignored guards": "A file git cannot see appeared in the worktree. Look at it before anything else.",
    "guarded paths": "The coding model tried to edit a protected file.",
    secrets: "Something that looks like a key reached a patch. Check it before deleting the branch.",
};

export async function overview(request: Request, response: Response) {
    const sessions = await walk();
    const plans = await projects();

    const toolCalls: Record<string, { calls: number; failed: number; totalMs: number; lastAt?: string }> = {};
    const guardBlocks: any[] = [];
    const speeds: number[] = [];
    let steps = 0;
    let repeats = 0;
    let mcpFailures = 0;

    for (const session of sessions) {
        steps += session.traces.length;

        for (const entry of session.traces) {
            if (entry.type === "tool.done" || entry.type === "tool.failed") {
                const name = entry.data?.tool ?? "unknown";
                const seen = toolCalls[name] ?? (toolCalls[name] = { calls: 0, failed: 0, totalMs: 0 });
                seen.calls++;
                seen.totalMs += entry.data?.durationMs ?? 0;
                seen.lastAt = entry.at;
                if (entry.type === "tool.failed") seen.failed++;
            }

            if (entry.type === "tool.repeat") repeats++;
            if (entry.type === "mcp.failed") mcpFailures++;

            if (entry.type.startsWith("guard.") && entry.data?.verdict === "block") {
                guardBlocks.push({
                    at: entry.at,
                    user: session.meta?.user ?? "guest",
                    where: entry.type.replace("guard.", ""),
                    risk: entry.data?.risk,
                    rules: (entry.data?.hits ?? []).map((hit: any) => hit.rule),
                });
            }

            if (entry.type === "model.call.done" && entry.data?.tokensPerSecond) {
                speeds.push(entry.data.tokensPerSecond);
            }
        }
    }

    const votes = sessions.flatMap(session => session.votes);
    const tally = { good: 0, normal: 0, bad: 0 };
    for (const vote of votes) if (vote.rating in tally) tally[vote.rating as keyof typeof tally]++;

    const built = plans.filter((plan: any) => plan.stage === "done");
    const lost = plans.filter((plan: any) => plan.stage === "failed");

    // The whole point: which failures repeat
    const grouped: Record<string, { count: number; advice: string; examples: string[] }> = {};
    for (const plan of lost) {
        const key = signature(plan.note ?? "");
        const seen = grouped[key] ?? (grouped[key] = { count: 0, advice: ADVICE[key] ?? "", examples: [] });
        seen.count++;
        if (seen.examples.length < 3) seen.examples.push(plan.goal);
    }

    const installed = tools.map(tool => ({
        name: tool.name,
        calls: toolCalls[tool.name]?.calls ?? 0,
        failed: toolCalls[tool.name]?.failed ?? 0,
        avgMs: toolCalls[tool.name]?.calls
            ? Math.round(toolCalls[tool.name]!.totalMs / toolCalls[tool.name]!.calls)
            : null,
        lastAt: toolCalls[tool.name]?.lastAt ?? null,
    })).sort((a, b) => b.calls - a.calls);

    response.json({
        sessions: sessions.length,
        steps,
        users: new Set(sessions.map(session => session.meta?.user ?? "guest")).size,
        feedback: tally,
        badSessions: sessions.filter(session => session.votes.some(vote => vote.rating === "bad")).length,
        unrated: sessions.filter(session => !session.votes.length).length,
        medianTokensPerSecond: speeds.length
            ? +speeds.sort((a, b) => a - b)[Math.floor(speeds.length / 2)]!.toFixed(1)
            : null,
        builds: { attempted: plans.length, built: built.length, failed: lost.length },
        failures: Object.entries(grouped)
            .map(([reason, detail]) => ({ reason, ...detail }))
            .sort((a, b) => b.count - a.count),
        tools: installed,
        unusedTools: installed.filter(tool => !tool.calls).map(tool => tool.name),
        toolRepeats: repeats,
        mcpFailures,
        guardBlocks: guardBlocks.slice(-20).reverse(),
    });
}

export async function plans(request: Request, response: Response) {
    const all = await projects();
    response.json([...all].reverse());
}
