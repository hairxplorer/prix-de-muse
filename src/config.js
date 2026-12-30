// Chargement de config.json et de .env (sans dépendance).
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const RACINE = join(dirname(fileURLToPath(import.meta.url)), '..');

export function chargerEnv(racine = RACINE) {
  const chemin = join(racine, '.env');
  if (!existsSync(chemin)) return;
  for (const ligne of readFileSync(chemin, 'utf8').split(/\r?\n/)) {
    const m = ligne.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (!m || ligne.trimStart().startsWith('#')) continue;
    const valeur = m[2].replace(/^["']|["']$/g, '');
    if (process.env[m[1]] === undefined) process.env[m[1]] = valeur;
  }
}

export function chargerConfig(chemin = join(RACINE, 'config.json')) {
  chargerEnv();
  const config = JSON.parse(readFileSync(chemin, 'utf8'));
  config.env = {
    discordWebhook: process.env.DISCORD_WEBHOOK_URL || '',
    discordJetonPrixDeFou: process.env.DISCORD_JETON_PRIXDEFOU || '',
    // Un webhook par salon, tri par pourcentage de remise.
    discordWebhooks: {
      urgent: process.env.DISCORD_WEBHOOK_URGENT || '',
      fort: process.env.DISCORD_WEBHOOK_FORT || '',
      normal: process.env.DISCORD_WEBHOOK_NORMAL || '',
      favoris: process.env.DISCORD_WEBHOOK_FAVORIS || '',
      pokemon: process.env.DISCORD_WEBHOOK_POKEMON || '',
      arbitrage: process.env.DISCORD_WEBHOOK_ARBITRAGE || '',
      cent: process.env.DISCORD_WEBHOOK_100 || '',
    },
  };
  return config;
}
