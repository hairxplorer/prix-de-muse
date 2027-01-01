// Full scan Rebuy (demande Steven 2027-01-01) : TOUS les objets que
// Rebuy rachète et à quel prix, depuis le répertoire public du site :
// index sitemap (robots.txt) -> TOUS les sitemaps fils (pas que green_)
// -> toutes les URLs /vendre/ -> fiches publiques SSR, prix de rachat
// exacts lus dans le JSON embarqué "variants" (purchasePrice en
// centimes par état), jamais l'heuristique quadruplet quand le JSON
// exact est là. Aucun endpoint /api (Disallow robots.txt), aucune
// recherche /vendre/rechercher (Disallow aussi).
// Tourne en tâche de fond du mode --watch sur le PC, ou en autonome
// sur GitHub Actions (mode --actions, demande Steven 2027-01-01 :
// sans son PC, sans Discord) : résumable (état persisté après chaque
// fiche), dédup, cadence douce avec jitter, backoff long sur 403/429.
// Sorties : data/rebuy-inventaire.json (compte exact par catégorie),
// data/rebuy-rachats.json + .csv (une ligne par variante rachetable).
import { gunzipSync } from 'node:zlib';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { AGENT, pause } from './http.js';

export const INDEX_SITEMAP = (n) => `https://www.rebuy.fr/fr_categorized_sitemap_index-${n}.xml.gz`;
const ETATS = ['correct', 'bon', 'tresBon', 'commeNeuf'];

// Libellés d'état -> clé matrice. Grades Rebuy A1..A4 (meilleur->pire),
// libellés FR du site, et DE (même plateforme) au cas où.
const LIBELLES_ETAT = [
  [/^a1$|comme neuf|excellent|wie neu/i, 'commeNeuf'],
  [/^a2$|tr[èe]s bon|sehr gut/i, 'tresBon'],
  [/^a3$|^bon( [ée]tat)?$|gut$/i, 'bon'],
  [/^a4$|correct|acceptable|stark genutzt|fortement utilis/i, 'correct'],
];
export function etatDepuisLibelle(libelle) {
  const s = String(libelle ?? '').trim();
  for (const [re, etat] of LIBELLES_ETAT) if (re.test(s)) return etat;
  return null;
}

const decoderEntites = (s) => String(s ?? '')
  .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').trim();

// Titre réel de la fiche : og:title, sinon <title>, sinon h1.
export function parserTitreRebuy(html) {
  const m = html.match(/property="og:title"\s+content="([^"]+)"/i)
    || html.match(/<title[^>]*>([^<]+)<\/title>/i)
    || html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  if (!m) return null;
  return decoderEntites(m[1].replace(/<[^>]+>/g, ' '))
    .replace(/\s*[|–-]\s*rebuy.*$/i, '').replace(/^revendre\s+/i, '').trim() || null;
}

// Prix de vente Rebuy si présent : JSON-LD Product.offers.price, sinon
// sellingPrice/salePrice embarqué (centimes si entier > 1000 sans
// décimale dans un champ *Price en centimes — on reste prudent : seuls
// les champs explicitement "vente" sont lus, jamais purchasePrice).
export function parserPrixVenteRebuy(html) {
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const objets = [JSON.parse(m[1])].flatMap((o) => o?.['@graph'] ?? [o]);
      for (const o of objets) {
        const offres = [o?.offers].flat().filter(Boolean);
        for (const offre of offres) {
          const p = Number(String(offre.price ?? offre.lowPrice ?? '').replace(',', '.'));
          if (p > 0 && p <= 20000) return p;
        }
      }
    } catch { /* JSON-LD illisible : on continue */ }
  }
  const m = html.match(/"(?:sellingPrice|salePrice|retailPrice)"\s*:\s*(\d{3,7})\b/);
  if (m) { const p = Number(m[1]) / 100; if (p > 0 && p <= 20000) return p; }
  return null;
}

// Toutes les occurrences "variants": [ {...}, ... ] du JSON embarqué.
// Les objets variante sont plats (pas de ']' dedans) sur la plateforme
// Rebuy ; on parse quand même en équilibrant les crochets par prudence.
function tableauxVariants(html) {
  const tableaux = [];
  for (const m of html.matchAll(/"variants"\s*:\s*\[/g)) {
    let i = m.index + m[0].length - 1, profondeur = 0, dansChaine = false, echappe = false;
    for (; i < html.length; i++) {
      const c = html[i];
      if (echappe) { echappe = false; continue; }
      if (c === '\\') { echappe = true; continue; }
      if (c === '"') dansChaine = !dansChaine;
      if (dansChaine) continue;
      if (c === '[') profondeur++;
      if (c === ']' && --profondeur === 0) break;
    }
    try { const t = JSON.parse(html.slice(m.index + m[0].length - 1, i + 1)); if (Array.isArray(t)) tableaux.push(t); } catch { /* tableau illisible */ }
  }
  return tableaux;
}

// Prix de rachat exacts par variante. Une variante = un objet du JSON
// embarqué portant un prix de rachat (purchasePrice, sinon price/amount
// sur une page /vendre/ avec libellé d'état reconnu). Les variantes qui
// diffèrent par capacité/couleur/accessoire restent des lignes
// distinctes : on groupe par signature d'attributs hors état, et chaque
// groupe donne sa matrice correct/bon/très bon/comme neuf.
export function parserVariantesRachat(html) {
  const groupes = new Map();
  for (const tableau of tableauxVariants(html)) {
    for (const v of tableau) {
      if (!v || typeof v !== 'object') continue;
      const brut = v.purchasePrice ?? v.buybackPrice ?? v.payout ?? null;
      const prixCentimes = brut != null ? Number(brut)
        : (etatDepuisLibelle(v.label ?? v.grade ?? v.condition) && v.price != null ? Number(v.price) : null);
      if (!(prixCentimes > 0)) continue;
      const etat = etatDepuisLibelle(v.grade ?? v.condition ?? v.label ?? v.name);
      const attributs = {};
      for (const [k, val] of Object.entries(v)) {
        if (/price|amount|payout|label|grade|condition|id|sku|ean|url|image|stock|available|quantity|fullBattery|lowest|percent/i.test(k)) continue;
        if (['string', 'number', 'boolean'].includes(typeof val)) attributs[k] = val;
      }
      const variante = [/^a[1-4]$/i.test(v.label ?? '') ? '' : (v.label ?? v.name ?? ''), ...Object.entries(attributs).map(([k, val]) => `${k}=${val}`)]
        .filter(Boolean).join(' | ') || 'standard';
      const signature = JSON.stringify(attributs);
      if (!groupes.has(signature)) groupes.set(signature, { variante, attributs, matrice: {}, source: brut != null ? 'purchasePrice' : 'variants.price' });
      const g = groupes.get(signature);
      if (etat) g.matrice[etat] = Math.round(prixCentimes) / 100;
      else g.matrice[v.label ?? v.name ?? 'prix'] = Math.round(prixCentimes) / 100;
    }
  }
  return [...groupes.values()].filter((g) => Object.keys(g.matrice).length);
}

// Catégorie depuis l'URL /vendre/<catégorie>/... ; fiche produit si le
// dernier segment porte un _<id>, sinon page catégorie/filtre.
export function classerUrlRebuy(url) {
  let chemin;
  try { chemin = new URL(url).pathname; } catch { return null; }
  const segments = chemin.split('/').filter(Boolean);
  if (segments[0] !== 'vendre') return { type: 'hors-vendre', categorie: segments[0] ?? '' };
  const dernier = segments[segments.length - 1] ?? '';
  return {
    type: /_\d+$/.test(dernier) ? 'fiche' : 'categorie',
    categorie: segments[1] ?? '(racine)',
    profondeur: segments.length,
  };
}

export function parserSitemapXml(xml) {
  return [...String(xml).matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => decoderEntites(m[1]));
}

// Inventaire : compte exact des URLs /vendre/ uniques, par catégorie et
// par type, à partir des listes d'URLs de chaque sitemap fils.
export function inventorier(urlsParSitemap) {
  const uniques = new Set();
  const parCategorie = {}, parType = {}, parSitemap = {};
  for (const [sitemap, urls] of Object.entries(urlsParSitemap)) {
    let n = 0;
    for (const url of urls) {
      const c = classerUrlRebuy(url);
      if (!c || c.type === 'hors-vendre' || uniques.has(url)) continue;
      uniques.add(url); n++;
      parCategorie[c.categorie] = (parCategorie[c.categorie] ?? 0) + 1;
      parType[c.type] = (parType[c.type] ?? 0) + 1;
    }
    parSitemap[sitemap] = n;
  }
  return { total: uniques.size, urls: [...uniques].sort(), parCategorie, parType, parSitemap };
}

// Liens fiches produits découverts dans une page (catégorie/filtre) :
// le répertoire sitemap peut ne lister que des catégories, les fiches
// _<id> se découvrent alors en suivant les pages publiques.
export function parserLiensFiches(html) {
  const liens = new Set();
  for (const m of String(html).matchAll(/\/vendre\/[a-z0-9][a-z0-9/-]*?_\d+/gi)) liens.add(`https://www.rebuy.fr${m[0]}`);
  return [...liens];
}

export function anomalieLigne(ligne) {
  if (!ligne.vente || !ligne.bon) return null;
  if (ligne.bon >= ligne.vente) return { type: 'glitch', ratio: +(ligne.bon / ligne.vente).toFixed(3) };
  if (ligne.bon / ligne.vente > 0.55) return { type: 'rachat-eleve', ratio: +(ligne.bon / ligne.vente).toFixed(3) };
  return null;
}

export function lignesCsv(lignes) {
  const echapper = (v) => String(v ?? '').replace(/;/g, ',').replace(/\n/g, ' ');
  const entete = 'titre;categorie;variante;vente;correct;bon;tresBon;commeNeuf;url;luLe';
  return [entete, ...lignes.map((l) => [l.titre, l.categorie, l.variante, l.vente ?? '', l.correct ?? '', l.bon ?? '', l.tresBon ?? '', l.commeNeuf ?? '', l.url, l.luLe].map(echapper).join(';'))].join('\n');
}

// --- État persisté ---------------------------------------------------
const F_ETAT = 'data/rebuy-fullscan-etat.json';
const F_URLS = 'data/rebuy-urls.json';
const F_INVENTAIRE = 'data/rebuy-inventaire.json';
const F_RACHATS = 'data/rebuy-rachats.json';
const F_CSV = 'data/rebuy-rachats.csv';

function lireJson(f, defaut) { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return defaut; } }
function ecrireJson(f, v) { mkdirSync('data', { recursive: true }); writeFileSync(f, JSON.stringify(v, null, 1)); }

async function telecharger(url) {
  const rep = await fetch(url, {
    signal: AbortSignal.timeout(20000),
    headers: { 'user-agent': AGENT, 'accept-language': 'fr-FR,fr;q=0.9' },
  });
  if (!rep.ok) { const e = new Error(`HTTP ${rep.status} sur ${url}`); e.statut = rep.status; throw e; }
  return Buffer.from(await rep.arrayBuffer());
}
const texteSitemap = async (url) => {
  const brut = await telecharger(url);
  return (url.endsWith('.gz') ? gunzipSync(brut) : brut).toString('utf8');
};

// Inventaire complet : index -1, puis -2, -3... jusqu'à 404, TOUS les
// sitemaps fils. Cadence douce entre sitemaps.
export async function inventaireRebuy(journal = () => {}, pauseMs = () => 1500 + Math.random() * 1500) {
  const urlsParSitemap = {};
  for (let n = 1; n <= 10; n++) {
    let fils;
    try { fils = parserSitemapXml(await texteSitemap(INDEX_SITEMAP(n))); }
    catch (e) { if (e.statut === 404 && n > 1) break; throw e; }
    journal(`Rebuy inventaire : index -${n}, ${fils.length} sitemaps fils`);
    for (const sm of fils) {
      try { urlsParSitemap[sm] = parserSitemapXml(await texteSitemap(sm)); }
      catch (e) { journal(`Rebuy inventaire : sitemap illisible ${sm} (${e.message})`); urlsParSitemap[sm] = []; }
      await pause(pauseMs());
    }
    if (fils.length === 0) break;
  }
  const inv = inventorier(urlsParSitemap);
  const resume = {
    faitLe: new Date().toISOString(), totalUrlsVendre: inv.total,
    parType: inv.parType, parCategorie: inv.parCategorie, parSitemap: inv.parSitemap,
  };
  ecrireJson(F_INVENTAIRE, resume);
  ecrireJson(F_URLS, inv.urls);
  journal(`Rebuy inventaire : ${inv.total} URLs /vendre/ uniques (${inv.parType.fiche ?? 0} fiches, ${inv.parType.categorie ?? 0} pages catégorie/filtre), catégories : ${Object.entries(inv.parCategorie).map(([c, n]) => `${c}=${n}`).join(', ')}`);
  return { ...resume, urls: inv.urls };
}

// Une fiche -> lignes catalogue (une par variante). Retourne aussi les
// fiches découvertes dans la page pour les ajouter à la file.
export function lignesDepuisFiche(html, url, luLe = new Date().toISOString()) {
  const titre = parserTitreRebuy(html) ?? url.split('/').pop().replace(/_\d+$/, '').replace(/-/g, ' ');
  const canonique = html.match(/"canonicalUrl"\s*:\s*"([^"]+)"/)?.[1]?.replace(/\\\//g, '/');
  const categorie = (canonique ? classerUrlRebuy(canonique)?.categorie : null) ?? classerUrlRebuy(url)?.categorie ?? '';
  let vente = parserPrixVenteRebuy(html);
  if (vente == null) {
    const m = html.match(/"price"\s*:\s*(\d{3,7})\s*,\s*"purchasePrice"\s*:\s*\d+[^}]*"label"\s*:\s*"A1"/);
    if (m) vente = Number(m[1]) / 100;
  }
  const lignes = parserVariantesRachat(html).map((g) => ({
    titre, categorie, variante: g.variante, vente,
    correct: g.matrice.correct ?? null, bon: g.matrice.bon ?? null,
    tresBon: g.matrice.tresBon ?? null, commeNeuf: g.matrice.commeNeuf ?? null,
    autresPrix: Object.fromEntries(Object.entries(g.matrice).filter(([k]) => !ETATS.includes(k))),
    sourcePrix: g.source, url, luLe,
  }));
  return { lignes, decouvertes: parserLiensFiches(html) };
}

// Scan résumable : file = URLs inventaire + fiches découvertes, état
// persisté après chaque fiche (curseur = ensemble des URLs faites).
// maxFiches borne un passage ; bloque (403/429) -> backoff persisté.
export const budgetDepasse = (debut, dureeMaxMs, maintenant = Date.now()) =>
  Number.isFinite(dureeMaxMs) && maintenant - debut >= dureeMaxMs;

export async function scanRebuyComplet(journal = () => {}, { maxFiches = Infinity, dureeMaxMs = Infinity, pauseMs = () => 4000 + Math.random() * 3000, onAnomalie = null } = {}) {
  const debut = Date.now();
  const etat = lireJson(F_ETAT, { faites: {}, echecs: {}, bloqueJusqua: 0, backoffMs: 30 * 60 * 1000, anomaliesVues: {} });
  if (Date.now() < etat.bloqueJusqua) {
    journal(`Rebuy full scan en pause anti-blocage jusqu'à ${new Date(etat.bloqueJusqua).toLocaleTimeString('fr-FR')}`);
    const file = lireJson(F_URLS, []);
    return { bloque: true, faites: Object.keys(etat.faites ?? {}).length, total: file?.length ?? 0, lignes: (lireJson(F_RACHATS, []) ?? []).length };
  }
  let file = lireJson(F_URLS, null);
  if (!file?.length) file = (await inventaireRebuy(journal)).urls;
  const enFile = new Set(file);
  let catalogue = lireJson(F_RACHATS, []);
  if (!Array.isArray(catalogue)) catalogue = []; // ancien format objet : reparti proprement
  const parUrl = new Map();
  for (const l of catalogue) { if (!parUrl.has(l.url)) parUrl.set(l.url, []); parUrl.get(l.url).push(l); }

  let lues = 0;
  for (const url of file) {
    if (lues >= maxFiches || budgetDepasse(debut, dureeMaxMs)) break;
    if (etat.faites[url]) continue;
    try {
      const html = (await telecharger(url)).toString('utf8');
      const { lignes, decouvertes } = lignesDepuisFiche(html, url);
      parUrl.set(url, lignes);
      for (const d of decouvertes) if (!enFile.has(d)) { enFile.add(d); file.push(d); }
      etat.faites[url] = Date.now();
      delete etat.echecs[url];
      etat.backoffMs = 30 * 60 * 1000;
      lues++;
      for (const l of lignes) {
        const a = anomalieLigne(l);
        const cle = `${url}|${l.variante}|${a?.type}`;
        if (a && !etat.anomaliesVues[cle]) { etat.anomaliesVues[cle] = Date.now(); onAnomalie?.({ ...l, ...a }); }
      }
    } catch (e) {
      if (e.statut === 403 || e.statut === 429) {
        etat.bloqueJusqua = Date.now() + etat.backoffMs;
        journal(`Rebuy ${e.statut} : full scan en pause ${Math.round(etat.backoffMs / 60000)} min pour protéger l'IP, reprise automatique`);
        etat.backoffMs = Math.min(etat.backoffMs * 2, 6 * 3600 * 1000);
        break;
      }
      etat.echecs[url] = (etat.echecs[url] ?? 0) + 1;
      if (etat.echecs[url] >= 3) etat.faites[url] = Date.now(); // abandon après 3 échecs, pas de boucle
      journal(`Rebuy full scan échec ${url} : ${e.message}`);
    }
    // Persistance après chaque fiche : un arrêt du PC ne perd rien.
    catalogue = [...parUrl.values()].flat();
    ecrireJson(F_ETAT, etat); ecrireJson(F_URLS, file);
    ecrireJson(F_RACHATS, catalogue); writeFileSync(F_CSV, lignesCsv(catalogue));
    const faites = Object.keys(etat.faites).length;
    if (lues % 25 === 0) journal(`Rebuy full scan : ${faites}/${file.length} URLs (${Math.round(faites / file.length * 100)} %), ${catalogue.length} lignes de rachat au fichier`);
    await pause(pauseMs());
  }
  const faites = Object.keys(etat.faites).length;
  journal(`Rebuy full scan : ${faites}/${file.length} URLs (${file.length ? Math.round(faites / file.length * 100) : 0} %), ${catalogue.length} lignes de rachat (data/rebuy-rachats.json + .csv)`);
  return { faites, total: file.length, lignes: catalogue.length, termine: faites >= file.length };
}

// Passage autonome borné (GitHub Actions) : inventaire si absent ou
// vieux de > 7 jours, puis scan jusqu'à maxFiches ou dureeMaxMs,
// état/catalogue persistés pour le run suivant. Un 403/429 pendant
// l'inventaire pose le même backoff persisté que pendant le scan :
// le run suivant reprend après la pause, sans forcer.
export async function passageAutonomeRebuy(journal = () => {}, { maxFiches = 700, dureeMaxMs = 95 * 60 * 1000 } = {}) {
  const debut = Date.now();
  const etat = lireJson(F_ETAT, null);
  if (etat && Date.now() < etat.bloqueJusqua) {
    journal(`Rebuy full scan en pause anti-blocage jusqu'à ${new Date(etat.bloqueJusqua).toISOString()}`);
    const file = lireJson(F_URLS, []);
    return { bloque: true, faites: Object.keys(etat.faites ?? {}).length, total: file?.length ?? 0, lignes: (lireJson(F_RACHATS, []) ?? []).length };
  }
  const inv = lireJson(F_INVENTAIRE, null);
  if (!inv || Date.now() - Date.parse(inv.faitLe) > 7 * 86400000) {
    try { await inventaireRebuy(journal); }
    catch (e) {
      if (e.statut !== 403 && e.statut !== 429) throw e;
      const nouvelEtat = etat ?? { faites: {}, echecs: {}, bloqueJusqua: 0, backoffMs: 30 * 60 * 1000, anomaliesVues: {} };
      nouvelEtat.bloqueJusqua = Date.now() + (nouvelEtat.backoffMs ?? 30 * 60 * 1000);
      journal(`Rebuy ${e.statut} dès l'inventaire : pause ${Math.round((nouvelEtat.backoffMs ?? 1800000) / 60000)} min, reprise au prochain run`);
      nouvelEtat.backoffMs = Math.min((nouvelEtat.backoffMs ?? 1800000) * 2, 6 * 3600 * 1000);
      ecrireJson(F_ETAT, nouvelEtat);
      return { bloque: true, faites: Object.keys(nouvelEtat.faites ?? {}).length, total: 0, lignes: 0 };
    }
  }
  const reste = dureeMaxMs - (Date.now() - debut);
  if (reste <= 0) return { faites: 0, total: lireJson(F_URLS, []).length, lignes: 0, termine: false };
  const r = await scanRebuyComplet(journal, { maxFiches, dureeMaxMs: reste });
  if (r.termine) {
    const etatFinal = lireJson(F_ETAT, { faites: {} });
    let rearmees = 0;
    for (const [url, t] of Object.entries(etatFinal.faites)) if (Date.now() - t > 7 * 86400000) { delete etatFinal.faites[url]; rearmees++; }
    if (rearmees) { ecrireJson(F_ETAT, etatFinal); journal(`Rebuy full scan complet, ${rearmees} fiches à rafraîchir (> 7 j) au prochain run`); }
  }
  return r;
}

// Boucle de fond pour le mode --watch : inventaire hebdomadaire, scan
// jusqu'au bout, puis rafraîchissement des prix vieux de > 7 jours.
// Ne bloque jamais les passages d'alertes, ne demande rien à Steven.
let boucleLancee = false;
export function demarrerFullScanRebuy(journal = () => {}, onAnomalie = null) {
  if (boucleLancee) return;
  boucleLancee = true;
  (async () => {
    for (;;) {
      try {
        const inv = lireJson(F_INVENTAIRE, null);
        if (!inv || Date.now() - Date.parse(inv.faitLe) > 7 * 86400000) await inventaireRebuy(journal);
        const r = await scanRebuyComplet(journal, { onAnomalie });
        if (r.termine) {
          // Catalogue complet : on réarme les fiches vieilles de > 7 j.
          const etat = lireJson(F_ETAT, { faites: {} });
          let rearmees = 0;
          for (const [url, t] of Object.entries(etat.faites)) if (Date.now() - t > 7 * 86400000) { delete etat.faites[url]; rearmees++; }
          ecrireJson(F_ETAT, etat);
          journal(rearmees ? `Rebuy full scan complet, ${rearmees} fiches à rafraîchir (> 7 j)` : 'Rebuy full scan complet et à jour, prochain contrôle dans 1 h');
          if (!rearmees) await pause(3600 * 1000);
        } else if (r.bloque) await pause(5 * 60 * 1000);
      } catch (e) {
        journal(`Rebuy full scan : ${e.message}, nouvel essai dans 15 min`);
        await pause(15 * 60 * 1000);
      }
    }
  })();
}

// CLI : --inventaire | --scan [max] | --actions [maxFiches] [minutes]
if (process.argv[1]?.endsWith('rebuy-fullscan.js')) {
  const journal = (m) => console.log(`  ${m}`);
  const max = Number(process.argv[3]) || Infinity;
  const travail = process.argv[2] === '--inventaire' ? inventaireRebuy(journal)
    : process.argv[2] === '--actions'
      ? passageAutonomeRebuy(journal, { maxFiches: Number(process.argv[3]) || 700, dureeMaxMs: (Number(process.argv[4]) || 95) * 60 * 1000 })
      : scanRebuyComplet(journal, { maxFiches: max });
  travail
    .then((r) => journal(`Résultat : ${JSON.stringify(r && { bloque: r.bloque ?? false, faites: r.faites, total: r.total ?? r.totalUrlsVendre, lignes: r.lignes, termine: r.termine ?? false })}`))
    .catch((e) => { console.error(e.message); process.exitCode = 1; });
}
