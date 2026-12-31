// Prix de Muse — partie cloud gratuite (Cloudflare Workers, comme Claude) :
// relit Dealabs/mydealz/Chollometro/Telegram toutes les 5 min, filtre,
// envoie sur Discord. Zéro token, zéro PC. Secrets : WEBHOOK_URGENT/FORT/NORMAL.
const FLUX = [
  'https://www.dealabs.com/rss/toutes-les-erreurs-de-prix',
  'https://www.mydealz.de/rss/alle-preisfehler',
  'https://www.chollometro.com/rss/todos-los-errores-de-precio',
];
export default {
  async scheduled(event, env, ctx) { ctx.waitUntil(passage(env)); },
  async fetch(req, env) { return new Response('Prix de Muse cloud actif'); },
};
async function passage(env) {
  for (const url of FLUX) {
    try {
      const xml = await (await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0' } })).text();
      for (const item of xml.split('<item>').slice(1, 31)) {
        const titre = (item.match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/) || [])[1]?.trim();
        const lien = (item.match(/<link>([\s\S]*?)<\/link>/) || [])[1]?.trim();
        const prix = [...item.matchAll(/(\d+[.,]\d{2})\s*€/g)].map(m => parseFloat(m[1].replace(',', '.')));
        if (!titre || titre.length < 8 || prix.length < 2) continue;
        const [p, avant] = [Math.min(...prix), Math.max(...prix)];
        const remise = 1 - p / avant;
        if (remise < 0.5 || avant - p < 25 || avant / p > 20) continue;
        const webhook = remise >= 0.85 ? env.WEBHOOK_URGENT : remise >= 0.7 ? env.WEBHOOK_FORT : env.WEBHOOK_NORMAL;
        if (!webhook) continue;
        await fetch(webhook, { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ embeds: [{ title: titre.slice(0, 250), url: lien, description: `-${Math.round(remise*100)} % · ${p} € au lieu de ${avant} € (cloud)`, color: 0x2ecc71 }] }) });
      }
    } catch {}
  }
}
