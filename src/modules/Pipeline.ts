// Carries a project from "we know what they want" to an installed tool.
//
// Kept apart from the tools that start it so the long running part is not
// tangled up with a turn that has already finished answering.
import Projects from "./Projects.js";
import Progress from "./Progress.js";
import Builder from "./Builder.js";
import Research from "../agents/research/main.js";

export async function pursue(id: string) {
    const project = Projects.get(id);
    if (!project) return null;

    const say = (stage: string, note: string, percent: number, extra = {}) =>
        Progress.publish({ build: project.id, user: project.user, stage, note, percent, ...extra });

    const qa = project.questions
        .map((question, at) => `${question}\n  ${project.answers[at] ?? "(no answer)"}`)
        .join("\n");

    try {
        say("research", "Reading up on how this is done", 8);
        const findings = await Research.investigate(project.goal, qa);
        Projects.update(id, { findings });

        say("research", "Writing the brief for the coding model", 16);
        const spec = await Research.specify(project.goal, qa, findings);
        Projects.update(id, { spec, stage: "building" });

        const outcome = await Builder.build(spec, project.user, 5, project.id, project.goal);

        Projects.update(id, {
            stage: outcome.ok ? "done" : "failed",
            tool: outcome.name,
            note: outcome.ok ? "" : String(outcome.errors ?? "").slice(0, 600),
        });

        return outcome;
    } catch (error) {
        Projects.update(id, { stage: "failed", note: String(error).slice(0, 600) });
        say("failed", `The work stopped: ${String(error).slice(0, 180)}`, 100, { done: true, ok: false });
        return null;
    }
}

export default { pursue };
