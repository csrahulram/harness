// Drives the surface: a prompt goes up, apps come down, everything fades.
//
// The important difference from an ordinary chat page: a reply is not a line
// added to a growing list. It is a card that exists for a while and then
// stops existing. The conversation still happens, on the server, and the
// drawer will show it to anyone who asks. The screen just refuses to become
// a transcript nobody reads.
const port = document.querySelector('meta[name="api-port"]')?.content ?? '5200';
const url = `http://${location.hostname}:${port}`;

const form = document.getElementById('prompt-form');
const input = document.getElementById('prompt');
const send = document.getElementById('send');
const stage = document.getElementById('stage');
const empty = document.getElementById('empty');
const thread = document.getElementById('thread');
const drawer = document.getElementById('drawer');
const drawerNote = document.getElementById('drawer-note');

let session = null;

// The empty line is only there when the stage is
function tidy() {
    const busy = stage.children.length > 0;
    empty.classList.toggle('away', busy);
    // Quiet means the pair is centred; busy means it is a header
    document.body.classList.toggle('quiet', !busy);
}

new MutationObserver(tidy).observe(stage, { childList: true });

// The drawer is the only place a transcript lives on screen, and only while
// it is open. Everything shown here is read back from the server.
function bubble(role, text) {
    const node = document.createElement('div');
    node.className = `bubble ${role}`;
    node.textContent = text;
    thread.append(node);
    return node;
}

async function openThread() {
    const response = await fetch(url + '/api/history', { headers: Session.headers() });
    const data = await response.json().catch(() => ({ messages: [] }));

    thread.innerHTML = '';
    for (const message of data.messages ?? []) {
        if (message.role === 'system' || message.role === 'tool') continue;
        bubble(message.role === 'user' ? 'user' : 'agent', message.content);
    }

    drawerNote.textContent = (data.messages ?? []).length
        ? `${(data.messages ?? []).length} kept`
        : 'nothing said yet';

    drawer.hidden = false;
    thread.scrollTop = thread.scrollHeight;
}

document.getElementById('thread-open').onclick = openThread;
document.getElementById('drawer-close').onclick = () => { drawer.hidden = true; };

document.getElementById('drawer-clear').onclick = async () => {
    await fetch(url + '/api/history', { method: 'DELETE', headers: Session.headers() });
    thread.innerHTML = '';
    drawerNote.textContent = 'forgotten';
};

// A card can carry its own rating strip, so feedback does not need a transcript
function rateBar(into, turn) {
    const bar = document.createElement('div');
    bar.className = 'rate';

    for (const [rating, label] of [['good', 'Good'], ['normal', 'Okay'], ['bad', 'Bad']]) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = label;
        button.onclick = async () => {
            await fetch(url + '/api/feedback', {
                method: 'POST',
                headers: Session.headers(),
                body: JSON.stringify({ agent: 'default', session, rating, turn }),
            });
            bar.querySelectorAll('button').forEach(other => other.disabled = true);
            button.classList.add('chosen');
        };
        bar.append(button);
    }

    into.append(bar);
}

// A tool can ask the page to do something the model must not do itself:
// open the password box, or show one of the small apps.
function obey(order) {
    if (order.action === 'ask-password') {
        if (order.mode === 'signup') Session.openSignup(order.username ?? null);
        else Session.askPassword(order.username ?? null, null);
        return true;
    }

    if (order.action === 'show' && order.app) {
        // A tool may know better than the reading-speed guess how long its
        // app needs: a timer stays for its own length, a build until it ends.
        const options = {};
        if (order.keep) options.dwell = 600000;
        else if (Number(order.dwell) > 0) options.dwell = Number(order.dwell);

        Apps.open(order, options);
        return true;
    }

    return false;
}

window.Surface = { obey, open: payload => Apps.open(payload) };

// While a turn is in flight the mic is unavailable. When voice is off the
// button is already dark and must stay that way, so this is the only place
// that touches it.
const busy = (running) => { if (speak) send.disabled = running; };

// The bubble: one at a time, and it does not linger.
//
// A new question takes the old answer away at once. Left alone, an answer
// stays three seconds after it finishes and then un-writes itself. Hovering
// it holds it, because three seconds is not long enough to read something
// you actually wanted.
const say = document.getElementById('say');

const Bubble = (() => {
    let timer = null;
    let leaving = false;
    let held = false;

    function clear(immediate) {
        clearTimeout(timer);
        if (!say.textContent.trim() && say.hidden) return;

        leaving = true;

        if (immediate) {
            say.classList.add('going');
            setTimeout(reset, 300);
            return;
        }

        const words = say.querySelectorAll('.word');
        words.forEach((word, at) => {
            word.style.transitionDelay = `${Math.min(at * 24, 700)}ms`;
            word.classList.add('gone');
        });

        setTimeout(() => {
            say.classList.add('going');
            setTimeout(reset, 450);
        }, Math.min(words.length * 24, 700) + 200);
    }

    function reset() {
        say.hidden = true;
        say.textContent = '';
        say.className = '';
        leaving = false;
        held = false;
    }

    function start() {
        clearTimeout(timer);
        leaving = false;
        held = false;
        say.hidden = false;
        say.textContent = '';
        say.className = '';
        requestAnimationFrame(() => say.classList.add('here'));
    }

    // The model thinks for a long time before it says anything. Without this
    // the page looks broken for several seconds, which is how it looked.
    function think() {
        start();
        const dots = document.createElement('span');
        dots.className = 'dots';
        dots.append(document.createElement('i'), document.createElement('i'), document.createElement('i'));
        say.append(dots);
        say.classList.add('waiting');
    }

    function write(text) {
        if (leaving) return;
        say.classList.remove('waiting');
        say.textContent = text;
    }

    // Once it has stopped growing, let it leave in its own time
    function settle(text, after = 3000, turn = null) {
        if (leaving) return;
        say.classList.remove('waiting');
        say.textContent = '';
        say.append(Stage.words(text));
        // Hovering already holds the bubble open, so that is where rating
        // belongs: the only moment someone is actually looking at it.
        if (turn !== null) rateBar(say, turn);
        timer = setTimeout(() => { if (!held) clear(false); }, after);
    }

    say.addEventListener('pointerenter', () => { held = true; clearTimeout(timer); });
    say.addEventListener('pointerleave', () => {
        held = false;
        if (!leaving && say.textContent.trim()) timer = setTimeout(() => clear(false), 1500);
    });

    return { start, think, write, settle, clear, bad: () => say.classList.add('bad') };
})();

form.addEventListener('submit', async (event) => {
    event.preventDefault();

    const text = input.value.trim();
    if (!text) return;

    // Whatever it said last is no longer the answer to anything
    Bubble.clear(true);

    busy(true);
    input.value = '';
    Face.set('thinking');

    let answer = '';

    // Open it now, waiting, so there is something to look at while the model
    // thinks. started stays true from here on.
    Bubble.think();
    const started = true;
    const open = () => {};

    try {
        const response = await fetch(url + '/api/stream', {
            method: 'POST',
            headers: Session.headers(),
            body: JSON.stringify({ prompt: text }),
        });

        if (!response.ok) {
            const data = await response.json().catch(() => ({}));
            Face.set('confused');
            open();
            Bubble.bad();
            Bubble.settle(data.error ?? `Request failed with ${response.status}`, 6000);
            busy(false);
            input.focus();
            return;
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
            const { done, value } = await reader.read();
            if (done) break;

            buffer += decoder.decode(value, { stream: true });
            const parts = buffer.split('\n\n');
            buffer = parts.pop() ?? '';

            for (const part of parts) {
                const line = part.replace(/^data: /, '').trim();
                if (!line) continue;

                let event;
                try { event = JSON.parse(line); } catch { continue; }

                if (event.content) {
                    answer += event.content;
                    open();
                    Bubble.write(answer);
                }

                if (event.error) {
                    Face.set('confused');
                    open();
                    Bubble.bad();
                    Bubble.settle(event.error, 6000);
                }

                if (event.done) {
                    session = event.session;

                    // Apps are not speech: they go to the stage and keep
                    // their own time. The bubble is only the sentence.
                    for (const order of event.directives ?? []) obey(order);

                    if (started && answer.trim()) Bubble.settle(answer, 3000, event.turns);
                    else if (started) Bubble.clear(true);
                }
            }
        }

        Face.set('idle');
    } catch (error) {
        Face.set('confused');
        open();
        Bubble.bad();
        Bubble.settle(`Request failed: ${error.message}`, 6000);
    }

    busy(false);
    input.focus();
});

// The microphone, switched off at the wall.
//
// The browser's own recogniser works, but it is not local: Chrome streams the
// audio to Google and sends back text. This project is offline by intent, so
// the button stays dark until there is a recogniser that runs on this machine.
// Flip VOICE to true the day a local Whisper is wired in; the branch below is
// the whole of what it needs.
const VOICE = false;

function listen() {
    const Recogniser = window.SpeechRecognition ?? window.webkitSpeechRecognition;
    if (!Recogniser) return null;

    const engine = new Recogniser();
    engine.lang = navigator.language || 'en-GB';
    engine.interimResults = true;
    engine.continuous = false;

    let listening = false;

    const stop = () => {
        listening = false;
        send.classList.remove('hearing');
        send.title = 'Speak';
    };

    engine.onresult = event => {
        let said = '';
        for (const result of event.results) said += result[0].transcript;
        input.value = said.trim();

        if (event.results[event.results.length - 1].isFinal) {
            engine.stop();
            if (input.value) form.requestSubmit();
        }
    };

    engine.onerror = stop;
    engine.onend = stop;

    return () => {
        if (listening) { engine.stop(); return; }
        try {
            engine.start();
            listening = true;
            send.classList.add('hearing');
            send.title = 'Listening — press again to stop';
            input.value = '';
            input.focus();
        } catch {
            stop();
        }
    };
}

const speak = VOICE ? listen() : null;

if (speak) {
    send.onclick = speak;
} else {
    // Dark, and honest about why. Enter still sends what you type.
    send.disabled = true;
    send.classList.add('off');
    send.title = 'Voice is off until a speech model runs locally. Press Enter to send.';
}

// The links are gone from the bar, so the conversation needs a way in
document.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        openThread();
    }
});

input.addEventListener('focus', () => Face.set('listening'));
input.addEventListener('input', () => Face.set(input.value ? 'listening' : 'idle'));
input.addEventListener('blur', () => Face.set('idle'));

// Escape closes whatever is open, nearest first
document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    if (!document.getElementById('gate').hidden) document.getElementById('gate').hidden = true;
    else if (!drawer.hidden) drawer.hidden = true;
    else input.focus();
});

tidy();
