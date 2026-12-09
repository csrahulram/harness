// Default agent: answers from the running conversation and records each turn
import { Agent, type OnToken } from "../../abstract/Agent.js";
import allTools from "../../tools/index.js";
import path from "node:path";

class DefaultAgent extends Agent {
    name = "default";
    system = "You are a helpful assistant running offline on a local machine. Keep answers short.";
    maxTokens = 1024;
    tools = [...allTools];

    constructor() {
        super();
        // Our own web server, started on demand. Swap in anyone else's stdio
        // mcp server here and its tools appear the same way.
        this.connect({
            name: "web",
            command: process.execPath,
            args: [path.resolve("node_modules/tsx/dist/cli.mjs"), path.resolve("src/mcp/servers/web.ts")],
        });
    }

    // What the last turn asked the browser to do
    directives: Array<Record<string, unknown>> = [];

    async run(prompt: string, onToken?: OnToken) {
        const started = Date.now();

        await this.online();
        this.remind({ role: "user", content: prompt });
        const { answer, thinking, directives } = await this.ask(this.history(), onToken);
        this.directives = directives ?? [];
        this.remind({ role: "assistant", content: answer });

        await this.record({
            prompt,
            answer,
            thinking,
            skills: [],
            durationMs: Date.now() - started,
        });

        return answer;
    }

    spawn() {
        return new DefaultAgent();
    }
}

export default new DefaultAgent();
