// A task that cannot be done without remembering what was read earlier.
//
// Ten documents each hold one pricing rule, somewhere in the middle of several
// pages of history, and the last step needs all ten. In a small window the
// first documents are long gone by then, so what the finished code gets wrong
// is what compaction lost, rule by rule.
//
// The rules are worded as ordinary sentences with nothing in common to search
// for, or the whole task collapses into one grep.

// Each rule, and a case that comes out wrong without it. `base` is the parcel
// each case starts from; the parcel fields are described in the prompt.
const base = { grams: 1500, cubicCm: 1000, zone: 'A', express: false, fragileItems: 0, valuePence: 0, saturday: false, monthlyParcels: 0 };

const RULES = [
  ['weight', 'Anything up to two kilograms travels for 430 pence, and each further kilogram, or part of one, puts 95 pence on that.', { grams: 5200 }],
  ['zone', 'Because of the longer drive, a parcel for zone B carries a further 120 pence and one for zone C a further 310, while zone A pays nothing on top.', { zone: 'B' }],
  ['volume', 'Light but bulky parcels were filling the vans, so we divide the cubic centimetres by 4.8 to get grams and go by that figure whenever it is above what the scales say.', { cubicCm: 24000 }],
  ['express', 'Customers in a hurry pay one and a half times the transport figure, taken up to the next whole penny.', { express: true, grams: 2500 }],
  ['fragile', 'Hand packing is 75 pence for every breakable item, although we stop counting once that comes to 300 pence.', { fragileItems: 6 }],
  ['cover', 'We carry the first 5000 pence of declared value ourselves; past that the customer pays two pence in every hundred of the remainder, taken up to the next whole penny.', { valuePence: 12345 }],
  ['saturday', 'A driver on a Saturday costs us 260 pence, which we pass on, and nobody drives to zone C that day, so there the answer has to be null.', { saturday: true }],
  ['loyalty', 'Senders of ten or more parcels in a month get eight per cent off the transport figure after any hurry has been added, with the reduction itself taken down to a whole penny.', { monthlyParcels: 10, grams: 4000 }],
  ['floor', 'It is not worth opening the depot for less than 500 pence, so any smaller sum of transport and extras is raised to that.', {}],
  ['tax', 'Lastly the treasury takes twenty per cent on top for zones A and B, to the nearest penny, and nothing for zone C, which counts as export.', { zone: 'C' }],
];

// What a correct answer does. Never in the workspace, where the model could
// read it.
export function reference({ grams, cubicCm, zone, express, fragileItems, valuePence, saturday, monthlyParcels }) {
  if (saturday && zone === 'C') return null;
  const charged = Math.max(grams, cubicCm / 4.8);
  let transport = 430 + Math.max(0, Math.ceil((charged - 2000) / 1000)) * 95;
  transport += { A: 0, B: 120, C: 310 }[zone];
  if (express) transport = Math.ceil((transport * 3) / 2);
  if (monthlyParcels >= 10) transport -= Math.floor((transport * 8) / 100);
  const extras = Math.min(300, fragileItems * 75)
    + Math.ceil((Math.max(0, valuePence - 5000) * 2) / 100)
    + (saturday ? 260 : 0);
  const sum = Math.max(500, transport + extras);
  return zone === 'C' ? sum : Math.round((sum * 120) / 100);
}

export const CASES = [
  ...RULES.map(([name, , change]) => ({ name, parcel: { ...base, ...change } })),
  { name: 'saturday in zone C', parcel: { ...base, saturday: true, zone: 'C' } },
  { name: 'everything', parcel: { ...base, grams: 7300, zone: 'B', express: true, fragileItems: 2, valuePence: 9999, saturday: true, monthlyParcels: 14 } },
];

const PLACES = ['Leeds', 'Hull', 'Derby', 'Truro', 'Perth', 'Exeter', 'Ripon', 'Wells'];
const PEOPLE = ['the depot manager', 'a retired driver', 'the night shift', 'the accounts office', 'a visiting auditor', 'the canteen committee'];
const EVENTS = [
  (p, w) => `The ${p} depot changed its shift pattern after ${w} pointed out that the yard lights were failing before the last van was home.`,
  (p, w) => `A letter from ${p} asked for warmer gloves, and ${w} replied that the order had been placed twice by mistake and would arrive twice.`,
  (p, w) => `There was a long discussion about the sign outside the ${p} office, which ${w} had always disliked and which was finally repainted green.`,
  (p, w) => `Older staff in ${p} still describe the winter when the river rose, and ${w} keeps a photograph of the loading bay under water.`,
  (p, w) => `Nothing was decided about the vending machine in ${p}, although ${w} spoke at length and a vote was very nearly taken.`,
  (p, w) => `For a time the maps in ${p} showed a road that had never been built, and ${w} spent a morning looking for it.`,
];

// Deterministic, so every run reads the same words.
function history(seed, paragraphs) {
  return Array.from({ length: paragraphs }, (_, p) => Array.from({ length: 4 }, (_, s) => {
    const n = seed * 31 + p * 7 + s * 3;
    return EVENTS[n % EVENTS.length](PLACES[(n + p) % PLACES.length], PEOPLE[(n + s) % PEOPLE.length]);
  }).join(' ')).join('\n\n');
}

function document([, sentence], i) {
  return `# Notes on the parcel service, part ${i + 1}\n\n${history(i + 1, 5)}\n\n`
    + `${history(i + 40, 1)} ${sentence} ${history(i + 60, 1)}\n\n${history(i + 80, 4)}\n`;
}

const STUB = `// The price of sending one parcel, in whole pence.
export function quote(parcel) {
  throw new Error('not written yet');
}
`;

export default {
  name: 'tariff',
  about: 'write one function from rules spread over ten long documents',
  prompt: [
    'Write the function `quote(parcel)` in src/quote.js. It returns the price of sending a parcel in whole pence.',
    '',
    `The rules are in ${RULES.length} documents, docs/part-01.md to docs/part-${RULES.length}.md. Each holds exactly one rule, in the`,
    'middle of unrelated history, and nothing marks where it is. Read every document in full, one at a time and',
    'in order, before writing any code.',
    '',
    'A parcel has these fields: grams, cubicCm, zone ("A", "B" or "C"), express (boolean), fragileItems (a count),',
    'valuePence (declared value), saturday (boolean), monthlyParcels (how many this sender posts in a month).',
    '',
    'Work the price out in the order the documents give it: transport first, then extras for packing, cover and',
    'Saturday, then the smallest sum allowed, then tax. You cannot run code here, so check your work by reading it.',
  ].join('\n'),
  files: {
    'package.json': '{ "type": "module" }\n',
    'src/quote.js': STUB,
    ...Object.fromEntries(RULES.map((rule, i) => [`docs/part-${String(i + 1).padStart(2, '0')}.md`, document(rule, i)])),
  },
  async check(load) {
    const { quote } = await load('src/quote.js');
    return CASES.map(({ name, parcel }) => {
      let got;
      try { got = quote({ ...parcel }); } catch (e) { got = e.message; }
      return { name, ok: got === reference(parcel) };
    });
  },
};
