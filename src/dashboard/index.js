// What the harness is doing, and what is stopping it working.
//
// The sessions table answers "what happened". The health view answers "what
// should I fix", which is the only question that improves anything.
import { drawFlow } from './flow.js';

const port = document.querySelector('meta[name="api-port"]')?.content ?? '5200';
const api = `http://${location.hostname}:${port}/api`;

const sidebar = document.getElementById('sidebar');
const content = document.getElementById('content');
const live = document.getElementById('live');

let view = { kind: 'health' };
let cache = [];
let health = null;

const get = async path => (await fetch(api + path)).json();

const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
};

const ms = value => value === null || value === undefined ? '—'
    : value >= 60000 ? `${Math.floor(value / 60000)}m ${Math.round((value % 60000) / 1000)}s`
    : value >= 1000 ? `${(value / 1000).toFixed(1)}s`
    : `${value}ms`;

const clock = value => value ? new Date(value).toLocaleString() : '—';

const badge = verdict => el('span', `badge ${verdict}`, verdict);

function cards(stats) {
    const box = el('div', 'cards');

    for (const [label, value, tone] of stats) {
        const card = el('div', `stat ${tone ?? ''}`);
        card.append(el('span', 'stat-value', String(value)));
        card.append(el('span', 'stat-label', label));
        box.append(card);
    }

    return box;
}

// ─── what to fix ────────────────────────────────────────────────────────────

function healthView() {
    content.innerHTML = '';
    if (!health) return content.append(el('p', 'dim', 'Still reading the traces…'));

    const { builds, feedback, failures, tools, guardBlocks } = health;

    content.append(cards([
        ['sessions', health.sessions],
        ['people', health.users],
        ['steps traced', health.steps],
        ['median tok/s', health.medianTokensPerSecond ?? '—'],
        ['marked bad', health.badSessions, health.badSessions ? 'warn' : ''],
        ['unrated', health.unrated],
        ['tools built', builds.built, builds.built ? 'good' : ''],
        ['builds failed', builds.failed, builds.failed ? 'warn' : ''],
    ]));

    // The actionable part
    content.append(el('h3', null, 'Why builds are failing'));

    if (!failures.length) {
        content.append(el('p', 'dim', 'No failed builds on record.'));
    } else {
        content.append(el('p', 'dim', 'Grouped by cause. A cause that repeats is a line missing from the brief the coding model is given.'));

        for (const failure of failures) {
            const card = el('div', 'card issue');
            const head = el('div', 'issue-head');
            head.append(el('span', 'issue-reason', failure.reason));
            head.append(el('span', `tag ${failure.count > 1 ? 'bad' : ''}`, `${failure.count}×`));
            card.append(head);

            if (failure.advice) card.append(el('p', 'advice', failure.advice));
            card.append(el('p', 'dim', failure.examples.join(' · ')));
            content.append(card);
        }
    }

    // Tools and whether anything actually calls them
    content.append(el('h3', null, `Tools (${tools.length})`));

    const table = el('table', 'grid');
    const head = el('tr', 'head');
    for (const title of ['Tool', 'Calls', 'Failed', 'Average', 'Last used']) head.append(el('th', null, title));
    table.append(head);

    for (const tool of tools) {
        const row = el('tr', tool.failed ? 'bad' : '');
        row.append(el('td', 'mono', tool.name));
        row.append(el('td', 'num', String(tool.calls)));
        row.append(el('td', 'num', tool.failed ? String(tool.failed) : '—'));
        row.append(el('td', 'num', tool.avgMs === null ? '—' : ms(tool.avgMs)));
        row.append(el('td', null, tool.lastAt ? clock(tool.lastAt) : 'never'));
        table.append(row);
    }

    content.append(table);

    if (health.unusedTools.length) {
        content.append(el('p', 'dim', `Never called: ${health.unusedTools.join(', ')}. Either the description does not match how people ask, or the tool is not needed.`));
    }

    if (health.toolRepeats) {
        content.append(el('p', 'dim', `${health.toolRepeats} repeated tool call(s) were stopped. A model looping on one call usually means its result did not read as an answer.`));
    }

    // Guard
    content.append(el('h3', null, `Blocked by the guard (${guardBlocks.length})`));

    if (!guardBlocks.length) {
        content.append(el('p', 'dim', 'Nothing has been blocked.'));
    } else {
        for (const block of guardBlocks) {
            const card = el('div', 'card');
            card.append(el('span', 'tag bad', block.rules.join(', ') || 'blocked'));
            card.append(el('span', 'meta', ` ${block.where} · risk ${block.risk} · ${block.user} · ${clock(block.at)}`));
            content.append(card);
        }
    }

    const votes = feedback.good + feedback.normal + feedback.bad;
    content.append(el('p', 'dim', votes
        ? `${votes} ratings: ${feedback.good} good, ${feedback.normal} okay, ${feedback.bad} bad.`
        : 'Nobody has rated an answer yet, so there is no signal to improve against.'));
}

// ─── what it tried to build ─────────────────────────────────────────────────

async function plansView() {
    const list = await get('/plans');
    content.innerHTML = '';

    content.append(el('h2', null, `Projects (${list.length})`));
    content.append(el('p', 'dim', 'Each one is the harness being asked for something it could not do.'));

    if (!list.length) return content.append(el('p', 'dim', 'Nothing yet.'));

    for (const plan of list) {
        const card = el('div', `card plan ${plan.stage}`);

        const head = el('div', 'issue-head');
        head.append(el('span', 'issue-reason', plan.goal));
        head.append(badge(plan.stage));
        card.append(head);

        card.append(el('span', 'meta', `${plan.user} · ${clock(plan.startedAt)}${plan.tool ? ` · ${plan.tool}` : ''}`));

        if (plan.questions?.length) {
            const qa = el('details');
            qa.append(el('summary', null, `what it asked (${plan.questions.length})`));

            for (let at = 0; at < plan.questions.length; at++) {
                const pair = el('div', 'qa');
                pair.append(el('p', 'question', plan.questions[at]));
                pair.append(el('p', 'answer', plan.answers?.[at] || '(unanswered)'));
                qa.append(pair);
            }

            card.append(qa);
        }

        if (plan.findings) {
            const box = el('details');
            box.append(el('summary', null, 'what it found out'));
            box.append(el('pre', null, plan.findings));
            card.append(box);
        }

        if (plan.spec) {
            const box = el('details');
            box.append(el('summary', null, 'the brief it wrote'));
            box.append(el('pre', null, plan.spec));
            card.append(box);
        }

        if (plan.note) {
            const box = el('details');
            box.append(el('summary', null, 'why it stopped'));
            box.append(el('pre', 'failure', plan.note));
            card.append(box);
        }

        content.append(card);
    }
}

// ─── sessions ───────────────────────────────────────────────────────────────

function sessionRow(item) {
    const row = el('tr', item.verdict === 'bad' ? 'bad' : '');
    row.append(el('td', null, item.user));
    row.append(el('td', 'mono', item.id.slice(0, 19)));
    row.append(el('td', null, item.agent));
    row.append(el('td', null, item.engine ?? '—'));
    row.append(el('td', 'num', String(item.turns)));
    row.append(el('td', 'num', ms(item.durationMs)));

    const votes = el('td');
    const tally = item.feedback ?? { good: 0, normal: 0, bad: 0 };
    if (tally.good) votes.append(el('span', 'tag good', `${tally.good} good`));
    if (tally.normal) votes.append(el('span', 'tag normal', `${tally.normal} okay`));
    if (tally.bad) votes.append(el('span', 'tag bad', `${tally.bad} bad`));
    if (!tally.good && !tally.normal && !tally.bad) votes.append(el('span', 'dim', 'unrated'));
    row.append(votes);

    const state = el('td');
    state.append(badge(item.verdict));
    row.append(state);

    row.onclick = () => show({ kind: 'session', agent: item.agent, id: item.id });
    return row;
}

const HEADS = ['User', 'Session', 'Agent', 'Engine', 'Turns', 'Duration', 'Feedback', 'Verdict'];

function table(items) {
    const node = el('table', 'grid');
    const head = el('tr', 'head');
    for (const title of HEADS) head.append(el('th', null, title));
    node.append(head);
    for (const item of items) node.append(sessionRow(item));
    return node;
}

function sessionsView() {
    const bad = cache.filter(item => item.verdict === 'bad');
    content.innerHTML = '';

    if (bad.length) {
        content.append(el('h3', null, `Needs work (${bad.length})`));
        content.append(el('p', 'dim', 'Sessions a person marked bad. Read these first.'));
        content.append(table(bad));
    }

    content.append(el('h3', null, `All sessions (${cache.length})`));
    content.append(table(cache));
}

function userView(user) {
    const mine = cache.filter(item => item.user === user);
    content.innerHTML = '';
    content.append(el('h2', null, user));
    content.append(el('p', 'dim', `${mine.length} sessions · ${ms(mine.reduce((sum, item) => sum + (item.durationMs ?? 0), 0))} total`));
    content.append(table(mine));
}

// ─── one session ────────────────────────────────────────────────────────────

function context(messages, maxTokens) {
    const box = el('details', 'context');
    const head = el('summary', null, `context in · ${messages.length} messages`);
    if (maxTokens) head.append(el('span', 'tag', `max ${maxTokens} tok`));
    box.append(head);

    for (const message of messages) {
        const line = el('div', `msg ${message.role}`);
        line.append(el('span', 'role', message.role));
        line.append(el('pre', null, String(message.content ?? '')));
        box.append(line);
    }

    return box;
}

function traceRow(entry) {
    const row = el('tr');
    const d = entry.data ?? {};
    row.append(el('td', 'num', String(entry.seq)));
    row.append(el('td', 'mono', `+${ms(entry.sinceStartMs)}`));
    row.append(el('td', 'mono', entry.type));

    const detail = el('td');

    if (entry.type === 'model.call.start' && Array.isArray(d.context)) {
        detail.append(context(d.context, d.maxTokens));
    } else if (entry.type === 'model.call.done') {
        if (d.tokens) detail.append(el('span', 'tag', `${d.tokens} tok`));
        if (d.tokensPerSecond) detail.append(el('span', 'tag', `${d.tokensPerSecond} tok/s`));
        if (d.cost) detail.append(el('span', 'tag', `$${d.cost}`));
        detail.append(el('span', 'tag', ms(d.durationMs)));

        if (d.thinking) {
            const think = el('details');
            think.append(el('summary', null, 'thinking'));
            think.append(el('pre', null, d.thinking));
            detail.append(think);
        }

        if (d.answer) detail.append(el('p', 'answer', d.answer));
    } else if (entry.type.startsWith('tool.')) {
        detail.append(el('span', `tag ${entry.type === 'tool.failed' ? 'bad' : 'good'}`, d.tool ?? ''));
        detail.append(el('span', 'dim', String(d.text ?? d.error ?? JSON.stringify(d.args ?? {})).slice(0, 200)));
    } else if (entry.type.startsWith('guard.')) {
        detail.append(el('span', 'tag bad', d.verdict ?? ''));
        detail.append(el('span', 'dim', (d.hits ?? []).map(hit => hit.rule).join(', ')));
    } else if (entry.type.startsWith('gate.')) {
        detail.append(el('span', `tag ${entry.type === 'gate.pass' ? 'good' : 'bad'}`, d.name ?? ''));
        detail.append(el('span', 'dim', d.detail ?? ''));
    } else {
        detail.append(el('span', 'dim', JSON.stringify(d).slice(0, 180)));
    }

    row.append(detail);
    return row;
}

async function detail(agent, id) {
    const data = await get(`/session?agent=${encodeURIComponent(agent)}&id=${encodeURIComponent(id)}`);
    content.innerHTML = '';

    const back = el('button', 'back', '← all sessions');
    back.onclick = () => show({ kind: 'sessions' });
    content.append(back);

    content.append(el('p', 'dim', `${data.traces.length} steps · left column is the conversation, anything to the right branched off it. Press i on a step for everything it carried.`));

    const stage = el('div', 'flow-stage');
    const panel = el('aside', 'step-panel');
    panel.append(el('p', 'dim', 'Pick a step to see what it carried.'));

    const openPanel = (entry, parts) => {
        panel.innerHTML = '';
        panel.append(el('h4', null, entry.type));

        for (const part of parts) {
            const box = el('div', 'part');
            box.append(el('span', 'part-title', part.title));
            box.append(el('pre', null, part.body));
            panel.append(box);
        }
    };

    drawFlow(data, stage, openPanel);

    const split = el('div', 'flow-split');
    split.append(stage, panel);
    content.append(split);

    const raw = el('details', 'raw');
    raw.append(el('summary', null, `the same trace as a table (${data.traces.length} rows)`));
    const node = el('table', 'grid');
    for (const entry of data.traces) node.append(traceRow(entry));
    raw.append(node);
    content.append(raw);
}

async function memoryView() {
    const facts = await get('/memory');
    content.innerHTML = '';
    content.append(el('h2', null, `Long term memory (${facts.length})`));

    if (!facts.length) content.append(el('p', 'dim', 'Nothing remembered yet. Agents write here with remember().'));

    for (const fact of facts) {
        const card = el('div', 'card');
        card.append(el('p', null, fact.text));
        card.append(el('span', 'meta', `${clock(fact.at)} · ${(fact.tags ?? []).join(', ') || 'no tags'}`));
        content.append(card);
    }
}

// ─── frame ──────────────────────────────────────────────────────────────────

function nav() {
    sidebar.innerHTML = '';

    const add = (label, target, extra, tone) => {
        const button = el('button', `nav-item ${tone ?? ''}`);
        button.append(el('strong', null, label));
        if (extra) button.append(el('span', 'meta', extra));
        button.onclick = () => show(target);
        sidebar.append(button);
    };

    add('System health', { kind: 'health' },
        health ? `${health.builds.failed} build failure(s)` : '',
        health?.builds.failed ? 'warn' : '');
    add('Projects', { kind: 'plans' }, health ? `${health.builds.attempted} attempted` : '');
    add('Long term memory', { kind: 'memory' });

    sidebar.append(el('h2', null, `Sessions (${cache.length})`));

    // Newest first, one line each: when, who, how long, how it went
    for (const item of cache) {
        const button = el('button', `session-item ${view.kind === 'session' && view.id === item.id ? 'chosen' : ''}`);

        const top = el('div', 'session-top');
        top.append(el('span', 'session-id', item.id.slice(0, 19).replace('T', ' ')));
        top.append(badge(item.verdict));
        button.append(top);

        const foot = el('div', 'session-foot');
        foot.append(el('span', 'session-user', item.user));
        foot.append(el('span', 'meta', `${item.agent} · ${ms(item.durationMs)}`));
        button.append(foot);

        button.onclick = () => show({ kind: 'session', agent: item.agent, id: item.id });
        sidebar.append(button);
    }
}

async function show(next) {
    view = next ?? view;

    [cache, health] = await Promise.all([
        get('/sessions').catch(() => cache),
        get('/overview').catch(() => health),
    ]);

    live.textContent = health
        ? `${cache.length} sessions · ${health.builds.built} tool(s) built · ${health.builds.failed} failed`
        : `${cache.length} sessions`;

    nav();

    if (view.kind === 'session') return detail(view.agent, view.id);
    if (view.kind === 'plans') return plansView();
    if (view.kind === 'memory') return memoryView();
    if (view.kind === 'user') return userView(view.user);
    if (view.kind === 'sessions') return sessionsView();
    return healthView();
}

show();

// A detail view holds open details elements, so only refresh the lists
setInterval(() => {
    if (view.kind === 'health' || view.kind === 'sessions') show();
}, 8000);
