// The ask box: what you type, and what comes back.
//
// This is the only component that starts a turn. It owns the form, the
// microphone beside it, and the reading of the token stream. It does not
// decide what anything looks like: words go to the bubble, anything a tool
// produced goes to Surface, and the face is told which way to arrange
// itself. Keeping those decisions out of here is what stops this file
// becoming the page.
const Prompt = (() => {
    const form = document.getElementById('prompt-form');
    const input = document.getElementById('prompt');
    const send = document.getElementById('send');

    // ---- the microphone, switched off at the wall ----------------------
    //
    // The browser's own recogniser works, but it is not local: Chrome streams
    // the audio to Google and sends back text. This project is offline by
    // intent, so the button stays dark until there is a recogniser that runs
    // on this machine. Flip VOICE to true the day a local Whisper is wired
    // in; the function below is the whole of what it needs.
    const VOICE = false;

    function recogniser() {
        const Engine = window.SpeechRecognition ?? window.webkitSpeechRecognition;
        if (!Engine) return null;

        const engine = new Engine();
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

    const speak = VOICE ? recogniser() : null;

    if (speak) {
        send.onclick = speak;
    } else {
        // Dark, and honest about why. Enter still sends what you type.
        send.disabled = true;
        send.classList.add('off');
        send.title = 'Voice is off until a speech model runs locally. Press Enter to send.';
    }

    // While a turn is in flight the mic is unavailable. When voice is off the
    // button is already dark and must stay that way, so this is the only
    // place that touches it.
    const busy = running => { if (speak) send.disabled = running; };

    // ---- the turn -------------------------------------------------------

    // Server-sent events arrive as chunks that do not respect message
    // boundaries, so the tail of a chunk is kept until the rest of it turns up.
    async function* events(response) {
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
            const { done, value } = await reader.read();
            if (done) return;

            buffer += decoder.decode(value, { stream: true });
            const parts = buffer.split('\n\n');
            buffer = parts.pop() ?? '';

            for (const part of parts) {
                const line = part.replace(/^data: /, '').trim();
                if (!line) continue;
                try { yield JSON.parse(line); } catch { /* half a message */ }
            }
        }
    }

    function fail(message) {
        Face.set('confused');
        Bubble.bad();
        Bubble.settle(message);
    }

    async function ask(text) {
        // Whatever it said last is no longer the answer to anything
        Bubble.clear(true);

        busy(true);
        input.value = '';
        Face.set('thinking');

        // Open the bubble now, waiting. The model reasons for a long time
        // before it says anything — hundreds of tokens — and without this
        // the page looks broken for all of it.
        Bubble.think();

        let answer = '';

        try {
            const response = await fetch(Api.url + '/api/stream', {
                method: 'POST',
                headers: Api.headers(),
                body: JSON.stringify({ prompt: text }),
            });

            if (!response.ok) {
                const data = await response.json().catch(() => ({}));
                fail(data.error ?? `Request failed with ${response.status}`);
                return;
            }

            for await (const event of events(response)) {
                if (event.content) {
                    answer += event.content;
                    Bubble.write(answer);
                }

                if (event.error) fail(event.error);

                if (event.done) {
                    State.session = event.session;

                    // Apps are not speech: they go to the stage and keep
                    // their own time. The bubble is only the sentence.
                    for (const order of event.directives ?? []) Surface.obey(order);

                    if (answer.trim()) Bubble.settle(answer, event.turns);
                    else Bubble.clear(true);
                }
            }

            Face.set('idle');
        } catch (error) {
            fail(`Request failed: ${error.message}`);
        } finally {
            busy(false);
            input.focus();
        }
    }

    form.addEventListener('submit', event => {
        event.preventDefault();
        const text = input.value.trim();
        if (text) ask(text);
    });

    // Going back to the box means you are done with the last answer, so the
    // balloon goes.
    //
    // Not on focus, though it reads as the obvious event for it: the box is
    // focused programmatically at the end of every turn, so a focus handler
    // would wipe each answer the instant it arrived. A click or a keystroke
    // is someone actually coming back to type, which is what was meant.
    const done = () => Bubble.clear(false);
    input.addEventListener('pointerdown', done);
    input.addEventListener('keydown', done);

    // The face follows the box: attention when there is something in it
    input.addEventListener('focus', () => Face.set('listening'));
    input.addEventListener('input', () => Face.set(input.value ? 'listening' : 'idle'));
    input.addEventListener('blur', () => Face.set('idle'));

    return { ask, focus: () => input.focus() };
})();

window.Prompt = Prompt;
