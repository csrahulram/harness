// A small MCP client: speaks JSON-RPC 2.0 over a child process's stdin/stdout.
//
// Enough of the protocol to be useful and no more: initialize, tools/list,
// tools/call. It works against any stdio MCP server, ours or someone else's.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";

export type Server = {
    name: string;
    command: string;
    args?: string[];
    env?: Record<string, string>;
    cwd?: string;
};

export type RemoteTool = {
    name: string;
    description?: string;
    inputSchema?: { type: string; properties?: Record<string, any>; required?: string[] };
};

type Pending = { resolve: (value: any) => void; reject: (reason: Error) => void; timer: NodeJS.Timeout };

const PROTOCOL = "2024-11-05";

// Only needed when windows forces us through a shell
const quote = (value: string) => (/s/.test(value) ? JSON.stringify(value) : value);

export class McpClient {
    readonly name: string;

    private child?: ChildProcessWithoutNullStreams;
    private pending = new Map<number, Pending>();
    private buffer = "";
    private nextId = 1;
    private starting?: Promise<void>;

    tools: RemoteTool[] = [];
    timeoutMs = 30000;

    constructor(private server: Server) {
        this.name = server.name;
    }

    get live() {
        return Boolean(this.child && this.child.exitCode === null);
    }

    // Safe to call repeatedly: the handshake runs once.
    start() {
        if (!this.starting) this.starting = this.handshake();
        return this.starting;
    }

    // Windows ships npx, npm and yarn as .cmd, which CreateProcess will not
    // resolve on its own. Everything else is left exactly as given.
    private candidates() {
        const { command } = this.server;
        if (process.platform !== "win32") return [command];
        if (/\.(exe|cmd|bat|com)$/i.test(command) || command.includes("/") || command.includes("\\")) return [command];
        return [command, `${command}.cmd`, `${command}.bat`];
    }

    private launch() {
        const problems: string[] = [];

        for (const command of this.candidates()) {
            // Since node 20, windows refuses to spawn a .cmd or .bat without a
            // shell. Args here come from server config, not from a model.
            const viaShell = /\.(cmd|bat)$/i.test(command);
            const args = this.server.args ?? [];

            try {
                const child = spawn(command, viaShell ? args.map(quote) : args, {
                    cwd: this.server.cwd,
                    env: { ...process.env, ...(this.server.env ?? {}) },
                    windowsHide: true,
                    stdio: ["pipe", "pipe", "pipe"],
                    shell: viaShell,
                }) as ChildProcessWithoutNullStreams;

                // A missing binary is reported asynchronously, so ask node directly
                if (child.pid !== undefined) return child;

                child.removeAllListeners();
                child.on("error", () => {});
                problems.push(`${command}: did not start`);
            } catch (error) {
                problems.push(`${command}: ${(error as Error).message}`);
            }
        }

        throw new Error(`Could not start "${this.server.command}" for ${this.name}. ${problems.join("; ")}`);
    }

    private async handshake() {
        this.child = this.launch();

        this.child.stdout.setEncoding("utf8");
        this.child.stdout.on("data", piece => this.absorb(piece));
        this.child.on("exit", code => this.collapse(new Error(`${this.name} exited with ${code}`)));
        this.child.on("error", error => this.collapse(error as Error));

        await this.send("initialize", {
            protocolVersion: PROTOCOL,
            capabilities: {},
            clientInfo: { name: "harness", version: "1.0.0" },
        });

        this.notify("notifications/initialized");

        const listed = await this.send("tools/list", {});
        this.tools = listed?.tools ?? [];
    }

    // Servers emit one json object per line
    private absorb(piece: string) {
        this.buffer += piece;
        const lines = this.buffer.split("\n");
        this.buffer = lines.pop() ?? "";

        for (const line of lines) {
            if (!line.trim()) continue;

            let message: any;
            try {
                message = JSON.parse(line);
            } catch {
                continue; // a server logging to stdout is noise, not an answer
            }

            const waiting = message.id !== undefined ? this.pending.get(message.id) : undefined;
            if (!waiting) continue;

            clearTimeout(waiting.timer);
            this.pending.delete(message.id);

            if (message.error) waiting.reject(new Error(message.error.message ?? "mcp error"));
            else waiting.resolve(message.result);
        }
    }

    private collapse(reason: Error) {
        for (const [, waiting] of this.pending) {
            clearTimeout(waiting.timer);
            waiting.reject(reason);
        }
        this.pending.clear();
    }

    private write(payload: object) {
        if (!this.child?.stdin.writable) throw new Error(`${this.name} is not running`);
        this.child.stdin.write(JSON.stringify(payload) + "\n");
    }

    private notify(method: string, params: object = {}) {
        this.write({ jsonrpc: "2.0", method, params });
    }

    private send(method: string, params: object): Promise<any> {
        const id = this.nextId++;

        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pending.delete(id);
                reject(new Error(`${this.name} did not answer ${method} within ${this.timeoutMs}ms`));
            }, this.timeoutMs);

            this.pending.set(id, { resolve, reject, timer });

            try {
                this.write({ jsonrpc: "2.0", id, method, params });
            } catch (error) {
                clearTimeout(timer);
                this.pending.delete(id);
                reject(error as Error);
            }
        });
    }

    async call(tool: string, args: Record<string, any>) {
        await this.start();
        const result = await this.send("tools/call", { name: tool, arguments: args ?? {} });

        const text = (result?.content ?? [])
            .filter((part: any) => part?.type === "text")
            .map((part: any) => part.text)
            .join("\n")
            .trim();

        if (result?.isError) throw new Error(text || "the tool reported an error");
        return text;
    }

    stop() {
        this.child?.kill();
        this.collapse(new Error(`${this.name} was stopped`));
        this.starting = undefined as any;
    }
}

export default McpClient;
