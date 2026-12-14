// What the model queue looks like right now.
//
// One GPU means calls take turns. This is how a page, or an eval, can see
// who is running, who is waiting and how long the waits have been.
import type { Request, Response } from "express";
import scheduler from "../../modules/Scheduler.js";

async function queue(request: Request, response: Response) {
    response.json(scheduler.state());
}

export default queue;
