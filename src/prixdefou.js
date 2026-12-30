// Capture personnelle des alertes Prix De Fou VIP (demande de Steven,
// 2026-12-30) : le script lit les salons du serveur avec le compte de
// Steven (jeton dans .env, jamais dans le code), extrait produit + prix,
// et croise avec le rachat Rebuy. Analyse privée, aucune redistribution.
// Cadence douce : un salon toutes les ~20 s, pause longue si 429.

const API = 'https://discord.com/api/v10';
export const GUILD_PRIXDEFOU = '1583064360807436332';

// Extrait une offre d'un message Discord (embed + texte).
export function parserMessagePrixDeFou(msg) {
  const emb = msg.embeds?.[0] ?? {};
  const texte = [msg.content, emb.title, emb.description,
    ...(emb.fields ?? []).map((f) => `${f.name} ${f.value}`)].filter(Boolean).join(' ');
  const prix = texte.match(/(\d{1,4}(?:[ .]\d{3})*(?:[.,]\d{2})?)\s*€/);
  const titre = (emb.title || texte.replace(/<@&\d+>/g, '').trim()).slice(0, 200);
  if (!prix || titre.length < 8) return null;
  return {
    id: msg.id,
    titre,
    prix: Number(prix[1].replace(/[ .]/g, '').replace(',', '.')),
    url: emb.url ?? null,
    image: emb.image?.url ?? emb.thumbnail?.url ?? null,
    source: 'Prix De Fou VIP',
    date: msg.timestamp,
  };
}

async function apiDiscord(chemin, jeton) {
  const r = await fetch(`${API}${chemin}`, { headers: { Authorization: jeton } });
  if (r.status === 429) { const j = await r.json().catch(() => ({})); throw Object.assign(new Error('429'), { retryAfter: j.retry_after ?? 60 }); }
  if (!r.ok) throw new Error(`Discord ${r.status}`);
  return r.json();
}

// Liste les salons texte du serveur (découverte automatique).
export async function salonsPrixDeFou(jeton, guild = GUILD_PRIXDEFOU) {
  const canaux = await apiDiscord(`/guilds/${guild}/channels`, jeton);
  return canaux.filter((c) => c.type === 0).map((c) => ({ id: c.id, nom: c.name }));
}

// Tous les serveurs de Steven : Prix De Fou VIP en entier, plus les
// salons cartes/collectibles/Pokémon des autres (ErreurDePrix.fr,
// Chute Libre, LE KLAN, Prix De Fou...). Demande du 2026-12-31.
export async function salonsTousServeurs(jeton) {
  const guilds = await apiDiscord('/users/@me/guilds', jeton);
  const salons = [];
  for (const g of guilds) {
    let canaux;
    try { canaux = await apiDiscord(`/guilds/${g.id}/channels`, jeton); } catch { continue; }
    for (const c of canaux.filter((x) => x.type === 0)) {
      const tout = g.id === GUILD_PRIXDEFOU;
      const cartes = /pokemon|collectible|carte|tcg|one.?piece|lorcana|magic|yu.?gi|lego|figurine/i.test(c.name);
      if (tout || cartes) salons.push({ id: c.id, nom: `${g.name}/${c.name}`, cartes });
    }
  }
  return salons;
}

// Nouvelles alertes depuis les derniers ids vus, salon par salon.
export async function capturerPrixDeFou(jeton, vus = {}, journal = () => {}) {
  const offres = [];
  for (const salon of await salonsTousServeurs(jeton)) {
    const apres = vus[salon.id] ? `&after=${vus[salon.id]}` : '';
    let messages;
    try { messages = await apiDiscord(`/channels/${salon.id}/messages?limit=20${apres}`, jeton); }
    catch (e) { journal(`PrixDeFou ${salon.nom} : ${e.message}`); if (e.retryAfter) break; continue; }
    for (const msg of messages.reverse()) {
      vus[salon.id] = msg.id;
      const offre = parserMessagePrixDeFou(msg);
      if (offre && offre.prix >= 30) offres.push({ ...offre, salon: salon.nom });
    }
    await new Promise((r) => setTimeout(r, 20000));
  }
  return { offres, vus };
}
