import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Historique, mediane, marquerVariantesIsolees } from '../src/history.js';
import { evaluer } from '../src/engine.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('médiane', () => {
  assert.equal(mediane([100, 200, 300]), 200);
  assert.equal(mediane([100, 200, 300, 400]), 250);
  assert.equal(mediane([]), null);
});

test('historique maison : la médiane remplace le prix barré gonflé', () => {
  const dossier = mkdtempSync(join(tmpdir(), 'prix-de-muse-'));
  const historique = new Historique(dossier, { relevesMinimum: 3 });
  const produit = { titre: 'Casque Sony XM5', asin: 'B012345678', pays: 'fr', url: 'https://www.amazon.fr/dp/B012345678', source: 'Amazon FR', type: 'boutique' };
  const t0 = Date.now() - 10 * 86_400_000;
  // Trois relevés à ~300 €, à des jours différents.
  for (let i = 0; i < 3; i++) historique.noter([{ ...produit, prix: 290 + i * 10 }], t0 + i * 86_400_000);
  // Aujourd'hui : 99 €, avec un prix barré gonflé à 999 €.
  const offre = historique.enrichir({ ...produit, prix: 99, avant: 999 });
  assert.equal(offre.type, 'historique');
  assert.equal(offre.avant, 300); // médiane, pas les 999 € du site
  assert.equal(offre.avantBarre, 999);
  const config = {
    seuils: { humain: 55, historique: 50, boutique: 70, prixGonfles: 85, favori: 30, gainMinimumEuros: 25, gainUrgentEuros: 60, remiseUrgente: 85, remiseForte: 70 },
    motsExclus: [], motsCategoriesGonflees: [], marquesCherchees: ['sony'], motsClesFavoris: [],
  };
  const resultat = evaluer(offre, config);
  assert.equal(resultat.accepte, true);
  assert.equal(resultat.preuve, 3);
  // Persistance : un nouvel objet relit le fichier.
  const relue = new Historique(dossier, { relevesMinimum: 3 });
  assert.equal(relue.reference(produit).mediane, 300);
});

test('pas assez de relevés : pas de référence, on apprend encore', () => {
  const dossier = mkdtempSync(join(tmpdir(), 'prix-de-muse-'));
  const historique = new Historique(dossier, { relevesMinimum: 3 });
  const produit = { titre: 'X', asin: 'B000000001', pays: 'fr', prix: 100, url: 'https://www.amazon.fr/dp/B000000001' };
  historique.noter([produit]);
  assert.equal(historique.reference(produit), null);
});

test('variante isolée : moitié prix de ses sœurs', () => {
  const offres = [
    { titre: 'Casque Sony XM5 Noir', asin: 'B000000001', prix: 299, avant: null },
    { titre: 'Casque Sony XM5 Blanc', asin: 'B000000002', prix: 289, avant: null },
    { titre: 'Casque Sony XM5 Argent', asin: 'B000000003', prix: 309, avant: null },
    { titre: 'Casque Sony XM5 Bleu', asin: 'B000000004', prix: 99, avant: null },
  ];
  marquerVariantesIsolees(offres);
  assert.equal(offres[3].varianteIsolee, true);
  assert.equal(offres[3].avant, 299);
  assert.equal(offres[0].varianteIsolee, undefined);
});

test('chute récente : nouveau prix vu en priorité dès -30 %', async () => {
  const { Historique } = await import('../src/history.js');
  const { evaluer } = await import('../src/engine.js');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'pdm-'));
  const h = new Historique(dossier, {});
  const offre = { titre: 'Aspirateur robot X9', prix: 200, avant: 210, url: 'https://www.amazon.fr/dp/B012345678', asin: 'B012345678', pays: 'fr', source: 'Amazon fr', type: 'boutique' };
  h.noter([offre], Date.now() - 3_600_000);
  const enrichie = h.enrichir({ ...offre, prix: 130 });
  assert.equal(enrichie.chuteRecente, true);
  assert.equal(enrichie.avant, 200);
  const config = JSON.parse(fs.readFileSync(new URL('../config.json', import.meta.url), 'utf8'));
  const r = evaluer(enrichie, config);
  assert.equal(r.accepte, true);
  assert.equal(r.preuve, 3);
});
