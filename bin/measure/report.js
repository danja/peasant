// Turning runs into tables fit to paste into docs/entries/.

export function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const whole = (n) => Math.round(n).toLocaleString('en-GB');
const table = (head, rows) => [head, head.map(() => '---'), ...rows].map((r) => `| ${r.join(' | ')} |`).join('\n');

export function runLine(run) {
  return `${run.right}/${run.total} right, ${run.ended}, ${run.turns} turns, ${whole(run.input)} in, `
    + `${run.compactions} compactions, ${run.rereads} rereads, ${Math.round(run.seconds)} s`
    + `${run.missed.length > 0 ? `; missed: ${run.missed.join(', ')}` : ''}`;
}

// A median with its range, because the range is what says whether a difference
// between two medians means anything.
export function spread(values) {
  const low = Math.min(...values);
  const high = Math.max(...values);
  return low === high ? whole(low) : `${whole(median(values))} (${whole(low)} to ${whole(high)})`;
}

export function report(groups) {
  const summary = table(
    ['Setting', 'Passed', 'Checks right', 'Turns', 'Tokens in', 'Of those, reused', 'Tokens out', 'Largest request', 'Compactions', 'Rereads', 'Seconds'],
    groups.filter((g) => g.runs.length > 0).map(({ label, runs }) => {
      const of = (key) => spread(runs.map((r) => r[key]));
      return [
        label, `${runs.filter((r) => r.passed).length} of ${runs.length}`, `${of('right')} of ${runs[0].total}`,
        of('turns'), of('input'), of('cached'), of('output'), of('largest'), of('compactions'), of('rereads'), of('seconds'),
      ];
    }),
  );
  const each = table(
    ['Setting', 'Run', 'Ended', 'Right', 'Missed', 'Turns', 'Tokens in', 'Tokens out', 'Reasoning', 'Summaries', 'Rereads', 'Seconds'],
    groups.flatMap(({ label, runs }) => runs.map((r, i) => [
      label, i + 1, r.ended.replaceAll('|', '/'), `${r.right}/${r.total}`, r.missed.join(', ') || 'none',
      r.turns, whole(r.input), whole(r.output), whole(r.reasoning), r.summaries, r.rereads, Math.round(r.seconds),
    ])),
  );
  return `Median, with the lowest and highest.\n\n${summary}\n\nEach run:\n\n${each}`;
}
