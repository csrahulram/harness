import type { Tool } from "../abstract/Tool.js";

const tellTheCurrentDateAndTime: Tool = {
    name: "tell-the-current-date-and-time",
    description:
        "Tell the current date and time for a given IANA timezone name. " +
        "Use when asked for the current time in a specific location.",
    parameters: {
        type: "object",
        properties: {
            timezone: {
                type: "string",
                description: "The IANA timezone name, e.g., 'America/New_York'."
            }
        },
        required: ["timezone"]
    },
    async run(args, context) {
        try {
            const formatter = new Intl.DateTimeFormat("en-US", {
                timeZone: args.timezone,
                year: "numeric",
                month: "long",
                day: "numeric",
                hour: "numeric",
                minute: "numeric",
                second: "numeric",
                fractionalSecondDigits: 3
            });
            const now = new Date();
            const formatted = formatter.format(now);
            return { text: formatted };
        } catch (error) {
            return {
                text: `Error: Invalid timezone ${args.timezone}. Details: ${String(error)}`
            };
        }
    }
};

export default tellTheCurrentDateAndTime;