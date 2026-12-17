// Blend shapes for the drawn face.
//
// The face is not redrawn and not replaced: it is the artwork as it was
// drawn, with every point in it able to move. An expression is a record of
// where those points went.
//
// This is the thing that makes path interpolation safe. Two paths can only
// be blended if they have the same commands in the same order, which is why
// hand-drawing a second mouth never works — you would have to draw it with
// the same twenty-four curves in the same sequence. Here every target *is*
// the original path, so the structure is identical by construction. Only the
// numbers differ, and numbers always interpolate.
//
//   base      the points as drawn, read straight out of the SVG
//   target    a named set of offsets from base, one per point
//   weight    how much of a target is applied, 0 to 1
//
// Several targets can apply at once and their offsets add, so a face can be
// half surprised and a quarter amused without either being authored.
const Morph = (() => {

    // ---- reading and rewriting a path -----------------------------------
    //
    // A path is split into its commands and a flat list of the coordinate
    // pairs inside them. Rebuilding puts the same commands back with new
    // numbers, so nothing about the drawing's structure can drift.

    // How many numbers each command takes per repeat, and how many of those
    // at the end are the point you can actually drag. They are the same for
    // everything except the arc, where five of the seven are radii and flags
    // and only the last two are a position. The artwork is drawn in M, Q, L
    // and Z, but a parser that falls over on anything else is a trap for
    // whoever next exports from a drawing program.
    const GRAMMAR = {
        M: { size: 2, points: 1 }, L: { size: 2, points: 1 }, T: { size: 2, points: 1 },
        H: { size: 1, points: 0 }, V: { size: 1, points: 0 },
        Q: { size: 4, points: 2 }, S: { size: 4, points: 2 },
        C: { size: 6, points: 3 },
        A: { size: 7, points: 1 },
        Z: { size: 0, points: 0 },
    };

    function read(d) {
        const commands = [];
        const points = [];

        // Split on letters, keeping them: "M12,3 Q4,5 6,7" -> parts
        const chunks = d.match(/[A-Za-z][^A-Za-z]*/g) ?? [];

        for (const chunk of chunks) {
            const letter = chunk[0];
            const rule = GRAMMAR[letter.toUpperCase()];
            if (!rule) throw new Error(`Unsupported path command: ${letter}`);

            const numbers = (chunk.slice(1).match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? []).map(Number);
            const at = points.length;
            // Whatever is not a position — arc radii, flags, the single
            // number an H or a V carries — is kept aside and written back
            // untouched. It is not something you can drag.
            const fixed = [];

            if (rule.size === 0) {
                commands.push({ letter, at, count: 0, fixed });
                continue;
            }

            // A command repeats: 'Q a,b c,d e,f g,h' is two quadratics.
            for (let group = 0; group + rule.size <= numbers.length; group += rule.size) {
                const span = numbers.slice(group, group + rule.size);
                const spare = rule.size - rule.points * 2;
                fixed.push(span.slice(0, spare));
                for (let i = spare; i + 1 < span.length; i += 2) points.push([span[i], span[i + 1]]);
            }

            commands.push({ letter, at, count: points.length - at, fixed });
        }

        return { commands, points };
    }

    const r = value => Math.round(value * 100) / 100;

    function write(shape, points) {
        let out = '';

        for (const command of shape.commands) {
            out += command.letter;

            const rule = GRAMMAR[command.letter.toUpperCase()];
            let taken = 0;
            const bits = [];

            for (const spare of command.fixed) {
                for (const number of spare) bits.push(r(number));
                for (let i = 0; i < rule.points; i++) {
                    const [x, y] = points[command.at + taken++];
                    bits.push(`${r(x)},${r(y)}`);
                }
            }

            out += bits.join(' ');
        }

        return out;
    }

    // Which points sit on the curve, and which only pull it.
    //
    // In 'M a Q b c Q d e' the path passes through a, c and e; b and d are
    // control points standing off to one side. There are roughly twice as
    // many of the second kind, and they are what makes a hand-drawn path
    // look like a cloud of dots when you put a handle on every one.
    //
    // An editor can hide the controls and offer only the anchors, which is
    // the shape as a person thinks of it.
    function anchors(shape) {
        const on = new Set();

        for (const command of shape.commands) {
            const rule = GRAMMAR[command.letter.toUpperCase()];
            if (!rule || !rule.points) continue;
            // The last point of each repeat is the one the curve reaches.
            for (let i = rule.points - 1; i < command.count; i += rule.points) {
                on.add(command.at + i);
            }
        }

        return on;
    }

    // The control points either side of an anchor: the one that pulls the
    // curve into it and the one that pulls the next curve out of it. Moving
    // an anchor without these drags the point off its own curve and leaves
    // a kink, which is not what anyone dragging a face means to do.
    function neighbours(shape, index) {
        const on = anchors(shape);
        const out = [];
        if (index - 1 >= 0 && !on.has(index - 1)) out.push(index - 1);
        if (!on.has(index + 1)) out.push(index + 1);
        return out;
    }

    // ---- a rigged drawing -------------------------------------------------

    // Takes the SVG elements to rig, reads each one's points once, and from
    // then on only ever writes numbers back into the same commands.
    function rig(parts) {
        const base = {};

        for (const [name, element] of Object.entries(parts)) {
            if (!element) continue;
            const shape = read(element.getAttribute('d'));
            base[name] = {
                element,
                shape,
                // The points as drawn. Never modified: every expression is
                // measured from here, so neutral is always recoverable.
                points: shape.points.map(([x, y]) => [x, y]),
            };
        }

        return base;
    }

    // Offsets of `points` from the drawing's own. Only points that actually
    // moved are kept, so a target that lifts one brow is four numbers rather
    // than three hundred.
    function capture(base, moved) {
        const target = {};

        for (const [name, part] of Object.entries(base)) {
            const now = moved[name];
            if (!now) continue;

            const deltas = {};
            for (let i = 0; i < part.points.length; i++) {
                const dx = now[i][0] - part.points[i][0];
                const dy = now[i][1] - part.points[i][1];
                if (Math.abs(dx) > .01 || Math.abs(dy) > .01) deltas[i] = [r(dx), r(dy)];
            }

            if (Object.keys(deltas).length) target[name] = deltas;
        }

        return target;
    }

    // base + the weighted sum of every target. The result for one part.
    function mix(part, targets, weights) {
        const points = part.points.map(([x, y]) => [x, y]);

        for (const [name, weight] of Object.entries(weights)) {
            if (!weight) continue;
            const deltas = targets[name]?.[part.name];
            if (!deltas) continue;

            for (const index in deltas) {
                const [dx, dy] = deltas[index];
                points[index][0] += dx * weight;
                points[index][1] += dy * weight;
            }
        }

        return points;
    }

    // Draw the whole rig at the given weights.
    function apply(base, targets, weights) {
        for (const [name, part] of Object.entries(base)) {
            part.name = name;
            const points = mix(part, targets, weights);
            part.element.setAttribute('d', write(part.shape, points));
        }
    }

    return { read, write, rig, capture, mix, apply, anchors, neighbours };
})();

window.Morph = Morph;
