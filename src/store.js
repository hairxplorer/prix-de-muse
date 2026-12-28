// Déduplication persistante et état de backoff par source, en JSON local.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { RACINE } from './config.js';

function lireJson(chemin, defaut) {
  try {
    return existsSync(chemin) ? JSON.parse(readFileSync(chemin, 'utf8')) : defaut;
  } catch {
    return defaut;
  }
}

function ecrireJson(chemin, valeur) {
  mkdirSync(dirname(chemin), { recursive: true });
  writeFileSync(chemin, JSON.stringify(valeur, null, 1));
}

const empreinteTitre = (titre) => String(titre ?? '').toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '').slice(0, 40);

export function clesOffre(offre) {
  const cles = [];
  if (offre.asin) cles.push(`asin:${offre.pays ?? ''}:${offre.asin}`);
  if (offre.url) cles.push(`url:${offre.url.split('?')[0]}`);
  const titre = empreinteTitre(offre.titre);
  if (titre.length >= 12 && offre.prix > 0) cles.push(`titre:${titre}|${Math.round(offre.prix)}`);
  return cles.length ? cles : [`brut:${offre.titre}|${offre.prix}`];
}

export class Memoire {
  constructor(dossier = join(RACINE, 'data'), oubliHeures = 48) {
    this.cheminVus = join(dossier, 'vus.json');
    this.cheminEtat = join(dossier, 'etat-sources.json');
    this.vus = lireJson(this.cheminVus, {});
    this.etat = lireJson(this.cheminEtat, {});
    this.oubliMs = oubliHeures * 3_600_000;
  }

  // Déjà alertée il y a moins de 48 h, sans baisse supplémentaire de 20 %.
  dejaVue(offre, maintenant = Date.now()) {
    return clesOffre(offre).some((cle) => {
      const vu = this.vus[cle];
      return vu && maintenant - vu.t < this.oubliMs && !(offre.prix > 0 && vu.prix && offre.prix <= vu.prix * 0.8);
    });
  }

  noter(offre, maintenant = Date.now()) {
    for (const cle of clesOffre(offre)) this.vus[cle] = { t: maintenant, prix: offre.prix };
    // Ménage : on oublie ce qui dépasse deux fois le délai d'oubli.
    for (const [cle, vu] of Object.entries(this.vus)) {
      if (maintenant - vu.t > this.oubliMs * 2) delete this.vus[cle];
    }
    ecrireJson(this.cheminVus, this.vus);
  }

  // Backoff par source : pauseJusqua (timestamp) et échecs consécutifs.
  enPause(nom, maintenant = Date.now()) {
    const etat = this.etat[nom];
    return etat?.pauseJusqua > maintenant ? etat.pauseJusqua : 0;
  }

  noterEchec(nom, pauseMs, maintenant = Date.now()) {
    const etat = this.etat[nom] ?? { echecs: 0 };
    etat.echecs += 1;
    etat.pauseJusqua = maintenant + pauseMs;
    etat.dernierEchec = maintenant;
    this.etat[nom] = etat;
    ecrireJson(this.cheminEtat, this.etat);
    return etat;
  }

  noterSucces(nom) {
    if (this.etat[nom]) {
      this.etat[nom] = { ...this.etat[nom], echecs: 0, pauseJusqua: 0 };
      ecrireJson(this.cheminEtat, this.etat);
    }
  }

  sauvegarderEtat() {
    ecrireJson(this.cheminEtat, this.etat);
  }
}
