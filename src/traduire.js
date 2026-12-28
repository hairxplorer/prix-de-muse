// Traduction des titres étrangers en français (MyMemory, gratuit, sans clé).
// Cache local pour ne jamais retraduire deux fois. Échec = titre d'origine.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const CACHE = new URL('../data/traductions.json', import.meta.url);
let cache = null;
function charger() {
  if (cache) return cache;
  try { cache = JSON.parse(readFileSync(CACHE, 'utf8')); } catch { cache = {}; }
  return cache;
}
export async function traduireTitre(titre, langue) {
  if (!langue || langue === 'fr' || !titre) return titre;
  const cle = `${langue}:${titre}`;
  const c = charger();
  if (c[cle]) return c[cle];
  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${langue}&tl=fr&dt=t&q=${encodeURIComponent(titre.slice(0, 450))}`;
    const reponse = await fetch(url, { signal: AbortSignal.timeout(8000) });
    const json = await reponse.json();
    const traduit = Array.isArray(json?.[0]) ? json[0].map((morceau) => morceau?.[0] ?? '').join('') : null;
    if (traduit && !/QUERY LENGTH|INVALID|MYMEMORY WARNING/i.test(traduit)) {
      c[cle] = traduit;
      try { mkdirSync(new URL('../data/', import.meta.url), { recursive: true }); writeFileSync(CACHE, JSON.stringify(c)); } catch {}
      return traduit;
    }
  } catch {}
  return titre;
}
