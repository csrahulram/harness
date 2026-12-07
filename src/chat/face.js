// Drives the logo face: pointer tracking, blinking, visemes and chat expressions
const MOODS = {
    idle: { brow: 0, twist: 0, squint: 1, open: .92, wide: 1, tilt: 0 },
    listening: { brow: -8, twist: -3, squint: 1.07, open: .98, wide: 1.02, tilt: -3 },
    thinking: { brow: 4, twist: 9, squint: .7, open: .5, wide: .88, tilt: 7 },
    talking: { brow: -4, twist: -2, squint: 1, open: .8, wide: 1, tilt: 0 },
    happy: { brow: -10, twist: -6, squint: .88, open: 1.08, wide: 1.05, tilt: 0 },
    confused: { brow: 7, twist: 14, squint: .85, open: .45, wide: .9, tilt: -9 },
};

const WIDE = "aeAE";
const ROUND = "ouwOUW";

const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const head = document.getElementById('head');
const layers = [...document.querySelectorAll('.layer')];
const pupils = [...document.querySelectorAll('.pupil')];
const brows = [...document.querySelectorAll('.brow')];
const glosses = [...document.querySelectorAll('.gloss')];
const glass = [...document.querySelectorAll('.glass')];
const jaw = document.getElementById('jaw');

const now = { rx: 0, ry: 0, px: 0, py: 0, brow: 0, twist: 0, open: .92, wide: 1, squint: 1, lid: 1, tilt: 0 };
const want = { rx: 0, ry: 0, px: 0, py: 0, lid: 1, ...MOODS.idle };

let mood = 'idle';
let speaking = false;
let drift = { x: 0, y: 0 };

layers.forEach(layer => layer.style.transform = `translateZ(${layer.dataset.depth}px)`);

const reach = pupils.map((pupil, index) => {
    const eye = pupil.getBBox();
    const lens = glass[index].getBBox();
    const room = (lensLow, lensHigh, eyeLow, eyeHigh) =>
        Math.max(3, Math.min(eyeLow - lensLow, lensHigh - eyeHigh) - 5);
    return {
        x: room(lens.x, lens.x + lens.width, eye.x, eye.x + eye.width),
        y: room(lens.y, lens.y + lens.height, eye.y, eye.y + eye.height),
    };
});

const lerp = (from, to, amount) => from + (to - from) * amount;
const clamp = (value, limit) => Math.max(-limit, Math.min(limit, value));

function point(event) {
    const box = head.getBoundingClientRect();
    const dx = clamp((event.clientX - (box.left + box.width / 2)) / (window.innerWidth / 2), 1);
    const dy = clamp((event.clientY - (box.top + box.height / 2)) / (window.innerHeight / 2), 1);

    want.ry = dx * 16;
    want.rx = -dy * 11;

    const angle = Math.atan2(dy, dx);
    const pull = Math.min(1, Math.hypot(dx, dy));
    want.px = Math.cos(angle) * pull;
    want.py = Math.sin(angle) * pull;
}

function frame(time) {
    const breathe = calm ? 0 : Math.sin(time / 1400) * 1.4;
    const sway = calm ? 0 : Math.sin(time / 2000) * 2.2;

    now.rx = lerp(now.rx, want.rx + breathe, .08);
    now.ry = lerp(now.ry, want.ry + sway, .08);
    now.px = lerp(now.px, want.px + drift.x, .14);
    now.py = lerp(now.py, want.py + drift.y, .14);
    now.brow = lerp(now.brow, want.brow, .12);
    now.twist = lerp(now.twist, want.twist, .1);
    now.squint = lerp(now.squint, want.squint, .12);
    now.wide = lerp(now.wide, want.wide, speaking ? .4 : .1);
    now.open = lerp(now.open, want.open, speaking ? .45 : .12);
    now.lid = lerp(now.lid, want.lid, .45);
    now.tilt = lerp(now.tilt, want.tilt, .08);

    head.style.transform = `rotateX(${now.rx}deg) rotateY(${now.ry}deg) rotateZ(${now.tilt}deg)`;

    pupils.forEach((pupil, index) => {
        const { x, y } = reach[index];
        const px = clamp(now.px * x, x);
        const py = clamp(now.py * y, y);
        pupil.style.transform = `translate(${px}px, ${py}px) scaleY(${now.lid * now.squint})`;
    });

    brows.forEach(brow => {
        const side = brow.dataset.brow === 'left' ? 1 : -1;
        brow.style.transform = `translateY(${now.brow + now.py * 2}px) rotate(${now.twist * side}deg)`;
    });

    glosses.forEach(gloss => gloss.style.transform = `translate(${now.ry * -.35}px, ${now.rx * .35}px)`);

    jaw.style.transform = `scaleY(${now.open}) scaleX(${now.wide})`;

    requestAnimationFrame(frame);
}

function blink() {
    want.lid = .06;
    setTimeout(() => want.lid = 1, 90);
    setTimeout(blink, 2200 + Math.random() * 4200);
}

function saccade() {
    if (!speaking && !calm) {
        drift = { x: (Math.random() - .5) * .5, y: (Math.random() - .5) * .35 };
        setTimeout(() => drift = { x: 0, y: 0 }, 420 + Math.random() * 500);
    }
    setTimeout(saccade, 1800 + Math.random() * 3600);
}

function set(next) {
    if (!MOODS[next]) return;
    mood = next;
    Object.assign(want, MOODS[next]);
}

function jawFor(letter) {
    if (letter === ' ' || letter === '\n') return { open: .55, wide: 1 };
    if (WIDE.includes(letter)) return { open: 1.05 + Math.random() * .12, wide: 1.06 };
    if (ROUND.includes(letter)) return { open: .95, wide: .82 };
    if ('iyIY'.includes(letter)) return { open: .7, wide: 1.08 };
    return { open: .68 + Math.random() * .16, wide: .97 };
}

function open() {
    speaking = true;
    set('talking');
}

function feed(chunk) {
    if (!chunk) return;
    const letter = chunk[chunk.length - 1];
    const shape = jawFor(letter);
    want.open = shape.open;
    want.wide = shape.wide;
}

function close() {
    speaking = false;
    set('happy');
    setTimeout(() => mood === 'happy' && set('idle'), 1600);
}

async function speak(text, write) {
    speaking = true;
    set('talking');

    for (let i = 0; i < text.length; i++) {
        const letter = text[i];
        write(text.slice(0, i + 1));

        if (letter === ' ' || letter === '\n') { want.open = .55; want.wide = 1; }
        else if (WIDE.includes(letter)) { want.open = 1.05 + Math.random() * .12; want.wide = 1.06; }
        else if (ROUND.includes(letter)) { want.open = .95; want.wide = .82; }
        else if ('iyIY'.includes(letter)) { want.open = .7; want.wide = 1.08; }
        else { want.open = .68 + Math.random() * .16; want.wide = .97; }

        await new Promise(resolve => setTimeout(resolve, letter === '\n' ? 60 : 16));
    }

    speaking = false;
    set('happy');
    setTimeout(() => mood === 'happy' && set('idle'), 1600);
}

window.addEventListener('pointermove', point);
window.addEventListener('pointerleave', () => {
    want.rx = want.ry = want.px = want.py = 0;
});

requestAnimationFrame(frame);
blink();
saccade();

window.Face = { set, speak, open, feed, close };
