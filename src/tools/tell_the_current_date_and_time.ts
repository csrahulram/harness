// The time, somewhere.
//
// It answers the model in words, and separately asks the page for a clock.
// The clock is the better answer: it keeps ticking while it is on screen, so
// it is showing the time rather than reporting what the time was when asked.
import type { Tool } from "../abstract/Tool.js";

const PLACES: Record<string, string> = {
    "Asia/Colombo": "Colombo",
    "Asia/Kolkata": "India",
    "Europe/London": "London",
    "America/New_York": "New York",
    "America/Los_Angeles": "Los Angeles",
    "Asia/Tokyo": "Tokyo",
    "Australia/Sydney": "Sydney",
    "Asia/Dubai": "Dubai",
    "Asia/Singapore": "Singapore",
};

// The last part of a zone name is a city often enough to be worth a guess
const nameOf = (zone: string) => PLACES[zone] ?? (zone.split("/").pop() ?? zone).replace(/_/g, " ");

const tellTheCurrentDateAndTime: Tool = {
    name: "tell-the-current-date-and-time",
    description:
        "Tell the current date and time, optionally for a given IANA timezone name. " +
        "Use whenever asked what time or what day it is, here or anywhere else.",

    parameters: {
        type: "object",
        properties: {
            timezone: {
                type: "string",
                description:
                    "The IANA timezone name, such as 'Asia/Colombo' or 'America/New_York'. " +
                    "Leave it out for the time where this machine is.",
            },
        },
    },

    async run(args) {
        // No zone asked for means the time here, which is what "now" usually means
        const zone = typeof args.timezone === "string" && args.timezone.trim()
            ? args.timezone.trim()
            : Intl.DateTimeFormat().resolvedOptions().timeZone;

        const now = new Date();

        try {
            const time = new Intl.DateTimeFormat("en-GB", {
                timeZone: zone,
                hour: "2-digit",
                minute: "2-digit",
            }).format(now);

            const date = new Intl.DateTimeFormat("en-GB", {
                timeZone: zone,
                weekday: "long",
                day: "numeric",
                month: "long",
                year: "numeric",
            }).format(now);

            const place = nameOf(zone);

            return {
                text: `It is ${time} on ${date} in ${place}.`,
                client: { action: "show", app: "clock", zone, place, time, date },
            };
        } catch (error) {
            return {
                text: `"${zone}" is not a timezone I recognise. Ask again with a name like Asia/Colombo.`,
            };
        }
    },
};

export default tellTheCurrentDateAndTime;
