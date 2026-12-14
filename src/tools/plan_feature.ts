// Starts work on a capability the harness does not have.
//
// The research agent decides whether it needs to ask anything first. If it
// does, the questions come back for the chat agent to put to the person. If
// the request is already clear, the work starts straight away.
import type { Tool } from "../abstract/Tool.js";
import Projects from "../modules/Projects.js";
import Research from "../agents/research/main.js";
import { pursue } from "../modules/Pipeline.js";

const plan_feature: Tool = {
    name: "plan_feature",
    description:
        "Start building a new capability this harness does not have yet, such as generating images, " +
        "reading pdfs, or speaking out loud. A research agent works out what to build and the local " +
        "coding model writes it. Call this when someone asks for something you cannot do and they want it. " +
        "It may come back with questions: if it does, ask the person those questions in your reply.",

    parameters: {
        type: "object",
        properties: {
            goal: {
                type: "string",
                description: "What the person wants to be able to do, in their terms. One sentence.",
            },
        },
        required: ["goal"],
    },

    async run(args, context) {
        const goal = typeof args.goal === "string" ? args.goal.trim() : "";

        if (goal.length < 8 || !/\s/.test(goal)) {
            return { text: "Say in one sentence what they want to be able to do, then call this again." };
        }

        const running = Projects.current(context.user);
        if (running) {
            return {
                text:
                    `There is already a project running for them: "${running.goal}" (${running.stage}). ` +
                    (running.stage === "asking"
                        ? "It is waiting on their answers to the questions you asked. If they have just replied, call answer_feature with what they said. "
                        : "") +
                    "Tell them to let that one finish first.",
            };
        }

        const project = Projects.open(context.user, goal);

        let questions: string[] = [];
        try {
            questions = await Research.interview(goal);
        } catch (error) {
            return { text: `The research agent could not be reached: ${String(error).slice(0, 160)}` };
        }

        // Clear enough to start on
        if (!questions.length) {
            Projects.update(project.id, { stage: "researching" });
            void pursue(project.id).catch(() => {});

            return {
                text:
                    "That was clear enough to start on. The research agent is reading up on it now and the coding " +
                    "model will write it. Tell them it is being built and that the progress bar shows how it is going.",
                client: { action: "build-started", goal },
            };
        }

        Projects.update(project.id, { questions, askedTurn: context.turn });

        return {
            text: [
                "Before building this, the research agent needs to know:",
                ...questions.map((question, at) => `${at + 1}. ${question}`),
                "",
                "Put these questions to the person in your own words, all of them, and wait for their answers.",
                "Do not answer them yourself and do not start building.",
            ].join("\n"),
        };
    },
};

export default plan_feature;
