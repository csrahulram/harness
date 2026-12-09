// Checks whether a name belongs to someone with an account here.
//
// This tool only looks up. It opens nothing and changes nothing, so the model
// is free to call it whenever a name comes up. Opening the password box is a
// separate step the person has to agree to first.
import type { Tool } from "../abstract/Tool.js";
import Users from "../modules/Users.js";

const identify: Tool = {
    name: "identify",
    description:
        "Look up whether a name belongs to someone with an account on this machine. " +
        "Call this only when the person states a name as their own, such as 'I am Rahul' or 'this is Meera'. " +
        "Do not call it for greetings, questions, or ordinary conversation.",

    parameters: {
        type: "object",
        properties: {
            username: { type: "string", description: "The name the person gave as their own." },
        },
        required: ["username"],
    },

    async run(args, context) {
        const asked = Users.clean(String(args.username ?? ""));
        if (!asked) return { text: "No name was given, so there is nothing to look up." };

        if (context.signedIn && asked === context.user) {
            return { text: `${context.user} is already signed in. Just carry on talking to them.` };
        }

        const profile = Users.profile(asked);

        if (!profile) {
            return {
                text:
                    `No account here is called "${asked}". Greet them by that name and carry on as a guest. ` +
                    "Mention once that you can set up an account if they want one, then drop it.",
            };
        }

        return {
            text:
                `${profile.displayName} has an account on this machine. ` +
                `Greet them by name and ask whether they want to sign in. ` +
                "Wait for them to say yes before doing anything else. Never ask for their password in the chat.",
        };
    },
};

export default identify;
