// Opens the password box in the page.
//
// The model never handles the password. This tool answers the model with a
// plain sentence and separately hands the browser a directive to open its own
// password field. The password goes from that field to /api/signin and
// nowhere else: never into a prompt, a trace, or the context window.
//
// Call it only once the person has agreed to sign in. Recognising a name is
// the identify tool's job.
import type { Tool } from "../abstract/Tool.js";
import Users from "../modules/Users.js";

const login: Tool = {
    name: "login",
    description:
        "Open the secure password box so someone can sign in. " +
        "Call this only after the person has clearly agreed to sign in, for example by answering yes " +
        "when asked, or by saying 'log me in' or 'sign me in' themselves. " +
        "Never call it on a greeting, on a bare name, or to start the conversation.",

    parameters: {
        type: "object",
        properties: {
            username: {
                type: "string",
                description: "The account they are signing in to, if it is known. Leave empty otherwise.",
            },
        },
    },

    async run(args, context) {
        const asked = Users.clean(String(args.username ?? ""));

        if (context.signedIn && asked && asked === context.user) {
            return { text: `${context.user} is already signed in on this page. Nothing to do.` };
        }

        if (!asked) {
            return {
                text: "The sign-in box is open. Tell them to type their username and password there.",
                client: { action: "ask-password", username: null },
            };
        }

        const profile = Users.profile(asked);

        if (!profile) {
            return {
                text:
                    `There is no account called "${asked}". The box is open on the New person tab ` +
                    "so they can create one.",
                client: { action: "ask-password", username: null, mode: "signup" },
            };
        }

        return {
            text:
                `The password box is open for ${profile.displayName}. ` +
                "Tell them to type it there, and do not ask for it in the chat.",
            client: { action: "ask-password", username: asked, displayName: profile.displayName },
        };
    },
};

export default login;
