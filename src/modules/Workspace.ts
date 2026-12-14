// Where everything the harness remembers lives.
//
// One place decides it, so an eval run can point at a throwaway folder and
// never touch the accounts, sessions and memory you actually care about.
import path from "node:path";

export const WORKSPACE = path.resolve(process.env.WORKSPACE ?? "./workspace");

export const inWorkspace = (...parts: string[]) => path.join(WORKSPACE, ...parts);

export const SESSIONS = inWorkspace("sessions");
export const LONG_TERM = inWorkspace("memory", "long-term.jsonl");
export const USERS = inWorkspace("users.json");
export const TOKENS = inWorkspace("tokens.json");
export const PROJECTS = inWorkspace("projects.json");
export const IMAGES = inWorkspace("images");

export default { WORKSPACE, inWorkspace, SESSIONS, LONG_TERM, USERS, TOKENS, PROJECTS, IMAGES };
