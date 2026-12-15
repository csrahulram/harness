// Shows background builds while they run.
//
// A build outlives the turn that asked for it, so it cannot report on that
// turn's stream. It has its own long lived connection instead.
const buildsPort = document.querySelector('meta[name="api-port"]')?.content ?? '5200';
const buildsUrl = `http://${location.hostname}:${buildsPort}`;

// A build gets one card on the stage, held open for as long as it runs. It
// is the one thing on this page that may not fade while you look away: the
// person asked for a feature and is waiting to hear that it exists.
const cards = new Map();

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
    let card = cards.get(step.build);

    if (!card) {
        // Ten minutes, then the finish handler below shortens it
        card = Apps.open({
            action: 'show',
            app: 'build',
            title: LABEL[step.stage] ?? 'Building',
            note: step.note ?? '',
            percent: step.percent ?? 0,
        }, { dwell: 600000, onGone: () => cards.delete(step.build) });
        cards.set(step.build, card);
    }

    card.node.querySelector('.card-name').textContent = LABEL[step.stage] ?? step.stage;

    const note = card.body.querySelector('p');
    if (note) { note.textContent = ''; note.append(Stage.words(step.note ?? '')); }

    const fill = card.body.querySelector('.track i');
    if (fill) fill.style.width = `${Math.max(2, Math.min(100, step.percent ?? 0))}%`;

    if (step.done) {
        card.node.classList.toggle('card-error', !step.ok);
        // The outcome is the part worth reading, so give it a proper while
        card.leaveIn(step.ok ? 18000 : 30000);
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
