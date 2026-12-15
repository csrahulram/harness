// Who is talking, and who lives with them.
import type { Tool } from "../abstract/Tool.js";
import Users from "../modules/Users.js";

const whoami: Tool = {
    name: "whoami",
    description:
        "Find out who is signed in on this page, what to call them, and how their household is " +
        "related to them. Use when asked who they are, who you are talking to, what their name " +
        "is, or about a family member.",

    parameters: { type: "object", properties: {} },

    async run(_args, context) {
        if (!context.signedIn) {
            return {
                text: "Nobody is signed in. This is a guest session, so you do not know who they are.",
                client: { action: "show", app: "person", signedIn: false, username: "guest" },
            };
        }

        const profile = Users.profile(context.user);
        const description = Users.describe(context.user);

        return {
            text: description || `Signed in as ${context.user}, with no profile filled in yet.`,
            client: {
                action: "show",
                app: "person",
                signedIn: true,
                username: context.user,
                displayName: profile?.displayName ?? context.user,
            },
        };
    },
};

export default whoami;
