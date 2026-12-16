// The recorded expressions.
//
// An expression is a set of offsets from the drawn face: for each rigged
// path, which points moved and by how much. They are authored by dragging
// points around in rig.html and they live in the workspace with everything
// else, because they are something the household made rather than something
// the code ships with.
//
// Nothing here knows what an expression means. It is a store.
import type { Request, Response } from "express";
import fs from "node:fs";
import path from "node:path";
import { inWorkspace } from "../../modules/Workspace.js";

const FACES = inWorkspace("faces.json");

// A target is which points of which paths moved, and by how much.
type Target = Record<string, Record<string, [number, number]>>;

// A take is shapes and the times they happen at.
type Key = { at: number; shape: Target };
type Take = { length: number; keys: Key[] };

type Stored = {
    faces: Record<string, Target>;
    takes: Record<string, Take>;
};

const empty = (): Stored => ({ faces: {}, takes: {} });

function load(): Stored {
    try {
        const read = JSON.parse(fs.readFileSync(FACES, "utf8"));
        // The first version of this file was a bare map of expressions.
        if (read && typeof read === "object" && !read.faces && !read.takes) {
            return { faces: read as Record<string, Target>, takes: {} };
        }
        return { faces: read.faces ?? {}, takes: read.takes ?? {} };
    } catch {
        // Not there yet, or not readable. An empty set is the honest answer:
        // the face falls back to neutral and the page still works.
        return empty();
    }
}

function get(request: Request, response: Response) {
    response.json(load());
}

// The whole set at once. These are small — a few hundred numbers — and they
// are edited as a set, so there is nothing to gain from patching one at a
// time and a consistency problem to lose.
// Every expression must be an object of paths, each an object of point
// index to a pair of numbers. Bad data here would show up as a broken face
// rather than an error, which is much harder to work out.
function checkTarget(target: unknown, where: string): string | null {
    if (!target || typeof target !== "object" || Array.isArray(target)) return `${where} is not an object`;

    for (const [part, deltas] of Object.entries(target as Target)) {
        if (!deltas || typeof deltas !== "object") return `${where}.${part} is not an object`;

        for (const [index, delta] of Object.entries(deltas)) {
            const pair = Array.isArray(delta)
                && delta.length === 2
                && delta.every(n => typeof n === "number" && Number.isFinite(n));
            if (!pair) return `${where}.${part}[${index}] is not a pair of numbers`;
        }
    }

    return null;
}

function put(request: Request, response: Response) {
    const body = request.body;

    if (!body || typeof body !== "object" || Array.isArray(body)) {
        response.status(400).json({ error: "Expected an object" });
        return;
    }

    // Accepts the old bare-map shape too, so a page that has not been
    // reloaded since the takes were added does not lose someone's work.
    const faces: Record<string, Target> = body.faces ?? (body.takes ? {} : body);
    const takes: Record<string, Take> = body.takes ?? {};

    for (const [name, target] of Object.entries(faces)) {
        const wrong = checkTarget(target, `faces.${name}`);
        if (wrong) { response.status(400).json({ error: wrong }); return; }
    }

    for (const [name, take] of Object.entries(takes)) {
        if (!take || !Array.isArray(take.keys) || typeof take.length !== "number") {
            response.status(400).json({ error: `Take "${name}" needs a length and a list of keys` });
            return;
        }

        for (const [at, keyed] of take.keys.entries()) {
            if (typeof keyed?.at !== "number" || !Number.isFinite(keyed.at)) {
                response.status(400).json({ error: `takes.${name}.keys[${at}] has no time` });
                return;
            }
            const wrong = checkTarget(keyed.shape, `takes.${name}.keys[${at}].shape`);
            if (wrong) { response.status(400).json({ error: wrong }); return; }
        }
    }

    fs.mkdirSync(path.dirname(FACES), { recursive: true });
    fs.writeFileSync(FACES, JSON.stringify({ faces, takes }, null, 2));

    response.json({ faces: Object.keys(faces).length, takes: Object.keys(takes).length });
}

export default { get, put };
