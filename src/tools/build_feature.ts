// Asks the coding agent to build a capability this agent does not have.
//
// Returns straight away. The build takes minutes, so it runs on in the
// background and reports to /api/progress, which the page is listening on.
import type { Tool } from "../abstract/Tool.js";
import Builder from "../modules/Builder.js";

const build_feature: Tool = {
    name: "build_feature",
    description:
        "Have the local coding model build a new tool for something you cannot currently do, " +
        "such as generating an image, reading a pdf, or speaking out loud. " +
        "Call this only when no existing tool covers what was asked and the person wants it done. " +
        "It takes a few minutes and reports its own progress, so after calling it just tell them it is being built.",

    parameters: {
        type: "object",
        properties: {
            capability: {
                type: "string",
                description:
                    "What the new tool must do, in one sentence, written for a programmer. " +
                    "For example: generate an image from a text prompt and save it to workspace/images.",
            },
        },
        required: ["capability"],
    },

    async run(args, context) {
        const given = args.capability;

        // A model sometimes passes the whole arguments object by mistake,
        // which stringifies to "[object Object]" and builds nonsense.
        if (typeof given !== "string") {
            return { text: "capability must be a plain sentence of text. Call this again with one sentence describing the tool." };
        }

        const capability = given.trim();

        if (capability.length < 10 || !/\s/.test(capability)) {
            return { text: "That is too vague to build. Say in one sentence what the tool should do." };
        }

        if (Builder.busy(context.user)) {
            return { text: "A build is already running for this person. Tell them to wait for the one in progress to finish." };
        }

        // Deliberately not awaited: the turn must finish so the person sees the reply
        void Builder.build(capability, context.user).catch(() => {});

        return {
            text:
                "The coding agent has started building it. Tell them: this feature is being built now, " +
                "it takes a few minutes, and the progress bar above the box shows how it is going. " +
                "Do not pretend it is finished and do not offer the capability yet.",
            client: { action: "build-started", capability },
        };
    },
};

export default build_feature;
