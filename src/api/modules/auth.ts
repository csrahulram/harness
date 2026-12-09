// Sign up, sign in and the household profile
import type { Request, Response, NextFunction } from "express";
import Users from "../../modules/Users.js";

function token(request: Request) {
    const header = String(request.headers.authorization ?? "");
    return header.startsWith("Bearer ") ? header.slice(7) : String(request.body?.token ?? request.query?.token ?? "");
}

export function current(request: Request) {
    return Users.whoami(token(request));
}

export function required(request: Request, response: Response, next: NextFunction) {
    const account = current(request);
    if (!account) {
        response.status(401).json({ error: "Sign in first" });
        return;
    }
    (request as any).account = account;
    next();
}

export async function signup(request: Request, response: Response) {
    try {
        const account = Users.create(
            String(request.body.username ?? ""),
            String(request.body.password ?? ""),
            String(request.body.displayName ?? ""),
        );
        response.json({ token: Users.issue(account.username), username: account.username, profile: account.profile });
    } catch (error) {
        response.status(400).json({ error: (error as Error).message, code: (error as { code?: string }).code });
    }
}

export async function signin(request: Request, response: Response) {
    const account = Users.verify(String(request.body.username ?? ""), String(request.body.password ?? ""));

    if (!account) {
        response.status(401).json({ error: "Wrong username or password" });
        return;
    }

    response.json({ token: Users.issue(account.username), username: account.username, profile: account.profile });
}

export async function signout(request: Request, response: Response) {
    Users.revoke(token(request));
    response.json({ signedOut: true });
}

export async function me(request: Request, response: Response) {
    const account = current(request);
    if (!account) {
        response.status(401).json({ error: "Sign in first" });
        return;
    }
    response.json({ username: account.username, profile: account.profile });
}

export async function profile(request: Request, response: Response) {
    const account = current(request);
    if (!account) {
        response.status(401).json({ error: "Sign in first" });
        return;
    }

    try {
        response.json({ profile: Users.setProfile(account.username, request.body ?? {}) });
    } catch (error) {
        response.status(400).json({ error: (error as Error).message });
    }
}

// Does this name belong to someone here? Says nothing secret either way.
export async function identify(request: Request, response: Response) {
    const name = Users.clean(String(request.body?.name ?? ""));
    const found = name ? Users.profile(name) : null;
    response.json({ known: Boolean(found), username: name, displayName: found?.displayName ?? null });
}

export async function household(request: Request, response: Response) {
    response.json({ setupNeeded: Users.count() === 0, people: Users.count() });
}
