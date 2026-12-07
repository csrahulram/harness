// Reads and clears the running conversation
import type { Request, Response } from "express";
import agent from "../../agents/default/main.js";

async function history(request: Request, response: Response) {
    if (request.method === "DELETE") {
        agent.forget();
        response.json({ cleared: true, session: agent.session });
        return;
    }

    response.json({ agent: agent.name, session: agent.session, messages: agent.history() });
}

export default history;
