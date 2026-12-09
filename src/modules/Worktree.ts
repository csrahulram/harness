// Creates a throwaway git worktree so a patch never touches the checkout
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, copyFileSync } from "node:fs";
import path from "node:path";

export type Work = { dir: string; branch: string };

function git(args: string[]) {
    const result = spawnSync("git", args, { encoding: "utf8" });
    if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${(result.stderr ?? "").trim().slice(0, 300)}`);
    return (result.stdout ?? "").trim();
}

function create(name: string, seed = true): Work {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const branch = `agent/${name}-${stamp}`;
    const dir = path.resolve(".worktrees", `${name}-${stamp}`);

    git(["worktree", "add", "-b", branch, dir, "HEAD"]);

    if (seed) {
        const carried = carry(dir);
        // Commit the seed, so a later diff shows the agent's work alone and
        // not everything that happened to be uncommitted when it started.
        if (carried.length) {
            git(["-C", dir, "add", "-A"]);
            git(["-C", dir, "commit", "--no-verify", "-m", `seed: working tree (${carried.length} files)`]);
        }
    }

    return { dir, branch };
}

// A worktree starts at HEAD, so work that is still uncommitted is simply not
// there and anything importing it fails to compile. Copy the working tree's
// own changes across so the agent builds against what we actually have.
function carry(dir: string) {
    const changed = git(["diff", "--name-only", "HEAD"]);
    const fresh = git(["ls-files", "--others", "--exclude-standard"]);

    const files = [...changed.split("\n"), ...fresh.split("\n")]
        .map(line => line.trim())
        .filter(Boolean)
        .filter(file => !file.startsWith(".worktrees/"));

    for (const file of files) {
        const from = path.resolve(file);
        if (!existsSync(from)) continue; // deleted in the working tree

        const to = path.join(dir, file);
        mkdirSync(path.dirname(to), { recursive: true });
        copyFileSync(from, to);
    }

    return files;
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
