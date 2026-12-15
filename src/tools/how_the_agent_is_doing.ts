// The harness, looking at itself.
//
// Useful on its own, and useful while building: it is the quickest way to see
// which model is actually answering and whether anything is queued behind it.
import type { Tool } from "../abstract/Tool.js";
import scheduler from "../modules/Scheduler.js";

const since = (seconds: number) => {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    if (hours) return `${hours}h ${minutes}m`;
    if (minutes) return `${minutes}m`;
    return `${Math.round(seconds)}s`;
};

const howTheAgentIsDoing: Tool = {
    name: "how-the-agent-is-doing",
    description:
        "Report this assistant's own state: which model is answering, how long it has been " +
        "running, and whether work is queued. Use when asked how you are running, what model " +
        "you are, if you are busy, or whether anything is waiting.",

    parameters: { type: "object", properties: {} },

    async run(_args, context) {
        const queue = scheduler.state();
        const gpu = queue.lanes.find(lane => lane.name === "gpu");

        const facts: Record<string, string> = {
            "Answering as": context.agent,
            "Model": process.env.OLLAMA_MODEL ?? process.env.AGENT_PROVIDER ?? "local",
            "Running for": since(process.uptime()),
            "Calls served": String(queue.stats.served),
        };

        if (gpu) {
            facts["Working on"] = `${gpu.running} of ${gpu.limit}`;
            facts["Waiting"] = gpu.waiting ? `${gpu.waiting} queued` : "nothing";
        }

        if (queue.stats.averageWaitMs > 50) {
            facts["Average wait"] = `${Math.round(queue.stats.averageWaitMs)}ms`;
        }

        const spoken = Object.entries(facts).map(([key, value]) => `${key}: ${value}`).join(", ");

        return {
            text: spoken,
            client: { action: "show", app: "facts", title: "How I am running", facts },
        };
    },
};

export default howTheAgentIsDoing;
