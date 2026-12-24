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

import { SESSIONS as ROOT } from "../../modules/Workspace.js";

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

export async function overview(request: Request, response: Response) {
    const sessions = await walk();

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
        tools: installed,
        unusedTools: installed.filter(tool => !tool.calls).map(tool => tool.name),
        toolRepeats: repeats,
        mcpFailures,
        guardBlocks: guardBlocks.slice(-20).reverse(),
    });
}

