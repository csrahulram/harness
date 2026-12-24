// Draws a session as a top-down graph.
//
// A trace is a flat list, but the work is not flat: a turn branches off to
// tools and comes back. The main line runs down the left, branches sit to the
// right, and each node carries the actual content rather than pointing at it,
// so the page needs no preamble above the chart.
const NODE = { width: 300, gapY: 26, laneX: 344, padX: 26, padY: 24, line: 17 };

const KINDS = {
    session: { lane: 0, label: 'session', icon: '⬢', tone: 'start' },
    'model.call.start': { lane: 0, label: 'context in', icon: '◇', tone: 'model' },
    'model.call.done': { lane: 0, label: 'model answered', icon: '◆', tone: 'model' },
    episode: { lane: 0, label: 'turn', icon: '●', tone: 'turn' },
    feedback: { lane: 0, label: 'rated', icon: '★', tone: 'rated' },
    'tool.start': { lane: 1, label: 'tool', icon: '⬡', tone: 'tool', skip: true },
    'tool.done': { lane: 1, label: 'tool', icon: '⬡', tone: 'tool' },
    'tool.failed': { lane: 1, label: 'tool failed', icon: '⬡', tone: 'bad' },
    'tool.repeat': { lane: 1, label: 'repeat stopped', icon: '⟳', tone: 'warn' },
    'guard.input': { lane: 1, label: 'guard blocked', icon: '⛉', tone: 'bad' },
    'guard.output': { lane: 1, label: 'guard blocked', icon: '⛉', tone: 'bad' },
    'guard.tool': { lane: 1, label: 'guard', icon: '⛉', tone: 'bad' },
    'guard.skill': { lane: 1, label: 'guard', icon: '⛉', tone: 'bad' },
    'mcp.ready': { lane: 1, label: 'mcp server up', icon: '⇄', tone: 'mcp' },
    'mcp.failed': { lane: 1, label: 'mcp failed', icon: '⇄', tone: 'bad' },
    'gate.pass': { lane: 1, label: 'gate passed', icon: '✓', tone: 'good' },
    'gate.fail': { lane: 1, label: 'gate failed', icon: '✕', tone: 'bad' },
    'draft.start': { lane: 0, label: 'drafting', icon: '◇', tone: 'model', skip: true },
    'draft.done': { lane: 0, label: 'drafted a file', icon: '◆', tone: 'model' },
    'research.interview': { lane: 0, label: 'interview', icon: '?', tone: 'turn' },
    'research.investigate': { lane: 0, label: 'investigate', icon: '⌕', tone: 'turn' },
    'research.specify': { lane: 0, label: 'wrote the brief', icon: '✎', tone: 'turn' },
    'worktree.create': { lane: 1, label: 'worktree', icon: '⑂', tone: 'mcp' },
    'patch.done': { lane: 0, label: 'patch', icon: '◆', tone: 'model' },
    'patch.failed': { lane: 0, label: 'patch failed', icon: '◆', tone: 'bad' },
    'memory.remember': { lane: 1, label: 'remembered', icon: '✚', tone: 'mcp' },
    'memory.recall': { lane: 1, label: 'recalled', icon: '⌕', tone: 'mcp' },
};

const trim = (value, limit = 220) => {
    const text = String(value ?? '').replace(/\s+/g, ' ').trim();
    return text.length > limit ? `${text.slice(0, limit)}…` : text;
};

// The chips along the top of a node: the numbers worth seeing without opening it
function chips(entry) {
    const d = entry.data ?? {};
    const out = [];

    if (entry.type === 'model.call.done') {
        if (d.tokens) out.push(`${d.tokens} tok`);
        if (d.tokensPerSecond) out.push(`${d.tokensPerSecond}/s`);
        if (d.durationMs) out.push(`${(d.durationMs / 1000).toFixed(1)}s`);
        if (d.cost) out.push(`$${d.cost}`);
    }

    if (entry.type === 'model.call.start') {
        out.push(`${d.messages ?? 0} messages`);
        if (d.engine) out.push(d.engine);
    }

    if (entry.type === 'episode' && d.durationMs) out.push(`${(d.durationMs / 1000).toFixed(1)}s`);
    if (entry.type.startsWith('tool.') && d.tool) out.push(d.tool);
    if (entry.type.startsWith('tool.') && d.durationMs) out.push(`${d.durationMs}ms`);
    if (entry.type.startsWith('guard.')) out.push(`risk ${d.risk ?? '?'}`);
    if (entry.type.startsWith('gate.') && d.name) out.push(d.name);
    if (entry.type === 'mcp.ready') out.push(d.server ?? '');

    return out.filter(Boolean);
}

// The body: what this step was actually carrying
function body(entry) {
    const d = entry.data ?? {};

    if (entry.type === 'session') {
        return [
            `${d.user ?? 'guest'} · ${d.agent}`,
            `${d.engine ?? d.model ?? '?'} on ${d.provider ?? '?'}${d.device ? ` · ${d.device}` : ''}`,
            new Date(d.startedAt).toLocaleString(),
        ].join('\n');
    }

    if (entry.type === 'feedback') return d.note ? `${d.rating} — ${trim(d.note, 120)}` : d.rating;
    if (entry.type === 'episode') return `“${trim(d.prompt, 90)}”\n${trim(d.answer, 150)}`;
    if (entry.type === 'model.call.start') {
        const last = (d.context ?? []).filter(m => m.role === 'user').at(-1);
        return last ? trim(last.content, 160) : '';
    }
    if (entry.type === 'model.call.done') return trim(d.answer, 170);
    if (entry.type.startsWith('tool.')) return trim(d.text ?? d.error ?? JSON.stringify(d.args ?? {}), 170);
    if (entry.type.startsWith('guard.')) return (d.hits ?? []).map(hit => hit.rule).join(', ');
    if (entry.type.startsWith('gate.')) return trim(d.detail, 170);
    if (entry.type === 'mcp.ready') return (d.tools ?? []).join(', ');
    if (entry.type === 'mcp.failed') return trim(d.error, 150);
    if (entry.type === 'worktree.create') return trim(d.branch, 120);
    if (entry.type === 'draft.done') return `${d.chars ?? 0} characters written`;
    if (entry.type.startsWith('research.')) return trim(d.goal, 150);

    return trim(JSON.stringify(d), 150);
}

// Everything worth reading, for the side panel
function describe(entry) {
    const d = entry.data ?? {};
    const parts = [];
    const add = (title, text) => text && parts.push({ title, body: String(text) });

    if (entry.at) add('when', `${entry.at}${entry.sinceStartMs !== undefined ? ` · +${entry.sinceStartMs}ms` : ''}`);

    if (Array.isArray(d.context)) {
        add('context sent to the model', d.context.map(m => `[${m.role}]\n${m.content}`).join('\n\n'));
    }

    add('prompt', d.prompt);
    add('thinking', d.thinking);
    add('answer', d.answer);
    add('arguments', d.args && JSON.stringify(d.args, null, 2));
    add('result', d.text);
    add('asked the page to', d.client && JSON.stringify(d.client, null, 2));
    add('detail', d.detail);
    add('error', d.error);
    add('rules that fired', d.hits?.map(hit => `${hit.rule} (${hit.weight}) — ${hit.match}`).join('\n'));

    if (parts.length <= 1) add('everything recorded', JSON.stringify(d, null, 2));
    return parts;
}

// Height grows with the text, so nothing is clipped silently
function measure(text) {
    const lines = String(text ?? '').split('\n')
        .reduce((total, line) => total + Math.max(1, Math.ceil(line.length / 42)), 0);
    return 46 + Math.min(lines, 6) * NODE.line;
}

// Fold the session header and the ratings into the graph itself
function assemble(data) {
    const steps = [{ type: 'session', at: data.meta?.startedAt, data: { ...data.meta, agent: data.agent }, seq: -1 }];

    steps.push(...data.traces);

    for (const vote of data.feedback ?? []) {
        steps.push({ type: 'feedback', at: vote.at, data: vote, seq: 999 });
    }

    return steps;
}

function plan(steps) {
    const nodes = [];
    let y = NODE.padY;

    for (const entry of steps) {
        const kind = KINDS[entry.type];
        if (!kind || kind.skip) continue;

        const text = body(entry);
        const height = measure(text);

        nodes.push({
            entry,
            kind,
            text,
            chips: chips(entry),
            height,
            x: NODE.padX + kind.lane * NODE.laneX,
            y,
        });

        y += height + NODE.gapY;
    }

    return nodes;
}

function curve(from, to) {
    const x1 = from.x + NODE.width / 2;
    const y1 = from.y + from.height;
    const x2 = to.x + NODE.width / 2;
    const y2 = to.y;
    const bend = Math.max(16, (y2 - y1) / 2);

    return `M ${x1} ${y1} C ${x1} ${y1 + bend}, ${x2} ${y2 - bend}, ${x2} ${y2}`;
}

// Drag the chart around rather than reaching for the scrollbars. It moves
// the scroll position instead of transforming the canvas, so the nodes keep
// their real coordinates and the panel, the wires and the scrollbars all
// stay honest.
//
// A press that never moves is still a click on whatever is under it, so
// picking a step works exactly as before. Past the threshold it becomes a
// drag, and the click that follows is swallowed on the way up.
function draggable(stage) {
    const THRESHOLD = 5;
    const swallow = event => { event.stopPropagation(); event.preventDefault(); };

    stage.addEventListener("pointerdown", down => {
        if (down.button !== 0) return;

        const start = { x: down.clientX, y: down.clientY, left: stage.scrollLeft, top: stage.scrollTop };
        let moved = false;

        // On window, not the stage, because the pointer leaves the box all
        // the time while dragging and the chart should keep following the
        // hand. Bound for this drag only, so a second chart does not leave a
        // pair of listeners behind watching an element nobody can see.
        const move = event => {
            const dx = event.clientX - start.x;
            const dy = event.clientY - start.y;
            if (!moved && Math.hypot(dx, dy) < THRESHOLD) return;

            moved = true;
            stage.classList.add("dragging");
            stage.scrollLeft = start.left - dx;
            stage.scrollTop = start.top - dy;
        };

        const up = () => {
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", up);
            stage.classList.remove("dragging");
            // The click lands after the release. Let it through when the
            // press never moved, so picking a step still works.
            if (moved) stage.addEventListener("click", swallow, { capture: true, once: true });
        };

        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
    });
}

export function drawFlow(data, mount, openPanel) {
    const nodes = plan(assemble(data));

    if (!nodes.length) {
        mount.append(Object.assign(document.createElement('p'), {
            className: 'dim',
            textContent: 'Nothing in this session is drawable yet.',
        }));
        return;
    }

    const width = NODE.padX * 2 + NODE.laneX + NODE.width;
    const height = nodes.at(-1).y + nodes.at(-1).height + NODE.padY;

    const canvas = document.createElement('div');
    canvas.className = 'flow';
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'wires');
    svg.setAttribute('width', String(width));
    svg.setAttribute('height', String(height));

    for (let at = 0; at < nodes.length - 1; at++) {
        const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        line.setAttribute('d', curve(nodes[at], nodes[at + 1]));
        line.setAttribute('class', `wire ${nodes[at].x === nodes[at + 1].x ? '' : 'branch'}`);
        svg.append(line);
    }

    canvas.append(svg);

    for (const node of nodes) {
        const box = document.createElement('div');
        box.className = `node ${node.kind.tone}`;
        box.style.left = `${node.x}px`;
        box.style.top = `${node.y}px`;
        box.style.height = `${node.height}px`;

        const head = document.createElement('div');
        head.className = 'node-head';
        head.append(Object.assign(document.createElement('span'), { className: 'node-icon', textContent: node.kind.icon }));
        head.append(Object.assign(document.createElement('span'), { className: 'node-label', textContent: node.kind.label }));

        const info = document.createElement('button');
        info.className = 'node-info';
        info.type = 'button';
        info.textContent = 'i';
        info.title = 'Everything this step carried';

        const open = event => {
            event?.stopPropagation?.();
            openPanel(node.entry, describe(node.entry));
            for (const other of canvas.querySelectorAll('.node')) other.classList.remove('chosen');
            box.classList.add('chosen');
        };

        info.onclick = open;
        head.append(info);
        box.append(head);

        if (node.chips.length) {
            const row = document.createElement('div');
            row.className = 'node-chips';
            for (const chip of node.chips) {
                row.append(Object.assign(document.createElement('span'), { className: 'chip', textContent: chip }));
            }
            box.append(row);
        }

        if (node.text) {
            box.append(Object.assign(document.createElement('p'), { className: 'node-text', textContent: node.text }));
        }

        box.onclick = open;
        canvas.append(box);
    }

    mount.append(canvas);
    draggable(mount);
}

export default drawFlow;
