// Sorties : console (dry-run par défaut) et webhook Discord si configuré.
// Aucun envoi sans DISCORD_WEBHOOK_URL, et jamais en --dry-run.

const euros = (v) => `${v.toFixed(2).replace('.', ',')} €`;
const COULEURS = { urgent: 0xff0000, fort: 0xff8800, normal: 0x2ecc71 };
const ETIQUETTES = { urgent: 'URGENT', fort: 'FORT', normal: 'NORMAL' };

export function formaterConsole(resultat) {
  const { offre, remise, gain, niveau, preuve } = resultat;
  const details = [
    offre.chuteRecente && `CHUTE RÉCENTE : ${euros(offre.dernierPrix)} au dernier relevé`,
    offre.historique && `médiane maison ${euros(offre.historique.mediane)} sur ${offre.historique.releves} relevés`,
    offre.varianteIsolee && 'variante isolée vs ses sœurs',
    offre.vendeur && `vendeur : ${offre.vendeur}${offre.vendeurTiers ? ' (tiers, prudence)' : ''}`,
    offre.coupon && `coupon ${euros(offre.coupon)} en plus`,
    offre.note && `note ${offre.note}/5`,
  ].filter(Boolean).join(' ; ');
  return [
    `[${ETIQUETTES[niveau]}] -${remise.toFixed(0)} %  ${euros(offre.prix)} au lieu de ${euros(offre.avant)}  (gain ${euros(gain)}, preuve ${preuve}/3)`,
    `  ${offre.titre}`,
    ...(details ? [`  ${details}`] : []),
    `  ${offre.source} — ${offre.url}`,
  ].join('\n');
}

// Tri par pourcentage : -85 % et plus -> urgent, -70 à -84 -> fort,
// -50 à -69 -> normal. Un favori part aussi dans le salon favoris.
// Sans webhook de salon, repli sur le webhook unique.
export function choisirWebhooks(env, resultat) {
  const parSalon = env.discordWebhooks ?? {};
  const cle = resultat.remise >= 85 ? 'urgent' : resultat.remise >= 70 ? 'fort' : 'normal';
  const cibles = [];
  if (parSalon[cle]) cibles.push(parSalon[cle]);
  else if (env.discordWebhook) cibles.push(env.discordWebhook);
  if (resultat.favori && parSalon.favoris && !cibles.includes(parSalon.favoris)) {
    cibles.push(parSalon.favoris);
  }
  return cibles;
}

export async function envoyerDiscord(webhook, resultat) {
  const { offre, remise, gain, niveau, preuve } = resultat;
  const corps = {
    username: 'Prix de Muse',
    embeds: [{
      title: offre.titre.slice(0, 250),
      url: offre.url,
      color: COULEURS[niveau],
      fields: [
        { name: 'Prix', value: euros(offre.prix), inline: true },
        { name: 'Avant', value: euros(offre.avant), inline: true },
        { name: 'Remise', value: `-${remise.toFixed(0)} %`, inline: true },
        { name: 'Gain', value: euros(gain), inline: true },
        { name: 'Niveau', value: ETIQUETTES[niveau], inline: true },
        { name: 'Preuve', value: `${preuve}/3`, inline: true },
        { name: 'Source', value: offre.source, inline: false },
      ],
      ...(offre.image && { image: { url: offre.image }, thumbnail: { url: offre.image } }),
      footer: { text: 'Vérifie prix, stock et port sur la fiche avant d\'acheter.' },
    }],
  };
  const reponse = await fetch(webhook, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(corps),
  });
  if (!reponse.ok) throw new Error(`Discord a refusé l'envoi (HTTP ${reponse.status})`);
}
