// Reads the on disk session traces, episodes and long term memory
import type { Request, Response } from "express";
import { readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

import { SESSIONS as ROOT, LONG_TERM } from "../../modules/Workspace.js";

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

// agent and id arrive from the query string and become a path, so they are
// resolved and then checked to be inside the sessions root. Without this,
// id=../../.. would reach anywhere the process can write.
function dirFor(agent: string, id: string) {
    if (!agent || !id) return null;

    const root = path.resolve(ROOT);
    const dir = path.resolve(root, agent, id);

    // Must be a grandchild of the root: <root>/<agent>/<id>, nothing else.
    if (path.dirname(path.dirname(dir)) !== root) return null;

    return dir;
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
                label: meta.label ?? null,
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
    const dir = dirFor(agent, id);

    if (!dir) {
        response.status(400).json({ error: "Bad session" });
        return;
    }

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


// Throws the whole folder away: trace, episodes, feedback and meta. There is
// no undo and nothing is kept, which is what "delete" should mean.
export async function removeSession(request: Request, response: Response) {
    const dir = dirFor(String(request.query.agent ?? ""), String(request.query.id ?? ""));

    if (!dir) {
        response.status(400).json({ error: "Bad session" });
        return;
    }

    try {
        await stat(dir);
    } catch {
        response.status(404).json({ error: "Unknown session" });
        return;
    }

    await rm(dir, { recursive: true, force: true });
    response.json({ deleted: true });
}

// A name for a session, because a timestamp is hard to tell from another
// timestamp. It lives in session.json beside what the run recorded itself.
export async function labelSession(request: Request, response: Response) {
    const dir = dirFor(String(request.query.agent ?? ""), String(request.query.id ?? ""));

    if (!dir) {
        response.status(400).json({ error: "Bad session" });
        return;
    }

    const label = String(request.body?.label ?? "").trim().slice(0, 80);
    const file = path.join(dir, "session.json");

    let meta: Record<string, unknown>;
    try {
        meta = JSON.parse(await readFile(file, "utf8"));
    } catch {
        response.status(404).json({ error: "Unknown session" });
        return;
    }

    // An empty name clears it rather than storing "".
    if (label) meta.label = label;
    else delete meta.label;

    await writeFile(file, JSON.stringify(meta, null, 2));
    response.json({ label: label || null });
}

export async function memory(request: Request, response: Response) {
    response.json(await lines(LONG_TERM));
}
