// Groups the API routes and their handlers
import { Router } from "express";
import generate from "./modules/generate.js";
import stream from "./modules/stream.js";
import history from "./modules/history.js";
import status from "./modules/status.js";
import corsAll from "./modules/cors.js";
import { sessions, session, memory } from "./modules/store.js";

const api = Router();

api.use(corsAll);

api.get("/status", status);
api.post("/generate", generate);
api.post("/stream", stream);
api.get("/history", history);
api.delete("/history", history);
api.get("/sessions", sessions);
api.get("/session", session);
api.get("/memory", memory);

export default api;
