// Surveillance « au-dessus » par sitemap : les boutiques publient dans
// leur sitemap.xml la date de dernière modification (lastmod) de chaque
// page produit. En relisant le sitemap et en ne visitant que les URLs
// modifiées depuis le dernier passage, on voit les pages fraîchement
// actualisées sans rescanner tout le catalogue.
// Amazon ne publie aucun sitemap produit (vérifié dans son robots.txt) :
// pour Amazon, l'équivalent est Movers & Shakers + notre historique.

export function parserSitemap(xml) {
  const entrees = [];
  const texte = String(xml ?? '');
  const blocs = texte.match(/<(?:url|sitemap)>[\s\S]*?<\/(?:url|sitemap)>/g) ?? [];
  for (const bloc of blocs) {
    const loc = bloc.match(/<loc>\s*([^<\s]+)\s*<\/loc>/)?.[1];
    if (!loc) continue;
    const lastmod = bloc.match(/<lastmod>\s*([^<\s]+)\s*<\/lastmod>/)?.[1];
    const t = lastmod ? Date.parse(lastmod) : NaN;
    entrees.push({ loc: loc.replace(/&amp;/g, '&'), lastmod: Number.isFinite(t) ? t : null });
  }
  return entrees;
}

export function estIndexSitemap(xml) {
  return /<sitemapindex[\s>]/.test(String(xml ?? ''));
}

// URLs modifiées récemment et pas encore visitées à cette version.
export function urlsFraiches(entrees, { maintenant = Date.now(), fenetreMs = 6 * 3_600_000, vues = {} } = {}) {
  return entrees
    .filter((e) => e.lastmod && maintenant - e.lastmod < fenetreMs && vues[e.loc] !== e.lastmod)
    .sort((a, b) => b.lastmod - a.lastmod);
}
