// The point rig.
//
// Everything here works on one idea: the artwork never changes. What changes
// is a list of positions, one per point, which starts as a copy of the
// drawing's own and is written back into the same commands every time it
// moves. Recording an expression stores the difference between the two.

const port = document.querySelector('meta[name="api-port"]')?.content ?? '5200';
const api = `http://${location.hostname}:${port}`;

const svg = document.getElementById('face');
const art = document.getElementById('art');
const handleLayer = document.getElementById('handles');
const marquee = document.getElementById('marquee');

// Everything the face is made of, read from the drawing itself.
//
// Each path carries its own name and group in the artwork, so this list is
// not kept here and cannot drift from what is actually on screen. Adding a
// part to the face is a data-part attribute and nothing else.
//
// Nothing is excluded. The glasses looked like scenery until you wanted to
// nudge them, and anything that can be drawn can be part of an expression.
let RIGGED = [];

let base = {};        // name -> { element, shape, points } as drawn
let live = {};        // name -> the positions right now
let faces = {};       // name -> recorded offsets
let showing = new Set(['brows', 'eyes', 'mouth']);
let picked = new Set();   // "part:index" of the selected handles
let history = [];
let playing = null;

// What part of the drawing is on screen. The artwork is 500 units square;
// this is the window onto it, and everything about zoom and pan is just
// moving and shrinking this rectangle.
const view = { x: 0, y: 0, w: 500, h: 500 };

// Hide the control points and show only the points the curve passes
// through. Nothing is removed — the controls are still there and still
// move, they just come along with the anchor they belong to.
let onlyAnchors = true;

// Handles off entirely. Not a detail: a face covered in dots cannot be
// judged, and judging it is the point of moving the points.
let showPoints = true;

// Which indices of each part are on the curve, worked out once.
let onCurve = {};

// How far a move carries to the points around it, in drawing units. Zero
// moves only what is selected.
//
// Faces are made of curves, and a curve dragged a point at a time comes out
// lumpy however careful you are. With a reach set, pulling the middle of a
// lip takes the rest of the lip with it, less and less the further away it
// is, and the line stays a line.
let reach = 0;

const el = id => document.getElementById(id);
const key = (part, index) => `${part}:${index}`;

// ---- loading the artwork ------------------------------------------------

// Taken from the chat page rather than copied into this one. Two copies of a
// drawing is one copy too many: they would stop matching the first time
// either was touched, and an expression recorded against one would be wrong
// against the other.
async function art_() {
    const page = await fetch('index.html').then(response => response.text());
    const doc = new DOMParser().parseFromString(page, 'text/html');

    const head = doc.getElementById('head');
    if (!head) throw new Error('No face in index.html');

    // The chat page stacks the face in layers for its 3D tilt. Flattened
    // here: depth is not something you can rig.
    for (const svgElement of head.querySelectorAll('svg')) {
        for (const child of [...svgElement.children]) art.append(child);
    }
}

function setup() {
    const parts = {};

    RIGGED = [...art.querySelectorAll('[data-part]')].map(element => ({
        name: element.dataset.part,
        group: element.dataset.group ?? 'other',
        element,
    }));

    for (const { name, element } of RIGGED) parts[name] = element;

    base = Morph.rig(parts);
    for (const [name, part] of Object.entries(base)) {
        part.name = name;
        live[name] = part.points.map(([x, y]) => [x, y]);
    }

    for (const [name, part] of Object.entries(base)) onCurve[name] = Morph.anchors(part.shape);

    const total = Object.values(base).reduce((sum, part) => sum + part.points.length, 0);
    const anchors = Object.values(onCurve).reduce((sum, set) => sum + set.size, 0);
    el('count').textContent = `${Object.keys(base).length} paths · ${anchors} anchors of ${total} points`;
}

// ---- drawing ------------------------------------------------------------

function redraw() {
    for (const [name, part] of Object.entries(base)) {
        part.element.setAttribute('d', Morph.write(part.shape, live[name]));
    }
}

function handles() {
    handleLayer.innerHTML = '';
    if (!showPoints) return;

    for (const { name, group } of RIGGED) {
        if (!base[name] || !showing.has(group)) continue;

        // A handle is a thing you aim at with a pointer, so it has to stay
        // the same size on screen however far in the view is zoomed.
        const size = 4.5 * (view.w / 500);

        live[name].forEach(([x, y], index) => {
            const anchor = onCurve[name].has(index);
            if (onlyAnchors && !anchor) return;

            const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
            dot.setAttribute('cx', x);
            dot.setAttribute('cy', y);
            dot.setAttribute('r', anchor ? size : size * .72);
            dot.setAttribute('class', `handle${anchor ? '' : ' control'}${picked.has(key(name, index)) ? ' on' : ''}`);
            dot.dataset.part = name;
            dot.dataset.index = index;
            handleLayer.append(dot);
        });
    }
}

// The reach, drawn where it applies. A falloff you cannot see is one you
// set by guessing and then wonder about when half a face moves.
const ring = document.getElementById('reach');

function showReach(centre) {
    if (reach <= 0 || !centre) return;
    ring.setAttribute('cx', centre[0]);
    ring.setAttribute('cy', centre[1]);
    ring.setAttribute('r', reach);
    ring.removeAttribute('hidden');
}

const hideReach = () => ring.setAttribute('hidden', '');

// While the slider is moving, show it around whatever is selected so the
// number means something before it is used.
function previewReach() {
    const first = [...picked][0];
    if (!first) return;
    const [part, index] = first.split(':');
    showReach(live[part][Number(index)]);
    clearTimeout(previewReach.timer);
    previewReach.timer = setTimeout(hideReach, 1100);
}

function look() {
    svg.setAttribute('viewBox', `${view.x} ${view.y} ${view.w} ${view.h}`);
    el('zoom-value').textContent = `${Math.round(500 / view.w * 100)}%`;
    handles();
}

function paint() {
    redraw();
    handles();
}

// ---- moving points ------------------------------------------------------

// Full strength at the point you grabbed, nothing at the edge of the reach,
// and flat at both ends so the pull neither starts nor stops abruptly. A
// straight linear falloff leaves a visible crease at the boundary.
function pull(distance) {
    if (reach <= 0 || distance >= reach) return 0;
    const t = 1 - distance / reach;
    return t * t * (3 - 2 * t);
}

// Who moves, and by how much of the move.
//
// Worked out once when a drag starts, not every frame: if it were
// recomputed as the points travelled, the reach would follow them and drag
// in a fresh set of neighbours the whole way, smearing half the face.
function share() {
    const weights = new Map();
    const origins = [];

    const put = (part, index, weight) => {
        if (index < 0 || index >= live[part].length) return;
        const which = key(part, index);
        weights.set(which, Math.max(weights.get(which) ?? 0, weight));
    };

    // What is selected moves in full, and so do the control points either
    // side of a selected anchor, so the curve keeps its shape rather than
    // kinking around the point you dragged.
    for (const chosen of picked) {
        const [part, index] = chosen.split(':');
        const at = Number(index);
        put(part, at, 1);
        origins.push(live[part][at]);
        if (onCurve[part].has(at)) {
            for (const near of Morph.neighbours(base[part].shape, at)) put(part, near, 1);
        }
    }

    if (reach > 0 && origins.length) {
        for (const { name, group } of RIGGED) {
            if (!base[name] || !showing.has(group)) continue;

            live[name].forEach((point, index) => {
                // Nearest selected point wins, so dragging several at once
                // pulls from each of them rather than from their average.
                let most = 0;
                for (const origin of origins) {
                    const weight = pull(Math.hypot(point[0] - origin[0], point[1] - origin[1]));
                    if (weight > most) most = weight;
                }
                if (most > 0) put(name, index, most);
            });
        }
    }

    return weights;
}

// The mirror: a point on the left has a twin on the right, found by the fact
// that the face is drawn symmetrically about x = 250. Without this every
// expression has to be made twice and the two never quite match.
const MIRROR = { 'brow-left': 'brow-right', 'brow-right': 'brow-left', 'eye-left': 'eye-right', 'eye-right': 'eye-left' };

function twin(part, index) {
    const other = MIRROR[part];
    if (!other || !base[other]) return null;
    // The two sides were drawn as the same shape, so the same index is the
    // same point. Checked, not assumed: different point counts means no.
    if (base[other].points.length !== base[part].points.length) return null;
    return [other, index];
}

// weights is what share() worked out when the move began. Passing it in
// rather than recomputing is the whole reason a long drag stays stable.
function nudge(dx, dy, weights = share()) {
    const mirror = el('mirror').checked;

    for (const [which, weight] of weights) {
        const [part, index] = which.split(':');
        const at = Number(index);

        live[part][at][0] += dx * weight;
        live[part][at][1] += dy * weight;

        if (!mirror) continue;

        const pair = twin(part, at);
        // Mirrored in x, so a brow lifted outward lifts outward on both
        // sides rather than both sliding the same way. Skipped when the
        // twin is moving under its own weight, or it would move twice.
        if (pair && !weights.has(key(pair[0], pair[1]))) {
            live[pair[0]][pair[1]][0] -= dx * weight;
            live[pair[0]][pair[1]][1] += dy * weight;
        }
    }

    paint();
}

function remember() {
    history.push(JSON.stringify(live));
    if (history.length > 60) history.shift();
}

function undo() {
    const last = history.pop();
    if (!last) return;
    live = JSON.parse(last);
    paint();
}

// ---- pointer ------------------------------------------------------------

// Screen pixels to the viewBox's own units, so dragging tracks the pointer
// whatever size the window is.
function at(event) {
    // getScreenCTM knows about the viewBox, the aspect ratio and any page
    // scaling, which hand-rolled arithmetic kept getting wrong as soon as
    // zoom existed.
    const point = svg.createSVGPoint();
    point.x = event.clientX;
    point.y = event.clientY;
    const inside = point.matrixTransform(svg.getScreenCTM().inverse());
    return { x: inside.x, y: inside.y };
}

// ---- zoom and pan -------------------------------------------------------

const LIMIT = { in: 25, out: 700 };   // how small and how large the window may get

// Zoom about a fixed point, so whatever is under the pointer stays under it.
// Zooming about the centre instead means hunting for the thing you wanted.
function zoom(factor, about) {
    const width = Math.max(LIMIT.in, Math.min(LIMIT.out, view.w * factor));
    const real = width / view.w;

    view.x = about.x - (about.x - view.x) * real;
    view.y = about.y - (about.y - view.y) * real;
    view.w = width;
    view.h = width;

    look();
}

function fit() {
    view.x = 0; view.y = 0; view.w = 500; view.h = 500;
    look();
}

// Frame whatever is selected, or a part if nothing is.
function frame(points) {
    if (!points.length) return;

    const xs = points.map(point => point[0]);
    const ys = points.map(point => point[1]);
    const pad = 28;
    const width = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) + pad * 2;

    view.w = view.h = Math.max(LIMIT.in, Math.min(LIMIT.out, width));
    view.x = (Math.min(...xs) + Math.max(...xs)) / 2 - view.w / 2;
    view.y = (Math.min(...ys) + Math.max(...ys)) / 2 - view.h / 2;

    look();
}

svg.addEventListener('wheel', event => {
    event.preventDefault();
    // A trackpad sends many small deltas and a mouse a few large ones, so
    // the step is capped rather than taken from deltaY directly.
    const step = event.deltaY > 0 ? 1.12 : 1 / 1.12;
    zoom(step, at(event));
}, { passive: false });

// Middle button, or space held: the two ways everyone already expects to
// pan. The left button belongs to selecting and must stay that way.
let spaced = false;

svg.addEventListener('pointerdown', event => {
    if (event.button !== 1 && !spaced) return;
    event.preventDefault();

    const start = at(event);
    svg.classList.add('panning');

    const move = moving => {
        const now = at(moving);
        view.x -= now.x - start.x;
        view.y -= now.y - start.y;
        look();
    };

    const drop = () => {
        svg.classList.remove('panning');
        svg.removeEventListener('pointermove', move);
        svg.removeEventListener('pointerup', drop);
    };

    svg.addEventListener('pointermove', move);
    svg.addEventListener('pointerup', drop);
}, true);

svg.addEventListener('pointerdown', event => {
    if (event.button === 1 || spaced) return;
    const dot = event.target.closest('.handle');
    const start = at(event);

    if (dot) {
        const which = key(dot.dataset.part, dot.dataset.index);
        if (!event.shiftKey && !picked.has(which)) picked.clear();
        picked.add(which);
        handles();
        remember();

        // Worked out once, here, and reused for every frame of the drag.
        const weights = share();
        showReach(live[dot.dataset.part][Number(dot.dataset.index)]);

        let last = start;
        const move = moving => {
            const now = at(moving);
            nudge(now.x - last.x, now.y - last.y, weights);
            last = now;
        };
        const drop = () => {
            hideReach();
            svg.removeEventListener('pointermove', move);
            svg.removeEventListener('pointerup', drop);
        };
        svg.addEventListener('pointermove', move);
        svg.addEventListener('pointerup', drop);
        return;
    }

    // Nothing under the pointer: a box select.
    if (!event.shiftKey) picked.clear();

    const box = (a, b) => ({
        x: Math.min(a.x, b.x), y: Math.min(a.y, b.y),
        w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y),
    });

    const move = moving => {
        const now = at(moving);
        const area = box(start, now);
        marquee.hidden = false;
        marquee.setAttribute('x', area.x);
        marquee.setAttribute('y', area.y);
        marquee.setAttribute('width', area.w);
        marquee.setAttribute('height', area.h);

        for (const { name, group } of RIGGED) {
            if (!base[name] || !showing.has(group)) continue;
            live[name].forEach(([x, y], index) => {
                const inside = x >= area.x && x <= area.x + area.w && y >= area.y && y <= area.y + area.h;
                if (inside) picked.add(key(name, index));
            });
        }
        handles();
    };

    const drop = () => {
        marquee.hidden = true;
        svg.removeEventListener('pointermove', move);
        svg.removeEventListener('pointerup', drop);
        handles();
    };

    svg.addEventListener('pointermove', move);
    svg.addEventListener('pointerup', drop);
    handles();
});

document.addEventListener('keydown', event => {
    if (event.target.tagName === 'INPUT') return;

    if (event.code === 'Space' && !spaced) { spaced = true; svg.classList.add('ready-to-pan'); event.preventDefault(); }

    const middle = { x: view.x + view.w / 2, y: view.y + view.h / 2 };
    if (event.key === '+' || event.key === '=') { zoom(1 / 1.25, middle); return; }
    if (event.key === '-' || event.key === '_') { zoom(1.25, middle); return; }
    if (event.key === '0') { fit(); return; }
    if (event.key.toLowerCase() === 'f') {
        // Frame what is selected, or everything that is showing.
        const chosen = [...picked].map(which => { const [part, index] = which.split(':'); return live[part][Number(index)]; });
        const showingPoints = RIGGED.filter(part => base[part.name] && showing.has(part.group)).flatMap(part => live[part.name]);
        frame(chosen.length ? chosen : showingPoints);
        return;
    }

    const step = event.shiftKey ? 10 : 1;
    const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];

    if (by) { event.preventDefault(); remember(); nudge(by[0], by[1]); return; }
    if (event.key === 'Escape') { picked.clear(); handles(); }
    if (event.key.toLowerCase() === 'h') {
        el('points').checked = showPoints = !showPoints;
        handles();
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') { event.preventDefault(); undo(); }
});

document.addEventListener('keyup', event => {
    if (event.code === 'Space') { spaced = false; svg.classList.remove('ready-to-pan'); }
});

// ---- expressions --------------------------------------------------------

function neutral() {
    for (const [name, part] of Object.entries(base)) live[name] = part.points.map(([x, y]) => [x, y]);
    paint();
}

// Put an expression on the face at a weight, so you can see it arrive rather
// than only see it arrived.
function wear(name, weight) {
    for (const [part, bit] of Object.entries(base)) {
        live[part] = Morph.mix({ ...bit, name: part }, faces, { [name]: weight });
    }
    paint();
}

function list() {
    const into = el('faces');
    into.innerHTML = '';

    const names = Object.keys(faces);
    if (!names.length) {
        into.innerHTML = '<p class="note">Nothing recorded yet. Move some points and give it a name.</p>';
        el('weight-row').hidden = true;
        return;
    }

    for (const name of names) {
        const row = document.createElement('div');
        row.className = 'face-row';

        const open = document.createElement('button');
        open.type = 'button';
        open.textContent = name;
        open.onclick = () => {
            el('name').value = name;
            el('weight-row').hidden = false;
            el('weight').value = 100;
            el('weight-value').textContent = '100';
            el('weight').dataset.face = name;
            wear(name, 1);
        };

        const moved = Object.values(faces[name]).reduce((sum, deltas) => sum + Object.keys(deltas).length, 0);
        const note = document.createElement('span');
        note.className = 'note';
        note.textContent = `${moved} points`;

        const drop = document.createElement('button');
        drop.type = 'button';
        drop.className = 'quiet';
        drop.textContent = '×';
        drop.title = `Forget ${name}`;
        drop.onclick = () => { delete faces[name]; list(); };

        row.append(open, note, drop);
        into.append(row);
    }
}

el('record').onclick = () => {
    const name = el('name').value.trim();
    if (!name) { say('Give it a name first'); el('name').focus(); return; }

    const target = Morph.capture(base, live);
    const moved = Object.values(target).reduce((sum, deltas) => sum + Object.keys(deltas).length, 0);
    if (!moved) { say('Nothing has moved — this is neutral'); return; }

    faces[name] = target;
    list();
    say(`Recorded "${name}" — ${moved} points`);
};

el('weight').oninput = () => {
    const name = el('weight').dataset.face;
    const weight = Number(el('weight').value);
    el('weight-value').textContent = weight;
    if (name) wear(name, weight / 100);
};

// Neutral to the expression and back, which is what the chat page will do.
el('play').onclick = () => {
    const name = el('weight').dataset.face ?? Object.keys(faces)[0];
    if (!name) { say('Record something first'); return; }

    clearInterval(playing);
    const started = performance.now();

    playing = setInterval(() => {
        const t = (performance.now() - started) / 900;
        if (t >= 2) { clearInterval(playing); wear(name, 0); return; }
        // Out and back, eased, so the middle of the move is the fast part.
        const ramp = t < 1 ? t : 2 - t;
        wear(name, ramp * ramp * (3 - 2 * ramp));
    }, 16);
};

el('anchors').onchange = () => { onlyAnchors = el('anchors').checked; picked.clear(); handles(); };
el('points').onchange = () => { showPoints = el('points').checked; handles(); };

el('reach-range').oninput = () => {
    reach = Number(el('reach-range').value);
    el('reach-value').textContent = reach ? reach : 'off';
    previewReach();
};
el('fit').onclick = fit;
el('neutral').onclick = () => { remember(); neutral(); el('weight-row').hidden = true; };
el('undo').onclick = undo;

// ---- the timeline -------------------------------------------------------
//
// A take is a few shapes and the times they happen at. Between two keys the
// face is the two of them mixed — which works for nothing more clever than
// that offsets add: a shape half way between A and B is A at half weight
// plus B at half weight, and that is exactly what Morph.mix already does.
//
// Takes start and end at neutral because an expression that does not return
// leaves the face stuck wearing it. A new take is created that way.

let take = { length: 1600, keys: [] };
let takes = {};
let playhead = 0;    // where we are in the take, in milliseconds
let running = null;

const NEUTRAL = {};  // an empty target: every point at its drawn position

function newTake() {
    take = { length: 1600, keys: [{ at: 0, shape: NEUTRAL }, { at: 1600, shape: NEUTRAL }] };
    playhead = 0;
    track();
}

// The two keys either side of a time, and how far between them it is.
function around(when) {
    const keys = [...take.keys].sort((a, b) => a.at - b.at);
    if (!keys.length) return null;

    let before = keys[0];
    let after = keys[keys.length - 1];

    for (const keyed of keys) {
        if (keyed.at <= when) before = keyed;
        if (keyed.at >= when) { after = keyed; break; }
    }

    const span = after.at - before.at;
    // Eased, not linear. A face that moves at a constant speed and stops
    // dead is a face on rails.
    const t = span > 0 ? (when - before.at) / span : 0;
    return { before, after, t: t * t * (3 - 2 * t) };
}

// Put the face where the take says it is at this moment.
function scrub(when) {
    playhead = Math.max(0, Math.min(take.length, when));
    el('head-value').textContent = `${Math.round(playhead)}ms`;
    el('head-range').value = playhead;

    const pair = around(playhead);
    if (!pair) return;

    const targets = { a: pair.before.shape, b: pair.after.shape };
    const weights = { a: 1 - pair.t, b: pair.t };

    for (const [name, part] of Object.entries(base)) {
        live[name] = Morph.mix({ ...part, name }, targets, weights);
    }

    paint();
}

function keyHere() {
    const shape = Morph.capture(base, live);
    const existing = take.keys.find(keyed => Math.abs(keyed.at - playhead) < 20);

    if (existing) existing.shape = shape;
    else take.keys.push({ at: playhead, shape });

    take.keys.sort((a, b) => a.at - b.at);
    track();
    say(existing ? `Replaced the key at ${Math.round(playhead)}ms` : `Key at ${Math.round(playhead)}ms`);
}

function track() {
    const into = el('track');
    into.innerHTML = '';
    el('head-range').max = take.length;

    for (const keyed of take.keys) {
        const moved = Object.values(keyed.shape).reduce((sum, deltas) => sum + Object.keys(deltas).length, 0);

        const mark = document.createElement('button');
        mark.type = 'button';
        mark.className = `mark${moved ? '' : ' empty'}`;
        mark.style.left = `${(keyed.at / take.length) * 100}%`;
        mark.title = `${Math.round(keyed.at)}ms · ${moved} points moved — click to go there, shift-click to remove`;

        mark.onclick = event => {
            if (event.shiftKey) {
                take.keys = take.keys.filter(other => other !== keyed);
                track();
                return;
            }
            scrub(keyed.at);
        };

        into.append(mark);
    }
}

function play() {
    clearInterval(running);
    const started = performance.now();

    running = setInterval(() => {
        const when = performance.now() - started;
        if (when >= take.length) { clearInterval(running); scrub(take.length); return; }
        scrub(when);
    }, 16);
}

el('head-range').oninput = () => { clearInterval(running); scrub(Number(el('head-range').value)); };
el('take-length').onchange = () => {
    const was = take.length;
    take.length = Math.max(200, Number(el('take-length').value) || 1600);
    // Keep the keys where they are in the take rather than in absolute time,
    // so stretching a take slows it down instead of truncating it.
    for (const keyed of take.keys) keyed.at = Math.round(keyed.at / was * take.length);
    track();
    scrub(Math.min(playhead, take.length));
};

el('key').onclick = keyHere;
el('play-take').onclick = play;
el('new-take').onclick = newTake;

el('save-take').onclick = () => {
    const name = el('take-name').value.trim();
    if (!name) { say('Name the take first'); el('take-name').focus(); return; }
    takes[name] = JSON.parse(JSON.stringify(take));
    listTakes();
    say(`Kept "${name}" — ${take.keys.length} keys over ${take.length}ms`);
};

function listTakes() {
    const into = el('takes');
    into.innerHTML = '';

    const names = Object.keys(takes);
    if (!names.length) { into.innerHTML = '<p class="note">No takes yet.</p>'; return; }

    for (const name of names) {
        const row = document.createElement('div');
        row.className = 'face-row';

        const open = document.createElement('button');
        open.type = 'button';
        open.textContent = name;
        open.onclick = () => {
            take = JSON.parse(JSON.stringify(takes[name]));
            el('take-name').value = name;
            el('take-length').value = take.length;
            track();
            scrub(0);
        };

        const note = document.createElement('span');
        note.className = 'note';
        note.textContent = `${takes[name].keys.length} keys`;

        const drop = document.createElement('button');
        drop.type = 'button';
        drop.className = 'quiet';
        drop.textContent = '×';
        drop.onclick = () => { delete takes[name]; listTakes(); };

        row.append(open, note, drop);
        into.append(row);
    }
}

// ---- the workspace ------------------------------------------------------

const say = text => el('said').textContent = text;

el('save').onclick = async () => {
    try {
        const response = await fetch(api + '/api/faces', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ faces, takes }),
        });
        const data = await response.json();
        say(response.ok
            ? `Saved ${data.faces} expressions and ${data.takes} takes`
            : `Refused: ${data.error}`);
    } catch (error) {
        say(`Could not save: ${error.message}`);
    }
};

// ---- parts ---------------------------------------------------------------

function groups() {
    const into = el('parts');
    const names = [...new Set(RIGGED.map(part => part.group))];

    for (const group of names) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = group;
        button.className = showing.has(group) ? 'on' : '';
        button.onclick = () => {
            if (showing.has(group)) showing.delete(group); else showing.add(group);
            button.className = showing.has(group) ? 'on' : '';
            // Points you cannot see should not stay selected: moving them
            // from the keyboard with no handle showing is how a rig gets
            // broken without anyone seeing it happen.
            for (const which of [...picked]) {
                const part = RIGGED.find(entry => entry.name === which.split(':')[0]);
                if (part && !showing.has(part.group)) picked.delete(which);
            }
            handles();
        };
        into.append(button);
    }
}

// ---- go ------------------------------------------------------------------

(async () => {
    try {
        await art_();
        setup();
        groups();

        const stored = await fetch(api + '/api/faces').then(response => response.json()).catch(() => ({}));
        // Older files were a bare map of expressions with no takes in them.
        faces = stored.faces ?? stored;
        takes = stored.takes ?? {};

        list();
        listTakes();
        newTake();
        paint();
        look();

        const counted = Object.keys(faces).length;
        say(counted ? `Loaded ${counted} expressions and ${Object.keys(takes).length} takes` : 'Nothing recorded yet');
    } catch (error) {
        say(`Could not start: ${error.message}`);
        console.error(error);
    }
})();
