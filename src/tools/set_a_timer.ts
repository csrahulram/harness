// A countdown the person can watch.
//
// The model cannot hold a timer: the turn ends and it stops existing. The
// browser can, so this hands the whole job to the page and tells the model
// only that it is running.
import type { Tool } from "../abstract/Tool.js";

const setATimer: Tool = {
    name: "set-a-timer",
    description:
        "Start a visible countdown on the person's screen. Use when asked to set a timer, " +
        "time something, or remind them in a few minutes. Give the length in seconds.",

    parameters: {
        type: "object",
        properties: {
            seconds: {
                type: "number",
                description: "How long the timer runs, in seconds. 300 for five minutes.",
            },
            label: {
                type: "string",
                description: "What the timer is for, such as 'tea' or 'the oven'. Optional.",
            },
        },
        required: ["seconds"],
    },

    async run(args) {
        const seconds = Math.round(Number(args.seconds));

        if (!Number.isFinite(seconds) || seconds < 1) {
            return { text: "That is not a length I can count down. Ask again with a number of seconds." };
        }

        // Twelve hours is past the point where a browser tab is the right tool
        if (seconds > 43200) {
            return { text: "That is longer than half a day. A timer on a page will not survive it, so ask for something shorter." };
        }

        const label = typeof args.label === "string" ? args.label.trim().slice(0, 60) : "";
        const minutes = Math.floor(seconds / 60);
        const rest = seconds % 60;
        const spoken = minutes
            ? `${minutes} minute${minutes === 1 ? "" : "s"}${rest ? ` and ${rest} seconds` : ""}`
            : `${seconds} seconds`;

        return {
            text: `A timer for ${spoken}${label ? ` (${label})` : ""} is now counting down on their screen.`,
            // It stays for its own length, plus a moment to notice it finished
            client: { action: "show", app: "timer", seconds, label, keep: false, dwell: (seconds + 20) * 1000 },
        };
    },
};

export default setATimer;
