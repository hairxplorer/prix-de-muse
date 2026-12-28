import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluer, trierParScore } from '../src/engine.js';
import { Memoire } from '../src/store.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const config = {
  seuils: { humain: 55, historique: 50, boutique: 70, prixGonfles: 85, favori: 30, gainMinimumEuros: 25, gainUrgentEuros: 60, remiseUrgente: 85, remiseForte: 70 },
  motsExclus: ['coque', 'cover', 'ebook', 'poster'],
  motsCategoriesGonflees: ['sneaker', 'chaussure', 'jeu ps5'],
  marquesCherchees: ['sony', 'lego', 'nothing'],
  motsClesFavoris: ['technics az100'],
};
const offre = (surcharge) => ({ titre: 'Casque Sony XM5', prix: 40, avant: 100, url: 'https://exemple.fr/x', source: 'test', type: 'humain', erreurSignalee: true, ...surcharge });

test('seuils par source : humain 55, historique 50, boutique 70', () => {
  assert.equal(evaluer(offre({ prix: 44 }), config).accepte, true); // -56 % humain
  assert.equal(evaluer(offre({ prix: 46 }), config).accepte, false); // -54 % humain
  assert.equal(evaluer(offre({ type: 'historique', prix: 49 }), config).accepte, true); // -51 %
  assert.equal(evaluer(offre({ type: 'boutique', prix: 35 }), config).accepte, false); // -65 % boutique
  assert.equal(evaluer(offre({ type: 'boutique', prix: 29 }), config).accepte, true); // -71 %
});

test('catégorie prix gonflés : -85 % exigés même en humain', () => {
  const sneakers = offre({ titre: 'Sneakers marque connue', prix: 25, avant: 100 });
  assert.equal(evaluer(sneakers, config).accepte, false);
  assert.equal(evaluer({ ...sneakers, prix: 14 }, config).accepte, true);
});

test('gain minimum 25 €, sauf -90 % ou erreur humaine confirmée', () => {
  const petit = offre({ type: 'historique', prix: 10, avant: 30 }); // -67 %, gain 20 €
  assert.equal(evaluer(petit, config).accepte, false);
  assert.equal(evaluer({ ...petit, prix: 2, avant: 30 }, config).accepte, true); // -93 %
  assert.equal(evaluer(offre({ prix: 10, avant: 30 }), config).accepte, true); // humain confirmé
});

test('prix barré seul sans marque connue : rejeté', () => {
  const inconnue = offre({ type: 'boutique', titre: 'Gourde inox 1L', prix: 5, avant: 50 });
  const resultat = evaluer(inconnue, config);
  assert.equal(resultat.accepte, false);
  assert.match(resultat.raison, /marque inconnue/);
  assert.equal(evaluer({ ...inconnue, titre: 'Gourde Sony inox' }, config).accepte, true);
});

test('blacklist et favoris', () => {
  assert.equal(evaluer(offre({ titre: 'Coque Sony XM5', prix: 5, avant: 100 }), config).accepte, false);
  const favori = offre({ type: 'boutique', titre: 'Technics AZ100', prix: 65, avant: 100 }); // -35 %
  assert.equal(evaluer(favori, config).accepte, true);
});

test('niveaux et score : urgent, fort, tri par gain x remise x preuve', () => {
  const urgent = evaluer(offre({ prix: 10, avant: 200 }), config);
  assert.equal(urgent.niveau, 'urgent');
  const fort = evaluer(offre({ prix: 25, avant: 100 }), config);
  assert.equal(fort.niveau, 'fort');
  const normal = evaluer(offre({ prix: 40, avant: 100 }), config);
  assert.equal(normal.niveau, 'normal');
  assert.deepEqual(trierParScore([normal, urgent, fort]).map((r) => r.niveau), ['urgent', 'fort', 'normal']);
  // À gain égal, l'historique (preuve 3) passe devant le prix barré (preuve 1).
  const histo = evaluer(offre({ type: 'historique', prix: 20, avant: 100 }), config);
  const boutique = evaluer(offre({ type: 'boutique', prix: 20, avant: 100 }), config);
  assert.ok(histo.score > boutique.score);
});

test('dédup persistante : 48 h, ré-alerte si -20 % de plus', () => {
  const dossier = mkdtempSync(join(tmpdir(), 'scan-prix-'));
  const memoire = new Memoire(dossier, 48);
  const o = offre({ asin: 'B012345678', pays: 'fr', prix: 50, avant: 200 });
  const t0 = Date.now();
  assert.equal(memoire.dejaVue(o, t0), false);
  memoire.noter(o, t0);
  assert.equal(memoire.dejaVue(o, t0 + 3600_000), true);
  assert.equal(memoire.dejaVue({ ...o, prix: 39 }, t0 + 3600_000), false); // -22 % de plus
  assert.equal(memoire.dejaVue(o, t0 + 49 * 3600_000), false); // oubli après 48 h
  const relue = new Memoire(dossier, 48); // persistance disque
  assert.equal(relue.dejaVue(o, t0 + 3600_000), true);
});

test('offre terminée ou signalement ancien rejetés', () => {
  const cfg = { seuils: { boutique: 70, favori: 30, gainMinimumEuros: 25, gainUrgentEuros: 60, historique: 50, humain: 55, prixGonfles: 85, remiseForte: 70, remiseUrgente: 85, chuteRecente: 30 }, motsExclus: [], motsClesFavoris: [], motsCategoriesGonflees: [], marquesCherchees: ['sony'], ageMaxHeuresHumain: 6 };
  assert.equal(evaluer({ titre: 'Sony casque expiré', prix: 50, avant: 200, type: 'humain', erreurSignalee: true }, cfg).accepte, false);
  assert.equal(evaluer({ titre: 'Sony casque', prix: 50, avant: 200, type: 'humain', erreurSignalee: true, date: Date.now() - 10 * 3600000 }, cfg).accepte, false);
});
