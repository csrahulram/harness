// Sends the prompt to the API and lets the face deliver the reply
const form = document.getElementById('prompt-form');
const input = document.getElementById('prompt');
const button = form.querySelector('button');
const output = document.getElementById('output');
const thread = document.getElementById('thread');
const clear = document.getElementById('clear');

function thinkingBlock(node) {
    const box = document.createElement('details');
    box.className = 'thinking';
    const title = document.createElement('summary');
    title.textContent = 'thinking';
    const body = document.createElement('pre');
    box.append(title, body);
    node.before(box);
    return body;
}

function rateBar(node, turn) {
    const bar = document.createElement('div');
    bar.className = 'rate';

    for (const rating of ['good', 'normal', 'bad']) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = `rate-${rating}`;
        button.textContent = { good: 'Good', normal: 'Okay', bad: 'Bad' }[rating];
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

    node.after(bar);
}

function bubble(role, text) {
    const node = document.createElement('div');
    node.className = `bubble ${role}`;
    node.textContent = text;
    thread.append(node);
    node.scrollIntoView({ block: 'end', behavior: 'smooth' });
    return node;
}

clear.addEventListener('click', async () => {
    await fetch(url + '/api/history', { method: 'DELETE', headers: Session.headers() });
    thread.innerHTML = '';
    output.textContent = '';
    Face.set('idle');
    input.focus();
});

const port = document.querySelector('meta[name="api-port"]')?.content ?? '5200';

let session = null;
const url = `http://${location.hostname}:${port}`;

input.addEventListener('focus', () => Face.set('listening'));
input.addEventListener('input', () => Face.set(input.value ? 'listening' : 'idle'));
input.addEventListener('blur', () => Face.set('idle'));

form.addEventListener('submit', async (event) => {
    event.preventDefault();

    const text = input.value.trim();
    if (!text) return;

    button.disabled = true;
    input.value = '';
    output.textContent = '';
    bubble('user', text);

    Face.set('thinking');

    try {
        const response = await fetch(url + '/api/stream', {
            method: 'POST',
            headers: Session.headers(),
            body: JSON.stringify({ prompt: text })
        });

        if (!response.ok) {
            Face.set('confused');
            const data = await response.json().catch(() => ({}));
            bubble('error', data.error ?? `Request failed with ${response.status}`);
        } else {
            const node = bubble('agent', '');
            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';
            let answer = '';
            let thought = '';
            let thinkingNode = null;

            Face.open();

            while (true) {
                const { done, value } = await reader.read();
                if (done) break;

                buffer += decoder.decode(value, { stream: true });
                const parts = buffer.split('\n\n');
                buffer = parts.pop() ?? '';

                for (const part of parts) {
                    const line = part.replace(/^data: /, '').trim();
                    if (!line) continue;
                    const event = JSON.parse(line);

                    if (event.content) {
                        answer += event.content;
                        node.textContent = answer;
                        Face.feed(event.content);
                        node.scrollIntoView({ block: 'end' });
                    }

                    if (event.thinking) {
                        thought += event.thinking;
                        if (!thinkingNode) thinkingNode = thinkingBlock(node);
                        thinkingNode.textContent = thought;
                        Face.set('thinking');
                    }

                    if (event.error) {
                        Face.set('confused');
                        bubble('error', event.error);
                    }

                    if (event.done) {
                        session = event.session;
                        output.textContent = event.tokensPerSecond
                            ? `${event.tokens} tokens · ${event.tokensPerSecond} tok/s`
                            : '';
                        rateBar(node, event.turns);

                        // A tool asked the page to do something the model must not do itself
                        for (const order of event.directives ?? []) {
                            if (order.action !== 'ask-password') continue;
                            if (order.mode === 'signup') Session.openSignup(order.username ?? null);
                            else Session.askPassword(order.username ?? null, null);
                        }
                    }
                }
            }

            Face.close();
        }
    } catch (error) {
        Face.set('confused');
        bubble('error', `Request failed: ${error.message}`);
    }

    button.disabled = false;
    input.focus();
});
