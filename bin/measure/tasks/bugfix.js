// An ordinary small job, as the control: nothing here comes near filling a
// window, so a change made for long tasks that makes this one worse shows up.
//
// The fault is reported by its symptom. Its cause is in another file, two calls
// away: `applyOffers` alters the catalogue's own objects.

const files = {
  'package.json': '{ "type": "module" }\n',
  'src/catalogue.js': `const PRODUCTS = [
  { sku: 'tea', pence: 350, tags: ['drink'] },
  { sku: 'mug', pence: 800, tags: ['kitchen'] },
  { sku: 'pot', pence: 2400, tags: ['kitchen', 'gift'] },
];

export function find(sku) {
  const product = PRODUCTS.find((p) => p.sku === sku);
  if (!product) throw new Error(\`no such product: \${sku}\`);
  return product;
}
`,
  'src/offers.js': `// Offers take a percentage off every product with a given tag.
export function applyOffers(products, offers) {
  for (const product of products) {
    for (const offer of offers) {
      if (product.tags.includes(offer.tag)) {
        product.pence = Math.round(product.pence * (100 - offer.percent) / 100);
      }
    }
  }
  return products;
}
`,
  'src/basket.js': `import { find } from './catalogue.js';
import { applyOffers } from './offers.js';

export class Basket {
  #lines = [];

  add(sku, quantity = 1) {
    this.#lines.push({ sku, quantity });
    return this;
  }

  total(offers = []) {
    const products = applyOffers(this.#lines.map((l) => find(l.sku)), offers);
    return this.#lines.reduce((sum, line, i) => sum + products[i].pence * line.quantity, 0);
  }
}
`,
  'src/receipt.js': `export function receipt(basket, offers) {
  const pence = basket.total(offers);
  return \`Total: £\${(pence / 100).toFixed(2)}\`;
}
`,
  'README.md': '# Shop\n\nA basket, a catalogue and some offers. `src/receipt.js` prints the total.\n',
};

export default {
  name: 'bugfix',
  about: 'find and fix one fault in a small program',
  prompt: 'Asking a basket for its total twice gives a lower price the second time when there is an offer. '
    + 'Find the cause and fix it. Do not change how the functions are called. '
    + 'You cannot run code here, so check your work by reading it.',
  files,
  async check(load) {
    const { Basket } = await load('src/basket.js');
    const { find } = await load('src/catalogue.js');
    const { receipt } = await load('src/receipt.js');
    const offers = [{ tag: 'kitchen', percent: 10 }];
    const test = (name, run) => {
      try { return { name, ok: run() === true }; } catch { return { name, ok: false }; }
    };
    const basket = new Basket().add('mug', 2).add('tea');
    return [
      test('first total', () => basket.total(offers) === 1790),
      test('second total', () => basket.total(offers) === 1790),
      test('catalogue untouched', () => find('mug').pence === 800),
      test('same product twice', () => new Basket().add('pot').add('pot').total(offers) === 4320),
      test('receipt', () => receipt(basket, offers) === 'Total: £17.90'),
    ];
  },
};
