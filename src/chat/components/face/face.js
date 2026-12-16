// Drives the logo face: pointer tracking, blinking, visemes and chat expressions
const MOODS = {
    idle: { brow: 0, twist: 0, squint: 1, open: .92, wide: 1, tilt: 0 },
    listening: { brow: -8, twist: -3, squint: 1.07, open: .98, wide: 1.02, tilt: -3 },
    // Thinking is carried by the brows and the eyes. The mouth stays as it
    // is: squashing the jaw while a balloon hangs off it made the whole face
    // look crushed, and a closed mouth is not what thinking looks like anyway.
    thinking: { brow: 4, twist: 9, squint: .7, open: .92, wide: 1, tilt: 7 },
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

// Composed: the head holds square and only the eyes move.
//
// The ask box sits directly below the face, so while someone is typing the
// cursor is always below centre and the head pitches down to look at it. At
// this perspective that foreshortens the whole face — it reads as squashed,
// and it happened at exactly the wrong moment, since typing is when a turn
// begins. While the agent is thinking or speaking it now keeps its head up
// and does the looking with its eyes.
let composed = false;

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

// How far a brow travels when the eye beneath it goes all the way up or all
// the way down. Taken from the eye's own vertical room so the two stay in
// proportion: a brow that moves further than the eye it belongs to looks
// detached from it.
const BROW_LIFT = reach.reduce((total, { y }) => total + y, 0) / reach.length * 0.6;

const lerp = (from, to, amount) => from + (to - from) * amount;
const clamp = (value, limit) => Math.max(-limit, Math.min(limit, value));

// ---- attention ---------------------------------------------------------
//
// The face is not watching the whole window. It notices you when you come
// near it and ignores you when you are away, which is both less distracting
// and more convincing than eyes that track a cursor three hundred pixels
// off in a corner.
//
// Within that radius the eyes are angularly locked: the pupil sits at the
// edge of its socket whatever the distance, so only the direction changes.
// Proportional tracking is what made the old version look half-asleep when
// the cursor was close — exactly when someone is most likely looking.

// How far past the edge of the head still counts as near.
const MARGIN = 170;
// Around the centre the direction to the cursor is noise, not information.
const DEADZONE = 16;
// A cursor that has stopped moving is no longer something to follow.
const REST_MS = 2000;

let attending = false;
let restTimer = null;
// The last direction worth having. Kept so that crossing the centre does not
// snap the eyes through 180 degrees on a hair's breadth of movement.
let angle = 0;

function middle() {
    const box = head.getBoundingClientRect();
    return {
        x: box.left + box.width / 2,
        y: box.top + box.height / 2,
        radius: Math.max(box.width, box.height) / 2 + MARGIN,
    };
}

// Pitch, turn and tilt are the head's orientation, and they are only in play
// while there is someone near enough to look at. With nobody there the head
// is square whatever mood it is in: a logo left at an angle reads as crooked
// artwork rather than as an expression. The mood still shows — in the brows,
// the eyes and the mouth, which is where it belongs.
function square() {
    want.rx = 0;
    want.ry = 0;
    want.tilt = 0;
}

// Nothing to look at: the head comes back to square and the eyes centre.
function away() {
    attending = false;
    clearTimeout(restTimer);
    want.px = want.py = 0;
    square();
}

// Still near, but holding still. The eyes come back to centre and wait;
// moving again picks the direction straight back up.
function rest() {
    want.px = want.py = 0;
    square();
}

function point(event) {
    const { x, y, radius } = middle();
    const dx = event.clientX - x;
    const dy = event.clientY - y;
    const distance = Math.hypot(dx, dy);

    if (distance > radius) {
        if (attending) away();
        return;
    }

    attending = true;

    if (distance > DEADZONE) angle = Math.atan2(dy, dx);

    // The lock: full offset, direction only.
    want.px = Math.cos(angle);
    want.py = Math.sin(angle);

    // The head itself leans proportionally — a cursor at the edge of the
    // radius turns it fully, one on the nose barely at all. Without this the
    // head would snap to its limit the moment you crossed the boundary.
    // Composed, it does not lean at all.
    const lean = composed ? 0 : Math.min(1, distance / radius);
    want.ry = Math.cos(angle) * lean * 16;
    want.rx = -Math.sin(angle) * lean * 11;
    // The mood's own tilt only applies to a head that is paying attention.
    want.tilt = composed ? 0 : MOODS[mood].tilt;

    clearTimeout(restTimer);
    restTimer = setTimeout(rest, REST_MS);
}

// ---- motion ------------------------------------------------------------
//
// A mood has two halves. The pose in MOODS is what the face holds; the
// motion here is what it does while holding it. Without the second half an
// emotion arrives and then sits perfectly still, which is what makes a drawn
// face read as a diagram rather than a creature — and it is why every mood
// used to move identically, since the only motion was two sine waves applied
// to all of them alike.
//
// Each entry returns small offsets added on top of the pose. They are
// deltas, not positions: the pose says where the face is, the motion says
// how it lives there. The periods are deliberately unrelated, so no two
// cycles line up and the loop never becomes visible.
const STILL = { rx: 0, ry: 0, brow: 0, twist: 0, open: 0, tilt: 0 };

const MOTION = {
    // Neutral: breathing, and nothing else.
    //
    // The head rises and falls on a long cycle and swings on a longer one,
    // with a faint faster tremor on top so the rise is never quite even. The
    // jaw moves by an amount you would not notice if it stopped. That is the
    // intent: you should not be able to say what a resting face is doing,
    // only that it is not switched off.
    idle: time => ({
        ...STILL,
        rx: Math.sin(time / 2600) * 1.5 + Math.sin(time / 940) * .25,
        ry: Math.sin(time / 1900) * 2.3,
        brow: Math.sin(time / 3100) * .5,
        open: Math.sin(time / 2600) * .018,
        tilt: Math.sin(time / 4300) * .6,
    }),
};

function frame(time) {
    // Until a mood has a motion of its own it breathes. Reduced motion gets
    // the pose and nothing else.
    const motion = calm ? STILL : (MOTION[mood] ?? MOTION.idle)(time);

    now.rx = lerp(now.rx, want.rx + motion.rx, .08);
    now.ry = lerp(now.ry, want.ry + motion.ry, .08);
    now.px = lerp(now.px, want.px + drift.x, .14);
    now.py = lerp(now.py, want.py + drift.y, .14);
    now.brow = lerp(now.brow, want.brow + motion.brow, .12);
    now.twist = lerp(now.twist, want.twist + motion.twist, .1);
    now.squint = lerp(now.squint, want.squint, .12);
    now.wide = lerp(now.wide, want.wide, speaking ? .4 : .1);
    // While speaking the jaw is driven letter by letter, so the breath would
    // only be noise on top of it.
    now.open = lerp(now.open, want.open + (speaking ? 0 : motion.open), speaking ? .45 : .12);
    now.lid = lerp(now.lid, want.lid, .45);
    now.tilt = lerp(now.tilt, want.tilt + motion.tilt, .08);

    head.style.transform = `rotateX(${now.rx}deg) rotateY(${now.ry}deg) rotateZ(${now.tilt}deg)`;

    pupils.forEach((pupil, index) => {
        const { x, y } = reach[index];
        const px = clamp(now.px * x, x);
        const py = clamp(now.py * y, y);
        pupil.style.transform = `translate(${px}px, ${py}px) scaleY(${now.lid * now.squint})`;
    });

    // The brows ride with the eyes, on the vertical axis and nothing else.
    // Look up and they lift, look down and they drop, but they never travel
    // sideways: a brow is attached to the skull, not to the eyeball, and one
    // that slides horizontally reads as the whole face sliding.
    //
    // The rotation is not tracking. It is expression — thinking and confused
    // tilt the brows against each other — so it is driven by the mood, not by
    // where the pointer is.
    brows.forEach(brow => {
        const side = brow.dataset.brow === 'left' ? 1 : -1;
        const lift = now.brow + now.py * BROW_LIFT;
        brow.style.transform = `translateY(${lift}px) rotate(${now.twist * side}deg)`;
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
    // The idle glance around only happens when nobody is near. While the
    // face is attending it would fight the lock, and once it has come to rest
    // it would mean the eyes never actually arrive at centre.
    if (!speaking && !calm && !attending) {
        drift = { x: (Math.random() - .5) * .5, y: (Math.random() - .5) * .35 };
        setTimeout(() => drift = { x: 0, y: 0 }, 420 + Math.random() * 500);
    }
    setTimeout(saccade, 1800 + Math.random() * 3600);
}

function set(next) {
    if (!MOODS[next]) return;
    mood = next;
    Object.assign(want, MOODS[next]);

    // Thinking and talking are the two moods a bubble is on screen for, and
    // they are the two that must not distort the face: the bubble is an
    // object in the scene pointing at the mouth, so the mouth has to stay
    // where the tail says it is.
    composed = next === 'thinking' || next === 'talking';

    // A mood brings a tilt with it, and the pose has just been applied whole.
    // If there is nobody near, or the face is holding itself composed for a
    // balloon, that tilt has to come straight back off — otherwise focusing
    // the ask box leaves the logo sitting at an angle with no cursor in sight,
    // which is what it used to do.
    if (composed || !attending) square();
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
window.addEventListener('pointerleave', away);
// The radius is measured from where the head is now, so a scroll or a resize
// moves the boundary. Whoever was being watched may no longer be near.
window.addEventListener('scroll', away, { passive: true });
window.addEventListener('resize', away);

requestAnimationFrame(frame);
blink();
saccade();

window.Face = { set, speak, open, feed, close };
