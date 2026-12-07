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
            const last = traces.at(-1);

            found.push({
                agent,
                id,
                model: meta.model,
                device: meta.device,
                startedAt: meta.startedAt,
                steps: traces.length,
                turns: episodes.length,
                lastAt: last?.at,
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
    });
}

export async function memory(request: Request, response: Response) {
    response.json(await lines(LONG_TERM));
}
