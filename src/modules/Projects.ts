// One piece of work the harness is teaching itself to do, from the first
// question to the installed tool.
//
// A build is not a single turn. The agent asks, the person answers later,
// research runs for minutes, the build runs for more. That state has to live
// somewhere other than a conversation, and survive a restart.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";

import { PROJECTS as FILE } from "./Workspace.js";

export type Stage = "asking" | "researching" | "building" | "done" | "failed";

export type Project = {
    id: string;
    user: string;
    goal: string;
    stage: Stage;
    questions: string[];
    answers: string[];
    askedTurn?: number;
    findings?: string;
    spec?: string;
    tool?: string;
    note?: string;
    startedAt: string;
    endedAt?: string;
};

type Store = { projects: Project[] };

function load(): Store {
    try {
        return JSON.parse(readFileSync(FILE, "utf8"));
    } catch {
        return { projects: [] };
    }
}

function save(store: Store) {
    mkdirSync(path.dirname(FILE), { recursive: true });
    // Keep the last fifty, oldest dropped
    writeFileSync(FILE, JSON.stringify({ projects: store.projects.slice(-50) }, null, 2));
}

function open(user: string, goal: string) {
    const store = load();

    const project: Project = {
        id: randomUUID().slice(0, 8),
        user,
        goal,
        stage: "asking",
        questions: [],
        answers: [],
        startedAt: new Date().toISOString(),
    };

    store.projects.push(project);
    save(store);
    return project;
}

function update(id: string, patch: Partial<Project>) {
    const store = load();
    const project = store.projects.find(entry => entry.id === id);
    if (!project) return null;

    Object.assign(project, patch);
    if (patch.stage === "done" || patch.stage === "failed") project.endedAt = new Date().toISOString();

    save(store);
    return project;
}

function get(id: string) {
    return load().projects.find(entry => entry.id === id) ?? null;
}

// The one this person is in the middle of, if any
function current(user: string) {
    return load().projects
        .filter(entry => entry.user === user && entry.stage !== "done" && entry.stage !== "failed")
        .at(-1) ?? null;
}

function forUser(user: string) {
    return load().projects.filter(entry => entry.user === user);
}

// Told to the agent every turn, because a tool result from three turns ago
// is not something a small model reliably remembers to act on.
function hint(user: string) {
    const project = current(user);
    if (!project) return "";

    if (project.stage === "asking" && project.questions.length) {
        return [
            `You asked them these questions about building "${project.goal}":`,
            ...project.questions.map((question, at) => `${at + 1}. ${question}`),
            "The moment they reply to any of them, call answer_feature with what they said, in that order.",
            "Do not call plan_feature again for this.",
        ].join(" ");
    }

    if (project.stage === "researching" || project.stage === "building") {
        return `"${project.goal}" is being built right now (${project.stage}). Do not start it again and do not say it is finished.`;
    }

    return "";
}

export default { open, update, get, current, forUser, hint };
