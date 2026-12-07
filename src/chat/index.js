// Sends the prompt to the API and lets the face deliver the reply
const form = document.getElementById('prompt-form');
const input = document.getElementById('prompt');
const button = form.querySelector('button');
const output = document.getElementById('output');
const thread = document.getElementById('thread');
const clear = document.getElementById('clear');

function bubble(role, text) {
    const node = document.createElement('div');
    node.className = `bubble ${role}`;
    node.textContent = text;
    thread.append(node);
    node.scrollIntoView({ block: 'end', behavior: 'smooth' });
    return node;
}

clear.addEventListener('click', async () => {
    await fetch(url + '/api/history', { method: 'DELETE' });
    thread.innerHTML = '';
    output.textContent = '';
    Face.set('idle');
    input.focus();
});

const port = document.querySelector('meta[name="api-port"]')?.content ?? '5200';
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
        const response = await fetch(url + '/api/generate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ prompt: text })
        });

        const data = await response.json();

        if (!response.ok) {
            Face.set('confused');
            bubble('error', data.error ?? `Request failed with ${response.status}`);
        } else {
            const node = bubble('agent', '');
            await Face.speak(data.text ?? JSON.stringify(data), value => node.textContent = value);
        }
    } catch (error) {
        Face.set('confused');
        bubble('error', `Request failed: ${error.message}`);
    }

    button.disabled = false;
    input.focus();
});
