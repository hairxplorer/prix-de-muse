// Vinted + Leboncoin (demande de Steven, 2026-12-31) : annonces
// d'occasion sous le prix de rachat Rebuy. Recherche par familles
// rachetables, prix plafonné, tri prix croissant, cadence douce.
// Les offres entrent dans le même croisement arbitrage que les autres.

export function parserLeboncoin(json) {
  return (json.ads ?? []).map((a) => ({
    titre: a.subject,
    description: a.body ?? '',
    prix: Array.isArray(a.price) ? a.price[0] : a.price,
    url: a.url,
    image: a.images?.urls?.[0] ?? null,
    source: 'Leboncoin',
    vendeur: a.owner?.name ?? null,
    lieu: a.location?.city ?? null,
  })).filter((o) => o.titre && o.prix >= 30);
}

export function parserVinted(json, prixMin = 30) {
  return (json.items ?? []).map((i) => ({
    titre: i.title,
    description: i.description ?? '',
    prix: Number(i.price?.amount ?? i.price),
    url: i.url,
    image: i.photo?.url ?? null,
    source: 'Vinted',
    vendeur: i.user?.login ?? null,
  })).filter((o) => o.titre && o.prix >= 30);
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const ENTETES = { 'user-agent': UA, 'accept-language': 'fr-FR,fr;q=0.9', 'sec-ch-ua': '"Google Chrome";v="131", "Chromium";v="131"', 'sec-ch-ua-platform': '"Windows"', 'sec-fetch-dest': 'empty', 'sec-fetch-mode': 'cors', 'sec-fetch-site': 'same-site' };

export async function chercherLeboncoin(terme, prixMax) {
  const r = await fetch('https://api.leboncoin.fr/finder/search', {
    method: 'POST',
    headers: { ...ENTETES, 'content-type': 'application/json', 'api_key': 'ba0c2dad52b3ec1640d922a60d72543c', origin: 'https://www.leboncoin.fr', referer: 'https://www.leboncoin.fr/' },
    body: JSON.stringify({
      limit: 35, offset: 0, sort_by: 'price', sort_order: 'asc',
      filters: { keywords: { text: terme }, ranges: { price: { max: prixMax } } },
    }),
  });
  if (!r.ok) throw new Error(`Leboncoin ${r.status}`);
  return parserLeboncoin(await r.json());
}

let cookieVinted = '';
export async function chercherVinted(terme, prixMax) {
  if (!cookieVinted) {
    const accueil = await fetch('https://www.vinted.fr', { headers: { ...ENTETES, accept: 'text/html' } });
    cookieVinted = (accueil.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
  }
  const url = `https://www.vinted.fr/api/v2/catalog/items?search_text=${encodeURIComponent(terme)}&price_to=${prixMax}&order=price_low_to_high&per_page=40`;
  const r = await fetch(url, { headers: { ...ENTETES, cookie: cookieVinted, accept: 'application/json', referer: 'https://www.vinted.fr/' } });
  if (r.status === 401 || r.status === 403) { cookieVinted = ''; throw new Error(`Vinted ${r.status}`); }
  if (!r.ok) throw new Error(`Vinted ${r.status}`);
  return parserVinted(await r.json(), 1);
}

// Prix de revente constaté : médiane des annonces actives comparables,
// jamais une estimation inventée. On garde les liens comme preuve.
export function prixConstate(annonces) {
  const prix = annonces.map((a) => a.prix).filter((p) => p > 0).sort((a, b) => a - b);
  if (prix.length < 5) return null;
  const mediane = prix[Math.floor(prix.length / 2)];
  const liens = annonces.filter((a) => a.prix > 0 && a.url).sort((a, b) => Math.abs(a.prix - mediane) - Math.abs(b.prix - mediane)).slice(0, 3).map((a) => a.url);
  return { mediane, annonces: prix.length, plusBas: prix[0], liens };
}
