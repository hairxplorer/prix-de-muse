import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parserVariantesRachat, parserTitreRebuy, parserPrixVenteRebuy,
  classerUrlRebuy, inventorier, parserLiensFiches, lignesCsv,
  lignesDepuisFiche, anomalieLigne, etatDepuisLibelle, budgetDepasse,
} from '../src/rebuy-fullscan.js';

// Vérité terrain 2026-12-31 (data-rebuy-verifies.json) : GoPro Hero,
// vente 149, correct 56,89 / bon 72,51 / très bon 89,04 / comme neuf 93,63.
const FICHE_GOPRO = `<html><head><title>Revendre GoPro Hero noir | rebuy</title>
<script type="application/ld+json">{"@type":"Product","name":"GoPro Hero noir","offers":{"price":"149.00"}}</script>
</head><body><script>{"product":{"variants":[
{"label":"Correct","grade":"A4","purchasePrice":5689},
{"label":"Bon état","grade":"A3","purchasePrice":7251},
{"label":"Très bon","grade":"A2","purchasePrice":8904},
{"label":"Comme neuf","grade":"A1","purchasePrice":9363}]}}</script></body></html>`;

test('fullscan: purchasePrice exact par état, vérité terrain GoPro', () => {
  const [g] = parserVariantesRachat(FICHE_GOPRO);
  assert.equal(g.source, 'purchasePrice');
  assert.deepEqual(g.matrice, { correct: 56.89, bon: 72.51, tresBon: 89.04, commeNeuf: 93.63 });
  assert.equal(parserTitreRebuy(FICHE_GOPRO), 'GoPro Hero noir');
  assert.equal(parserPrixVenteRebuy(FICHE_GOPRO), 149);
});

test('fullscan: variantes capacité distinctes, pas écrasées', () => {
  const html = `{"variants":[
    {"label":"Bon état","storage":"128 Go","purchasePrice":13350},
    {"label":"Comme neuf","storage":"128 Go","purchasePrice":18395},
    {"label":"Bon état","storage":"256 Go","purchasePrice":16000},
    {"label":"Comme neuf","storage":"256 Go","purchasePrice":21000}]}`;
  const groupes = parserVariantesRachat(html);
  assert.equal(groupes.length, 2);
  assert.equal(groupes[0].matrice.bon, 133.5);
  assert.equal(groupes[1].matrice.commeNeuf, 210);
  assert.match(groupes[1].variante, /256 Go/);
});

test('fullscan: repli variants.price étiqueté, grades A1-A4 seuls', () => {
  const html = `{"variants":[{"grade":"A4","price":5689},{"grade":"A1","price":9363}]}`;
  const [g] = parserVariantesRachat(html);
  assert.equal(g.source, 'variants.price');
  assert.deepEqual(g.matrice, { correct: 56.89, commeNeuf: 93.63 });
  assert.equal(etatDepuisLibelle('Très bon état'), 'tresBon');
  assert.equal(etatDepuisLibelle('nimporte'), null);
});

test('fullscan: classification URLs fiche vs catégorie', () => {
  assert.deepEqual(classerUrlRebuy('https://www.rebuy.fr/vendre/action-cams/gopro-hero-noir_15608639'),
    { type: 'fiche', categorie: 'action-cams', profondeur: 3 });
  assert.equal(classerUrlRebuy('https://www.rebuy.fr/vendre/mobile/apple/generation-iphone-13/iphone-13-pro-max').type, 'categorie');
  assert.equal(classerUrlRebuy('https://www.rebuy.fr/acheter/x_1').type, 'hors-vendre');
});

test('fullscan: inventaire dédup + comptes par catégorie/type', () => {
  const inv = inventorier({
    'sm1.xml.gz': ['https://www.rebuy.fr/vendre/mobile/a_1', 'https://www.rebuy.fr/vendre/mobile/b_2', 'https://www.rebuy.fr/acheter/c_3'],
    'sm2.xml.gz': ['https://www.rebuy.fr/vendre/mobile/a_1', 'https://www.rebuy.fr/vendre/audio-et-hifi'],
  });
  assert.equal(inv.total, 3);
  assert.deepEqual(inv.parCategorie, { mobile: 2, 'audio-et-hifi': 1 });
  assert.deepEqual(inv.parType, { fiche: 2, categorie: 1 });
});

test('fullscan: découverte fiches + lignes + CSV + anomalie', () => {
  const html = FICHE_GOPRO + '<a href="/vendre/action-cams/autre_999">x</a>';
  assert.deepEqual(parserLiensFiches(html), ['https://www.rebuy.fr/vendre/action-cams/autre_999']);
  const { lignes } = lignesDepuisFiche(html, 'https://www.rebuy.fr/vendre/action-cams/gopro-hero-noir_15608639', '2027-01-01T00:00:00Z');
  assert.equal(lignes.length, 1);
  assert.equal(lignes[0].bon, 72.51);
  assert.equal(anomalieLigne(lignes[0]), null); // 72,51/149 = 48,7 %
  assert.equal(anomalieLigne({ vente: 100, bon: 110 }).type, 'glitch');
  const csv = lignesCsv(lignes);
  assert.match(csv, /^titre;categorie;variante;vente;correct;bon;tresBon;commeNeuf;url;luLe\nGoPro Hero noir;action-cams;/);
});

test('fullscan: budget durée du passage autonome', () => {
  assert.equal(budgetDepasse(1000, 5000, 5999), false);
  assert.equal(budgetDepasse(1000, 5000, 6000), true);
  assert.equal(budgetDepasse(1000, Infinity, 10 ** 12), false);
});
