// The chat module: what holds the components together.
//
// Everything with a job of its own lives in components/. What is left here
// is the shell — the layout the page settles into, the one rule that says
// what a tool is allowed to make the browser do, and the keys that reach
// the parts with no button of their own.
//
// The important difference from an ordinary chat page: a reply is not a
// line added to a growing list. It is a card that exists for a while and
// then stops existing. The conversation still happens, on the server, and
// the drawer will show it to anyone who asks. The screen just refuses to
// become a transcript nobody reads.

const stage = document.getElementById('stage');
const empty = document.getElementById('empty');

// ---- the two shapes the page has ---------------------------------------
//
// Quiet: nothing on the stage, so the logo and the ask box sit in the middle
// of the screen. Busy: something is being shown, so the same pair becomes a
// header above it. There is no third arrangement, and nothing else decides
// which one is in force — it follows from whether the stage has children.
function tidy() {
    const showing = stage.children.length > 0;
    empty.classList.toggle('away', showing);
    document.body.classList.toggle('quiet', !showing);
}

new MutationObserver(tidy).observe(stage, { childList: true });

// ---- what a tool may ask the browser for --------------------------------
//
// A tool can ask the page to do something the model must not do itself:
// open the password box, or show one of the small apps. This is the whole
// list. A directive naming anything else is ignored rather than guessed at,
// which is the point of having one place that says yes.
function obey(order) {
    if (order.action === 'ask-password') {
        if (order.mode === 'signup') Session.openSignup(order.username ?? null);
        else Session.askPassword(order.username ?? null, null);
        return true;
    }

    if (order.action === 'show' && order.app) {
        // A tool may know better than the reading-speed guess how long its
        // app needs: a timer stays for its own length, a build until it ends.
        const options = {};
        if (order.keep) options.dwell = 600000;
        else if (Number(order.dwell) > 0) options.dwell = Number(order.dwell);

        Apps.open(order, options);
        return true;
    }

    return false;
}

window.Surface = { obey, open: payload => Apps.open(payload) };

// ---- dismissing what it said --------------------------------------------
//
// The balloon stays until it is sent away. Clicking the face is the gesture
// for that: it is the thing the balloon is attached to, it is large, and it
// does nothing else. The next question sends it away too, from prompt.js.
document.getElementById('face-slot').addEventListener('click', () => Bubble.clear(false));

// ---- keys ---------------------------------------------------------------

document.addEventListener('keydown', event => {
    // The links are gone from the bar, so the conversation needs a way in
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        Thread.open();
        return;
    }

    // Escape closes whatever is open, nearest first
    if (event.key === 'Escape') {
        const gate = document.getElementById('gate');
        if (!gate.hidden) gate.hidden = true;
        else if (Thread.isOpen()) Thread.close();
        else Prompt.focus();
    }
});

tidy();
