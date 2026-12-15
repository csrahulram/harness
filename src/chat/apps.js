// The stage: small apps that appear, say their piece, and un-write themselves.
//
// Nothing here is a conversation. A tool answers with a `client` payload that
// names an app and hands it data, the app draws a card on the stage, the card
// is readable for as long as it takes to read it, and then the words fade out
// one by one and the card is gone. What is left is an empty page and whatever
// the person now knows.
//
// Two rules keep that from being annoying. A card under the pointer never
// counts down, because text that vanishes while you are reading it is a bug,
// not an effect. And nothing is actually lost: every turn is still on the
// server, and the drawer shows it on demand.
const Stage = (() => {
    const stage = () => document.getElementById('stage');

    // How long a card stays. Reading is about 22 characters a second, and
    // short things still need a beat to register.
    function dwell(text, floor = 6000) {
        const reading = (String(text ?? '').length / 22) * 1000;
        return Math.max(floor, Math.min(28000, reading + 2600));
    }

    // Fade the words out in order, so the card reads as un-writing itself
    // rather than as a box being switched off.
    function unwrite(card, done) {
        const words = card.querySelectorAll('.word');

        if (!words.length) {
            card.classList.add('going');
            setTimeout(done, 600);
            return;
        }

        words.forEach((word, at) => {
            word.style.transitionDelay = `${Math.min(at * 26, 900)}ms`;
            word.classList.add('gone');
        });

        setTimeout(() => {
            card.classList.add('going');
            setTimeout(done, 520);
        }, Math.min(words.length * 26, 900) + 220);
    }

    // Split text into spans so it can leave a word at a time
    function words(text) {
        const holder = document.createDocumentFragment();

        for (const piece of String(text).split(/(\s+)/)) {
            if (!piece.trim()) {
                holder.append(piece);
                continue;
            }
            const span = document.createElement('span');
            span.className = 'word';
            span.textContent = piece;
            holder.append(span);
        }

        return holder;
    }

    function card(kind, title) {
        const node = document.createElement('article');
        node.className = `card card-${kind}`;

        const head = document.createElement('header');
        const name = document.createElement('span');
        name.className = 'card-name';
        name.textContent = title;

        const keep = document.createElement('button');
        keep.type = 'button';
        keep.className = 'card-keep';
        keep.title = 'Keep this on screen';
        keep.textContent = 'keep';

        const close = document.createElement('button');
        close.type = 'button';
        close.className = 'card-close';
        close.title = 'Dismiss';
        close.textContent = '×';

        const life = document.createElement('div');
        life.className = 'card-life';

        const body = document.createElement('div');
        body.className = 'card-body';

        head.append(name, keep, close);
        node.append(head, body, life);

        return { node, body, keep, close, life };
    }

    // Put a card on the stage and start its clock.
    function show(kind, title, draw, options = {}) {
        const built = card(kind, title);
        const measured = draw(built.body) ?? '';
        const span = options.dwell ?? dwell(measured);

        let remaining = span;
        let since = Date.now();
        let timer = null;
        let kept = false;
        let leaving = false;

        built.life.style.setProperty('--span', `${span}ms`);

        const leave = () => {
            if (leaving) return;
            leaving = true;
            clearTimeout(timer);
            unwrite(built.node, () => {
                built.node.remove();
                if (options.onGone) options.onGone();
            });
        };

        const run = () => {
            if (kept || leaving) return;
            since = Date.now();
            built.life.classList.add('running');
            built.life.style.setProperty('--remaining', `${remaining}ms`);
            timer = setTimeout(leave, remaining);
        };

        const hold = () => {
            if (kept || leaving) return;
            clearTimeout(timer);
            remaining = Math.max(1200, remaining - (Date.now() - since));
            built.life.classList.remove('running');
        };

        // Reading it should never cost you it
        built.node.addEventListener('pointerenter', hold);
        built.node.addEventListener('pointerleave', run);
        built.node.addEventListener('focusin', hold);
        built.node.addEventListener('focusout', run);

        built.keep.onclick = () => {
            kept = !kept;
            built.node.classList.toggle('kept', kept);
            built.keep.textContent = kept ? 'kept' : 'keep';
            if (kept) hold(); else run();
        };

        built.close.onclick = leave;

        stage().prepend(built.node);
        requestAnimationFrame(() => built.node.classList.add('here'));
        run();

        // Used when a card is drawn before its content is final: a streaming
        // reply is held open, then given its real lifetime once it stops.
        const leaveIn = (ms) => {
            if (kept || leaving) return;
            clearTimeout(timer);
            remaining = ms;
            built.life.classList.remove('running');
            built.life.style.setProperty('--remaining', `${ms}ms`);
            // Restart the drain animation from full
            void built.life.offsetWidth;
            run();
        };

        return { node: built.node, body: built.body, leave, leaveIn, hold, keep: () => built.keep.onclick() };
    }

    return { show, words, dwell };
})();

// Each app is a way of drawing one kind of answer. A tool names one in its
// client payload; anything unnamed falls back to plain words.
const Apps = (() => {
    const registry = {};

    const define = (name, app) => { registry[name] = app; };

    function row(parent, label, value) {
        const line = document.createElement('div');
        line.className = 'row';

        const key = document.createElement('span');
        key.className = 'row-key';
        key.textContent = label;

        const val = document.createElement('span');
        val.className = 'row-value';
        val.append(Stage.words(value));

        line.append(key, val);
        parent.append(line);
    }

    // A live clock. The only app that keeps changing while it is on screen,
    // which is the point: it is showing you now, not a message about now.
    define('clock', {
        title: data => data.place ? `Time in ${data.place}` : 'Time',
        draw(body, data) {
            const big = document.createElement('div');
            big.className = 'big';
            const under = document.createElement('div');
            under.className = 'under';
            body.append(big, under);

            const zone = data.zone || undefined;
            const paint = () => {
                const now = new Date();
                try {
                    big.textContent = now.toLocaleTimeString('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', second: '2-digit' });
                    under.textContent = now.toLocaleDateString('en-GB', { timeZone: zone, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
                } catch {
                    big.textContent = data.time ?? '';
                    under.textContent = data.date ?? '';
                }
            };

            paint();
            const tick = setInterval(paint, 1000);
            new MutationObserver((changes, watcher) => {
                if (!body.isConnected) { clearInterval(tick); watcher.disconnect(); }
            }).observe(document.getElementById('stage'), { childList: true });

            return data.time ?? '';
        },
    });

    // Who the agent thinks it is talking to
    define('person', {
        title: data => data.signedIn ? 'You' : 'You, so far',
        draw(body, data) {
            row(body, 'Name', data.displayName || data.username || 'guest');
            row(body, 'Signed in', data.signedIn ? 'yes' : 'no, browsing as a guest');
            if (data.since) row(body, 'Known since', data.since);
            return `${data.displayName ?? ''} ${data.signedIn ? 'signed in' : 'guest'}`;
        },
    });

    // A list of links the agent found
    define('links', {
        title: data => data.query ? `Found: ${data.query}` : 'Found',
        draw(body, data) {
            const list = document.createElement('ul');
            list.className = 'links';

            for (const item of (data.items ?? []).slice(0, 6)) {
                const line = document.createElement('li');
                const link = document.createElement('a');
                link.href = item.url;
                link.target = '_blank';
                link.rel = 'noreferrer';
                link.append(Stage.words(item.title ?? item.url));
                line.append(link);

                if (item.note) {
                    const note = document.createElement('p');
                    note.className = 'dim';
                    note.append(Stage.words(item.note));
                    line.append(note);
                }

                list.append(line);
            }

            body.append(list);
            return (data.items ?? []).map(item => item.title).join(' ');
        },
    });

    // Any set of labelled values: the general case, and a good default for a
    // tool that has numbers to show rather than a sentence to say.
    define('facts', {
        title: data => data.title ?? 'Here you go',
        draw(body, data) {
            for (const [label, value] of Object.entries(data.facts ?? {})) row(body, label, value);
            return Object.values(data.facts ?? {}).join(' ');
        },
    });

    // A countdown. The one app that must not fade on its own schedule: it
    // leaves when it reaches zero, and not before, so it stays its own length.
    define('timer', {
        title: data => data.label ? `Timer: ${data.label}` : 'Timer',
        draw(body, data) {
            const big = document.createElement('div');
            big.className = 'big';
            const under = document.createElement('div');
            under.className = 'under';
            under.textContent = data.label ?? '';

            const track = document.createElement('div');
            track.className = 'track';
            const fill = document.createElement('i');
            track.append(fill);

            body.append(big, under, track);

            const total = Math.max(1, Number(data.seconds) || 60);
            const ends = Date.now() + total * 1000;

            const paint = () => {
                const left = Math.max(0, Math.round((ends - Date.now()) / 1000));
                const minutes = Math.floor(left / 60);
                const seconds = left % 60;
                big.textContent = `${minutes}:${String(seconds).padStart(2, '0')}`;
                fill.style.width = `${(left / total) * 100}%`;

                if (left <= 0) {
                    clearInterval(tick);
                    big.textContent = "Time's up";
                    under.textContent = data.label ? `${data.label} — finished` : 'finished';
                    body.closest('.card')?.classList.add('card-error');
                }
            };

            paint();
            const tick = setInterval(paint, 250);

            new MutationObserver((changes, watcher) => {
                if (!body.isConnected) { clearInterval(tick); watcher.disconnect(); }
            }).observe(document.getElementById('stage'), { childList: true });

            return data.label ?? '';
        },
    });

    // Something being built, somewhere else, while you wait
    define('build', {
        title: data => data.title ?? 'Building',
        draw(body, data) {
            const note = document.createElement('p');
            note.append(Stage.words(data.note ?? 'Working on it'));

            const track = document.createElement('div');
            track.className = 'track';
            const fill = document.createElement('i');
            fill.style.width = `${Math.max(2, Math.min(100, data.percent ?? 0))}%`;
            track.append(fill);

            body.append(note, track);
            body.dataset.app = 'build';
            return data.note ?? '';
        },
    });

    // What the agent said, when it just said something
    define('note', {
        title: data => data.title ?? '',
        draw(body, data) {
            const text = document.createElement('p');
            text.className = 'said';
            text.append(Stage.words(data.text ?? ''));
            body.append(text);
            return data.text ?? '';
        },
    });

    define('error', {
        title: () => 'That did not work',
        draw(body, data) {
            const text = document.createElement('p');
            text.className = 'said';
            text.append(Stage.words(data.text ?? 'Something went wrong'));
            body.append(text);
            return data.text ?? '';
        },
    });

    // Draw whichever app the payload named, or fall back to plain words.
    function open(payload, options = {}) {
        const name = registry[payload.app] ? payload.app : 'note';
        const app = registry[name];
        const title = typeof app.title === 'function' ? app.title(payload) : (app.title ?? '');

        return Stage.show(name, title, body => app.draw(body, payload), options);
    }

    return { define, open, known: () => Object.keys(registry) };
})();
