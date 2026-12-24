// Groups the API routes and their handlers
import { Router } from "express";
import generate from "./modules/generate.js";
import stream from "./modules/stream.js";
import feedback from "./modules/feedback.js";
import { overview } from "./modules/insight.js";
import { signup, signin, signout, me, profile, household, identify } from "./modules/auth.js";
import history from "./modules/history.js";
import status from "./modules/status.js";
import queue from "./modules/queue.js";
import faces from "./modules/faces.js";
import corsAll from "./modules/cors.js";
import { sessions, session, removeSession, labelSession, memory } from "./modules/store.js";

const api = Router();

api.use(corsAll);

api.get("/status", status);
api.get("/household", household);
api.post("/signup", signup);
api.post("/signin", signin);
api.post("/signout", signout);
api.get("/me", me);
api.post("/profile", profile);

// Guests may chat. Signing in is what attaches the turns to a person.
api.post("/identify", identify);
api.get("/queue", queue);

// The expressions the face can wear, authored in rig.html
api.get("/faces", faces.get);
api.put("/faces", faces.put);
api.get("/overview", overview);
api.post("/generate", generate);
api.post("/stream", stream);
api.get("/history", history);
api.delete("/history", history);
api.post("/feedback", feedback);
api.get("/sessions", sessions);
api.get("/session", session);
api.delete("/session", removeSession);
api.patch("/session", labelSession);
api.get("/memory", memory);

export default api;
