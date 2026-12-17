// Drives the logo face: pointer tracking, blinking, visemes and chat expressions
// A mood is a set of expression weights, plus the head's own orientation.
//
// The expressions are not in this file and not in any file: they are drawn,
// by dragging the logo's own points about in rig.html, and they live in the
// workspace. A name here that nobody has recorded yet simply has no effect —
// the face stays neutral and the page still works, which is what lets the
// two be built in either order.
//
// Weights add, so a mood can be mostly one thing and a little of another
// without that combination having been drawn.
const MOODS = {
    idle: { wear: {}, brow: 0, twist: 0, tilt: 0 },
    listening: { wear: { attentive: 1 }, brow: -3, twist: -2, tilt: -3 },
    thinking: { wear: { thinking: 1 }, brow: 2, twist: 4, tilt: 7 },
    talking: { wear: { talking: .7 }, brow: -2, twist: -1, tilt: 0 },
    happy: { wear: { happy: 1 }, brow: -5, twist: -3, tilt: 0 },
    confused: { wear: { confused: 1 }, brow: 3, twist: 6, tilt: -9 },
    wink: { wear: { happy: .6, wink: 1 }, brow: -4, twist: -2, tilt: -2 },
};

const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const head = document.getElementById('head');
const layers = [...document.querySelectorAll('.layer')];
const pupils = [...document.querySelectorAll('.pupil')];
const brows = [...document.querySelectorAll('.brow')];
const glosses = [...document.querySelectorAll('.gloss')];
const glass = [...document.querySelectorAll('.glass')];

// Every part of the face an expression may move, read from the drawing.
// The names live on the paths themselves, so this and the rig editor cannot
// disagree about what a part is called.
const rigged = Morph.rig(Object.fromEntries(
    [...document.querySelectorAll('#head [data-part]')].map(element => [element.dataset.part, element]),
));
for (const [name, part] of Object.entries(rigged)) part.name = name;

// What has been recorded, once it arrives. Until then this is empty and
// every weight falls on nothing, which is exactly neutral.
let faces = {};

// Expression weights: where each one is, and where it is going. A mood sets
// the targets; the frame loop walks toward them, so one expression can be
// leaving while another arrives.
const wearing = {};
const wanted = {};

const now = { rx: 0, ry: 0, px: 0, py: 0, brow: 0, twist: 0, tilt: 0, lid: 1 };
const want = { rx: 0, ry: 0, px: 0, py: 0, lid: 1, ...MOODS.idle };

// How fast an expression arrives. Slow enough to be a movement rather than
// a cut, fast enough that a reply does not land before the face reacts.
const WEAR_SPEED = .16;

// A mouth shape has to keep up with the words; an expression that arrived
// that fast would read as a twitch.
const SAY_SPEED = .42;
const speedFor = name => (name.startsWith('say-') ? SAY_SPEED : WEAR_SPEED);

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
    //
    // Except while it is thinking, when its attention is inward and the
    // eyes are the mood's own wander instead. The angle is still being kept
    // up to date above, so the moment it finishes the eyes find you again
    // without waiting for you to move.
    if (mood !== 'thinking') {
        want.px = Math.cos(angle);
        want.py = Math.sin(angle);
    }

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
const STILL = { rx: 0, ry: 0, px: 0, py: 0, brow: 0, twist: 0, tilt: 0 };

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

        tilt: Math.sin(time / 4300) * .6,
    }),

    // Thinking: the eyes go looking, and the rest of the face gets quieter.
    //
    // This is the mood you watch the longest — twenty seconds and more of a
    // turn — so it is the one that has to survive being stared at. The read
    // is searching, not waiting: attention has gone inward, which is why
    // point() stops feeding the eyes while this mood is on and lets the
    // wander below be the whole of where they look.
    //
    // Biased upward and off to one side, because that is where people look
    // when they are trying to retrieve something rather than read it. Two
    // unequal periods on each axis, so the path never retraces itself and
    // the eyes never arrive anywhere twice.
    thinking: time => ({
        ...STILL,
        px: Math.sin(time / 1500) * .55 + Math.sin(time / 640) * .18,
        py: -.34 + Math.sin(time / 1900) * .3 + Math.sin(time / 830) * .12,

        // Working at something. Deliberately out of step with the eyes, so
        // the face does not pulse as a single thing.
        brow: Math.sin(time / 1100) * 2.2,
        twist: Math.sin(time / 1700) * 2.6,

        // Concentration holds its breath: half the rise of neutral and
        // slower with it. The head is held square while a balloon hangs off
        // the chin, so what is left here is only enough to show it is alive.
        rx: Math.sin(time / 3400) * .7,
        ry: Math.sin(time / 2900) * .9,
        tilt: Math.sin(time / 2300) * 1.1,
    }),
};

function frame(time) {
    // Until a mood has a motion of its own it breathes. Reduced motion gets
    // the pose and nothing else.
    const motion = calm ? STILL : (MOTION[mood] ?? MOTION.idle)(time);

    now.rx = lerp(now.rx, want.rx + motion.rx, .08);
    now.ry = lerp(now.ry, want.ry + motion.ry, .08);
    now.px = lerp(now.px, want.px + drift.x + motion.px, .14);
    now.py = lerp(now.py, want.py + drift.y + motion.py, .14);
    now.brow = lerp(now.brow, want.brow + motion.brow, .12);
    now.twist = lerp(now.twist, want.twist + motion.twist, .1);
    now.tilt = lerp(now.tilt, want.tilt + motion.tilt, .08);

    head.style.transform = `rotateX(${now.rx}deg) rotateY(${now.ry}deg) rotateZ(${now.tilt}deg)`;

    pupils.forEach((pupil, index) => {
        const { x, y } = reach[index];
        const px = clamp(now.px * x, x);
        const py = clamp(now.py * y, y);
        // Each eye closes on its own, which is the whole of what a wink is.
        pupil.style.transform = `translate(${px}px, ${py}px) scaleY(${now.lid})`;
    });

    // ---- the three rigs ---------------------------------------------
    //
    // Each one eases toward its target pose and is then redrawn from the
    // numbers it has reached. Nothing here is a transform on a drawing: the
    // shapes are built fresh, which is what lets them blend.

    // ---- the expressions ---------------------------------------------
    //
    // Every weight eases toward what the mood asked for, then the whole
    // face is redrawn from the artwork plus the weighted offsets. One pass,
    // however many expressions are part-way on.
    for (const name of new Set([...Object.keys(wearing), ...Object.keys(wanted)])) {
        const to = wanted[name] ?? 0;
        const at = wearing[name] ?? 0;
        const next = lerp(at, to, speedFor(name));
        // Drop it once it is both unwanted and gone, so the set stays small
        // and a face that has been through every mood is no slower.
        if (to === 0 && next < .002) delete wearing[name];
        else wearing[name] = next;
    }

    Morph.apply(rigged, faces, wearing);

    // The brows still ride with the eyes on the vertical axis, on top of
    // whatever pose they are holding. Look up and they lift. They never
    // travel sideways: a brow is attached to the skull, not to the eyeball.
    brows.forEach(group => {
        const side = group.dataset.brow === 'left' ? 1 : -1;
        const lift = now.brow + now.py * BROW_LIFT;
        group.style.transform = `translateY(${lift}px) rotate(${now.twist * side}deg)`;
    });

    glosses.forEach(gloss => gloss.style.transform = `translate(${now.ry * -.35}px, ${now.rx * .35}px)`);

    requestAnimationFrame(frame);
}

// A blink is the closed pose, briefly, then back to whatever the mood
// wanted. It is skipped when an eye is already shut, so it cannot interrupt
// a wink or make a sleeping face blink.
function blink() {
    want.lid = .06;
    setTimeout(() => want.lid = 1, 90);

    const slow = mood === 'thinking' ? 2.1 : 1;
    setTimeout(blink, (2200 + Math.random() * 4200) * slow);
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

// Aim the expression weights at what a mood asks for. Nothing jumps: these
// are targets, and frame() walks toward them, so calling set() partway
// through an earlier change simply redirects it from wherever it has got to.
function pose(mood) {
    for (const name of Object.keys(wanted)) wanted[name] = 0;
    for (const [name, weight] of Object.entries(mood.wear ?? {})) wanted[name] = weight;
}

function set(next) {
    if (!MOODS[next]) return;
    mood = next;
    Object.assign(want, MOODS[next]);
    pose(MOODS[next]);

    // Thinking and talking are the two moods a bubble is on screen for, and
    // they are the two that must not distort the face: the bubble is an
    // object in the scene pointing at the mouth, so the mouth has to stay
    // where the tail says it is.
    composed = next === 'thinking' || next === 'talking';

    // Thinking takes the eyes off whoever is watching, so the wander in
    // MOTION.thinking is all there is. Without this the pointer's last
    // position would sit underneath it and bias every glance one way.
    if (next === 'thinking') want.px = want.py = 0;

    // A mood brings a tilt with it, and the pose has just been applied whole.
    // If there is nobody near, or the face is holding itself composed for a
    // balloon, that tilt has to come straight back off — otherwise focusing
    // the ask box leaves the logo sitting at an angle with no cursor in sight,
    // which is what it used to do.
    if (composed || !attending) square();
}

// A letter asks for a mouth by name.
//
// These are expressions like any other — drag the mouth into an "ah" in
// rig.html, record it as say-a, and the face starts mouthing the words. Until
// one is recorded its weight falls on nothing and the mouth simply stays
// where it is, which is why this can ship before any of them are drawn.
//
// Spelling, not phonetics: there is no audio here, only the text as it
// streams in, and at this speed nobody can tell. What matters is that the
// same letter always gives the same mouth. The version before this picked a
// random jaw height per letter, and that randomness was the shake.
const SAYING = {
    a: 'say-a', e: 'say-e', i: 'say-i', o: 'say-o', u: 'say-u',
    y: 'say-i', w: 'say-u',
    m: 'say-m', b: 'say-m', p: 'say-m',
    f: 'say-f', v: 'say-f',
};

const SAYS = [...new Set(Object.values(SAYING))];

// One mouth at a time: whichever the letter asked for goes to full, the
// rest go to nothing, and the easing turns that into speech.
function mouth(letter) {
    const wants = (letter === ' ' || letter === '\n') ? null : SAYING[letter.toLowerCase()] ?? 'say-i';
    for (const name of SAYS) wanted[name] = name === wants ? 1 : 0;
}

function open() {
    speaking = true;
    set('talking');
}

function feed(chunk) {
    if (!chunk) return;
    mouth(chunk[chunk.length - 1]);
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

        mouth(letter);

        // A letter at a time is faster than a mouth can move, so the rig's
        // own easing is what turns this into speech rather than a flicker.
        // Hold a little longer on the vowels, which are the shapes anyone
        // actually sees.
        const vowel = 'aeiouAEIOU'.includes(letter);

        await new Promise(resolve => setTimeout(resolve, letter === '\n' ? 60 : vowel ? 30 : 16));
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

// The expressions, fetched once.
//
// The face runs whether or not this arrives: with nothing recorded every
// weight falls on nothing and it sits neutral, blinking and breathing and
// following the pointer. So this is not awaited and a failure is not an
// error — it is a face that has not been taught any expressions yet.
async function learn() {
    try {
        const port = document.querySelector('meta[name="api-port"]')?.content ?? '5200';
        const response = await fetch(`http://${location.hostname}:${port}/api/faces`);
        if (response.ok) faces = await response.json();
    } catch {
        // Offline, or the api is not up yet. Neutral it is.
    }
}

requestAnimationFrame(frame);
blink();
saccade();
learn();

window.Face = { set, speak, open, feed, close, learn };
