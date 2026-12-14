// Works out what to build before anybody writes code.
//
// Three jobs, in order: ask the person what the request leaves open, read the
// web to find out how the thing is actually done, then write a brief precise
// enough that a small local model can follow it.
//
// The last part is the point. A coding model fails on vague instructions and
// succeeds on exact ones, so moving the thinking here is worth more than any
// amount of prompting at the coder.
import path from "node:path";
import { Agent, type OnToken } from "../../abstract/Agent.js";

class ResearchAgent extends Agent {
    name = "research";
    provider = process.env.RESEARCH_PROVIDER ?? "ollama";
    ollamaModel = process.env.RESEARCH_MODEL ?? "qwen3:8b";
    maxTokens = 2000;

    system = [
        "You work out how to build things for a small offline TypeScript harness.",
        "It runs on node with express and ollama, and can use any package already installed.",
        "You are precise and you never invent an api: if you are unsure how a library works, search for it and read the page.",
    ].join(" ");

    constructor() {
        super();
        this.connect({
            name: "web",
            command: process.execPath,
            args: [path.resolve("node_modules/tsx/dist/cli.mjs"), path.resolve("src/mcp/servers/web.ts")],
        });
    }

    // Models wrap json in prose and fences no matter how firmly you ask
    private list(answer: string, limit: number) {
        const block = answer.match(/\[[\s\S]*?\]/);

        if (block) {
            try {
                const parsed = JSON.parse(block[0]);
                if (Array.isArray(parsed)) {
                    return parsed.map(item => String(item).trim()).filter(Boolean).slice(0, limit);
                }
            } catch {
                // fall through to the line reader
            }
        }

        return answer
            .split("\n")
            .map(line => line.replace(/^\s*(?:[-*\d.)\]]+\s*)+/, "").trim())
            .filter(line => line.endsWith("?"))
            .slice(0, limit);
    }

    // What does this request leave open that changes what gets built?
    async interview(goal: string, limit = 4) {
        // Someone is sitting in the chat box waiting for these questions.
        this.priority = "interactive";
        await this.trace("research.interview", { goal });

        const { answer } = await this.ask([{
            role: "user",
            content: [
                `Someone asked this harness for a capability it does not have: "${goal}"`,
                "",
                `Write at most ${limit} questions whose answers would change what you build.`,
                "Ask only about things you genuinely cannot decide alone: where output goes, what quality or speed matters,",
                "whether it may download a large model, which format they want.",
                "Do not ask about implementation detail you should work out yourself.",
                "If the request is already clear enough to build, answer with exactly: []",
                "",
                "Answer with a json array of question strings and nothing else.",
            ].join("\n"),
        }]);

        return this.list(answer, limit);
    }

    // Read up on how the thing is actually done, using the web tools
    async investigate(goal: string, qa: string) {
        // Reading and writing the brief happens while the person waits for a
        // progress bar, not for a reply, so it yields to live chat.
        this.priority = "background";
        await this.online();
        await this.trace("research.investigate", { goal });

        const { answer } = await this.ask([{
            role: "user",
            content: [
                `We are adding this to the harness: "${goal}"`,
                qa ? `\nWhat the person told us:\n${qa}` : "",
                "",
                "Search the web and read at least one page to find out how this is done in node or TypeScript today.",
                "Then report, briefly:",
                "- which package or api to use, and whether it is already a dependency here",
                "- the exact calls needed, with their arguments",
                "- any model that must be downloaded, named exactly, and how big it is",
                "- anything that will not work offline or on windows",
                "",
                "Be concrete. Name real functions. If you could not find out, say so plainly rather than guessing.",
            ].join("\n"),
        }]);

        return answer;
    }

    // Turn all of it into instructions precise enough to follow
    async specify(goal: string, qa: string, findings: string) {
        this.priority = "background";
        await this.trace("research.specify", { goal });

        const { answer } = await this.ask([{
            role: "user",
            content: [
                `Write the brief for a tool that does this: "${goal}"`,
                qa ? `\nWhat the person asked for:\n${qa}` : "",
                `\nWhat we found out:\n${findings}`,
                "",
                "Write one paragraph, at most 120 words, addressed to the programmer who will write the file.",
                "Say exactly what the tool must do, what arguments it takes, what it returns as text,",
                "which api it should call, and what it must do when that fails.",
                "No preamble, no headings, no code. Just the paragraph.",
            ].join("\n"),
        }]);

        return answer.trim();
    }

    async run(task: string, onToken?: OnToken) {
        const findings = await this.investigate(task, "");
        const spec = await this.specify(task, "", findings);

        if (onToken) onToken({ content: spec });
        return spec;
    }
}

export default new ResearchAgent();
