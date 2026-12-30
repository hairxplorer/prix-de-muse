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
