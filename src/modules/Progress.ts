// A place for slow background work to say how it is getting on.
//
// A build takes minutes. The turn that started it has already finished by
// then, so its progress cannot ride on that turn's stream. Work publishes
// here instead and the page listens on /api/progress.
import { EventEmitter } from "node:events";

export type Step = {
    build: string;
    user: string;
    at: string;
    stage: string;
    note: string;
    percent: number;
    done?: boolean;
    ok?: boolean;
};

const bus = new EventEmitter();
bus.setMaxListeners(50);

// Kept so a page that connects late still sees what happened
const history = new Map<string, Step[]>();

function publish(step: Omit<Step, "at">) {
    const full: Step = { ...step, at: new Date().toISOString() };

    const seen = history.get(full.build) ?? [];
    seen.push(full);
    history.set(full.build, seen.slice(-80));

    bus.emit(full.user, full);
    bus.emit("*", full);
    return full;
}

function subscribe(user: string, listener: (step: Step) => void) {
    bus.on(user, listener);
    return () => bus.off(user, listener);
}

function steps(build: string) {
    return history.get(build) ?? [];
}

// Builds that have not finished, so a reloading page can rejoin one
function running(user: string) {
    return [...history.values()]
        .filter(steps => steps.length && steps[0]!.user === user && !steps.at(-1)!.done)
        .map(steps => steps.at(-1)!);
}

export default { publish, subscribe, steps, running };
