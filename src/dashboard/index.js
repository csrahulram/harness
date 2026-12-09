// Browses sessions by user, duration and feedback, and surfaces the weak ones
const port = document.querySelector('meta[name="api-port"]')?.content ?? '5200';
const api = `http://${location.hostname}:${port}/api`;

const sidebar = document.getElementById('sidebar');
const content = document.getElementById('content');
const live = document.getElementById('live');

let view = { kind: 'overview' };
let cache = [];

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

function badge(verdict) {
    const node = el('span', `badge ${verdict}`, verdict);
    return node;
}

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

function table(items, heads) {
    const node = el('table', 'grid');
    const head = el('tr', 'head');
    for (const title of heads) head.append(el('th', null, title));
    node.append(head);
    for (const item of items) node.append(sessionRow(item));
    return node;
}

async function overview() {
    const sessions = cache;
    content.innerHTML = '';

    const users = new Set(sessions.map(item => item.user));
    const bad = sessions.filter(item => item.verdict === 'bad');
    const unrated = sessions.filter(item => item.verdict === 'unrated');
    const totalMs = sessions.reduce((sum, item) => sum + (item.durationMs ?? 0), 0);
    const spend = sessions.reduce((sum, item) => sum + (item.cost ?? 0), 0);

    const cards = el('div', 'cards');
    const stat = (label, value, tone) => {
        const card = el('div', `stat ${tone ?? ''}`);
        card.append(el('span', 'stat-value', value));
        card.append(el('span', 'stat-label', label));
        cards.append(card);
    };

    stat('sessions', String(sessions.length));
    stat('users', String(users.size));
    stat('needs work', String(bad.length), bad.length ? 'warn' : '');
    stat('unrated', String(unrated.length));
    stat('total time', ms(totalMs));
    stat('reported cost', spend ? `$${spend.toFixed(2)}` : '—');
    content.append(cards);

    if (bad.length) {
        content.append(el('h3', null, `Needs work (${bad.length})`));
        content.append(el('p', 'dim', 'Sessions a user marked bad. These are the ones to feed back into the loop.'));
        content.append(table(bad, ['User', 'Session', 'Agent', 'Engine', 'Turns', 'Duration', 'Feedback', 'Verdict']));
    }

    content.append(el('h3', null, `All sessions (${sessions.length})`));
    content.append(table(sessions, ['User', 'Session', 'Agent', 'Engine', 'Turns', 'Duration', 'Feedback', 'Verdict']));
}

// The exact message array handed to the model on this call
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
    back.onclick = () => show({ kind: 'overview' });
    content.append(back);

    content.append(el('h2', null, `${data.meta.user ?? 'anonymous'} · ${agent}`));
    content.append(el('p', 'dim', `${id} · ${data.meta.engine ?? data.meta.model ?? '?'} · ${data.meta.provider ?? data.meta.backend ?? '?'} · started ${clock(data.meta.startedAt)}`));

    if (data.feedback?.length) {
        content.append(el('h3', null, 'Feedback'));
        for (const vote of data.feedback) {
            const card = el('div', `card ${vote.rating}`);
            card.append(badge(vote.rating));
            card.append(el('span', 'meta', ` turn ${vote.turn} · ${clock(vote.at)}`));
            if (vote.note) card.append(el('p', null, vote.note));
            content.append(card);
        }
    }

    if (data.episodes?.length) {
        content.append(el('h3', null, `Turns (${data.episodes.length})`));
        for (const episode of data.episodes) {
            const card = el('div', 'card');
            card.append(el('p', 'prompt', episode.prompt));
            card.append(el('p', 'answer', episode.answer));
            card.append(el('span', 'meta', `${clock(episode.at)} · ${ms(episode.durationMs)}`));
            content.append(card);
        }
    }

    content.append(el('h3', null, `Trace (${data.traces.length} steps)`));
    const node = el('table', 'grid');
    for (const entry of data.traces) node.append(traceRow(entry));
    content.append(node);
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

function nav() {
    sidebar.innerHTML = '';
    const users = [...new Set(cache.map(item => item.user))];

    const add = (label, target, extra) => {
        const button = el('button', 'nav-item');
        button.append(el('strong', null, label));
        if (extra) button.append(el('span', 'meta', extra));
        button.onclick = () => show(target);
        sidebar.append(button);
    };

    sidebar.append(el('h2', null, 'Views'));
    add('Overview', { kind: 'overview' }, `${cache.length} sessions`);
    add('Long term memory', { kind: 'memory' });

    sidebar.append(el('h2', null, `Users (${users.length})`));
    for (const user of users) {
        const mine = cache.filter(item => item.user === user);
        const bad = mine.filter(item => item.verdict === 'bad').length;
        add(user, { kind: 'user', user }, `${mine.length} sessions${bad ? ` · ${bad} bad` : ''}`);
    }
}

async function userView(user) {
    const mine = cache.filter(item => item.user === user);
    content.innerHTML = '';
    content.append(el('h2', null, user));
    content.append(el('p', 'dim', `${mine.length} sessions · ${ms(mine.reduce((sum, item) => sum + (item.durationMs ?? 0), 0))} total`));
    content.append(table(mine, ['User', 'Session', 'Agent', 'Engine', 'Turns', 'Duration', 'Feedback', 'Verdict']));
}

async function show(next) {
    view = next ?? view;
    cache = await get('/sessions');
    live.textContent = `${cache.length} sessions · ${cache.filter(item => item.verdict === 'bad').length} need work`;
    nav();

    if (view.kind === 'session') return detail(view.agent, view.id);
    if (view.kind === 'memory') return memoryView();
    if (view.kind === 'user') return userView(view.user);
    return overview();
}

show();
setInterval(() => show(), 5000);
