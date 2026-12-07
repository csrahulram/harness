// Groups the API routes and their handlers
import { Router } from "express";
import generate from "./modules/generate.js";
import stream from "./modules/stream.js";
import feedback from "./modules/feedback.js";
import { signup, signin, signout, me, profile, household, required } from "./modules/auth.js";
import history from "./modules/history.js";
import status from "./modules/status.js";
import corsAll from "./modules/cors.js";
import { sessions, session, memory } from "./modules/store.js";

const api = Router();

api.use(corsAll);

api.get("/status", status);
api.get("/household", household);
api.post("/signup", signup);
api.post("/signin", signin);
api.post("/signout", signout);
api.get("/me", me);
api.post("/profile", profile);

api.post("/generate", required, generate);
api.post("/stream", required, stream);
api.get("/history", required, history);
api.delete("/history", required, history);
api.post("/feedback", required, feedback);
api.get("/sessions", sessions);
api.get("/session", session);
api.get("/memory", memory);

export default api;
