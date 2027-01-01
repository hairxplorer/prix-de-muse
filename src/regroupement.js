export function regrouperAlertes(resultats, { maxParMagasinHeure = 5, dejaEnvoyees = {} } = {}) {
  const parMagasin = new Map();
  for (const r of resultats) { const magasin = r.offre.source ?? '?'; (parMagasin.get(magasin) ?? parMagasin.set(magasin, []).get(magasin)).push(r); }
  const immediates = [], groupees = [];
  for (const [magasin, liste] of parMagasin) {
    const quota = Math.max(0, maxParMagasinHeure - (dejaEnvoyees[magasin] ?? 0));
    const triees = [...liste].sort((a, b) => (b.remise ?? 0) - (a.remise ?? 0));
    immediates.push(...triees.slice(0, quota));
    if (triees.length > quota) groupees.push({ magasin, alertes: triees.slice(quota) });
  }
  return { immediates, groupees };
}
