import test from 'node:test';
import assert from 'node:assert/strict';
import { parserMatriceRachat, parserLiensRebuy, evaluerArbitrage } from '../src/arbitrage.js';

test('matrice rebuy depuis montants embarqués', () => {
  const html = '{"price":5689,"price":7251,"price":8904,"price":9363,"price":14900}';
  assert.deepEqual(parserMatriceRachat(html),
    { correct: 56.89, bon: 72.51, tresBon: 89.04, commeNeuf: 93.63 });
});
test('liens produits rebuy', () => {
  const html = 'href="/vendre/action-cams/gopro-hero-noir_15608639"';
  assert.deepEqual(parserLiensRebuy(html), ['/vendre/action-cams/gopro-hero-noir_15608639']);
});
test('arbitrage gagnant net de port', () => {
  const r = evaluerArbitrage({ prix: 49.99 },
    { correct: 56.89, bon: 72.51, tresBon: 89.04, commeNeuf: 93.63 });
  assert.equal(r.benefice, 16.52);
  assert.equal(evaluerArbitrage({ prix: 65 },
    { correct: 56.89, bon: 72.51, tresBon: 89.04, commeNeuf: 93.63 }), null);
});

import { parserMessagePrixDeFou } from '../src/prixdefou.js';
test('prixdefou: extrait produit et prix d un embed', () => {
  const o = parserMessagePrixDeFou({ id: '1', timestamp: '2026-12-30T20:00:00Z',
    content: '<@&123>', embeds: [{ title: 'GoPro Hero noir', description: '49,99 € au lieu de 149 €', url: 'https://amazon.fr/x' }] });
  assert.equal(o.prix, 49.99);
  assert.match(o.titre, /GoPro/);
});

import { parserLeboncoin, parserVinted } from '../src/marketplaces.js';
test('marketplaces: parsers leboncoin et vinted', () => {
  const lbc = parserLeboncoin({ ads: [{ subject: 'iPhone 13 128', price: [110], url: 'https://lbc/x', images: { urls: ['i'] } }] });
  assert.equal(lbc[0].prix, 110); assert.equal(lbc[0].source, 'Leboncoin');
  const v = parserVinted({ items: [{ title: 'PS5 Slim', price: { amount: '290.00' }, url: 'https://vinted/x' }] });
  assert.equal(v[0].prix, 290); assert.equal(v[0].source, 'Vinted');
});

import { parserSitemap, anomalieRachat } from '../src/rebuy-scan.js';
test('rebuy-scan: sitemap et anomalies de rachat', () => {
  assert.deepEqual(parserSitemap('<loc>https://www.rebuy.fr/vendre/x_1</loc>'), ['https://www.rebuy.fr/vendre/x_1']);
  assert.equal(anomalieRachat(100, { bon: 110 }).type, 'glitch');
  assert.equal(anomalieRachat(100, { bon: 60 }).type, 'rachat-eleve');
  assert.equal(anomalieRachat(100, { bon: 45 }), null);
});

import { prixConstate } from '../src/marketplaces.js';
test('pokemon: prix constate = mediane des annonces reelles', () => {
  const r = prixConstate([50, 60, 70, 80, 200].map((prix) => ({ prix })));
  assert.equal(r.mediane, 70);
  assert.equal(prixConstate([{ prix: 10 }]), null);
});
