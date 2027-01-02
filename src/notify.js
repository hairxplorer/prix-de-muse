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


// Analyse maison ajoutée à chaque alerte (demande Steven 2026-12-31 :
// pas de simple relais Dealabs). Verdict + revente potentielle estimée
// à 60 % du prix de référence, étiquetée estimation.
export function analyser(resultat) {
  const { offre, remise, gain, preuve } = resultat;
  const revente = offre.avant * 0.6;
  const marge = revente - offre.prix;
  const points = [];
  if (offre.chuteRecente) points.push(`chute récente prouvée : ${euros(offre.dernierPrix)} au dernier relevé`);
  if (offre.historique) points.push(`historique maison : médiane ${euros(offre.historique.mediane)} sur ${offre.historique.releves} relevés`);
  if (offre.varianteIsolee) points.push('variante isolée, ses sœurs sont plus chères : possible erreur');
  if (offre.vendeurTiers) points.push('vendeur tiers : risque annulation/contrefaçon, prudence');
  if (preuve <= 1) points.push('preuve faible : prix barré non confirmé par historique');
  if (offre.verification) points.push(offre.verification);
  const verdict = preuve >= 3 && marge > 20 ? '🟢 À prendre vite'
    : preuve >= 2 && marge > 0 ? '🟡 Intéressant si tu en as l\'usage ou la revente'
    : '🔴 À vérifier, pas une affaire prouvée';
  return `${verdict}\nRevente potentielle estimée ~${euros(revente)} (60 % du prix de référence, estimation) soit ~${euros(marge)} de marge brute avant frais.${points.length ? '\n' + points.map(p => '• ' + p).join('\n') : ''}`;
}

export async function envoyerDiscord(webhook, resultat) {
  const { offre, remise, gain, niveau, preuve } = resultat;
  const corps = {
    username: 'Prix de Muse',
    embeds: [{
      title: offre.titre.slice(0, 250),
      url: offre.url,
      color: COULEURS[niveau],
      description: analyser(resultat),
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

// Alerte arbitrage Rebuy : bénéfice net garanti par le rachat.
export async function envoyerArbitrage(webhook, offre, arbitrage, lienRebuy) {
  const corps = {
    username: 'Prix de Muse',
    content: `💯 **+${arbitrage.benefice.toFixed(2).replace('.', ',')} € net** · achat ${euros(offre.prix)} · rebuy rachète ${euros(arbitrage.rachat)} (bon état) · ${offre.titre} (${offre.source})`,
    embeds: [{
      title: offre.titre.slice(0, 250), url: offre.url, color: 0x00c853,
      ...(offre.image ? { thumbnail: { url: offre.image } } : {}),
      description: `💶 Reprise immédiate : **${euros(arbitrage.rachat)}** chez **rebuy** en bon état, soit **+${arbitrage.benefice.toFixed(2).replace('.', ',')} €** net de port estimé, sans chercher d'acheteur.\nMatrice : correct ${euros(arbitrage.matrice.correct)} · bon ${euros(arbitrage.matrice.bon)} · très bon ${euros(arbitrage.matrice.tresBon)} · comme neuf ${euros(arbitrage.matrice.commeNeuf)}.\n[Ouvrir l'offre](${offre.url}) · [Fiche rachat rebuy](${lienRebuy})\nComparer le rachat : [Back Market reprise](https://www.backmarket.fr/fr-fr/trade-in) · [Recommerce](https://www.recommerce.com) · [Fnac reprise, carte cadeau](https://www.fnac.com/reprise) — sur téléphones/consoles ils paient parfois plus que rebuy.`,
      footer: { text: `${offre.source} · prix de rachat à revérifier avant d'acheter, il change souvent` },
    }],
  };
  const reponse = await fetch(webhook, { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify(corps) });
  if (!reponse.ok) throw new Error(`Discord ${reponse.status}`);
}

// Alerte « vraie affaire » profil FZ : gain bon ET correct, ratio,
// verdict et risque de déclassement. Pas de relais brut.
export async function envoyerVraieAffaire(webhook, offre, evaluation) {
  const { ligne, total, gainBon, gainCorrect, ratio, verdict, varianteAConfirmer } = evaluation;
  const corps = {
    username: 'Prix de Muse',
    content: `💯 **+${gainBon.toFixed(2).replace('.', ',')} € net (bon état)** · ${gainCorrect >= 0 ? '+' : ''}${gainCorrect.toFixed(2).replace('.', ',')} € si correct · ratio ${String(ratio).replace('.', ',')} · ${offre.titre} (${offre.source})`,
    embeds: [{
      title: offre.titre.slice(0, 250), url: offre.url, color: gainCorrect >= 0 ? 0x00c853 : 0xff8800,
      ...(offre.image ? { image: { url: offre.image }, thumbnail: { url: offre.image } } : {}),
      description: `${verdict}\nAchat ${euros(offre.prix)} + frais estimés = **${euros(total)} livré**. Rebuy rachète **${euros(ligne.bon)} en bon état**, ${euros(ligne.correct)} en correct, ${euros(ligne.tresBon)} en très bon (envoi Rebuy gratuit).${varianteAConfirmer ? '\n⚠️ Variante/couleur à confirmer : calcul fait sur le rachat le plus bas possible.' : ''}\nRisque : déclassement à l'inspection si état/accessoires (batterie, chargeur) non conformes ; retour gratuit si contre-offre refusée.\n[Ouvrir l'annonce](${offre.url}) · [Fiche rachat Rebuy](${ligne.url})`,
      fields: [
        { name: 'Gain bon état', value: `+${euros(gainBon)}`, inline: true },
        { name: 'Gain si correct', value: `${gainCorrect >= 0 ? '+' : ''}${euros(gainCorrect)}`, inline: true },
        { name: 'Ratio rachat/total', value: String(ratio).replace('.', ','), inline: true },
        { name: 'Modèle Rebuy', value: `${ligne.titre} (${ligne.variante})`, inline: false },
      ],
      footer: { text: `${offre.source}${offre.lieu ? ' · ' + offre.lieu : ''} · annonce à revérifier en direct avant paiement, paiement sécurisé uniquement` },
    }],
  };
  const reponse = await fetch(webhook, { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify(corps) });
  if (!reponse.ok) throw new Error(`Discord ${reponse.status}`);
}

// Alerte Sports Direct x Vinted : marge nette apres frais/port,
// revente constatee (mediane + liens preuve), pas d'estimation.
export async function envoyerSportsDirect(webhook, offre, evaluation) {
  const corps = {
    username: 'Prix de Muse',
    content: `👟 **+${evaluation.margeNette.toFixed(2).replace('.', ',')} € net estimé** · ${offre.titre} (Sports Direct)`,
    embeds: [{
      title: offre.titre.slice(0, 250), url: offre.url,
      color: evaluation.margeNette >= 20 ? 0x00c853 : 0xff8800,
      ...(offre.image ? { image: { url: offre.image }, thumbnail: { url: offre.image } } : {}),
      description: `${evaluation.verdict}\nAchat Sports Direct **${euros(offre.prix)}**${offre.avant ? ` (barré ${euros(offre.avant)})` : ''}. Revente Vinted constatée : médiane **${euros(evaluation.revente)}** sur ${evaluation.annonces} annonces comparables (plus bas ${euros(evaluation.plusBas)}).\nMarge nette = revente − frais Vinted ~${euros(evaluation.frais)} − port estimé ${euros(evaluation.portEstime)} − achat = **+${euros(evaluation.margeNette)}**.\n[Ouvrir Sports Direct](${offre.url})${evaluation.liens.length ? ' · Preuves Vinted : ' + evaluation.liens.map((u, i) => `[annonce ${i + 1}](${u})`).join(' · ') : ''}`,
      fields: [
        { name: 'Marge nette', value: `+${euros(evaluation.margeNette)}`, inline: true },
        { name: 'Revente constatée', value: euros(evaluation.revente), inline: true },
        { name: 'Annonces Vinted', value: String(evaluation.annonces), inline: true },
      ],
      footer: { text: 'Sports Direct x Vinted · prix et tailles à revérifier avant achat, revente non garantie' },
    }],
  };
  const reponse = await fetch(webhook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corps) });
  if (!reponse.ok) throw new Error(`Discord ${reponse.status}`);
}
