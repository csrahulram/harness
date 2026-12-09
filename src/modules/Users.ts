// Local accounts for the household: scrypt hashed passwords and a profile per person
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import path from "node:path";

const FILE = path.resolve("./workspace/users.json");
const TOKENS = path.resolve("./workspace/tokens.json");
const DAY = 24 * 60 * 60 * 1000;

export type Relation = { who: string; relation: string };

export type Profile = {
    displayName: string;
    relations: Relation[];
    notes: string[];
};

export type Account = {
    username: string;
    salt: string;
    hash: string;
    createdAt: string;
    profile: Profile;
};

type Store = { users: Record<string, Account> };

type Ticket = { username: string; expires: number };

// Kept on disk so a page refresh, or a dev restart, does not sign everyone out
const tokens: Map<string, Ticket> = (() => {
    try {
        const saved: Record<string, Ticket> = JSON.parse(readFileSync(TOKENS, "utf8"));
        const now = Date.now();
        return new Map(Object.entries(saved).filter(([, ticket]) => ticket.expires > now));
    } catch {
        return new Map();
    }
})();

function keep() {
    mkdirSync(path.dirname(TOKENS), { recursive: true });
    writeFileSync(TOKENS, JSON.stringify(Object.fromEntries(tokens), null, 2));
}

function load(): Store {
    try {
        return JSON.parse(readFileSync(FILE, "utf8"));
    } catch {
        return { users: {} };
    }
}

function save(store: Store) {
    mkdirSync(path.dirname(FILE), { recursive: true });
    writeFileSync(FILE, JSON.stringify(store, null, 2));
}

function clean(username: string) {
    return String(username ?? "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 32);
}

function hash(password: string, salt: string) {
    return scryptSync(password, salt, 64).toString("hex");
}

function count() {
    return Object.keys(load().users).length;
}

function create(username: string, password: string, displayName?: string) {
    const id = clean(username);
    if (id.length < 2) throw new Error("Username needs at least two letters or digits");
    if (String(password ?? "").length < 4) throw new Error("Password needs at least four characters");

    const store = load();
    if (store.users[id]) throw Object.assign(new Error("That username is taken"), { code: "taken" });

    const salt = randomBytes(16).toString("hex");
    store.users[id] = {
        username: id,
        salt,
        hash: hash(password, salt),
        createdAt: new Date().toISOString(),
        profile: { displayName: displayName?.trim() || id, relations: [], notes: [] },
    };

    save(store);
    return store.users[id]!;
}

function verify(username: string, password: string) {
    const account = load().users[clean(username)];
    if (!account) return null;

    const attempt = Buffer.from(hash(password, account.salt), "hex");
    const stored = Buffer.from(account.hash, "hex");
    if (attempt.length !== stored.length || !timingSafeEqual(attempt, stored)) return null;

    return account;
}

function issue(username: string) {
    const token = randomBytes(24).toString("hex");
    tokens.set(token, { username: clean(username), expires: Date.now() + 7 * DAY });
    keep();
    return token;
}

function whoami(token: string) {
    const entry = tokens.get(String(token ?? ""));
    if (!entry) return null;
    if (entry.expires < Date.now()) {
        tokens.delete(token);
        keep();
        return null;
    }
    return load().users[entry.username] ?? null;
}

function revoke(token: string) {
    if (tokens.delete(String(token ?? ""))) keep();
}

function profile(username: string) {
    return load().users[clean(username)]?.profile ?? null;
}

function setProfile(username: string, patch: Partial<Profile>) {
    const store = load();
    const account = store.users[clean(username)];
    if (!account) throw new Error("Unknown user");

    account.profile = {
        displayName: patch.displayName?.trim() || account.profile.displayName,
        relations: patch.relations ?? account.profile.relations,
        notes: patch.notes ?? account.profile.notes,
    };

    save(store);
    return account.profile;
}

function describe(username: string) {
    const account = load().users[clean(username)];
    if (!account) return "";

    const { displayName, relations, notes } = account.profile;
    const lines = [`You are talking to ${displayName} (username ${account.username}).`];

    if (relations.length) {
        lines.push(`Their household: ${relations.map(item => `${item.who} is their ${item.relation}`).join(", ")}.`);
    }
    if (notes.length) lines.push(`What you know about them: ${notes.join(" ")}`);

    return lines.join(" ");
}

export default { create, verify, issue, whoami, revoke, profile, setProfile, describe, count, clean, exists: () => existsSync(FILE) };
