// Keeps one conversation per user instead of one for the whole process
import DefaultAgent from "../agents/default/main.js";
import type { Agent } from "../abstract/Agent.js";
import Users from "./Users.js";
import Projects from "./Projects.js";

const agents = new Map<string, Agent>();

function clean(user: string) {
    return (user || "anonymous").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40) || "anonymous";
}

function forUser(user: string, signedIn = false) {
    const id = clean(user);

    if (!agents.has(id)) {
        const agent = DefaultAgent.spawn();
        agent.user = id;
        agents.set(id, agent);
    }

    const agent = agents.get(id)!;
    agent.about = [Users.describe(id), Projects.hint(id)].filter(Boolean).join(" ");
    agent.signedIn = signedIn;
    return agent;
}

function drop(user: string) {
    agents.delete(clean(user));
}

function list() {
    return [...agents.entries()].map(([user, agent]) => ({ user, session: agent.session, turns: agent.history().length }));
}

export default { forUser, drop, list };
