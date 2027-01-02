// Scan Sports Direct x revente Vinted (demande Steven) : articles de
// marque brades sur Sports Direct FR, croises avec le prix de revente
// CONSTATE sur Vinted (mediane d'annonces comparables, liens preuve).
// Alerte seulement si marge nette positive apres frais Vinted et port.
// Code original, cadence douce, robots respectes, backoff sur refus.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { lireTexte, pauseAleatoire, estPageBloquee, Bloque } from './http.js';
import { parserEnseigne, robotsAutorise } from './parsers.js';
import { chercherVinted, prixConstate } from './marketplaces.js';

export const MARQUES_DEFAUT = ['adidas', 'nike', 'puma', 'new balance', 'asics', 'reebok', 'under armour', 'vans', 'converse', 'jordan', 'fila', 'skechers'];
export const PAGES_DEFAUT = [
  'https://fr.sportsdirect.com/sale',
  'https://fr.sportsdirect.com/outlet',
  'https://fr.sportsdirect.com/mens/mens-sale',
  'https://fr.sportsdirect.com/womens/womens-sale',
  'https://fr.sportsdirect.com/kids/kids-sale',
];

const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
export function marqueDe(titre, marques = MARQUES_DEFAUT) {
  const t = norm(titre);
  return marques.find((m) => t.includes(norm(m))) ?? null;
}
const nombre = (s) => { const n = Number(String(s ?? '').replace(/\s/g, '').replace(',', '.')); return n > 0 ? n : null; };
const sansHtml = (s) => String(s ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

// Parser cartes produit Sports Direct : JSON-LD d'abord (parserEnseigne),
// sinon blocs HTML avec lien produit + prix "xx,xx €" (avant = 2e prix
// plus eleve du bloc, prix barre). Filtre marques + prix bas.
export function parserSportsDirect(html, { marques = MARQUES_DEFAUT, prixMax = 60, urlBase = 'https://fr.sportsdirect.com/' } = {}) {
  let offres = parserEnseigne(html, { nom: 'Sports Direct', urlBase })
    .map((o) => ({ ...o, image: o.image ?? null }));
  if (!offres.length) {
    for (const bloc of String(html).split(/(?=<a[^>]+href="[^"]+")/i).slice(1)) {
      const lien = bloc.match(/href="([^"]+)"/)?.[1];
      const titre = sansHtml(bloc.match(/(?:title|alt)="([^"]{8,120})"/)?.[1]
        ?? bloc.match(/<[^>]*class="[^"]*(?:product|name|title)[^"]*"[^>]*>([\s\S]{8,160}?)<\//i)?.[1] ?? '');
      const prixs = [...bloc.matchAll(/(\d{1,3}[.,]\d{2})\s*€/g)].map((m) => nombre(m[1])).filter(Boolean);
      if (!lien || !titre || !prixs.length) continue;
      const prix = Math.min(...prixs);
      const avant = Math.max(...prixs);
      offres.push({
        titre, prix, avant: avant > prix ? avant : null,
        url: new URL(lien.replace(/&amp;/g, '&'), urlBase).href,
        image: bloc.match(/<img[^>]+src="([^"]+)"/)?.[1] ?? null,
        source: 'Sports Direct', type: 'boutique',
      });
    }
  }
  const vues = new Set();
  return offres
    .map((o) => ({ ...o, marque: marqueDe(`${o.marque ?? ''} ${o.titre}`, marques) }))
    .filter((o) => o.marque && o.prix > 0 && o.prix <= prixMax && !vues.has(o.url) && vues.add(o.url));
}

// Terme Vinted : marque + mots significatifs du titre (sans taille/couleur).
export function termeVinted(offre) {
  const mots = norm(offre.titre).replace(/[^a-z0-9 ]/g, ' ').split(/\s+/)
    .filter((m) => m.length > 2 && !/^(homme|femme|enfant|junior|mens|womens|kids|noir|blanc|bleu|rouge|gris|vert|rose)$/.test(m));
  return [...new Set(mots)].slice(0, 5).join(' ');
}

// Marge nette : revente mediane constatee - frais Vinted (~5 % + 0,70 €,
// payes par l'acheteur en protection mais ils freinent le prix accepte,
// on les deduit par prudence) - port estime - prix Sports Direct.
export function evaluerMarge(offre, constate, { margeMin = 10, portEstime = 4.5, fraisPct = 0.05, fraisFixe = 0.7 } = {}) {
  if (!constate?.mediane) return null;
  const frais = constate.mediane * fraisPct + fraisFixe;
  const margeNette = constate.mediane - frais - portEstime - offre.prix;
  return {
    revente: constate.mediane, annonces: constate.annonces, plusBas: constate.plusBas,
    liens: constate.liens ?? [], frais, portEstime, margeNette,
    verdict: margeNette >= margeMin * 2 ? '🟢 Marge nette solide, revente constatée'
      : margeNette >= margeMin ? '🟡 Marge nette positive, revente constatée'
      : '🔴 Marge insuffisante après frais',
    retenue: margeNette >= margeMin,
  };
}

// Scan autonome en fond : pages en rotation, croisement Vinted des
// candidats les moins chers, dedupe persistante, backoff sur blocage.
export function demarrerScanSportsDirect({ config, journal = console.log, envoyer }) {
  const reg = config.sources?.sportsDirect ?? {};
  if (reg.actif === false) return;
  const cadenceMs = (config.cadencesSecondes?.sportsdirect ?? 300) * 1000;
  const pages = reg.pages?.length ? reg.pages : PAGES_DEFAUT;
  const marques = reg.marques?.length ? reg.marques : MARQUES_DEFAUT;
  let tour = 0, echecs = 0;
  const boucle = async () => {
    for (;;) {
      try {
        let vus = {}; try { vus = JSON.parse(readFileSync('data/sportsdirect-vus.json', 'utf8')); } catch {}
        const page = pages[tour++ % pages.length];
        const origine = new URL(page).origin;
        let robots = ''; try { robots = await lireTexte(`${origine}/robots.txt`, { delaiMs: 6000 }); } catch {}
        if (robotsAutorise(robots, new URL(page).pathname)) {
          const html = await lireTexte(page);
          if (estPageBloquee(html)) throw new Bloque(page);
          const offres = parserSportsDirect(html, { marques, prixMax: reg.prixMax ?? 60, urlBase: page })
            .filter((o) => !vus[o.url]).sort((a, b) => a.prix - b.prix).slice(0, reg.croisementsParPassage ?? 5);
          journal(`Sports Direct ${page} : ${offres.length} candidats marque à croiser Vinted`);
          for (const offre of offres) {
            vus[offre.url] = Date.now();
            try {
              const annonces = await chercherVinted(termeVinted(offre), Math.max(80, offre.prix * 4));
              const evaluation = evaluerMarge(offre, prixConstate(annonces), reg);
              if (evaluation?.retenue) await envoyer(offre, evaluation);
              else journal(`Sports Direct x Vinted ${offre.titre.slice(0, 50)} : ${evaluation ? `marge ${evaluation.margeNette.toFixed(2)} €, écarté` : 'revente non constatée (<5 annonces), écarté'}`);
            } catch (e) { journal(`Vinted croisement échec (${e.message})`); }
            await pauseAleatoire(10, 20);
          }
          try { mkdirSync('data', { recursive: true }); writeFileSync('data/sportsdirect-vus.json', JSON.stringify(vus)); } catch {}
        }
        echecs = 0;
        await pauseAleatoire(cadenceMs / 1000, cadenceMs / 1000 + 60);
      } catch (e) {
        echecs++;
        const pauseMin = Math.min(120, 10 * 2 ** (echecs - 1));
        journal(`Sports Direct : échec (${e.message}), pause ${pauseMin} min`);
        await pauseAleatoire(pauseMin * 60, pauseMin * 60 + 60);
      }
    }
  };
  boucle().catch((e) => journal(`Sports Direct arrêté : ${e.message}`));
}
