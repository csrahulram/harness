// Base class for agents: owns the model, its mcp servers and its skills
import modelLoader from "../modules/ModelLoader.js";

export type Message = { role: "system" | "user" | "assistant"; content: string };

export type Mcp = { name: string; url: string };

export type Skill = {
    name: string;
    description: string;
    run(input: string): Promise<string>;
};

export abstract class Agent {
    abstract name: string;

    model = "onnx-community/Qwen3-0.6B-ONNX";
    dtype = "q4f16";
    device = "webgpu";

    system = "";
    maxTokens = 256;

    mcp: Mcp[] = [];
    skills: Skill[] = [];

    private generator: any;

    connect(...servers: Mcp[]) {
        this.mcp.push(...servers);
        return this;
    }

    teach(...skills: Skill[]) {
        this.skills.push(...skills);
        return this;
    }

    skill(name: string) {
        return this.skills.find(skill => skill.name === name);
    }

    async load() {
        if (!this.generator) this.generator = await modelLoader(this.model, this.dtype, this.device);
        return this.generator;
    }

    async ask(messages: Message[]) {
        const generator = await this.load();
        const history = this.system ? [{ role: "system", content: this.system }, ...messages] : messages;
        const output = await generator(history, { max_new_tokens: this.maxTokens });
        return output[0].generated_text.at(-1).content.trim();
    }

    abstract run(prompt: string): Promise<string>;
}
