// Reads the on disk session traces, episodes and long term memory
import type { Request, Response } from "express";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";

const ROOT = path.resolve("./workspace/sessions");
const LONG_TERM = path.resolve("./workspace/memory/long-term.jsonl");

async function lines(file: string) {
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

export async function sessions(request: Request, response: Response) {
    const found = [];

    for (const agent of await folders(ROOT)) {
        for (const id of await folders(path.join(ROOT, agent))) {
            const dir = path.join(ROOT, agent, id);
            const meta = (await lines(path.join(dir, "session.json")))[0]
                ?? JSON.parse(await readFile(path.join(dir, "session.json"), "utf8").catch(() => "{}"));
            const traces = await lines(path.join(dir, "trace.jsonl"));
            const episodes = await lines(path.join(dir, "episodes.jsonl"));
            const votes = await lines(path.join(dir, "feedback.jsonl"));
            const last = traces.at(-1);

            const started = meta.startedAt ? Date.parse(meta.startedAt) : null;
            const ended = last?.at ? Date.parse(last.at) : null;

            const tally = { good: 0, normal: 0, bad: 0 };
            for (const vote of votes) if (vote.rating in tally) tally[vote.rating as keyof typeof tally]++;

            const spend = traces
                .filter(entry => entry.type === "model.call.done")
                .reduce((total, entry) => total + (entry.data?.cost ?? 0), 0);

            found.push({
                agent,
                id,
                user: meta.user ?? "anonymous",
                provider: meta.provider ?? meta.backend ?? null,
                engine: meta.engine ?? meta.model ?? null,
                device: meta.device,
                startedAt: meta.startedAt,
                lastAt: last?.at,
                durationMs: started && ended ? ended - started : null,
                steps: traces.length,
                turns: episodes.length,
                feedback: tally,
                verdict: tally.bad > 0 ? "bad" : tally.good > 0 ? "good" : votes.length ? "normal" : "unrated",
                cost: +spend.toFixed(4),
            });
        }
    }

    response.json(found.sort((a, b) => b.id.localeCompare(a.id)));
}

export async function session(request: Request, response: Response) {
    const agent = String(request.query.agent ?? "");
    const id = String(request.query.id ?? "");
    const dir = path.join(ROOT, agent, id);

    try {
        await stat(dir);
    } catch {
        response.status(404).json({ error: "Unknown session" });
        return;
    }

    response.json({
        agent,
        id,
        meta: JSON.parse(await readFile(path.join(dir, "session.json"), "utf8").catch(() => "{}")),
        traces: await lines(path.join(dir, "trace.jsonl")),
        episodes: await lines(path.join(dir, "episodes.jsonl")),
        feedback: await lines(path.join(dir, "feedback.jsonl")),
    });
}

export async function memory(request: Request, response: Response) {
    response.json(await lines(LONG_TERM));
}
