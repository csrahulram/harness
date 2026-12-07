// Creates a throwaway git worktree so a patch never touches the checkout
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

export type Work = { dir: string; branch: string };

function git(args: string[]) {
    const result = spawnSync("git", args, { encoding: "utf8" });
    if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${(result.stderr ?? "").trim().slice(0, 300)}`);
    return (result.stdout ?? "").trim();
}

function create(name: string): Work {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const branch = `agent/${name}-${stamp}`;
    const dir = path.resolve(".worktrees", `${name}-${stamp}`);

    git(["worktree", "add", "-b", branch, dir, "HEAD"]);

    return { dir, branch };
}

function changes(work: Work) {
    git(["-C", work.dir, "add", "-A", "-N"]);
    const files = git(["-C", work.dir, "diff", "--name-only", "HEAD"])
        .split("\n")
        .map(line => line.trim())
        .filter(Boolean);

    return { files, patch: git(["-C", work.dir, "diff", "HEAD"]) };
}

function remove(work: Work, keepBranch = true) {
    if (existsSync(path.join(work.dir, "node_modules"))) {
        throw new Error(`refusing to remove ${work.dir}, it holds a node_modules that may link elsewhere`);
    }

    git(["worktree", "remove", "--force", work.dir]);
    if (!keepBranch) git(["branch", "-D", work.branch]);
}

export default { create, changes, remove };
