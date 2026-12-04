// Handles the generate route
import type { Request, Response } from "express";

async function generate(request: Request, response: Response) {
    const prompt = String(request.body.prompt ?? "");
    response.status(503).json({ error: "No agent wired yet", prompt });
}

export default generate;
