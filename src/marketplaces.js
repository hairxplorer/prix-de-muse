// Vinted + Leboncoin (demande de Steven, 2026-12-31) : annonces
// d'occasion sous le prix de rachat Rebuy. Recherche par familles
// rachetables, prix plafonné, tri prix croissant, cadence douce.
// Les offres entrent dans le même croisement arbitrage que les autres.

export function parserLeboncoin(json) {
  return (json.ads ?? []).map((a) => ({
    titre: a.subject,
    prix: Array.isArray(a.price) ? a.price[0] : a.price,
    url: a.url,
    image: a.images?.urls?.[0] ?? null,
    source: 'Leboncoin',
    vendeur: a.owner?.name ?? null,
    lieu: a.location?.city ?? null,
  })).filter((o) => o.titre && o.prix >= 30);
}

export function parserVinted(json) {
  return (json.items ?? []).map((i) => ({
    titre: i.title,
    prix: Number(i.price?.amount ?? i.price),
    url: i.url,
    image: i.photo?.url ?? null,
    source: 'Vinted',
    vendeur: i.user?.login ?? null,
  })).filter((o) => o.titre && o.prix >= 30);
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

export async function chercherLeboncoin(terme, prixMax) {
  const r = await fetch('https://api.leboncoin.fr/finder/search', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'api_key': 'ba0c2dad52b3ec1640d922a60d72543c', 'user-agent': UA },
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
    const accueil = await fetch('https://www.vinted.fr', { headers: { 'user-agent': UA } });
    cookieVinted = (accueil.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
  }
  const url = `https://www.vinted.fr/api/v2/catalog/items?search_text=${encodeURIComponent(terme)}&price_to=${prixMax}&order=price_low_to_high&per_page=40`;
  const r = await fetch(url, { headers: { 'user-agent': UA, cookie: cookieVinted, accept: 'application/json' } });
  if (r.status === 401 || r.status === 403) { cookieVinted = ''; throw new Error(`Vinted ${r.status}`); }
  if (!r.ok) throw new Error(`Vinted ${r.status}`);
  return parserVinted(await r.json());
}

// Prix de revente constaté : médiane des annonces actives comparables,
// jamais une estimation inventée. On garde les liens comme preuve.
export function prixConstate(annonces) {
  const prix = annonces.map((a) => a.prix).filter((p) => p > 0).sort((a, b) => a - b);
  if (prix.length < 5) return null;
  const mediane = prix[Math.floor(prix.length / 2)];
  return { mediane, annonces: prix.length, plusBas: prix[0] };
}
