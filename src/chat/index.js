// Sends the prompt to the API and lets the face deliver the reply
const form = document.getElementById('prompt-form');
const input = document.getElementById('prompt');
const button = form.querySelector('button');
const output = document.getElementById('output');

const url = `http://${location.hostname}:3200`;

input.addEventListener('focus', () => Face.set('listening'));
input.addEventListener('input', () => Face.set(input.value ? 'listening' : 'idle'));
input.addEventListener('blur', () => Face.set('idle'));

form.addEventListener('submit', async (event) => {
    event.preventDefault();

    const text = input.value.trim();
    if (!text) return;

    button.disabled = true;
    output.textContent = '';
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
            output.textContent = data.error ?? `Request failed with ${response.status}`;
        } else {
            await Face.speak(data.text ?? JSON.stringify(data), value => output.textContent = value);
        }
    } catch (error) {
        Face.set('confused');
        output.textContent = `Request failed: ${error.message}`;
    }

    button.disabled = false;
    input.focus();
});
