// A long lived stream of build progress for whoever is watching the page.
import type { Request, Response } from "express";
import Progress from "../../modules/Progress.js";
import { current } from "./auth.js";

async function progress(request: Request, response: Response) {
    const user = current(request)?.username ?? "guest";

    response.setHeader("Content-Type", "text/event-stream");
    response.setHeader("Cache-Control", "no-cache");
    response.setHeader("Connection", "keep-alive");
    response.flushHeaders();

    const send = (payload: object) => response.write(`data: ${JSON.stringify(payload)}\n\n`);

    // A page that reloaded mid build rejoins where it left off
    for (const step of Progress.running(user)) send(step);

    const stop = Progress.subscribe(user, step => send(step));

    // Proxies drop a silent connection, so say something every half minute
    const beat = setInterval(() => response.write(": beat\n\n"), 30000);

    request.on("close", () => {
        clearInterval(beat);
        stop();
        response.end();
    });
}

export default progress;
