// Hands the person's answers back to the research agent and starts the work.
import type { Tool } from "../abstract/Tool.js";
import Projects from "../modules/Projects.js";
import { pursue } from "../modules/Pipeline.js";

const answer_feature: Tool = {
    name: "answer_feature",
    description:
        "Pass on what the person said in reply to the questions plan_feature asked. " +
        "Call this as soon as they have answered, even partly. One entry per question, in the same order, " +
        "in their own words. Use an empty string where they did not answer.",

    parameters: {
        type: "object",
        properties: {
            answers: {
                type: "array",
                description: "Their answers, in the order the questions were asked.",
                items: { type: "string" },
            } as any,
        },
        required: ["answers"],
    },

    async run(args, context) {
        const project = Projects.current(context.user);

        if (!project) return { text: "There is no project waiting on answers, so there is nothing to pass on." };
        if (project.stage !== "asking") return { text: `That project is already ${project.stage}. Nothing to add.` };

        // The questions went out on this same turn, so the person has not had
        // a chance to reply. A model will otherwise answer its own questions.
        if (project.askedTurn !== undefined && context.turn <= project.askedTurn) {
            return {
                text:
                    "You have only just asked those questions. Put them to the person and stop; " +
                    "call this again once they have actually replied.",
            };
        }

        const given = Array.isArray(args.answers) ? args.answers.map(item => String(item ?? "").trim()) : [];

        if (!given.some(Boolean)) {
            return { text: "None of the answers had anything in them. Ask the person again." };
        }

        // Handing the questions back as the answers is the other way this goes wrong
        const echoed = given.filter((answer, at) => {
            const question = project.questions[at];
            return question && answer.toLowerCase() === question.toLowerCase();
        });

        if (echoed.length) {
            return {
                text:
                    "Those are the questions, not answers. Wait for the person to say what they want, " +
                    "then pass on what they actually said.",
            };
        }

        Projects.update(project.id, { answers: given, stage: "researching" });

        // Long running, so it is not awaited: the turn must finish
        void pursue(project.id).catch(() => {});

        return {
            text:
                "Passed on. The research agent is reading up on it now and the coding model will write it afterwards. " +
                "Tell them it is being built, that it takes a few minutes, and that the progress bar shows how it is going. " +
                "Do not claim it is finished.",
            client: { action: "build-started", goal: project.goal },
        };
    },
};

export default answer_feature;
