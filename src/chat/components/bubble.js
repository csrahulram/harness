// What the agent says, in a bubble under its mouth. One at a time.
//
// A new question takes the old answer away at once. Left alone, an answer
// stays three seconds after it finishes and then un-writes itself word by
// word. Hovering it holds it, because three seconds is not long enough to
// read something you actually wanted.
//
// The whole difficulty here is that a bubble has a life: it arrives, it
// grows, it waits, it leaves, and leaving takes time. Two of those states
// can be true at once — a new bubble opens while the old one is still on
// its way out — so every timer has to be cancellable by whatever comes
// next. Getting that wrong is how the bubble stopped appearing at all.
const Bubble = (() => {
    const say = document.getElementById('say');

    // The leaving animation finishes on a timer of its own. It has to be
    // cancellable: a new question opens a new bubble while the old one is
    // still going, and the old reset would otherwise hide the new one.
    let going = null;
    let leaving = false;

    // Where the balloon has been put, if it has been put anywhere. Null means
    // it hangs off the chin where it is drawn by default. Kept across reloads
    // because moving it is a preference, not a gesture you want to repeat.
    const SPOT = 'say-spot';
    let spot = null;
    try { spot = JSON.parse(localStorage.getItem(SPOT) ?? 'null'); } catch { spot = null; }

    function clear(immediate) {
        if (!say.textContent.trim() && say.hidden) return;

        leaving = true;

        if (immediate) {
            say.classList.add('going');
            going = setTimeout(reset, 300);
            return;
        }

        const words = say.querySelectorAll('.word');
        words.forEach((word, at) => {
            word.style.transitionDelay = `${Math.min(at * 24, 700)}ms`;
            word.classList.add('gone');
        });

        going = setTimeout(() => {
            say.classList.add('going');
            going = setTimeout(reset, 450);
        }, Math.min(words.length * 24, 700) + 200);
    }

    function reset() {
        going = null;
        say.hidden = true;
        say.textContent = '';
        say.className = '';
        leaving = false;
    }

    function start() {
        clearTimeout(going);
        going = null;
        leaving = false;
        say.hidden = false;
        say.textContent = '';
        say.className = '';
        // reset() wipes the class list, so a remembered spot has to be put
        // back every time the balloon opens.
        if (spot) settleAt(spot.x, spot.y);
        requestAnimationFrame(() => say.classList.add('here'));
    }

    // ---- moving it ------------------------------------------------------
    //
    // Under the chin is where a balloon belongs, but it covers the middle of
    // the screen, and sometimes what you want to look at is behind it. So it
    // can be dragged anywhere and it stays there.
    //
    // Once moved it is positioned against the viewport rather than against
    // the bar, which is what lets it go anywhere — including over the stage,
    // where the bar's own box does not reach.
    function settleAt(x, y) {
        say.classList.add('placed');
        say.style.left = `${x}px`;
        say.style.top = `${y}px`;
    }

    function place(x, y) {
        // Never off the edge: a balloon you cannot reach is a balloon you
        // cannot put back.
        const edge = 8;
        const left = Math.max(edge, Math.min(window.innerWidth - say.offsetWidth - edge, x));
        const top = Math.max(edge, Math.min(window.innerHeight - say.offsetHeight - edge, y));

        settleAt(left, top);
        spot = { x: left, y: top };
        try { localStorage.setItem(SPOT, JSON.stringify(spot)); } catch { /* private mode */ }
    }

    // Put it back under the chin.
    function unplace() {
        spot = null;
        say.classList.remove('placed');
        say.style.left = say.style.top = '';
        try { localStorage.removeItem(SPOT); } catch { /* private mode */ }
    }

    say.addEventListener('pointerdown', event => {
        if (event.target.closest('.rate')) return;
        event.preventDefault();

        const box = say.getBoundingClientRect();
        const grabX = event.clientX - box.left;
        const grabY = event.clientY - box.top;
        let dragged = false;

        say.setPointerCapture(event.pointerId);

        const move = moving => {
            // A few pixels of slip is a click with a shaky hand, not a drag.
            if (!dragged && Math.hypot(moving.clientX - event.clientX, moving.clientY - event.clientY) < 5) return;
            dragged = true;
            say.classList.add('moving');
            place(moving.clientX - grabX, moving.clientY - grabY);
        };

        const drop = () => {
            say.releasePointerCapture(event.pointerId);
            say.removeEventListener('pointermove', move);
            say.removeEventListener('pointerup', drop);
            say.removeEventListener('pointercancel', drop);
            say.classList.remove('moving');
            // It never moved, so it was a click, and a click dismisses it.
            if (!dragged) clear(false);
        };

        say.addEventListener('pointermove', move);
        say.addEventListener('pointerup', drop);
        say.addEventListener('pointercancel', drop);
    });

    // Double click puts it home again, for when it has been dragged somewhere
    // unhelpful and the default is what you wanted all along.
    say.addEventListener('dblclick', unplace);

    // The model thinks for a long time before it says anything. Without this
    // the page looks broken for several seconds, which is how it looked.
    function think() {
        start();
        const dots = document.createElement('span');
        dots.className = 'dots';
        dots.append(document.createElement('i'), document.createElement('i'), document.createElement('i'));
        say.append(dots);
        say.classList.add('waiting');
    }

    function write(text) {
        if (leaving) return;
        say.classList.remove('waiting');
        say.textContent = text;
    }

    // Once it has stopped growing it stays put.
    //
    // Nothing takes it away on a timer. An answer you have to finish reading
    // in three seconds is an answer you have to ask for twice, and the three
    // seconds were always too few for anything longer than a sentence. It
    // goes when the next question starts, or when it is dismissed.
    function settle(text, turn = null) {
        if (leaving) return;
        say.classList.remove('waiting');
        say.textContent = '';
        say.append(Stage.words(text));
        if (turn !== null) Rating.bar(say, turn);
    }

    return {
        start, think, write, settle, clear, unplace,
        bad: () => say.classList.add('bad'),
    };
})();

window.Bubble = Bubble;
