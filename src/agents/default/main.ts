// Default agent: answers from the running conversation and records each turn
import { Agent } from "../../abstract/Agent.js";

class DefaultAgent extends Agent {
    name = "default";
    system = "You are a helpful assistant running offline on a local machine. Keep answers short.";
    maxTokens = 1024;

    async run(prompt: string) {
        const started = Date.now();

        this.remind({ role: "user", content: prompt });
        const { answer, thinking } = await this.ask(this.history());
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
}

export default new DefaultAgent();
