// Three buttons that file an opinion about the last reply.
//
// This is not a component with a place on the page. It is a strip that other
// components graft onto themselves: the bubble shows it while the pointer is
// holding the bubble open, which is the only moment anyone is actually
// looking at a reply long enough to have a view on it.
const Rating = (() => {
    const CHOICES = [['good', 'Good'], ['normal', 'Okay'], ['bad', 'Bad']];

    // turn is the index the server gave this exchange, so feedback lands on
    // the right line of the trace rather than on the conversation as a whole.
    function bar(into, turn) {
        const strip = document.createElement('div');
        strip.className = 'rate';

        for (const [rating, label] of CHOICES) {
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = label;

            button.onclick = async () => {
                await Api.post('/api/feedback', {
                    agent: 'default',
                    session: State.session,
                    rating,
                    turn,
                });

                // One answer per reply. Showing which one was given is the
                // whole of the acknowledgement: there is nothing to undo.
                strip.querySelectorAll('button').forEach(other => other.disabled = true);
                button.classList.add('chosen');
            };

            strip.append(button);
        }

        into.append(strip);
        return strip;
    }

    return { bar };
})();

window.Rating = Rating;
