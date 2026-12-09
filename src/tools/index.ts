// Every tool an agent may be given.
//
// The folder is the registry. Drop a file in beside this one and it is picked
// up at startup, which is what lets a tool the coding agent built survive a
// restart instead of living only in the process that happened to make it.
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Tool } from "../abstract/Tool.js";

const here = path.dirname(fileURLToPath(import.meta.url));

function looksLikeTool(value: any): value is Tool {
    return Boolean(
        value &&
        typeof value.name === "string" &&
        typeof value.description === "string" &&
        typeof value.run === "function" &&
        value.parameters?.type === "object",
    );
}

async function load() {
    const found: Tool[] = [];

    const files = readdirSync(here)
        .filter(file => /\.(ts|js|mts|mjs)$/.test(file))
        .filter(file => !/^index\./.test(file))
        .filter(file => !/\.(spec|test)\./.test(file))
        .filter(file => !/\.d\.ts$/.test(file))
        .sort();

    for (const file of files) {
        try {
            const module = await import(`./${file.replace(/\.ts$/, ".js")}`);
            const tool = module.default;

            if (!looksLikeTool(tool)) {
                console.warn(`tools: ${file} exports no tool, skipping`);
                continue;
            }

            if (found.some(other => other.name === tool.name)) {
                console.warn(`tools: ${file} repeats the name "${tool.name}", skipping`);
                continue;
            }

            found.push(tool);
        } catch (error) {
            // One broken tool must not stop the harness from starting
            console.warn(`tools: ${file} failed to load: ${String(error).slice(0, 200)}`);
        }
    }

    return found;
}

export const tools: Tool[] = await load();

export function pick(...names: string[]) {
    return names.map(name => {
        const found = tools.find(tool => tool.name === name);
        if (!found) throw new Error(`Unknown tool: ${name}. Have: ${tools.map(t => t.name).join(", ")}`);
        return found;
    });
}

export default tools;
