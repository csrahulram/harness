// Default agent: answers from the running conversation and records each turn
import { Agent, type OnToken } from "../../abstract/Agent.js";

class DefaultAgent extends Agent {
    name = "default";
    system = "You are a helpful assistant running offline on a local machine. Keep answers short.";
    maxTokens = 1024;

    async run(prompt: string, onToken?: OnToken) {
        const started = Date.now();

        this.remind({ role: "user", content: prompt });
        const { answer, thinking } = await this.ask(this.history(), onToken);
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
