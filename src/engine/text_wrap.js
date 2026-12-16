/**
 * DesignForge: text wrapping styles for the canvas, matching CSS `text-wrap`.
 *
 *   wrap     greedy: fill each line, break at the last space that fits (the default)
 *   balance  same number of lines as greedy, but as even as possible (headings, titles)
 *   pretty   greedy, but never leave a single word alone on the last line when the
 *            paragraph has more than one line
 *
 * `measure(text)` returns the width of a string (ctx.measureText(text).width in the
 * renderer; a fixed-width stub in tests).
 */

export const TEXT_WRAP_STYLES = Object.freeze(['wrap', 'balance', 'pretty']);

/** Greedy wrap of one paragraph (no '\n'). */
export function wrapGreedy(measure, line, maxWidth) {
  const words = String(line).split(/(\s+)/);
  const out = [];
  let current = '';
  for (const word of words) {
    const next = current + word;
    if (current.trim() && measure(next.trimEnd()) > maxWidth) {
      out.push(current.trimEnd());
      current = word.trimStart();
    } else {
      current = next;
    }
  }
  out.push(current.trimEnd());
  return out;
}

const wordCount = text => (String(text).trim() ? String(text).trim().split(/\s+/).length : 0);

/** Narrowest width that still wraps into `lines` lines: binary search between the average and the box. */
function balanced(measure, line, maxWidth, greedy) {
  const target = greedy.length;
  if (target < 2) return greedy;
  const longestWord = Math.max(...String(line).split(/\s+/).map(w => measure(w)));
  let lo = Math.max(longestWord, measure(line.trim()) / target);
  let hi = maxWidth;
  let best = greedy;
  for (let i = 0; i < 18 && hi - lo > 0.5; i++) {
    const mid = (lo + hi) / 2;
    const trial = wrapGreedy(measure, line, mid);
    if (trial.length <= target) { best = trial; hi = mid; } else lo = mid;
  }
  return best;
}

/** Pull a word down onto a lonely last line, narrowing the box a little at a time. */
function pretty(measure, line, maxWidth, greedy) {
  if (greedy.length < 2 || wordCount(greedy[greedy.length - 1]) > 1) return greedy;
  for (let shrink = 0.98; shrink >= 0.75; shrink -= 0.02) {
    const trial = wrapGreedy(measure, line, maxWidth * shrink);
    if (trial.length > greedy.length) break;
    if (wordCount(trial[trial.length - 1]) > 1) return trial;
  }
  return greedy;
}

/** Wraps one paragraph with the given style. */
export function wrapParagraph(measure, line, maxWidth, style = 'wrap') {
  const greedy = wrapGreedy(measure, line, maxWidth);
  if (style === 'balance') return balanced(measure, line, maxWidth, greedy);
  if (style === 'pretty') return pretty(measure, line, maxWidth, greedy);
  return greedy;
}

/** Wraps text with hard line breaks into lines. */
export function wrapText(measure, text, maxWidth, style = 'wrap') {
  return String(text ?? '').split('\n').flatMap(line => wrapParagraph(measure, line, maxWidth, style));
}
