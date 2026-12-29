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
import { formaterConsole, envoyerDiscord, choisirWebhooks } from './notify.js';
import { pause } from './http.js';
import { traduireTitre } from './traduire.js';
import { miseAJour } from './maj.js';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const journal = (message) => console.log(`  ${message}`);

async function passage(config, memoire, historique, noms) {
  const brutes = await lireSources(config, memoire, journal, noms);
  // Notre propre historique remplace le prix barré quand il est fiable,
  // puis on repère les variantes isolées. Les relevés sont notés après
  // l'évaluation pour ne pas se comparer à soi-même.
  const offres = marquerVariantesIsolees(brutes.map((offre) => historique.enrichir(offre)));
  const resultats = offres.map((offre) => evaluer(offre, config));
  const retenues = trierParScore(resultats.filter((r) => r.accepte && !memoire.dejaVue(r.offre)));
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
