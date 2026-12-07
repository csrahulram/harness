// Coding agent: writes a patch inside a throwaway worktree, then proves it through the gates
import { Agent, type OnToken } from "../../abstract/Agent.js";
import Worktree from "../../modules/Worktree.js";
import Gates from "../../modules/Gates.js";

class CoderAgent extends Agent {
    name = "coder";
    backend = process.env.CODER_BACKEND ?? "claude";
    system = "You are editing a small TypeScript harness. Make the smallest change that satisfies the task. Do not touch .env, .github or the files under src/modules named Gates or Worktree. Do not add dependencies.";

    keepWorktree = process.env.CODER_KEEP !== "false";

    async run(task: string, onToken?: OnToken) {
        const work = Worktree.create("task");
        await this.trace("worktree.create", { branch: work.branch, dir: work.dir });

        const started = Date.now();
        let patch;

        try {
            patch = await this.claude(task, {
                cwd: work.dir,
                tools: "Read Write Edit Glob Grep",
                timeoutMs: 900000,
            });
        } catch (error) {
            await this.trace("patch.failed", { error: String(error) });
            if (!this.keepWorktree) Worktree.remove(work, false);
            throw error;
        }

        await this.trace("patch.done", {
            durationMs: Date.now() - started,
            turns: patch.num_turns,
            tokens: patch.usage?.output_tokens,
            cost: patch.total_cost_usd,
            summary: String(patch.result ?? "").slice(0, 400),
        });

        const gates = await Gates.run(work);
        for (const gate of gates) await this.trace(`gate.${gate.ok ? "pass" : "fail"}`, gate);

        const passed = gates.every(gate => gate.ok);
        const { files } = Worktree.changes(work);

        const report = {
            task,
            branch: work.branch,
            dir: work.dir,
            passed,
            files,
            gates,
            cost: patch.total_cost_usd ?? null,
            durationMs: Date.now() - started,
        };

        await this.record({
            prompt: task,
            answer: `${passed ? "passed" : "blocked"}: ${files.join(", ") || "no changes"}`,
            skills: [],
            durationMs: report.durationMs,
        });

        if (onToken) onToken({ content: JSON.stringify(report, null, 2) });
        return JSON.stringify(report, null, 2);
    }
}

export default new CoderAgent();
