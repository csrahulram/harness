// Browses the session traces, episodes and long term memory on disk
const port = document.querySelector('meta[name="api-port"]')?.content ?? '5200';
const api = `http://${location.hostname}:${port}/api`;

const sidebar = document.getElementById('sidebar');
const content = document.getElementById('content');
const live = document.getElementById('live');

let current = null;

const get = async path => (await fetch(api + path)).json();
const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
};

const ms = value => value === undefined ? '' : value > 1000 ? `${(value / 1000).toFixed(2)}s` : `${value}ms`;
const clock = value => value ? new Date(value).toLocaleTimeString() : '';

async function loadSidebar() {
    const sessions = await get('/sessions');
    sidebar.innerHTML = '';

    const memory = el('button', 'nav-item', 'Long term memory');
    memory.onclick = showMemory;
    sidebar.append(el('h2', null, 'Memory'), memory);

    sidebar.append(el('h2', null, `Sessions (${sessions.length})`));

    for (const item of sessions) {
        const button = el('button', 'nav-item' + (current?.id === item.id ? ' active' : ''));
        button.append(el('strong', null, item.agent));
        button.append(el('span', 'meta', `${item.turns} turns · ${item.steps} steps`));
        button.append(el('span', 'meta', clock(item.startedAt)));
        button.onclick = () => showSession(item.agent, item.id);
        sidebar.append(button);
    }

    live.textContent = `${sessions.length} sessions`;
    return sessions;
}

function traceRow(entry) {
    const row = el('tr');
    const d = entry.data ?? {};
    row.append(el('td', 'seq', entry.seq));
    row.append(el('td', 'at', `+${ms(entry.sinceStartMs)}`));
    row.append(el('td', 'type', entry.type));

    const detail = el('td', 'detail');
    if (entry.type === 'model.call.done') {
        detail.append(el('span', 'tag', `${d.tokens ?? '?'} tok`));
        detail.append(el('span', 'tag', `${d.tokensPerSecond ?? '?'} tok/s`));
        detail.append(el('span', 'tag', ms(d.durationMs)));
        if (d.thinking) {
            const think = el('details');
            think.append(el('summary', null, 'thinking'));
            think.append(el('pre', null, d.thinking));
            detail.append(think);
        }
        if (d.answer) detail.append(el('p', 'answer', d.answer));
    } else if (d.durationMs !== undefined) {
        detail.append(el('span', 'tag', ms(d.durationMs)));
        if (d.model) detail.append(el('span', 'tag', d.model));
        if (d.skill) detail.append(el('span', 'tag', d.skill));
    } else {
        detail.append(el('span', 'dim', JSON.stringify(d).slice(0, 160)));
    }
    row.append(detail);
    return row;
}

async function showSession(agent, id) {
    current = { agent, id };
    const data = await get(`/session?agent=${encodeURIComponent(agent)}&id=${encodeURIComponent(id)}`);
    content.innerHTML = '';

    content.append(el('h2', null, `${agent} · ${id}`));
    const meta = el('p', 'dim', `${data.meta.model ?? '?'} · ${data.meta.dtype ?? '?'} · ${data.meta.device ?? '?'}`);
    content.append(meta);

    if (data.episodes.length) {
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
    const table = el('table', 'trace');
    for (const entry of data.traces) table.append(traceRow(entry));
    content.append(table);

    loadSidebar();
}

async function showMemory() {
    current = null;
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
    loadSidebar();
}

async function start() {
    const sessions = await loadSidebar();
    if (sessions.length) showSession(sessions[0].agent, sessions[0].id);
    else content.append(el('p', 'dim', 'No sessions yet. Ask something in the chat on port 5000.'));
}

start();
setInterval(() => {
    if (current) showSession(current.agent, current.id);
    else loadSidebar();
}, 4000);
