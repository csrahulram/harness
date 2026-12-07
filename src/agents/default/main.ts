// Default agent: answers a prompt with the local thinking model
import { Agent } from "../../abstract/Agent.js";

class DefaultAgent extends Agent {
    name = "default";
    system = "You are a helpful assistant running offline on a local machine.";

    async run(prompt: string) {
        const { answer } = await this.ask([{ role: "user", content: prompt }]);
        return answer;
    }
}

export default new DefaultAgent();
