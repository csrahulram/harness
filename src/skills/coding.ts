// The coding loop, as a skill any agent can be taught.
//
// write → typecheck → gates → test → install, with every failure fed back to
// the model as the next instruction. The loop is the point: a local model is
// not reliable enough to be trusted once, but it is good at fixing a specific
// error it is shown. The compiler and the test are what make it converge.
import type { Skill } from "../abstract/Agent.js";
import Builder from "../modules/Builder.js";

export function codingSkill(user = "system"): Skill {
    return {
        name: "coding",
        description:
            "Build a new tool for a capability the harness does not have. " +
            "Writes it with the local coding model, proves it with the compiler, the gates and a generated test, " +
            "then installs it. Input: one sentence saying what the tool must do.",

        async run(input: string) {
            const outcome = await Builder.build(input, user);

            if (outcome.ok) {
                return `Built and installed ${outcome.name} after ${outcome.attempts} attempt(s). It is on branch ${outcome.branch}.`;
            }

            return [
                `Could not build ${outcome.name} after ${outcome.attempts} attempt(s).`,
                `The attempts are kept on branch ${outcome.branch} if you want to finish it by hand.`,
                outcome.errors ? `Last failure:\n${String(outcome.errors).slice(0, 600)}` : "",
            ].filter(Boolean).join("\n");
        },
    };
}

export default codingSkill;
