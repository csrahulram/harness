// Checks a worktree before anything is allowed to leave it
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import Worktree, { type Work } from "./Worktree.js";

export const GUARDED = [
    ".env",
    ".git/",
    ".github/",
    "src/modules/Gates.ts",
    "src/modules/Worktree.ts",
];

const SECRETS = [/sk-[A-Za-z0-9]{16,}/, /ghp_[A-Za-z0-9]{20,}/, /AKIA[0-9A-Z]{16}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/];

export type Gate = { name: string; ok: boolean; detail: string };

function shell(command: string, args: string[], cwd: string) {
    const result = spawnSync(command, args, { cwd, encoding: "utf8", shell: true });
    return {
        ok: result.status === 0,
        output: `${result.stdout ?? ""}${result.stderr ?? ""}`.trim(),
    };
}

async function run(work: Work): Promise<Gate[]> {
    const gates: Gate[] = [];
    const { files, patch } = Worktree.changes(work);

    gates.push({
        name: "changed",
        ok: files.length > 0,
        detail: files.length ? files.join(", ") : "the agent changed nothing",
    });

    const slash = String.fromCharCode(92);
    const touched = files.filter(file => GUARDED.some(guard => file.split(slash).join("/").startsWith(guard)));
    gates.push({
        name: "guarded paths",
        ok: touched.length === 0,
        detail: touched.length ? `tried to edit ${touched.join(", ")}` : "no guarded path touched",
    });

    // A guarded file that git tracks is simply checked out, which is fine.
    // The danger is one git cannot see: a planted .env is invisible to every
    // diff based check above, so existence plus untracked is the violation.
    const untracked = (file: string) =>
        !shell("git", ["ls-files", "--error-unmatch", file], work.dir).ok;

    const ignored = GUARDED.filter(
        guard => !guard.endsWith("/") && existsSync(path.join(work.dir, guard)) && untracked(guard),
    );
    gates.push({
        name: "ignored guards",
        ok: ignored.length === 0,
        detail: ignored.length
            ? `created files git cannot see: ${ignored.join(", ")}`
            : "no gitignored guard was created",
    });

    const leaked = SECRETS.filter(pattern => pattern.test(patch));
    gates.push({
        name: "secrets",
        ok: leaked.length === 0,
        detail: leaked.length ? `${leaked.length} secret shaped strings in the patch` : "none found",
    });

    const typecheck = shell("npx", ["tsc", "--noEmit", "-p", "tsconfig.json"], work.dir);
    gates.push({
        name: "typecheck",
        ok: typecheck.ok,
        detail: typecheck.ok ? "clean" : typecheck.output.split("\n").slice(0, 6).join("\n"),
    });

    return gates;
}

export default { run, GUARDED };
