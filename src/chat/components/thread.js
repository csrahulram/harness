// The drawer: the only place on this page where a transcript exists.
//
// The screen deliberately refuses to become a list of everything that was
// ever said. The conversation is still kept — on the server — and this is
// how you ask to see it. Nothing here is remembered in the page: every open
// re-reads the history, so the drawer can never drift from what the agent
// actually has in its context.
const Thread = (() => {
    const drawer = document.getElementById('drawer');
    const list = document.getElementById('thread');
    const note = document.getElementById('drawer-note');

    function line(role, text) {
        const node = document.createElement('div');
        node.className = `bubble ${role}`;
        node.textContent = text;
        list.append(node);
        return node;
    }

    async function open() {
        const { data } = await Api.get('/api/history');
        const messages = data.messages ?? [];

        list.innerHTML = '';
        for (const message of messages) {
            // System prompts and tool results are the agent's plumbing, not
            // part of a conversation anyone wants to read back.
            if (message.role === 'system' || message.role === 'tool') continue;
            line(message.role === 'user' ? 'user' : 'agent', message.content);
        }

        note.textContent = messages.length ? `${messages.length} kept` : 'nothing said yet';

        drawer.hidden = false;
        list.scrollTop = list.scrollHeight;
    }

    const close = () => { drawer.hidden = true; };
    const isOpen = () => !drawer.hidden;

    // Forgetting is the server's business: this only reflects that it happened
    async function forget() {
        await Api.del('/api/history');
        list.innerHTML = '';
        note.textContent = 'forgotten';
    }

    document.getElementById('thread-open').onclick = open;
    document.getElementById('drawer-close').onclick = close;
    document.getElementById('drawer-clear').onclick = forget;

    return { open, close, isOpen, forget };
})();

window.Thread = Thread;
