// Restores host side state from backups/<timestamp>, newest unless one is named
import { cp, readdir, stat } from "node:fs/promises";
import path from "node:path";

const root = path.resolve("backups");
const wanted = process.argv[2];

const available = (await readdir(root).catch(() => [])).sort();

if (!available.length) {
    console.error("No backups found. Run npm run backup first.");
    process.exit(1);
}

const name = wanted ?? available.at(-1);

if (!available.includes(name)) {
    console.error(`Unknown backup: ${name}\nAvailable:\n  ${available.join("\n  ")}`);
    process.exit(1);
}

const source = path.join(root, name);
const restored = [];

for (const entry of ["workspace", ".env"]) {
    const from = path.join(source, entry);
    try {
        await stat(from);
    } catch {
        continue;
    }
    await cp(from, path.resolve(entry), { recursive: true });
    restored.push(entry);
}

console.log(`Restored ${restored.join(", ") || "nothing"} from ${name}`);
