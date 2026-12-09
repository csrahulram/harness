// Handles the generate route
import type { Request, Response } from "express";
import Roster from "../../modules/Roster.js";
import { current } from "./auth.js";

async function generate(request: Request, response: Response) {
    const prompt = String(request.body.prompt ?? "").trim();
    const account = current(request);
    const agent = Roster.forUser(account?.username ?? "guest", Boolean(account));

    if (!prompt) {
        response.status(400).json({ error: "Prompt is empty" });
        return;
    }

    try {
        const text = await agent.run(prompt);
        response.json({ text, agent: agent.name, user: agent.user, session: agent.session, turns: agent.history().length, directives: (agent as any).directives ?? [] });
    } catch (error) {
        response.status(500).json({ error: String(error) });
    }
}

export default generate;
