// Base class for agents: owns the model, its memory, its traces, its mcp servers and its skills
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";
import modelLoader from "../modules/ModelLoader.js";
import Guard from "../modules/Guard.js";
import scheduler, { type Priority } from "../modules/Scheduler.js";
import { McpClient } from "../mcp/client.js";
import { describe as describeTool } from "./Tool.js";
import type { Tool, ToolContext, ToolResult } from "./Tool.js";

export type ToolCall = { function: { name: string; arguments: Record<string, any> } };

export type Message = {
    role: "system" | "user" | "assistant" | "tool";
    content: string;
    tool_name?: string;
    tool_calls?: ToolCall[];
};

export type Chunk = { content?: string; thinking?: string };

export type OnToken = (chunk: Chunk) => void;

// What a call to any provider must give back
export type Answer = {
    raw: string;
    tokens?: number | null;
    promptTokens?: number | null;
    tokensPerSecond?: number | null;
    cost?: number | null;
    toolCalls?: ToolCall[];
};

// A provider is a name for the model it runs and a way to call it
export type ProviderEntry = {
    engine: () => string;
    call: (history: Message[], onToken?: OnToken, tools?: Tool[]) => Promise<Answer>;
};

export type Mcp = { name: string; command: string; args?: string[]; env?: Record<string, string>; cwd?: string };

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

import { SESSIONS, LONG_TERM } from "../modules/Workspace.js";

export abstract class Agent {
    abstract name: string;

    provider = process.env.AGENT_PROVIDER ?? process.env.AGENT_BACKEND ?? "local";

    model = "onnx-community/Qwen3-0.6B-ONNX";
    dtype = process.env.AGENT_DTYPE ?? "q4f16";
    device = process.env.AGENT_DEVICE ?? "webgpu";

    ollamaUrl = process.env.OLLAMA_URL ?? "http://127.0.0.1:11434";
    ollamaModel = process.env.OLLAMA_MODEL ?? "qwen3:8b";

    magnitudeUrl = process.env.MAGNITUDE_URL ?? "http://127.0.0.1:10100";
    magnitudeModel = process.env.MAGNITUDE_MODEL ?? "";
    magnitudeKey = process.env.MAGNITUDE_API_KEY ?? "";

    // Its own budget, because maxTokens of 256 was set for a model that
    // answers straight away. A reasoning model spends hundreds of tokens
    // thinking before it writes anything, and a budget that runs out mid
    // thought returns a null answer rather than a short one.
    magnitudeMaxTokens = Number(process.env.MAGNITUDE_MAX_TOKENS ?? 2048);
    thinks = process.env.AGENT_THINK !== "false";

    // Any coding-agent CLI that takes a prompt on stdin and answers with json
    cliBin = process.env.AGENT_CLI_BIN ?? process.env.CLAUDE_BIN ?? "claude";
    cliModel = process.env.AGENT_CLI_MODEL ?? process.env.CLAUDE_MODEL ?? "";
    cliTools = process.env.AGENT_CLI_TOOLS ?? process.env.CLAUDE_TOOLS ?? "";
    cwd = process.cwd();

    // Work a person is waiting on goes before work nobody is watching.
    priority: Priority = "interactive";

    // Which hardware this agent contends for. Normally the provider decides.
    lane = "";

    // Screening is on for every agent. Turn it off per agent, or with AGENT_GUARD=false.
    guard = process.env.AGENT_GUARD !== "false";
    refusal = "That asks me to set aside my instructions, so I will not act on it. Ask me the thing itself and I will help.";

    system = "";
    maxTokens = 256;

    mcp: Mcp[] = [];
    private clients = new Map<string, McpClient>();
    skills: Skill[] = [];
    tools: Tool[] = [];
    maxToolRounds = 3;
    // Set per request so a tool knows who it is acting for
    signedIn = false;

    user = "anonymous";
    about = "";
    session = `${new Date().toISOString().replace(/[:.]/g, "-")}-${Math.random().toString(36).slice(2, 8)}`;
    shortTermLimit = 20;

    private generator: any;
    private shortTerm: Message[] = [];
    private traces: Trace[] = [];
    private seq = 0;
    private startedAt = Date.now();
    private ready?: Promise<void> | undefined;

    get sessionPath() {
        return path.resolve(SESSIONS, this.name, this.session);
    }

    private async open() {
        if (!this.ready) {
            this.ready = (async () => {
                await mkdir(this.sessionPath, { recursive: true });
                await writeFile(
                    path.join(this.sessionPath, "session.json"),
                    JSON.stringify({ agent: this.name, user: this.user, session: this.session, provider: this.provider, engine: this.engine, model: this.model, dtype: this.dtype, device: this.device, startedAt: new Date(this.startedAt).toISOString() }, null, 2),
                );
            })();
        }
        return this.ready;
    }

    async trace(type: string, data: Record<string, any> = {}) {
        const entry: Trace = { seq: this.seq++, at: new Date().toISOString(), sinceStartMs: Date.now() - this.startedAt, type, data };
        this.traces.push(entry);
        await this.open();

        const line = JSON.stringify(entry) + "\n";
        const file = path.join(this.sessionPath, "trace.jsonl");

        try {
            await appendFile(file, line);
        } catch (error) {
            // The session folder can be moved or cleaned out under a live agent
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
            this.ready = undefined;
            await this.open();
            await appendFile(file, line);
        }

        return entry;
    }

    steps() {
        return this.traces;
    }

    connect(...servers: Mcp[]) {
        this.mcp.push(...servers);
        for (const server of servers) this.clients.set(server.name, new McpClient(server));
        return this;
    }

    // Starts every connected server and turns what it offers into tools the
    // model can call. A server that will not start is reported and skipped,
    // so one bad entry never takes the agent down with it.
    async online() {
        for (const [name, client] of this.clients) {
            if (client.live) continue;

            try {
                await client.start();
                await this.trace("mcp.ready", { server: name, tools: client.tools.map(tool => tool.name) });

                for (const remote of client.tools) {
                    if (this.tool(remote.name)) continue;

                    this.tools.push({
                        name: remote.name,
                        description: remote.description ?? `${remote.name}, from the ${name} server`,
                        parameters: (remote.inputSchema as any) ?? { type: "object", properties: {} },
                        run: async args => ({ text: await client.call(remote.name, args) }),
                    });
                }
            } catch (error) {
                await this.trace("mcp.failed", { server: name, error: String(error).slice(0, 300) });
            }
        }

        return this;
    }

    teach(...skills: Skill[]) {
        this.skills.push(...skills);
        return this;
    }

    skill(name: string) {
        return this.skills.find(skill => skill.name === name);
    }

    tool(name: string) {
        return this.tools.find(entry => entry.name === name);
    }

    get toolContext(): ToolContext {
        return { user: this.user, signedIn: this.signedIn, agent: this.name, session: this.session, turn: this.history().length };
    }

    // Runs one call the model asked for. Never throws into the loop: a
    // failed tool comes back as text the model can read and recover from.
    async callTool(name: string, args: Record<string, any>): Promise<ToolResult> {
        const tool = this.tool(name);
        const started = Date.now();
        await this.trace("tool.start", { tool: name, args });

        if (!tool) {
            await this.trace("tool.failed", { tool: name, error: "unknown tool" });
            return { text: `There is no tool called ${name}.` };
        }

        try {
            const result = await tool.run(args ?? {}, this.toolContext);
            const screening = this.guard ? Guard.screen(result.text) : null;

            if (screening && screening.verdict !== "allow") {
                await this.trace("guard.tool", { tool: name, verdict: screening.verdict, risk: screening.risk, hits: screening.hits });
            }

            await this.trace("tool.done", { tool: name, durationMs: Date.now() - started, text: result.text, client: result.client ?? null });
            return result;
        } catch (error) {
            await this.trace("tool.failed", { tool: name, durationMs: Date.now() - started, error: String(error) });
            return { text: `The ${name} tool failed: ${String(error).slice(0, 200)}` };
        }
    }

    async use(name: string, input: string) {
        const skill = this.skill(name);
        if (!skill) throw new Error(`Unknown skill: ${name}`);

        const started = Date.now();
        await this.trace("skill.start", { skill: name, input });

        try {
            const output = await skill.run(input);
            const screening = this.guard ? Guard.screen(String(output)) : null;

            if (screening && screening.verdict !== "allow") {
                await this.trace("guard.skill", { skill: name, verdict: screening.verdict, risk: screening.risk, hits: screening.hits });
            }

            await this.trace("skill.done", { skill: name, durationMs: Date.now() - started, output });

            // A skill reaches the outside world, so its answer is never trusted
            return this.guard ? Guard.fence(`skill:${name}`, String(output)) : output;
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

    // One entry per provider. Subclasses add their own with register().
    protected providers: Record<string, ProviderEntry> = {
        local: { engine: () => this.model, call: (history, onToken) => this.callLocal(history, onToken) },
        ollama: { engine: () => this.ollamaModel, call: (history, onToken, tools) => this.callOllama(history, onToken, tools) },
        magnitude: { engine: () => this.magnitudeModel, call: (history, onToken, tools) => this.callMagnitude(history, onToken, tools) },
        cli: { engine: () => this.cliModel || this.cliBin, call: (history, onToken) => this.callCli(history, onToken) },
    };

    register(name: string, entry: ProviderEntry) {
        this.providers[name] = entry;
        return this;
    }

    // "claude" is the old name for the cli provider and still works
    protected get chosen(): ProviderEntry {
        const entry = this.providers[this.provider] ?? (this.provider === "claude" ? this.providers.cli : undefined);
        if (!entry) throw new Error(`Unknown provider "${this.provider}". Known: ${Object.keys(this.providers).join(", ")}`);
        return entry;
    }

    // Every provider call goes through the queue, so two turns on one GPU
    // take their turn instead of fighting. The slot is held around this call
    // and nothing else: tools, and any agent they call, run outside it.
    protected async callModel(history: Message[], onToken?: OnToken, tools?: Tool[]) {
        const lane = this.lane || scheduler.laneFor(this.provider);

        const ticket = await scheduler.run(
            { lane, priority: this.priority, label: `${this.name} (${this.engine})` },
            () => this.chosen.call(history, onToken, tools),
        );

        if (ticket.waitedMs > 50) {
            await this.trace("model.queued", {
                lane,
                priority: this.priority,
                waitedMs: ticket.waitedMs,
                behind: ticket.queueDepth,
            });
        }

        return ticket.value;
    }

    get engine() {
        return this.chosen.engine();
    }

    // Override in a subclass to drive a different CLI
    protected cliArgs(options: { tools?: string } = {}) {
        const args = ["-p", "--output-format", "json"];
        if (this.cliModel) args.push("--model", this.cliModel);
        if (this.system) args.push("--append-system-prompt", this.system);

        const tools = options.tools ?? this.cliTools;
        if (tools) args.push("--allowed-tools", tools);
        else args.push("--disallowed-tools", "Bash Edit Write Read Glob Grep WebFetch WebSearch Task");

        return args;
    }

    protected cli(prompt: string, options: { cwd?: string; tools?: string; timeoutMs?: number } = {}) {
        const args = this.cliArgs(options);

        return new Promise<any>((resolve, reject) => {
            const child = spawn(this.cliBin, args, {
                cwd: options.cwd ?? this.cwd,
                windowsHide: true,
            });

            let out = "";
            let err = "";
            const timer = setTimeout(() => child.kill(), options.timeoutMs ?? 600000);

            child.stdout.on("data", piece => out += piece);
            child.stderr.on("data", piece => err += piece);
            child.on("error", reject);
            child.on("close", code => {
                clearTimeout(timer);
                if (code !== 0 && !out) return reject(new Error(`${this.cliBin} exited ${code}: ${err.slice(0, 400)}`));
                try {
                    resolve(JSON.parse(out));
                } catch {
                    reject(new Error(`${this.cliBin} gave no json: ${out.slice(0, 300)}`));
                }
            });

            child.stdin.end(prompt);
        });
    }

    private async callCli(history: Message[], onToken?: OnToken) {
        const prompt = history
            .filter(message => message.role !== "system")
            .map(message => `${message.role}: ${message.content}`)
            .join("\n\n");

        const data = await this.cli(prompt);

        if (data.is_error) throw new Error(String(data.result).slice(0, 300));

        const raw = String(data.result ?? "").trim();
        if (onToken) onToken({ content: raw });

        const seconds = (data.duration_api_ms ?? 0) / 1000;
        const tokens = data.usage?.output_tokens ?? null;

        return {
            raw,
            tokens,
            tokensPerSecond: seconds && tokens ? +(tokens / seconds).toFixed(2) : null,
            promptTokens: data.usage?.input_tokens ?? null,
            cost: data.total_cost_usd ?? null,
        };
    }

    async load() {
        if (this.provider !== "local") return null;

        if (!this.generator) {
            const started = Date.now();
            await this.trace("model.load.start", { model: this.model, dtype: this.dtype, device: this.device });
            this.generator = await modelLoader(this.model, this.dtype, this.device);
            await this.trace("model.load.done", { durationMs: Date.now() - started });
        }
        return this.generator;
    }

    private async callOllama(history: Message[], onToken?: OnToken, tools?: Tool[]) {
        const response = await fetch(`${this.ollamaUrl}/api/chat`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                model: this.ollamaModel,
                messages: history,
                stream: Boolean(onToken),
                think: this.thinks,
                options: { num_predict: this.maxTokens },
                ...(tools?.length ? { tools: tools.map(describeTool) } : {}),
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
            return { ...shape(data, data.message?.content ?? "", data.message?.thinking ?? ""), toolCalls: data.message?.tool_calls ?? [] };
        }

        const reader = response.body!.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let content = "";
        let thinking = "";
        let last: any = {};
        const calls: ToolCall[] = [];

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
                if (data.message?.tool_calls?.length) calls.push(...data.message.tool_calls);
            }
        }

        return { ...shape(last, content, thinking), toolCalls: calls };
    }

    // Magnitude speaks OpenAI chat completions, which differs from ollama in
    // two ways that matter.
    //
    // One: a tool result must carry the id of the call it answers, and must
    // follow an assistant message that made that call. This history keeps
    // neither, because ollama wants neither, so the pairs are rebuilt here.
    // The ids are invented; nothing reads them except the model, which only
    // needs them to line results up with calls.
    //
    // Two: thinking comes back as its own field rather than inside the text,
    // so it is wrapped in <think> on the way out, which is what split() reads.
    private toOpenAi(history: Message[]) {
        const out: any[] = [];
        let waiting: { id: string; name: string; content: string }[] = [];

        // Emit the assistant that made the calls, then their results.
        const settle = () => {
            if (!waiting.length) return;

            out.push({
                role: "assistant",
                content: null,
                tool_calls: waiting.map(item => ({
                    id: item.id,
                    type: "function",
                    function: { name: item.name, arguments: "{}" },
                })),
            });

            for (const item of waiting) {
                out.push({ role: "tool", tool_call_id: item.id, content: item.content });
            }

            waiting = [];
        };

        for (const message of history) {
            if (message.role === "tool") {
                waiting.push({
                    id: `call_${out.length}_${waiting.length}`,
                    name: message.tool_name ?? "tool",
                    content: message.content,
                });
                continue;
            }

            settle();
            out.push({ role: message.role, content: message.content });
        }

        settle();
        return out;
    }

    private async callMagnitude(history: Message[], onToken?: OnToken, tools?: Tool[]) {
        if (!this.magnitudeModel) throw new Error("MAGNITUDE_MODEL is not set. List ids with: magnitude models list");

        const started = Date.now();

        const response = await fetch(`${this.magnitudeUrl}/inference/v1/chat/completions`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                ...(this.magnitudeKey ? { Authorization: `Bearer ${this.magnitudeKey}` } : {}),
            },
            body: JSON.stringify({
                model: this.magnitudeModel,
                messages: this.toOpenAi(history),
                // Always a stream, even when nobody is watching the tokens.
                // A plain request sends no headers until the whole answer is
                // finished, and fetch gives up waiting after five minutes --
                // which a slow model reaches long before it stops talking.
                // Streaming starts the response at the first token instead,
                // so the clock that matters is the gap between tokens.
                stream: true,
                // A stream carries no usage unless asked, and without it the
                // dashboard has no token count or rate to report.
                stream_options: { include_usage: true },
                max_tokens: this.magnitudeMaxTokens,
                // This model thinks hard by default: 825 tokens to say hello,
                // and sometimes the whole budget without reaching an answer.
                // "none" is the off switch, and AGENT_THINK already means that.
                ...(this.thinks ? {} : { reasoning_effort: "none" }),
                ...(tools?.length ? { tools: tools.map(describeTool) } : {}),
            }),
        });

        if (!response.ok) throw new Error(`Magnitude ${response.status}: ${await response.text()}`);

        // Arguments arrive as a json string, while a ToolCall holds an object.
        const asCall = (call: any): ToolCall => ({
            function: {
                name: call.function?.name ?? "",
                arguments: (() => {
                    try {
                        return JSON.parse(call.function?.arguments || "{}");
                    } catch {
                        return {};
                    }
                })(),
            },
        });

        const rate = (tokens: number | null) => {
            const seconds = (Date.now() - started) / 1000;
            return tokens && seconds ? +(tokens / seconds).toFixed(2) : null;
        };

        // The thinking comes back in its own field, but the model also writes
        // the closing tag into the text. Left alone, split() matches that one
        // and the rest of the tag leaks into the answer.
        const wrap = (thinking: string, content: string) => {
            const clean = (content ?? "").replace(/<\/?think>/g, "").trim();
            return `${thinking ? `<think>${thinking}</think>` : ""}${clean}`.trim();
        };

        const reader = response.body!.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let content = "";
        let thinking = "";
        let tokens: number | null = null;
        let promptTokens: number | null = null;

        // Tool calls arrive in pieces, identified by index rather than by id,
        // with the arguments split across however many events it takes.
        const building = new Map<number, { name: string; arguments: string }>();

        while (true) {
            const { done, value } = await reader.read();
            if (done) break;

            buffer += decoder.decode(value, { stream: true });
            const parts = buffer.split("\n");
            buffer = parts.pop() ?? "";

            for (const part of parts) {
                const line = part.trim();
                if (!line.startsWith("data:")) continue;

                const payload = line.slice(5).trim();
                if (payload === "[DONE]") continue;

                let data: any;
                try {
                    data = JSON.parse(payload);
                } catch {
                    continue;
                }

                if (data.usage) {
                    tokens = data.usage.completion_tokens ?? tokens;
                    promptTokens = data.usage.prompt_tokens ?? promptTokens;
                }

                const delta = data.choices?.[0]?.delta ?? {};

                // onToken is optional: the stream is how every answer arrives
                // now, but only a caller that asked for tokens hears them.
                if (delta.content) { content += delta.content; onToken?.({ content: delta.content }); }
                if (delta.reasoning_content) { thinking += delta.reasoning_content; onToken?.({ thinking: delta.reasoning_content }); }

                for (const piece of delta.tool_calls ?? []) {
                    const at = piece.index ?? 0;
                    const held = building.get(at) ?? { name: "", arguments: "" };
                    if (piece.function?.name) held.name = piece.function.name;
                    if (piece.function?.arguments) held.arguments += piece.function.arguments;
                    building.set(at, held);
                }
            }
        }

        return {
            raw: wrap(thinking, content),
            tokens,
            tokensPerSecond: rate(tokens),
            promptTokens,
            toolCalls: [...building.values()].map(held => asCall({ function: held })),
        };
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
        const spoken = [...messages].reverse().find(message => message.role === "user")?.content ?? "";
        const screening = this.guard ? Guard.screen(spoken) : { risk: 0, verdict: "allow" as const, hits: [] };

        if (screening.verdict !== "allow") {
            await this.trace("guard.input", { verdict: screening.verdict, risk: screening.risk, hits: screening.hits });
        }

        if (this.guard && screening.verdict === "block") {
            const refusal = this.refusal;
            if (onToken) onToken({ content: refusal });
            return { answer: refusal, thinking: undefined, raw: refusal, durationMs: 0, tokens: null, blocked: true };
        }

        // The standing order goes last so it is the nearest thing to the turn
        const preamble = [this.system, Guard.sanitise(this.about), this.guard ? Guard.STANDING : ""]
            .filter(Boolean)
            .join(" ");

        const history: Message[] = preamble
            ? [{ role: "system", content: preamble }, ...messages]
            : messages;

        await this.trace("model.call.start", {
            provider: this.provider,
            engine: this.engine,
            messages: history.length,
            maxTokens: this.maxTokens,
            streaming: Boolean(onToken),
            context: history,
        });

        const started = Date.now();

        // The model may answer, or may ask for tools and then answer.
        const directives: Array<Record<string, unknown>> = [];
        const alreadyRun = new Set<string>();
        let result = await this.callModel(history, onToken, this.tools);

        for (let round = 0; round < this.maxToolRounds && result.toolCalls?.length; round++) {
            history.push({ role: "assistant", content: result.raw ?? "", tool_calls: result.toolCalls });

            for (const call of result.toolCalls) {
                // A model that keeps asking for the same call is looping, not working
                const signature = `${call.function.name}:${JSON.stringify(call.function.arguments ?? {})}`;

                if (alreadyRun.has(signature)) {
                    await this.trace("tool.repeat", { tool: call.function.name, args: call.function.arguments });
                    history.push({ role: "tool", tool_name: call.function.name, content: "You already called this and it worked. Tell the person what happened; do not call it again." });
                    continue;
                }

                alreadyRun.add(signature);
                const outcome = await this.callTool(call.function.name, call.function.arguments);
                if (outcome.client) directives.push(outcome.client);
                history.push({ role: "tool", tool_name: call.function.name, content: outcome.text });
            }

            result = await this.callModel(history, onToken, this.tools);
        }

        const durationMs = Date.now() - started;

        const { thinking, answer } = this.split(result.raw);
        const tokens = result.tokens;

        await this.trace("model.call.done", {
            provider: this.provider,
            engine: this.engine,
            durationMs,
            tokens,
            promptTokens: result.promptTokens,
            tokensPerSecond: result.tokensPerSecond ?? (tokens ? +(tokens / (durationMs / 1000)).toFixed(2) : null),
            cost: (result as any).cost ?? null,
            thinking,
            answer,
        });

        // Last line of defence: did the preamble come back out in the answer?
        if (this.guard && preamble && Guard.leaked(answer, preamble)) {
            await this.trace("guard.output", { verdict: "block", reason: "system prompt echoed" });
            const refusal = this.refusal;
            return { answer: refusal, thinking, raw: refusal, durationMs, tokens, blocked: true, directives };
        }

        return { answer, thinking, raw: result.raw, durationMs, tokens, directives };
    }

    abstract run(prompt: string, onToken?: OnToken): Promise<string>;
}
