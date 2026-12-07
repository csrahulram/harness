// Copies host side state into backups/<timestamp>
import { cp, mkdir, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";

const SOURCES = ["workspace", ".env"];
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const target = path.resolve("backups", stamp);

await mkdir(target, { recursive: true });

const copied = [];

for (const source of SOURCES) {
    const from = path.resolve(source);
    try {
        await stat(from);
    } catch {
        continue;
    }
    await cp(from, path.join(target, source), { recursive: true });
    copied.push(source);
}

const sessions = await readdir(path.resolve("workspace/sessions")).catch(() => []);

await writeFile(
    path.join(target, "backup.json"),
    JSON.stringify({ at: new Date().toISOString(), copied, agents: sessions }, null, 2),
);

console.log(`Backed up ${copied.join(", ") || "nothing"} to ${target}`);
