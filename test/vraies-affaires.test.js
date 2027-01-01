import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluerVraieAffaire, recherchesDepuisCatalogue, FAMILLES } from '../src/vraies-affaires.js';

const catalogue = [
  { titre: 'Panasonic Lumix DMC-FZ2000 noir', categorie: 'compacts-et-bridges', variante: 'Noir', correct: 246, bon: 324.54, tresBon: 380, url: 'https://rebuy/fz2000' },
  { titre: 'Canon PowerShot G7 X noir', categorie: 'compacts-et-bridges', variante: 'Noir', correct: 287.72, bon: 378.14, tresBon: 440, url: 'https://rebuy/g7x' },
  { titre: 'Canon PowerShot G7 X Mark II noir', categorie: 'compacts-et-bridges', variante: 'Noir', correct: 430.6, bon: 564.98, tresBon: 650, url: 'https://rebuy/g7x2' },
  { titre: 'Canon PowerShot G7 X Mark III argent', categorie: 'compacts-et-bridges', variante: 'Argent', correct: 300, bon: 382, tresBon: 450, url: 'https://rebuy/g7x3a' },
  { titre: 'Apple iPhone 15 noir', categorie: 'mobile', variante: 'Noir', correct: 400, bon: 500, tresBon: 550, url: 'https://rebuy/iphone' },
];
const famille = (terme) => FAMILLES.find((f) => f.terme === terme);

test('profil FZ : 100 €, gagnant même correct', () => {
  const r = evaluerVraieAffaire({ titre: 'Lumix FZ2000', prix: 100, source: 'Leboncoin' }, catalogue, famille('lumix fz2000'));
  assert.ok(r.gainBon >= 200 && r.gainCorrect > 100 && r.ratio > 2.5);
});

test('plafond 350 € et gain min 80 €', () => {
  assert.equal(evaluerVraieAffaire({ titre: 'Canon G7X Mark II', prix: 360, source: 'Leboncoin' }, catalogue, famille('canon g7x')), null);
  assert.equal(evaluerVraieAffaire({ titre: 'Canon G7X', prix: 300, source: 'Leboncoin' }, catalogue, famille('canon g7x')), null);
  const r = evaluerVraieAffaire({ titre: 'Canon G7X Mark II noir', prix: 350, source: 'Leboncoin' }, catalogue, famille('canon g7x'));
  assert.ok(r && r.gainBon >= 80);
});

test('exclusions : Apple, pour pièces, mycélium, prix aberrant', () => {
  assert.equal(evaluerVraieAffaire({ titre: 'iPhone 15', prix: 100, source: 'Vinted' }, catalogue, famille('canon g7x')), null);
  assert.equal(evaluerVraieAffaire({ titre: 'Lumix FZ2000 pour pièces', prix: 80, source: 'Leboncoin' }, catalogue, famille('lumix fz2000')), null);
  assert.equal(evaluerVraieAffaire({ titre: 'Lumix FZ2000 mycélium objectif', prix: 80, source: 'Leboncoin' }, catalogue, famille('lumix fz2000')), null);
  assert.equal(evaluerVraieAffaire({ titre: 'Canon G7X Mark II', prix: 40, source: 'Leboncoin' }, catalogue, famille('canon g7x')), null);
});

test('variante prudente : génération et couleur', () => {
  const r = evaluerVraieAffaire({ titre: 'Canon G7X Mark III argent', prix: 250, source: 'Leboncoin' }, catalogue, famille('canon g7x'));
  assert.equal(r.ligne.url, 'https://rebuy/g7x3a');
  const sansGen = evaluerVraieAffaire({ titre: 'Canon G7X', prix: 225, source: 'Leboncoin' }, catalogue, famille('canon g7x'));
  assert.equal(sansGen.ligne.bon, 378.14); // plus bas rachat, pas le Mark II
  assert.equal(sansGen.varianteAConfirmer, true);
});

test('recherches : plafond déduit du catalogue, max 350', () => {
  const recherches = recherchesDepuisCatalogue(catalogue);
  const g7x = recherches.find((r) => r.terme === 'canon g7x');
  assert.equal(g7x.prixMax, 350);
  const fz = recherches.find((r) => r.terme === 'lumix fz2000');
  assert.ok(fz.prixMax <= 350 && fz.prixMax >= 200);
});
