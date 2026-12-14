// Builds a tool the agent does not have yet, using the local coding model.
//
// The loop that matters is write → typecheck → feed the errors back. A small
// local model rarely gets a file right first time, and almost never gets it
// right twice in a row by luck; the compiler is what turns "plausible" into
// "compiles". Everything the model produces is still a patch in a throwaway
// worktree that has to pass the gates before it is allowed near src/tools.
import { writeFile, mkdir, readFile, copyFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import path from "node:path";
import Coder from "../agents/coder/main.js";
import Worktree from "./Worktree.js";
import Gates from "./Gates.js";
import Progress from "./Progress.js";

const TOOLS = path.resolve("src/tools");

// One build at a time per person: they are slow, they share one gpu, and two
// at once means two models writing into the same folder.
const inFlight = new Set<string>();

export function busy(user: string) {
    return inFlight.has(user);
}

export type Plan = {
    name: string;
    summary: string;
    model?: string;
};

// A worked example beats any amount of description for a small model
async function example() {
    try {
        return await readFile(path.join(TOOLS, "whoami.ts"), "utf8");
    } catch {
        return "";
    }
}

function slug(text: string) {
    return String(text ?? "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 40) || "new_tool";
}

// Models like to wrap code in prose and fences. Take the biggest block.
function code(answer: string) {
    const fences = [...String(answer ?? "").matchAll(/```(?:ts|typescript|javascript|js)?\s*\n([\s\S]*?)```/g)]
        .map(hit => (hit[1] ?? "").trim())
        .filter(Boolean);

    // A reply often holds several blocks: the file, a snippet of the fix, a
    // shell line. The one that is a module is the one we want, not the longest.
    const whole = fences.filter(block => block.includes("export default"));
    const best = whole.sort((a, b) => b.length - a.length)[0]
        ?? fences.sort((a, b) => b.length - a.length)[0]
        ?? String(answer ?? "");

    return best.trim();
}

function brief(plan: Plan, sample: string, errors?: string, previous?: string) {
    const lines = [
        `Write one TypeScript file: src/tools/${plan.name}.ts`,
        "",
        `It must add this capability: ${plan.summary}`,
        "",
        "Rules, all of them mandatory:",
        "- Export a default object matching the Tool type from ../abstract/Tool.js.",
        "- Import the type with: import type { Tool } from \"../abstract/Tool.js\";",
        "- parameters must be a JSON Schema object with type \"object\".",
        "- run(args, context) returns { text: string } and must never throw: catch and describe failures in text.",
        "- Use only node builtins and packages already in package.json. Add no dependencies.",
        "- No top level work: do everything inside run().",
        "- Answer with the complete file in one TypeScript code block and nothing else.",
        "",
        // Generic idioms a small model gets wrong again and again. The raw
        // compiler error names the symptom; these name the cure.
        "This project compiles under strict TypeScript. Avoid the usual traps:",
        "- An options object of string literals widens to `string` and stops matching its type.",
        "  Write `{ hour: \"numeric\" } as const`, or pass the object inline at the call.",
        "- Every relative import needs a .js extension, even from a .ts file: `../abstract/Tool.js`.",
        "- Give every parameter a type. An implicit `any` is an error here, not a warning.",
        "- Index into an array or a record only after checking the value exists.",
        "- `catch (error)` gives you `unknown`: wrap it with `String(error)` before using it.",
        "",
        "Here is an existing tool in this codebase. Match its shape exactly:",
        "```ts",
        sample,
        "```",
    ];

    // Without its own last attempt in front of it the model rewrites from
    // scratch every round and tends to repeat the same mistake.
    if (errors && previous) {
        lines.push(
            "",
            "This is the file you wrote last time:",
            "```ts",
            previous,
            "```",
            "",
            "It failed. Change only what these errors require and return the whole corrected file:",
            "```",
            errors,
            "```",
            "",
            "Do not start again from nothing, and do not reintroduce a mistake you have already been shown.",
        );
    }

    return lines.join("\n");
}

// A file that compiles can still be wrong. This asks for a smoke test, runs
// it, and hands any failure back to the model as another compiler error would
// be: the loop is identical, only the judge is different.
function testBrief(plan: Plan, source: string) {
    return [
        `Write a smoke test for this tool, as a single file: src/tools/${plan.name}.spec.mts`,
        "",
        "Rules:",
        `- Import it with: import tool from "./${plan.name}.js";`,
        "- Call tool.run(args, { user: \"test\", signedIn: false, agent: \"test\", session: \"test\" }).",
        "- Check the result: it must be an object with a non-empty string `text`.",
        "- Check the text is actually right for the arguments you passed, not merely present.",
        "- On any failure: throw new Error(\"...\") saying what was wrong.",
        "- On success print: console.log(\"ok\").",
        "- No test framework, no imports beyond node builtins and the tool itself.",
        "- Answer with the complete file in one TypeScript code block and nothing else.",
        "",
        "The tool under test:",
        "```ts",
        source,
        "```",
    ].join("\n");
}

async function probe(work: { dir: string }, plan: Plan, source: string) {
    const answer = await Coder.draft(testBrief(plan, source));
    const spec = code(answer);
    const file = path.join(work.dir, "src", "tools", `${plan.name}.spec.mts`);

    await writeFile(file, spec, "utf8");

    const run = spawnSync(
        process.execPath,
        [path.resolve("node_modules/tsx/dist/cli.mjs"), file],
        { cwd: work.dir, encoding: "utf8", timeout: 90000, windowsHide: true },
    );

    const output = `${run.stdout ?? ""}${run.stderr ?? ""}`.trim();
    return { ok: run.status === 0, output: output.slice(0, 3000), spec };
}

export async function build(capability: string, user: string, attempts = 5, track?: string, label?: string) {
    // A researched project already has an id the page is watching
    const id = track ?? randomUUID().slice(0, 8);
    // The name comes from the short goal, the brief from the research
    const plan: Plan = { name: slug(label ?? capability).slice(0, 30), summary: capability };

    const say = (stage: string, note: string, percent: number, extra: Partial<{ done: boolean; ok: boolean }> = {}) =>
        Progress.publish({ build: id, user, stage, note, percent, ...extra });

    inFlight.add(user);
    say("start", `Working out how to build ${plan.name}`, 5);

    const work = Worktree.create(`feature-${plan.name}`);
    const sample = await example();
    const target = path.join(work.dir, "src", "tools", `${plan.name}.ts`);
    let errors: string | undefined;
    let previous: string | undefined;

    try {
        for (let attempt = 1; attempt <= attempts; attempt++) {
            const share = 20 + Math.round((attempt - 1) * (45 / attempts));
            say("write", attempt === 1 ? "Writing the tool" : `Fixing what did not compile (try ${attempt})`, share);

            const answer = await Coder.draft(brief(plan, sample, errors, previous));
            const source = code(answer);

            // Keep the last file that was at least a module. Feeding a stub or
            // a fragment back as "your previous attempt" makes the next one worse.
            if (!source.includes("export default")) {
                errors = "You replied without a complete file. Return the entire file, ending in `export default`, inside one TypeScript code block, with no commentary.";
                say("write", "It replied with a fragment, asking again", share + 2);
                continue;
            }

            previous = source;

            await mkdir(path.dirname(target), { recursive: true });
            await writeFile(target, source, "utf8");

            say("check", "Compiling it and running the gates", share + 15);

            const gates = await Gates.run(work);
            const failed = gates.filter(gate => !gate.ok);

            if (!failed.length) {
                say("test", "It compiles. Writing a test and running it.", share + 25);

                const tried = await probe(work, plan, source);

                if (!tried.ok) {
                    errors = `the tool compiled but failed its own test:\n${tried.output}`;
                    say("test", `The test failed on try ${attempt}`, share + 28);
                    continue;
                }

                say("install", "It compiles and passes its test. Installing it.", 90);

                await copyFile(target, path.join(TOOLS, `${plan.name}.ts`));
                const added = await register(plan.name);

                say("done", added
                    ? `${plan.name} is ready. Ask me again and I will use it.`
                    : `${plan.name} was written to src/tools but could not be loaded yet.`,
                    100, { done: true, ok: added });

                return { id, ok: added, name: plan.name, branch: work.branch, attempts: attempt };
            }

            errors = failed.map(gate => `${gate.name}: ${gate.detail}`).join("\n").slice(0, 4000);
            say("check", `Not yet: ${failed.map(gate => gate.name).join(", ")}`, share + 20);
        }

        say("failed", `I could not get ${plan.name} to compile after ${attempts} tries. The attempts are on branch ${work.branch}.`, 100, { done: true, ok: false });
        return { id, ok: false, name: plan.name, branch: work.branch, attempts, errors };
    } catch (error) {
        say("failed", `The build stopped: ${String(error).slice(0, 200)}`, 100, { done: true, ok: false });
        return { id, ok: false, name: plan.name, branch: work.branch, attempts: 0, errors: String(error) };
    } finally {
        inFlight.delete(user);
    }
}

// Load the new file and hand it to every agent already running, so the
// capability appears without restarting the server.
async function register(name: string) {
    try {
        const module = await import(`../tools/${name}.ts?built=${Date.now()}`);
        const tool = module.default;
        if (!tool?.name || typeof tool.run !== "function") return false;

        const { default: Roster } = await import("./Roster.js");
        for (const entry of Roster.list()) {
            const agent = Roster.forUser(entry.user);
            if (!agent.tool(tool.name)) agent.tools.push(tool);
        }

        const registry = await import("../tools/index.js");
        if (!registry.tools.find(existing => existing.name === tool.name)) registry.tools.push(tool);

        return true;
    } catch {
        return false;
    }
}

export default { build, busy };
