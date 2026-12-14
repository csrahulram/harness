// Records how a turn went so weak sessions can be found later
import type { Request, Response } from "express";
import { SESSIONS } from "../../modules/Workspace.js";
import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { current } from "./auth.js";

const RATINGS = ["good", "normal", "bad"];

async function feedback(request: Request, response: Response) {
    const agent = String(request.body.agent ?? "default");
    const session = String(request.body.session ?? "");
    const rating = String(request.body.rating ?? "");
    const user = current(request)?.username ?? "guest";
    const note = String(request.body.note ?? "");
    const turn = Number(request.body.turn ?? 0);

    if (!session || !RATINGS.includes(rating)) {
        response.status(400).json({ error: `session and rating (${RATINGS.join(", ")}) are required` });
        return;
    }

    const safe = (value: string) => value.replace(/[^a-zA-Z0-9_.-]/g, "");
    const dir = path.join(SESSIONS, safe(agent), safe(session));

    try {
        await mkdir(dir, { recursive: true });
        await appendFile(
            path.join(dir, "feedback.jsonl"),
            JSON.stringify({ at: new Date().toISOString(), user, rating, note, turn }) + "\n",
        );
        response.json({ saved: true, rating });
    } catch (error) {
        response.status(500).json({ error: String(error) });
    }
}

export default feedback;
