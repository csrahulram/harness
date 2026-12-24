// What the agent says, written into the empty margin beside the face.
//
// There is only ever one answer on screen. It fades in where the margin is
// empty, stays until it is dismissed or until the next question replaces
// it, and then un-writes itself word by word.
//
// The whole difficulty here is that an answer has a life: it arrives, it
// grows, it waits, it leaves, and leaving takes time. Two of those states
// can be true at once — a new answer opens while the old one is still on
// its way out — so every timer has to be cancellable by whatever comes
// next. Getting that wrong is how the text stopped appearing at all.
const Bubble = (() => {
    const say = document.getElementById('say');

    // The leaving animation finishes on a timer of its own. It has to be
    // cancellable: a new question opens a new bubble while the old one is
    // still going, and the old reset would otherwise hide the new one.
    let going = null;
    let leaving = false;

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
        requestAnimationFrame(() => say.classList.add('here'));
    }

    // Clicking the words dismisses them, for when you have read it and want
    // the page back. There is nothing to drag any more: the words sit in
    // space that was empty anyway, so there is nowhere better to put them.
    say.addEventListener('click', event => {
        if (event.target.closest('.rate')) return;
        clear(false);
    });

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
        start, think, write, settle, clear,
        bad: () => say.classList.add('bad'),
    };
})();

window.Bubble = Bubble;
