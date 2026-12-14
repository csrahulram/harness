// Runs the scenarios against a throwaway harness and reports.
//
// Sequential on purpose: one local model, one GPU. Running two scenarios at
// once would measure contention rather than behaviour.
//
//   npm run eval                     the fast and model scenarios
//   npm run eval -- --all            everything, network and builds included
//   npm run eval -- --tag fast       only one tag
//   npm run eval -- --only guard     only scenarios whose name contains this
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { boot } from "./harness.js";
import { scenarios, type Scenario, type Result } from "./scenarios.js";

const REPORTS = path.resolve(".evals");

const argv = process.argv.slice(2);
const flag = (name: string) => {
    const at = argv.indexOf(`--${name}`);
    return at === -1 ? undefined : argv[at + 1];
};
const has = (name: string) => argv.includes(`--${name}`);

// Slow and networked scenarios are opt-in: one needs the internet, the other
// takes minutes of a local coding model's time.
const DEFAULT_SKIP = ["slow", "network"];

function chosen(): Scenario[] {
    const only = flag("only");
    const tag = flag("tag");

    return scenarios.filter(scenario => {
        if (only && !scenario.name.toLowerCase().includes(only.toLowerCase())) return false;
        if (tag) return scenario.tags.includes(tag);
        if (has("all")) return true;
        return !scenario.tags.some(each => DEFAULT_SKIP.includes(each));
    });
}

const pad = (text: string, width: number) => text + " ".repeat(Math.max(0, width - text.length));
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

type Record_ = { name: string; tags: string[]; ok: boolean; detail: string; durationMs: number };

async function main() {
    const picked = chosen();

    if (!picked.length) {
        console.error("No scenario matched. Known scenarios:");
        for (const scenario of scenarios) console.error(`  ${scenario.name}  [${scenario.tags.join(" ")}]`);
        process.exit(2);
    }

    const width = Math.max(...picked.map(scenario => scenario.name.length)) + 2;

    console.log(`\nbooting a throwaway harness for ${picked.length} scenario(s)\n`);
    const rig = await boot({ quiet: !has("verbose") });
    console.log(`  api       ${rig.api}`);
    console.log(`  workspace ${rig.workspace}\n`);

    const records: Record_[] = [];
    const startedAll = Date.now();

    try {
        for (const scenario of picked) {
            process.stdout.write(`  ${pad(scenario.name, width)}`);
            const started = Date.now();

            let result: Result;
            try {
                result = await scenario.run(rig);
            } catch (error) {
                result = { ok: false, detail: `threw: ${String(error).slice(0, 300)}` };
            }

            const durationMs = Date.now() - started;
            records.push({ name: scenario.name, tags: scenario.tags, ...result, durationMs });

            console.log(`${result.ok ? "ok  " : "FAIL"}  ${pad(seconds(durationMs), 7)} ${result.detail}`);
        }
    } finally {
        rig.stop();
    }

    const failed = records.filter(record => !record.ok);
    const report = {
        at: new Date().toISOString(),
        provider: process.env.EVAL_PROVIDER ?? "ollama",
        durationMs: Date.now() - startedAll,
        passed: records.length - failed.length,
        failed: failed.length,
        scenarios: records,
    };

    mkdirSync(REPORTS, { recursive: true });
    writeFileSync(path.join(REPORTS, "latest.json"), JSON.stringify(report, null, 2));
    writeFileSync(path.join(REPORTS, `${report.at.replace(/[:.]/g, "-")}.json`), JSON.stringify(report, null, 2));

    console.log(
        `\n  ${report.passed}/${records.length} passed in ${seconds(report.durationMs)}`
        + `  ->  .evals/latest.json\n`,
    );

    process.exit(failed.length ? 1 : 0);
}

main().catch(error => {
    console.error(`\nthe run could not start: ${String(error)}\n`);
    process.exit(2);
});
