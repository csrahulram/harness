// Base class for agents: owns the model, its memory, its traces, its mcp servers and its skills
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import modelLoader from "../modules/ModelLoader.js";

export type Message = { role: "system" | "user" | "assistant"; content: string };

export type Chunk = { content?: string; thinking?: string };

export type OnToken = (chunk: Chunk) => void;

export type Mcp = { name: string; url: string };

export type Skill = {
    name: string;
    description: string;
    run(input: string): Promise<string>;
};

export type Trace = {
    seq: number;
    at: string;
    sinceStartMs: number;
    type: string;
    data: Record<string, any>;
};

export type Episode = {
    at: string;
    session: string;
    prompt: string;
    answer: string;
    thinking?: string | undefined;
    skills: string[];
    durationMs: number;
};

export type Fact = { at: string; session: string; text: string; tags: string[] };

const SESSIONS = "./workspace/sessions";
const LONG_TERM = "./workspace/memory/long-term.jsonl";

export abstract class Agent {
    abstract name: string;

    backend = process.env.AGENT_BACKEND ?? "local";

    model = "onnx-community/Qwen3-0.6B-ONNX";
    dtype = process.env.AGENT_DTYPE ?? "q4f16";
    device = process.env.AGENT_DEVICE ?? "webgpu";

    ollamaUrl = process.env.OLLAMA_URL ?? "http://127.0.0.1:11434";
    ollamaModel = process.env.OLLAMA_MODEL ?? "qwen3:8b";
    thinks = process.env.AGENT_THINK !== "false";

    system = "";
    maxTokens = 256;

    mcp: Mcp[] = [];
    skills: Skill[] = [];

    session = `${new Date().toISOString().replace(/[:.]/g, "-")}-${Math.random().toString(36).slice(2, 8)}`;
    shortTermLimit = 20;

    private generator: any;
    private shortTerm: Message[] = [];
    private traces: Trace[] = [];
    private seq = 0;
    private startedAt = Date.now();
    private ready?: Promise<void>;

    get sessionPath() {
        return path.resolve(SESSIONS, this.name, this.session);
    }

    private async open() {
        if (!this.ready) {
            this.ready = (async () => {
                await mkdir(this.sessionPath, { recursive: true });
                await writeFile(
                    path.join(this.sessionPath, "session.json"),
                    JSON.stringify({ agent: this.name, session: this.session, model: this.model, dtype: this.dtype, device: this.device, startedAt: new Date(this.startedAt).toISOString() }, null, 2),
                );
            })();
        }
        return this.ready;
    }

    async trace(type: string, data: Record<string, any> = {}) {
        const entry: Trace = { seq: this.seq++, at: new Date().toISOString(), sinceStartMs: Date.now() - this.startedAt, type, data };
        this.traces.push(entry);
        await this.open();
        await appendFile(path.join(this.sessionPath, "trace.jsonl"), JSON.stringify(entry) + "\n");
        return entry;
    }

    steps() {
        return this.traces;
    }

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

    async use(name: string, input: string) {
        const skill = this.skill(name);
        if (!skill) throw new Error(`Unknown skill: ${name}`);

        const started = Date.now();
        await this.trace("skill.start", { skill: name, input });

        try {
            const output = await skill.run(input);
            await this.trace("skill.done", { skill: name, durationMs: Date.now() - started, output });
            return output;
        } catch (error) {
            await this.trace("skill.failed", { skill: name, durationMs: Date.now() - started, error: String(error) });
            throw error;
        }
    }

    remind(...messages: Message[]) {
        this.shortTerm.push(...messages);
        if (this.shortTerm.length > this.shortTermLimit) this.shortTerm = this.shortTerm.slice(-this.shortTermLimit);
        return this;
    }

    history() {
        return [...this.shortTerm];
    }

    forget() {
        this.shortTerm = [];
        return this;
    }

    async remember(text: string, tags: string[] = []) {
        const fact: Fact = { at: new Date().toISOString(), session: this.session, text, tags };
        await mkdir(path.dirname(path.resolve(LONG_TERM)), { recursive: true });
        await appendFile(path.resolve(LONG_TERM), JSON.stringify(fact) + "\n");
        await this.trace("memory.remember", { text, tags });
        return fact;
    }

    async recall(query: string, limit = 3) {
        const facts = await this.facts();
        const words = query.toLowerCase().match(/\w+/g) ?? [];

        const ranked = facts
            .map(fact => {
                const haystack = `${fact.text} ${fact.tags.join(" ")}`.toLowerCase();
                return { fact, score: words.filter(word => haystack.includes(word)).length };
            })
            .filter(entry => entry.score > 0)
            .sort((a, b) => b.score - a.score)
            .slice(0, limit)
            .map(entry => entry.fact);

        await this.trace("memory.recall", { query, found: ranked.length });
        return ranked;
    }

    private async facts(): Promise<Fact[]> {
        try {
            const raw = await readFile(path.resolve(LONG_TERM), "utf8");
            return raw.split("\n").filter(Boolean).map(line => JSON.parse(line));
        } catch {
            return [];
        }
    }

    async record(episode: Omit<Episode, "at" | "session">) {
        const entry: Episode = { at: new Date().toISOString(), session: this.session, ...episode };
        await this.open();
        await appendFile(path.join(this.sessionPath, "episodes.jsonl"), JSON.stringify(entry) + "\n");
        await this.trace("episode", { prompt: entry.prompt, skills: entry.skills, durationMs: entry.durationMs });
        return entry;
    }

    async episodes(session = this.session): Promise<Episode[]> {
        try {
            const file = path.resolve(SESSIONS, this.name, session, "episodes.jsonl");
            const raw = await readFile(file, "utf8");
            return raw.split("\n").filter(Boolean).map(line => JSON.parse(line));
        } catch {
            return [];
        }
    }

    get engine() {
        return this.backend === "ollama" ? this.ollamaModel : this.model;
    }

    async load() {
        if (this.backend === "ollama") return null;

        if (!this.generator) {
            const started = Date.now();
            await this.trace("model.load.start", { model: this.model, dtype: this.dtype, device: this.device });
            this.generator = await modelLoader(this.model, this.dtype, this.device);
            await this.trace("model.load.done", { durationMs: Date.now() - started });
        }
        return this.generator;
    }

    private async callOllama(history: Message[], onToken?: OnToken) {
        const response = await fetch(`${this.ollamaUrl}/api/chat`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                model: this.ollamaModel,
                messages: history,
                stream: Boolean(onToken),
                think: this.thinks,
                options: { num_predict: this.maxTokens },
            }),
        });

        if (!response.ok) throw new Error(`Ollama ${response.status}: ${await response.text()}`);

        const shape = (data: any, content: string, thinking: string) => {
            const seconds = (data.eval_duration ?? 0) / 1e9;
            return {
                raw: `${thinking ? `<think>${thinking}</think>` : ""}${content}`.trim(),
                tokens: data.eval_count ?? null,
                tokensPerSecond: seconds ? +((data.eval_count ?? 0) / seconds).toFixed(2) : null,
                promptTokens: data.prompt_eval_count ?? null,
            };
        };

        if (!onToken) {
            const data: any = await response.json();
            return shape(data, data.message?.content ?? "", data.message?.thinking ?? "");
        }

        const reader = response.body!.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let content = "";
        let thinking = "";
        let last: any = {};

        while (true) {
            const { done, value } = await reader.read();
            if (done) break;

            buffer += decoder.decode(value, { stream: true });
            const parts = buffer.split("\n");
            buffer = parts.pop() ?? "";

            for (const part of parts) {
                if (!part.trim()) continue;
                const data = JSON.parse(part);
                last = data;

                const piece = data.message?.content ?? "";
                const thought = data.message?.thinking ?? "";

                if (piece) { content += piece; onToken({ content: piece }); }
                if (thought) { thinking += thought; onToken({ thinking: thought }); }
            }
        }

        return shape(last, content, thinking);
    }

    private async callLocal(history: Message[], onToken?: OnToken) {
        const generator = await this.load();
        const output = await generator(history, { max_new_tokens: this.maxTokens });
        const raw = output[0].generated_text.at(-1).content.trim();
        if (onToken) onToken({ content: this.split(raw).answer });
        return { raw, tokens: this.count(generator, raw), tokensPerSecond: null, promptTokens: null };
    }

    private split(text: string) {
        const match = text.match(/<think>([\s\S]*?)<\/think>/);
        return { thinking: match?.[1]?.trim(), answer: text.replace(/<think>[\s\S]*?<\/think>/, "").trim() };
    }

    private count(generator: any, text: string) {
        try {
            return generator.tokenizer.encode(text).length;
        } catch {
            return null;
        }
    }

    async ask(messages: Message[], onToken?: OnToken) {
        const history: Message[] = this.system
            ? [{ role: "system", content: this.system }, ...messages]
            : messages;

        await this.trace("model.call.start", { backend: this.backend, engine: this.engine, messages: history.length, maxTokens: this.maxTokens, streaming: Boolean(onToken) });

        const started = Date.now();
        const result = this.backend === "ollama"
            ? await this.callOllama(history, onToken)
            : await this.callLocal(history, onToken);
        const durationMs = Date.now() - started;

        const { thinking, answer } = this.split(result.raw);
        const tokens = result.tokens;

        await this.trace("model.call.done", {
            backend: this.backend,
            engine: this.engine,
            durationMs,
            tokens,
            promptTokens: result.promptTokens,
            tokensPerSecond: result.tokensPerSecond ?? (tokens ? +(tokens / (durationMs / 1000)).toFixed(2) : null),
            thinking,
            answer,
        });

        return { answer, thinking, raw: result.raw, durationMs, tokens };
    }

    abstract run(prompt: string, onToken?: OnToken): Promise<string>;
}
