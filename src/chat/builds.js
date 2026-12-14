// Shows background builds while they run.
//
// A build outlives the turn that asked for it, so it cannot report on that
// turn's stream. It has its own long lived connection instead.
const buildsPort = document.querySelector('meta[name="api-port"]')?.content ?? '5200';
const buildsUrl = `http://${location.hostname}:${buildsPort}`;
const buildsBox = document.getElementById('builds');

const cards = new Map();

function card(id) {
    if (cards.has(id)) return cards.get(id);

    const node = document.createElement('div');
    node.className = 'build';

    const head = document.createElement('div');
    head.className = 'build-head';

    const stage = document.createElement('span');
    stage.className = 'build-stage';

    const note = document.createElement('span');
    note.className = 'build-note';

    head.append(stage, note);

    const track = document.createElement('div');
    track.className = 'build-track';

    const fill = document.createElement('div');
    fill.className = 'build-fill';
    track.append(fill);

    node.append(head, track);
    buildsBox.append(node);

    const entry = { node, stage, note, fill };
    cards.set(id, entry);
    return entry;
}

const LABEL = {
    start: 'Planning',
    research: 'Researching',
    write: 'Writing code',
    check: 'Checking it compiles',
    test: 'Testing it',
    install: 'Installing',
    done: 'Ready',
    failed: 'Gave up',
};

function paint(step) {
    const entry = card(step.build);

    entry.stage.textContent = LABEL[step.stage] ?? step.stage;
    entry.note.textContent = step.note ?? '';
    entry.fill.style.width = `${Math.max(2, Math.min(100, step.percent ?? 0))}%`;

    if (step.done) {
        entry.node.classList.add(step.ok ? 'ok' : 'bad');
        // Leave the outcome up long enough to be read
        setTimeout(() => {
            entry.node.remove();
            cards.delete(step.build);
        }, 20000);
    }
}

// EventSource cannot carry an Authorization header, so the token rides in the
// query string. It is the same token the rest of the page already holds.
function listen() {
    const token = window.Session?.token;
    const source = new EventSource(`${buildsUrl}/api/progress${token ? `?token=${encodeURIComponent(token)}` : ''}`);

    source.onmessage = message => {
        try {
            paint(JSON.parse(message.data));
        } catch {
            // a heartbeat, not a step
        }
    };

    source.onerror = () => {
        source.close();
        setTimeout(listen, 4000);
    };

    return source;
}

let stream = listen();

// Signing in changes who the builds belong to
window.addEventListener('harness-signin', () => {
    stream.close();
    stream = listen();
});
