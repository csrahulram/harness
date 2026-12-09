// An MCP server that gives the agent the open web: search and fetch.
//
// Runs as its own process and talks JSON-RPC over stdin/stdout, so it is
// swappable for anyone else's MCP server without the agent noticing.
//
// It refuses anything that is not public https. An agent talked into fetching
// http://192.168.1.1/ or http://localhost:5200/api/... would be reaching into
// the machine it runs on, which is the whole point of blocking it.
import { lookup } from "node:dns/promises";

const PROTOCOL = "2024-11-05";
// Deliberately generic: a site the agent reads has no business learning whose
// machine or repository this is. Override with WEB_USER_AGENT if a service you
// use asks automated clients to identify themselves.
const AGENT = process.env.WEB_USER_AGENT ?? "local-assistant/1.0";
const LIMIT = 400000;

type Rpc = { jsonrpc: "2.0"; id?: number; method?: string; params?: any; result?: any; error?: any };

const say = (message: Rpc) => process.stdout.write(JSON.stringify(message) + "\n");
const ok = (id: number, text: string) => say({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text }] } });
const bad = (id: number, text: string) => say({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text }], isError: true } });

// Private, loopback, link-local and carrier-grade ranges: not the internet
function privateAddress(ip: string) {
    if (ip === "::1" || ip.startsWith("fc") || ip.startsWith("fd") || ip.startsWith("fe80")) return true;

    const parts = ip.split(".").map(Number);
    if (parts.length !== 4 || parts.some(Number.isNaN)) return false;

    const [a, b] = parts as [number, number, number, number];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
}

// Resolves the name and checks where it actually points, because a public
// hostname is free to resolve to 127.0.0.1
async function reachable(raw: string) {
    let target: URL;
    try {
        target = new URL(raw);
    } catch {
        return { allowed: false as const, why: `"${raw}" is not a url.` };
    }

    if (target.protocol !== "https:") {
        return { allowed: false as const, why: `Only https is allowed, and that url is ${target.protocol.replace(":", "")}.` };
    }

    try {
        const { address } = await lookup(target.hostname);
        if (privateAddress(address)) {
            return { allowed: false as const, why: `${target.hostname} points at a private address (${address}), so it is not on the public internet.` };
        }
    } catch {
        return { allowed: false as const, why: `${target.hostname} could not be resolved.` };
    }

    return { allowed: true as const, url: target };
}

function readable(html: string) {
    return html
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
        .replace(/<!--[\s\S]*?-->/g, " ")
        .replace(/<\/(?:p|div|li|tr|h[1-6]|section|article)>/gi, "\n")
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/[ \t]+/g, " ")
        .replace(/\n\s*\n\s*\n+/g, "\n\n")
        .trim();
}

async function search(query: string, count: number) {
    const endpoint = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
    const response = await fetch(endpoint, { headers: { "User-Agent": AGENT, "Accept-Language": "en" } });

    // 202 is how this endpoint turns an unwelcome client away: a 200-shaped
    // refusal with no results in it.
    if (!response.ok || response.status === 202) throw new Error(`the search engine answered ${response.status}`);

    const html = await response.text();
    const results: string[] = [];
    const block = /<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;

    let hit: RegExpExecArray | null;
    while ((hit = block.exec(html)) && results.length < count) {
        const href = hit[1]!;
        const title = readable(hit[2]!);

        // duckduckgo wraps results in a redirect
        let link = href;
        const wrapped = href.match(/uddg=([^&]+)/);
        if (wrapped) link = decodeURIComponent(wrapped[1]!);
        if (link.startsWith("//")) link = "https:" + link;

        if (title && link.startsWith("http")) results.push(`${results.length + 1}. ${title}\n   ${link}`);
    }

    if (!results.length) return `No results for "${query}".`;
    return `Results for "${query}":\n\n${results.join("\n")}\n\nFetch one of these urls to read the page.`;
}

async function grab(raw: string, limit: number) {
    const check = await reachable(raw);
    if (!check.allowed) throw new Error(check.why);

    const response = await fetch(check.url, {
        headers: { "User-Agent": AGENT, Accept: "text/html,text/plain,application/json;q=0.9" },
        redirect: "follow",
    });

    if (!response.ok) throw new Error(`${check.url.hostname} answered ${response.status}`);

    const type = response.headers.get("content-type") ?? "";
    const body = (await response.text()).slice(0, LIMIT);
    const text = type.includes("html") ? readable(body) : body;
    const cut = text.slice(0, limit);

    return `${check.url.href}\n\n${cut}${text.length > limit ? `\n\n[cut after ${limit} characters]` : ""}`;
}

const TOOLS = [
    {
        name: "web_search",
        description:
            "Search the web and get back a numbered list of titles and urls. " +
            "Use for anything current: prices, news, today's events, or facts you are unsure of. " +
            "Follow up with web_fetch on a url to read the page.",
        inputSchema: {
            type: "object",
            properties: {
                query: { type: "string", description: "What to search for." },
                count: { type: "number", description: "How many results, 1 to 10. Default 5." },
            },
            required: ["query"],
        },
    },
    {
        name: "web_fetch",
        description: "Fetch a public https page and return its readable text. Use it on a url from web_search or one the person gave you.",
        inputSchema: {
            type: "object",
            properties: {
                url: { type: "string", description: "The https url to read." },
                limit: { type: "number", description: "Most characters to return. Default 6000." },
            },
            required: ["url"],
        },
    },
];

async function handle(message: Rpc) {
    const { id, method, params } = message;
    if (id === undefined) return; // a notification

    if (method === "initialize") {
        return say({
            jsonrpc: "2.0",
            id,
            result: { protocolVersion: PROTOCOL, capabilities: { tools: {} }, serverInfo: { name: "web", version: "1.0.0" } },
        });
    }

    if (method === "tools/list") return say({ jsonrpc: "2.0", id, result: { tools: TOOLS } });

    if (method === "tools/call") {
        const name = params?.name;
        const args = params?.arguments ?? {};

        try {
            if (name === "web_search") {
                const count = Math.min(Math.max(Number(args.count) || 5, 1), 10);
                return ok(id, await search(String(args.query ?? ""), count));
            }

            if (name === "web_fetch") {
                const limit = Math.min(Math.max(Number(args.limit) || 6000, 500), 40000);
                return ok(id, await grab(String(args.url ?? ""), limit));
            }

            return bad(id, `There is no tool called ${name}.`);
        } catch (error) {
            return bad(id, String((error as Error).message ?? error).slice(0, 400));
        }
    }

    say({ jsonrpc: "2.0", id, error: { code: -32601, message: `unknown method ${method}` } });
}

let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", piece => {
    buffer += piece;
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";

    for (const line of lines) {
        if (!line.trim()) continue;
        try {
            void handle(JSON.parse(line));
        } catch {
            // not json: ignore rather than die
        }
    }
});
