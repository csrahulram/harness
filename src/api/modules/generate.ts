// Handles the generate route
import type { Request, Response } from "express";
import agent from "../../agents/default/main.js";

async function generate(request: Request, response: Response) {
    const prompt = String(request.body.prompt ?? "").trim();

    if (!prompt) {
        response.status(400).json({ error: "Prompt is empty" });
        return;
    }

    try {
        const text = await agent.run(prompt);
        response.json({ text, agent: agent.name, session: agent.session, turns: agent.history().length });
    } catch (error) {
        response.status(500).json({ error: String(error) });
    }
}

export default generate;
