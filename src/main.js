#!/usr/bin/env node
// Prix de Muse — détection d'erreurs de prix anti-bruit.
//   node src/main.js --once --dry-run   un passage, console seulement
//   node src/main.js --watch            boucle, cadences par source
//   node src/main.js --sources          état des sources, ce qui manque
import { chargerConfig } from './config.js';
import { evaluer, trierParScore } from './engine.js';
import { Memoire } from './store.js';
import { Historique, marquerVariantesIsolees } from './history.js';
import { lireSources, etatSources, SOURCES } from './sources.js';
import { formaterConsole, envoyerDiscord, choisirWebhooks, envoyerArbitrage, envoyerVraieAffaire, envoyerSportsDirect } from './notify.js';
import { prixRachatRebuy, evaluerArbitrage, nettoyerModele } from './arbitrage.js';
import { capturerPrixDeFou } from './prixdefou.js';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { pause } from './http.js';
import { traduireTitre } from './traduire.js';
import { miseAJour } from './maj.js';
// Imports optionnels : un ancien maj.js peut ne pas avoir téléchargé ces
// fichiers, le bot doit démarrer quand même et se réparer à la maj suivante.
const verifierFiche = (await import('./verifier.js').catch(() => ({}))).verifierFiche ?? (async () => ({ ok: true, note: 'vérification indisponible' }));
const demarrerFullScanRebuy = (await import('./rebuy-fullscan.js').catch(() => ({}))).demarrerFullScanRebuy ?? (() => {});
const demarrerScanVraiesAffaires = (await import('./vraies-affaires.js').catch(() => ({}))).demarrerScanVraiesAffaires ?? (() => {});
const _modeles = await import('./modeles.js').catch(() => ({}));
const _regroup = await import('./regroupement.js').catch(() => ({}));
const demarrerScanSportsDirect = (await import('./sportsdirect.js').catch(() => ({}))).demarrerScanSportsDirect ?? (() => {});
const _autostart = await import('./autostart.js').catch(() => ({}));
const installerDemarrageAuto = _autostart.installerDemarrageAuto ?? (() => false);
const verrouInstanceUnique = _autostart.verrouInstanceUnique ?? (() => true);

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const journal = (message) => console.log(`  ${message}`);

async function passage(config, memoire, historique, noms) {
  const brutes = await lireSources(config, memoire, journal, noms);
  // Notre propre historique remplace le prix barré quand il est fiable,
  // puis on repère les variantes isolées. Les relevés sont notés après
  // l'évaluation pour ne pas se comparer à soi-même.
  const offres = marquerVariantesIsolees(brutes.map((offre) => historique.enrichir(offre)));
  // Mémoire inter-magasins : un prix ≤ moitié de la médiane des autres
  // magasins devient une anomalie, même sans prix barré.
  if (_modeles.MemoireModeles) {
    let releves = {}; try { releves = JSON.parse(readFileSync('data/modeles.json', 'utf8')); } catch {}
    const mm = new _modeles.MemoireModeles(releves);
    for (const o of offres) { const a = mm.anomalie(o); if (a && !(o.avant > o.prix)) { o.avant = a.mediane; o.ailleurs = a.ailleurs; } }
    for (const o of offres) mm.noter(o);
    try { mkdirSync('data', { recursive: true }); writeFileSync('data/modeles.json', JSON.stringify(mm.releves)); } catch {}
  }
  const resultats = offres.map((offre) => evaluer(offre, config));
  let retenues = trierParScore(resultats.filter((r) => r.accepte && !memoire.dejaVue(r.offre)));
  if (_regroup.regrouperAlertes) {
    const { immediates, groupees } = _regroup.regrouperAlertes(retenues, { maxParMagasinHeure: 5 });
    for (const g of groupees) journal(`${g.magasin} : ${g.alertes.length} alertes regroupées (plafond horaire)`);
    retenues = immediates;
  }
  const rejetees = resultats.filter((r) => !r.accepte);
  const doublons = resultats.filter((r) => r.accepte && memoire.dejaVue(r.offre)).length;

  console.log(`\n${offres.length} offres lues, ${retenues.length} alertes retenues, ${rejetees.length} rejetées par l'anti-bruit, ${doublons} doublons.`);
  const raisons = {};
  for (const r of rejetees) {
    const cle = r.raison.replace(/[\d.,]+/g, 'N');
    raisons[cle] = (raisons[cle] ?? 0) + 1;
  }
  for (const [raison, nombre] of Object.entries(raisons).sort((a, b) => b[1] - a[1]).slice(0, 6)) {
    console.log(`  rejetées x${nombre} : ${raison}`);
  }

  for (const resultat of retenues) {
    if (resultat.offre.langue && resultat.offre.langue !== 'fr') {
      resultat.offre.titreOriginal = resultat.offre.titre;
      resultat.offre.titre = await traduireTitre(resultat.offre.titre, resultat.offre.langue);
    }
    const verif = await verifierFiche(resultat.offre);
    resultat.offre.verification = verif.note;
    if (!verif.ok) { console.log(`  écartée après vérification fiche : ${verif.note}`); if (!dryRun) memoire.noter(resultat.offre); continue; }
    console.log(`\n${formaterConsole(resultat)}`);
    const cibles = dryRun ? [] : choisirWebhooks(config.env, resultat);
    for (const webhook of cibles) {
      try {
        await envoyerDiscord(webhook, resultat);
        console.log('  -> envoyée sur Discord');
      } catch (e) {
        console.log(`  -> échec Discord : ${e.message}`);
      }
      await pause(1100); // Discord : on reste loin des limites
    }
    // En dry-run on ne marque pas comme vue : tu peux relancer en vrai ensuite.
    if (!dryRun) memoire.noter(resultat.offre);
  }
  // Arbitrage Rebuy : pour les offres plausibles, prix de rachat garanti
  // contre prix d'achat. Max quelques vérifications par passage, cache
  // par la déduplication des alertes envoyées.
  if (config.arbitrage?.actif && !dryRun) {
    // Capture Prix De Fou VIP : leurs alertes entrent dans le même
    // croisement Rebuy que nos sources. Jeton dans .env uniquement.
    if (config.env.discordJetonPrixDeFou === 'COLLE_TA_CLE_ICI') journal('PrixDeFou : cle absente, colle-la dans .env a la place de COLLE_TA_CLE_ICI');
    else if (config.env.discordJetonPrixDeFou) {
      try {
        mkdirSync('data', { recursive: true });
        let vus = {};
        try { vus = JSON.parse(readFileSync('data/prixdefou-vus.json', 'utf8')); } catch {}
        const capture = await capturerPrixDeFou(config.env.discordJetonPrixDeFou, vus, journal);
        writeFileSync('data/prixdefou-vus.json', JSON.stringify(capture.vus));
        if (capture.offres.length) { journal(`PrixDeFou : ${capture.offres.length} alertes capturées`); offres.push(...capture.offres); }
      } catch (e) { journal(`PrixDeFou : ${e.message}`); }
    }
    let cacheRebuy = {};
    try { cacheRebuy = JSON.parse(readFileSync('data/rebuy-cache.json', 'utf8')); } catch {}
    const candidates = offres.filter((o) => o.prix >= 30 && nettoyerModele(o.titre) && !memoire.dejaVue(o)
      && !/iphone|ipad|macbook|apple|airpods|écouteur|ecouteur|smartphone/i.test(o.titre))
      .sort((a, b) => (b.avant ? b.avant - b.prix : b.prix) - (a.avant ? a.avant - a.prix : a.prix))
      .slice(0, config.arbitrage.verificationsParPassage ?? 15);
    for (const offre of candidates) {
      try {
        const modele = nettoyerModele(offre.titre);
        const cleCache = modele.toLowerCase();
        let rachat = cacheRebuy[cleCache]?.t > Date.now() - 86400000 ? cacheRebuy[cleCache].r : null;
        if (!rachat) {
          try { rachat = await prixRachatRebuy(modele, journal); }
          catch (e) {
            if (/429/.test(e.message)) { journal('Rebuy 429 : arrêt des vérifications ce passage pour protéger l\'IP'); break; }
            throw e;
          }
          cacheRebuy[cleCache] = { t: Date.now(), r: rachat };
          mkdirSync('data', { recursive: true });
          writeFileSync('data/rebuy-cache.json', JSON.stringify(cacheRebuy));
        }
        const arbitrage = rachat && evaluerArbitrage(offre, rachat.matrice, config.arbitrage);
        if (arbitrage) {
          console.log(`\n💯 ARBITRAGE +${arbitrage.benefice} € : ${offre.titre} à ${offre.prix} €, rebuy rachète ${arbitrage.rachat} €`);
          const webhook = config.env.discordWebhooks?.cent || config.env.discordWebhooks?.urgent || config.env.discordWebhook;
          if (webhook) await envoyerArbitrage(webhook, offre, arbitrage, rachat.url);
          memoire.noter(offre);
        }
      } catch (e) { journal(`Arbitrage Rebuy : ${e.message}`); }
      await pause(8000);
    }
  }
  // Full scan Rebuy : tâche de fond du mode --watch (voir plus bas),
  // il ne bloque plus les passages d'alertes.
  const releves = historique.noter(offres);
  console.log(`Historique maison : ${releves} relevés notés, ${historique.taille} produits suivis.`);
  if (dryRun) console.log('\n(dry-run : rien envoyé, alertes non marquées comme vues ; l\'historique, lui, apprend)');
  else if (!config.env.discordWebhook && !Object.values(config.env.discordWebhooks).some(Boolean)) console.log('\n(pas de webhook Discord : alertes en console seulement)');
  return retenues.length;
}

async function main() {
  const config = chargerConfig();
  const memoire = new Memoire(undefined, config.oubliHeures);
  const historique = new Historique(undefined, config.historique);

  if (args.includes('--sources')) {
    console.log('État des sources :');
    for (const ligne of etatSources(config)) {
      console.log(`  ${ligne.actif ? 'ACTIF  ' : 'inactif'}  ${ligne.nom} — ${ligne.detail}`);
    }
    return;
  }

  if (args.includes('--watch') && !args.includes('--sans-maj')) {
    const changes = await miseAJour(journal);
    if (changes) process.exit(42); // le lanceur relance avec le nouveau code
  }
  if (args.includes('--watch')) {
    if (!verrouInstanceUnique()) { console.log('Déjà en service, doublon arrêté'); return; }
    installerDemarrageAuto(journal);
    // Full scan Rebuy en fond : inventaire sitemap complet + toutes les
    // fiches /vendre/, résumable, anomalies rachat/vente sur Discord.
    if (config.arbitrage?.actif && !dryRun) {
      demarrerFullScanRebuy(journal, (a) => {
        journal(`Rebuy anomalie ${a.type} : ${a.titre} rachat bon ${a.bon} EUR vs vente ${a.vente} EUR`);
        const webhook = config.env.discordWebhooks?.arbitrage || config.env.discordWebhook;
        if (webhook) fetch(webhook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'Prix de Muse', content: `Rachat Rebuy anormalement cher : ${a.titre} (${a.variante}) — Rebuy paie ${a.bon} EUR en bon etat (correct ${a.correct} EUR, tres bon ${a.tresBon} EUR), vente ${a.vente} EUR. Cherche-le sur Leboncoin/Vinted/Easy Cash sous ${Math.round(a.bon * 0.7)} EUR. ${a.url}` }) }).catch(() => {});
      });
    }
    // Vraies affaires arbitrage Rebuy (profil FZ) : scan arrière-plan
    // Leboncoin/Vinted croisé localement au catalogue complet, alertes 💯.
    if (config.arbitrage?.actif && config.arbitrage?.vraiesAffaires?.actif !== false && !dryRun) {
      demarrerScanVraiesAffaires({ config, memoire, journal, envoyer: async (offre, evaluation) => {
        const webhook = config.env.discordWebhooks?.cent || config.env.discordWebhooks?.arbitrage || config.env.discordWebhooks?.urgent || config.env.discordWebhook;
        if (webhook) await envoyerVraieAffaire(webhook, offre, evaluation);
      } });
    }
    // Sports Direct x Vinted : marques bradees croisees revente constatee.
    if (!dryRun) demarrerScanSportsDirect({ config, journal, envoyer: async (offre, evaluation) => {
      const webhook = evaluation.margeNette >= 20
        ? (config.env.discordWebhooks?.fort || config.env.discordWebhook)
        : (config.env.discordWebhooks?.normal || config.env.discordWebhook);
      if (webhook) await envoyerSportsDirect(webhook, offre, evaluation);
    } });
    console.log(`Prix de Muse en boucle (${dryRun ? 'dry-run' : 'alertes actives'}). Ctrl+C pour arrêter.`);
    const prochain = Object.fromEntries(Object.keys(SOURCES).map((nom) => [nom, 0]));
    // Mise à jour automatique en continu, comme Claude : toutes les
    // 30 minutes le bot vérifie GitHub et se relance tout seul si le
    // code a changé. Steven n'a jamais à le redémarrer à la main.
    let prochaineMaj = Date.now() + 30 * 60 * 1000;
    for (;;) {
      if (!args.includes('--sans-maj') && Date.now() >= prochaineMaj) {
        prochaineMaj = Date.now() + 30 * 60 * 1000;
        const changes = await miseAJour(journal);
        if (changes) process.exit(42);
      }
      const maintenant = Date.now();
      const dues = Object.keys(SOURCES).filter((nom) => config.sources[nom]?.actif && maintenant >= prochain[nom]);
      if (dues.length) {
        console.log(`\n[${new Date().toLocaleTimeString('fr-FR')}] passage : ${dues.join(', ')}`);
        await passage(config, memoire, historique, dues);
        for (const nom of dues) prochain[nom] = Date.now() + (config.cadencesSecondes[nom] ?? 300) * 1000;
      }
      await pause(5000);
    }
  }

  // Par défaut : un seul passage.
  console.log(`Prix de Muse, un passage (${dryRun ? 'dry-run' : 'alertes actives'}) :`);
  await passage(config, memoire, historique);
}

main().catch((e) => {
  console.error(`Erreur : ${e.message}`);
  process.exitCode = 1;
});
