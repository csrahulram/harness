// Streams a turn to the browser as server sent events
import type { Request, Response } from "express";
import Roster from "../../modules/Roster.js";
import { current } from "./auth.js";

async function stream(request: Request, response: Response) {
    const prompt = String(request.body.prompt ?? "").trim();
    const account = current(request);
    const agent = Roster.forUser(account?.username ?? "guest", Boolean(account));

    if (!prompt) {
        response.status(400).json({ error: "Prompt is empty" });
        return;
    }

    response.setHeader("Content-Type", "text/event-stream");
    response.setHeader("Cache-Control", "no-cache");
    response.setHeader("Connection", "keep-alive");
    response.flushHeaders();

    const send = (event: object) => response.write(`data: ${JSON.stringify(event)}\n\n`);

    try {
        const answer = await agent.run(prompt, chunk => send(chunk));
        const last = agent.steps().filter(step => step.type === "model.call.done").at(-1);

        send({
            done: true,
            answer,
            agent: agent.name,
            user: agent.user,
            session: agent.session,
            turns: agent.history().length,
            tokens: last?.data.tokens,
            tokensPerSecond: last?.data.tokensPerSecond,
            directives: (agent as any).directives ?? [],
        });
    } catch (error) {
        send({ error: String(error) });
    }

    response.end();
}

export default stream;
