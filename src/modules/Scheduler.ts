// One queue in front of the hardware.
//
// There is one GPU. Two model calls at once do not go twice as fast: they
// swap weights, thrash the cache and both finish later than if they had
// waited their turn. So every call to a provider goes through a lane here,
// and a lane runs as many at a time as the thing behind it can actually do.
//
// Lanes are named after the resource, not the caller. The local pipeline and
// ollama both sit on the GPU, so they share one lane and one slot. A remote
// CLI is someone else's machine, so it gets a wider lane of its own.
//
// Priority matters because the work is not equal. A person waiting in the
// chat box should not sit behind five attempts of a coding model building a
// feature for later. Interactive work goes first; background work that has
// waited long enough is promoted so it cannot be starved outright.
//
// One rule for callers: hold a slot around a single model call and nothing
// more. If work inside a slot queues again on the same lane, a lane of one
// deadlocks. Agent.ask releases the slot before it runs any tool, which is
// what keeps an agent free to call another agent.
import { EventEmitter } from "node:events";

export type Priority = "interactive" | "background";

export type Request = {
    lane?: string;
    priority?: Priority;
    label?: string;
    waitMs?: number;
};

export type Waiting = {
    id: number;
    lane: string;
    priority: Priority;
    label: string;
    queuedAt: number;
    waitedMs: number;
};

type Ticket<T = any> = {
    id: number;
    lane: string;
    priority: Priority;
    label: string;
    queuedAt: number;
    waitMs: number;
    work: () => Promise<T>;
    resolve: (value: { value: T; waitedMs: number; queueDepth: number }) => void;
    reject: (reason: Error) => void;
    timer?: NodeJS.Timeout;
};

type Lane = {
    name: string;
    limit: number;
    running: Set<Ticket<any>>;
    queue: Ticket<any>[];
};

const number = (name: string, fallback: number) => {
    const raw = Number(process.env[name]);
    return Number.isFinite(raw) && raw > 0 ? raw : fallback;
};

// A background ticket that has waited this long counts as interactive, so a
// steady stream of chat cannot hold a build back forever.
const AGE_MS = number("SCHEDULER_AGE_MS", 45000);

// How long anything may sit in a queue before it gives up. Long, because a
// legitimate wait behind one slow build is minutes, not seconds.
const WAIT_MS = number("SCHEDULER_WAIT_MS", 900000);

const LIMITS: Record<string, number> = {
    gpu: number("SCHEDULER_GPU_LIMIT", 1),
    cli: number("SCHEDULER_CLI_LIMIT", 4),
    net: number("SCHEDULER_NET_LIMIT", 4),
};

const RANK: Record<Priority, number> = { interactive: 0, background: 1 };

class Scheduler extends EventEmitter {
    private lanes = new Map<string, Lane>();
    private nextId = 1;

    // Totals, for the dashboard and the evals
    stats = { served: 0, failed: 0, expired: 0, waitedMs: 0, queuedCount: 0 };

    private lane(name: string): Lane {
        let lane = this.lanes.get(name);

        if (!lane) {
            lane = { name, limit: LIMITS[name] ?? 1, running: new Set(), queue: [] };
            this.lanes.set(name, lane);
        }

        return lane;
    }

    limit(name: string, value?: number) {
        const lane = this.lane(name);
        if (value !== undefined && value > 0) {
            lane.limit = value;
            this.pump(lane);
        }
        return lane.limit;
    }

    // Run work when the lane has room. The result carries how long it waited,
    // so a caller can put that in its trace without timing it itself.
    run<T>(request: Request, work: () => Promise<T>) {
        const lane = this.lane(request.lane ?? "gpu");

        return new Promise<{ value: T; waitedMs: number; queueDepth: number }>((resolve, reject) => {
            const ticket: Ticket<T> = {
                id: this.nextId++,
                lane: lane.name,
                priority: request.priority ?? "interactive",
                label: request.label ?? "model call",
                queuedAt: Date.now(),
                waitMs: request.waitMs ?? WAIT_MS,
                work,
                resolve,
                reject,
            };

            lane.queue.push(ticket);
            if (lane.running.size >= lane.limit) {
                this.stats.queuedCount++;
                this.emit("queued", this.describe(ticket, lane));
            }

            ticket.timer = setTimeout(() => {
                const at = lane.queue.indexOf(ticket);
                if (at === -1) return;

                lane.queue.splice(at, 1);
                this.stats.expired++;
                this.emit("expired", this.describe(ticket, lane));
                reject(new Error(
                    `${ticket.label} waited ${Math.round(ticket.waitMs / 1000)}s for the ${lane.name} lane and gave up`,
                ));
            }, ticket.waitMs);

            this.pump(lane);
        });
    }

    // Who goes next: interactive first, then whoever has waited longest. A
    // background ticket older than AGE_MS is treated as interactive.
    private pick(lane: Lane) {
        const now = Date.now();

        const weight = (ticket: Ticket) => {
            const waited = now - ticket.queuedAt;
            const aged = ticket.priority === "background" && waited >= AGE_MS;
            return aged ? RANK.interactive : RANK[ticket.priority];
        };

        let best = 0;

        for (let at = 1; at < lane.queue.length; at++) {
            const contender = lane.queue[at]!;
            const leader = lane.queue[best]!;
            const difference = weight(contender) - weight(leader);

            if (difference < 0 || (difference === 0 && contender.queuedAt < leader.queuedAt)) best = at;
        }

        return lane.queue.splice(best, 1)[0];
    }

    private pump(lane: Lane) {
        while (lane.running.size < lane.limit && lane.queue.length) {
            const ticket = this.pick(lane);
            if (!ticket) break;

            if (ticket.timer) clearTimeout(ticket.timer);

            const waitedMs = Date.now() - ticket.queuedAt;
            const queueDepth = lane.queue.length;

            lane.running.add(ticket);
            this.stats.waitedMs += waitedMs;
            this.emit("started", { ...this.describe(ticket, lane), waitedMs });

            // Deliberately not awaited: pump returns so the loop can fill the
            // remaining slots, and the finally clause pumps again on the way out.
            void (async () => {
                try {
                    const value = await ticket.work();
                    this.stats.served++;
                    ticket.resolve({ value, waitedMs, queueDepth });
                } catch (error) {
                    this.stats.failed++;
                    ticket.reject(error instanceof Error ? error : new Error(String(error)));
                } finally {
                    lane.running.delete(ticket);
                    this.emit("finished", this.describe(ticket, lane));
                    this.pump(lane);
                }
            })();
        }
    }

    private describe(ticket: Ticket, lane: Lane): Waiting & { ahead: number } {
        return {
            id: ticket.id,
            lane: lane.name,
            priority: ticket.priority,
            label: ticket.label,
            queuedAt: ticket.queuedAt,
            waitedMs: Date.now() - ticket.queuedAt,
            ahead: lane.queue.length,
        };
    }

    // What the queue looks like right now
    state() {
        const now = Date.now();

        return {
            lanes: [...this.lanes.values()].map(lane => ({
                name: lane.name,
                limit: lane.limit,
                running: lane.running.size,
                waiting: lane.queue.length,
                busiestWaitMs: lane.queue.reduce((worst, ticket) => Math.max(worst, now - ticket.queuedAt), 0),
                queue: lane.queue
                    .map(ticket => ({
                        id: ticket.id,
                        label: ticket.label,
                        priority: ticket.priority,
                        waitedMs: now - ticket.queuedAt,
                    }))
                    .sort((a, b) => b.waitedMs - a.waitedMs)
                    .slice(0, 10),
            })),
            stats: {
                ...this.stats,
                averageWaitMs: this.stats.served ? Math.round(this.stats.waitedMs / this.stats.served) : 0,
            },
        };
    }

    // Which lane a provider contends on. Anything unknown gets its own lane
    // of one, which is the safe assumption for a local resource.
    laneFor(provider: string) {
        if (provider === "local" || provider === "ollama" || provider === "magnitude") return "gpu";
        if (provider === "cli" || provider === "claude") return "cli";
        return provider;
    }
}

export const scheduler = new Scheduler();
export default scheduler;
