// Rebuy full scan — extension Chrome autonome (demande Steven 2027-01-01).
// Inventaire sitemap complet -> toutes les URLs /vendre/ -> fiches en
// cadence douce (4-7 s, parallélisme 1, backoff sur 403/429), prix de
// rachat exacts (variants.purchasePrice), état persisté, export
// CSV/JSON dans Téléchargements toutes les 100 fiches et à la fin.
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const cadence = () => 4000 + Math.random() * 3000;

async function texteGzip(url) {
  const rep = await fetch(url);
  if (!rep.ok) { const e = new Error(`HTTP ${rep.status}`); e.statut = rep.status; throw e; }
  if (!url.endsWith('.gz')) return rep.text();
  const flux = rep.body.pipeThrough(new DecompressionStream('gzip'));
  return new Response(flux).text();
}
const locs = (xml) => [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1].replace(/&amp;/g, '&'));

const LIBELLES = [[/^a1$|comme neuf/i, 'commeNeuf'], [/^a2$|très bon/i, 'tresBon'], [/^a3$|^bon/i, 'bon'], [/^a4$|correct/i, 'correct']];
const etatDe = (s) => (LIBELLES.find(([re]) => re.test(String(s ?? '').trim())) ?? [])[1] ?? null;

function lignesFiche(html, url) {
  const titre = (html.match(/property="og:title"\s+content="([^"]+)"/i)?.[1] ?? url.split('/').pop().replace(/_\d+$/, '').replace(/-/g, ' '))
    .replace(/\s*[|–-]\s*rebuy.*$/i, '').replace(/^revendre\s+/i, '').trim();
  const categorie = new URL(url).pathname.split('/').filter(Boolean)[1] ?? '';
  let vente = null;
  const ld = html.match(/application\/ld\+json[^>]*>([\s\S]*?)<\/script>/i);
  if (ld) { try { const o = JSON.parse(ld[1]); const p = Number([o.offers].flat()[0]?.price); if (p > 0) vente = p; } catch {} }
  const groupes = new Map();
  for (const m of html.matchAll(/"variants"\s*:\s*\[/g)) {
    let i = m.index + m[0].length - 1, prof = 0, chaine = false, ech = false;
    for (; i < html.length; i++) {
      const c = html[i];
      if (ech) { ech = false; continue; }
      if (c === '\\') { ech = true; continue; }
      if (c === '"') chaine = !chaine;
      if (chaine) continue;
      if (c === '[') prof++;
      if (c === ']' && --prof === 0) break;
    }
    let tableau; try { tableau = JSON.parse(html.slice(m.index + m[0].length - 1, i + 1)); } catch { continue; }
    for (const v of tableau ?? []) {
      const brut = v?.purchasePrice ?? v?.buybackPrice ?? null;
      if (!(Number(brut) > 0)) continue;
      const etat = etatDe(v.grade ?? v.condition ?? v.label);
      if (!etat) continue;
      const attributs = Object.fromEntries(Object.entries(v).filter(([k, val]) =>
        !/price|amount|payout|label|grade|condition|id|sku|ean|url|image|stock|available/i.test(k)
        && ['string', 'number', 'boolean'].includes(typeof val)));
      const signature = JSON.stringify(attributs);
      if (!groupes.has(signature)) groupes.set(signature, {
        titre, categorie, vente, url, luLe: new Date().toISOString(),
        variante: [v.label ?? '', ...Object.entries(attributs).map(([k, val]) => `${k}=${val}`)].filter(Boolean).join(' | ') || 'standard',
        correct: null, bon: null, tresBon: null, commeNeuf: null,
      });
      groupes.get(signature)[etat] = Math.round(Number(brut)) / 100;
    }
  }
  const decouvertes = [...new Set([...html.matchAll(/\/vendre\/[a-z0-9][a-z0-9/-]*?_\d+/gi)].map((m) => `https://www.rebuy.fr${m[0]}`))];
  return { lignes: [...groupes.values()], decouvertes };
}

async function exporter(etat) {
  const entete = 'titre;categorie;variante;vente;correct;bon;tresBon;commeNeuf;url;luLe';
  const csv = [entete, ...etat.lignes.map((l) => [l.titre, l.categorie, l.variante, l.vente ?? '', l.correct ?? '', l.bon ?? '', l.tresBon ?? '', l.commeNeuf ?? '', l.url, l.luLe]
    .map((v) => String(v ?? '').replace(/;/g, ',')).join(';'))].join('\n');
  for (const [nom, contenu, type] of [
    ['rebuy-rachats.csv', csv, 'text/csv'],
    ['rebuy-rachats.json', JSON.stringify(etat.lignes, null, 1), 'application/json'],
    ['rebuy-inventaire.json', JSON.stringify({ total: etat.urls.length, faites: Object.keys(etat.faites).length, lignes: etat.lignes.length }, null, 1), 'application/json'],
  ]) {
    await chrome.downloads.download({ url: `data:${type};charset=utf-8,${encodeURIComponent(contenu)}`, filename: `rebuy-fullscan/${nom}`, conflictAction: 'overwrite' });
  }
}

let enCours = false;
async function passage() {
  if (enCours) return;
  enCours = true;
  try {
    let { etat } = await chrome.storage.local.get('etat');
    etat ??= { urls: [], faites: {}, lignes: [], bloqueJusqua: 0, backoffMs: 1800000 };
    if (Date.now() < etat.bloqueJusqua) return;
    if (!etat.urls.length) {
      const fils = locs(await texteGzip('https://www.rebuy.fr/fr_categorized_sitemap_index-1.xml.gz'));
      const uniques = new Set();
      for (const sm of fils) {
        for (const u of locs(await texteGzip(sm))) if (u.includes('/vendre/')) uniques.add(u);
        await pause(1500 + Math.random() * 1500);
      }
      etat.urls = [...uniques].sort();
      await chrome.storage.local.set({ etat });
      await exporter(etat);
    }
    const debut = Date.now();
    const enFile = new Set(etat.urls);
    for (const url of etat.urls) {
      if (Date.now() - debut > 50000) break; // l'alarme relance dans 1 min
      if (etat.faites[url]) continue;
      try {
        const rep = await fetch(url);
        if (!rep.ok) { const e = new Error(`HTTP ${rep.status}`); e.statut = rep.status; throw e; }
        const { lignes, decouvertes } = lignesFiche(await rep.text(), url);
        etat.lignes = etat.lignes.filter((l) => l.url !== url).concat(lignes);
        for (const d of decouvertes) if (!enFile.has(d)) { enFile.add(d); etat.urls.push(d); }
        etat.faites[url] = Date.now();
        etat.backoffMs = 1800000;
      } catch (e) {
        if (e.statut === 403 || e.statut === 429) {
          etat.bloqueJusqua = Date.now() + etat.backoffMs;
          etat.backoffMs = Math.min(etat.backoffMs * 2, 21600000);
          await chrome.storage.local.set({ etat });
          return;
        }
        etat.faites[url] = Date.now();
      }
      await chrome.storage.local.set({ etat });
      if (Object.keys(etat.faites).length % 100 === 0) await exporter(etat);
      await pause(cadence());
    }
    if (Object.keys(etat.faites).length >= etat.urls.length) await exporter(etat);
  } finally { enCours = false; }
}

chrome.alarms.create('rebuy-fullscan', { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener(passage);
chrome.runtime.onInstalled.addListener(passage);
chrome.runtime.onStartup.addListener(passage);
chrome.action.onClicked.addListener(async () => {
  const { etat } = await chrome.storage.local.get('etat');
  if (etat) await exporter(etat);
  passage();
});
