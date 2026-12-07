// Reads and clears the running conversation
import type { Request, Response } from "express";
import Roster from "../../modules/Roster.js";
import { current } from "./auth.js";

async function history(request: Request, response: Response) {
    const who = current(request)?.username ?? "anonymous";
    const agent = Roster.forUser(who);
    if (request.method === "DELETE") {
        agent.forget();
        response.json({ cleared: true, session: agent.session });
        return;
    }

    response.json({ agent: agent.name, user: agent.user, session: agent.session, messages: agent.history() });
}

export default history;
