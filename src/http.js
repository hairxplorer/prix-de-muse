// Lecture HTTP : user-agent navigateur standard, délai max, erreurs typées.
// Aucun contournement : captcha ou refus = la source se met en pause,
// avec backoff exponentiel, puis reprend toute seule. Pas de proxy, pas de
// rotation d'IP : le but est de tenir dans la durée depuis l'IP du PC.

export const AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export class ErreurHttp extends Error {
  constructor(statut, url) {
    super(`HTTP ${statut} sur ${url}`);
    this.statut = statut;
    this.url = url;
  }
}

export class Bloque extends Error {
  constructor(url) {
    super(`page de contrôle anti-robot sur ${url}`);
    this.bloque = true;
    this.url = url;
  }
}

// Détection d'une page captcha / contrôle robot (Amazon et autres).
export function estPageBloquee(html) {
  return /captcha|api-services-support@amazon|enter the characters you see|saisissez les caractères|robot check|are you a robot|verify you are human|triggerInterstitialChallenge|bm-verify/i.test(String(html).slice(0, 20000));
}

export async function lireTexte(url, { delaiMs = 12000, entetes = {} } = {}) {
  const controle = new AbortController();
  const minuteur = setTimeout(() => controle.abort(), delaiMs);
  try {
    const reponse = await fetch(url, {
      signal: controle.signal,
      headers: {
        'user-agent': AGENT,
        'accept-language': 'fr-FR,fr;q=0.9,de;q=0.6,en;q=0.5',
        accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        ...entetes,
      },
    });
    if (!reponse.ok) {
      await reponse.body?.cancel().catch(() => {});
      throw new ErreurHttp(reponse.status, url);
    }
    return await reponse.text();
  } finally {
    clearTimeout(minuteur);
  }
}

export const pause = (ms) => new Promise((resoudre) => setTimeout(resoudre, ms));

// Délai aléatoire court entre requêtes d'un même site : cadence humaine.
export const pauseAleatoire = (minSecondes, maxSecondes) =>
  pause((minSecondes + Math.random() * Math.max(0, maxSecondes - minSecondes)) * 1000);
