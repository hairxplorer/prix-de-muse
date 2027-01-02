// Parsers : Amazon, RSS Dealabs, Telegram public, Shopify, enseigne générique.
// Fonctions pures, testées sur fixtures. Aucun prix inventé : si le prix ou
// l'ancien prix n'est pas lisible, l'offre est écartée plus loin par le moteur.

const ENTITES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&apos;': "'", '&nbsp;': ' ', '&euro;': '€' };
export const decoder = (texte) => String(texte ?? '')
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&(?:amp|lt|gt|quot|#39|apos|nbsp|euro);/g, (e) => ENTITES[e] ?? e)
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));

export const sansHtml = (texte) => decoder(texte).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

// "1 299,99 €", "9.99€", "99 €" -> nombre. Renvoie tous les montants en euros.
export function montantsEuros(texte) {
  const montants = [];
  const motif = /(\d{1,3}(?:[ .]\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*€/g;
  for (const m of String(texte ?? '').matchAll(motif)) {
    let brut = m[1].replace(/[ ]/g, '');
    if (brut.includes(',') && brut.includes('.')) brut = brut.replace(/\./g, '').replace(',', '.');
    else if (brut.includes(',')) brut = brut.replace(',', '.');
    else if (/^\d{1,3}(\.\d{3})+$/.test(brut)) brut = brut.replace(/\./g, '');
    const valeur = Number(brut);
    if (valeur > 0) montants.push(valeur);
  }
  return montants;
}

// Prix et ancien prix dans un titre du type "X à 9,99 € au lieu de 99,99 €",
// "X für 9,99 € statt 99,99 €", "X por 9,99 € antes 99,99 €".
export function prixDepuisTexte(texte) {
  const propre = sansHtml(texte);
  const avantMatch = propre.match(/(?:au lieu de|statt|antes(?:\s+de)?|invece di|in plaats van|PVP|UVP)\s*:?\s*(\d[\d .]*(?:[.,]\d{1,2})?)\s*€/i);
  const avant = avantMatch ? montantsEuros(`${avantMatch[1]} €`)[0] ?? null : null;
  // Réduction annoncée (« 160 € de descuento », « ahorra 160 € ») : ce n'est
  // pas le prix. Cas Steven 2027-01-01 : avant 659, réduction 160, prix 499,
  // le bot alertait prix 160 / -76 %. On exclut la réduction des candidats.
  const reducMatch = propre.match(/(\d[\d .]*(?:[.,]\d{1,2})?)\s*€\s*(?:de\s+)?(?:descuento|reducci[oó]n|rabatt|remise|réduction|sconto|korting)/i)
    || propre.match(/(?:ahorra|économise|economise|spare|sparst|risparmia|bespaar|descuento de|remise de|réduction de)\s*:?\s*(\d[\d .]*(?:[.,]\d{1,2})?)\s*€/i);
  const reduction = reducMatch ? montantsEuros(`${reducMatch[1]} €`)[0] ?? null : null;
  const tous = montantsEuros(propre).filter((m) => m !== avant && m !== reduction);
  let prix = tous.length ? Math.min(...tous) : null;
  // Garde-fou : si prix + réduction = avant, le « prix » lu était la réduction.
  if (avant && reduction && prix === null) prix = avant - reduction;
  if (avant && prix && reduction && Math.abs(prix + reduction - avant) < 0.01 && prix < avant - reduction) prix = avant - reduction;
  return { prix, avant: avant ?? (tous.length === 2 ? Math.max(...tous) : null) };
}

const champ = (bloc, nom) => {
  const m = bloc.match(new RegExp(`<${nom}[^>]*>([\\s\\S]*?)</${nom}>`, 'i'));
  return m ? decoder(m[1]).trim() : '';
};

export function parserRss(xml, { source, type = 'humain', erreurSignalee = false, langue = 'fr' } = {}) {
  const offres = [];
  for (const bloc of String(xml).match(/<item[\s>][\s\S]*?<\/item>/gi) ?? []) {
    const titre = sansHtml(champ(bloc, 'title'));
    const url = champ(bloc, 'link') || champ(bloc, 'guid');
    const description = champ(bloc, 'description');
    if (!titre || !url) continue;
    let { prix, avant } = prixDepuisTexte(titre);
    // La description contient remboursements, ports et prix au kilo :
    // on ne s'en sert que si le titre n'a aucun prix, et seulement pour
    // un ancien prix explicite (« au lieu de », « statt », « antes »).
    if (prix === null) {
      const depuisDesc = prixDepuisTexte(description);
      prix = depuisDesc.prix;
      avant = avant ?? depuisDesc.avant;
    }
    const asin = url.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})/i)?.[1]?.toUpperCase();
    const dateBrute = champ(bloc, 'pubDate') || champ(bloc, 'dc:date');
    const date = dateBrute ? Date.parse(dateBrute) : null;
    const image = bloc.match(/<media:(?:content|thumbnail)[^>]+url="([^"]+)"/i)?.[1]
      ?? bloc.match(/<enclosure[^>]+url="([^"]+\.(?:jpg|jpeg|png|webp)[^"]*)"/i)?.[1]
      ?? description.match(/<img[^>]+src="([^"]+)"/i)?.[1] ?? null;
    offres.push({ titre, prix, avant, url, source, type, langue, ...(date && { date }), ...(image && { image: decoder(image) }), erreurSignalee: erreurSignalee || /erreur de prix|preisfehler|error de precio|errore di prezzo|prijsfout/i.test(`${titre} ${description}`), ...(asin && { asin }) });
  }
  return offres;
}

export function parserTelegram(html, { canal } = {}) {
  const offres = [];
  const blocs = String(html).split(/tgme_widget_message_wrap/).slice(1);
  for (const bloc of blocs) {
    const texteBrut = bloc.match(/tgme_widget_message_text[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? '';
    const texte = sansHtml(texteBrut.replace(/<br\s*\/?>/gi, ' '));
    if (!texte) continue;
    const liens = [...bloc.matchAll(/href="(https?:\/\/[^"]+)"/g)].map((m) => decoder(m[1]))
      .filter((u) => !/t\.me|telegram\.org/.test(u));
    const url = liens.find((u) => /amazon\./.test(u)) ?? liens[0];
    if (!url) continue;
    const { prix, avant } = prixDepuisTexte(texte);
    const asin = url.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})/i)?.[1]?.toUpperCase();
    const dateBrute = bloc.match(/datetime="([^"]+)"/)?.[1];
    const date = dateBrute ? Date.parse(dateBrute) : null;
    const image = bloc.match(/tgme_widget_message_photo_wrap[^>]+style="[^"]*url\('([^']+)'\)/)?.[1] ?? null;
    offres.push({
      titre: texte.slice(0, 180), prix, avant, url, source: `Telegram @${canal}`, type: 'humain',
      ...(date && { date }), ...(image && { image }),
      langue: { preisfehler_deals: 'de', promorat: 'es', erroridiprezzo: 'it', gangagato: 'pt', prijsfout: 'nl' }[canal] ?? 'fr',
      erreurSignalee: /erreur de prix|preisfehler|error de precio|errore di prezzo|prijsfout|price error/i.test(texte),
      ...(asin && { asin }),
    });
  }
  return offres;
}

export function parserShopify(json, { nom, urlBase } = {}) {
  const offres = [];
  for (const produit of json?.products ?? []) {
    for (const variante of produit.variants ?? []) {
      const prix = Number(variante.price);
      const avant = Number(variante.compare_at_price);
      if (!(prix > 0) || !(avant > prix)) continue;
      if (variante.available === false) continue;
      offres.push({
        titre: `${produit.title}${variante.title && variante.title !== 'Default Title' ? ` - ${variante.title}` : ''}`,
        prix, avant, url: `${urlBase.replace(/\/$/, '')}/products/${produit.handle}`,
        source: nom, type: 'boutique', marque: produit.vendor ?? '', ...(produit.images?.[0]?.src && { image: produit.images[0].src }),
      });
    }
  }
  return offres;
}

// Amazon en direct : pages de recherche, offres du jour, Warehouse.
// Extraction depuis le HTML public : ASIN, titre, prix, prix barré,
// vendeur, coupon, note, image. Un produit sans prix barré est quand même
// renvoyé : il nourrit l'historique maison, le moteur décidera ensuite.
const prixAmazon = (bloc) => {
  const entier = bloc.match(/a-price-whole[^>]*>\s*([\d\s.,]+)/)?.[1];
  const fraction = bloc.match(/a-price-fraction[^>]*>\s*(\d{1,2})/)?.[1];
  if (entier) {
    const valeur = Number(`${entier.replace(/[\s.]/g, '').replace(',', '.')}.${(fraction ?? '00').padEnd(2, '0')}`.replace(/\.\./, '.'));
    if (valeur > 0) return valeur;
  }
  const cache = bloc.match(/class="a-offscreen"[^>]*>\s*([\d\s.,]+)\s*€/)?.[1];
  return cache ? montantsEuros(`${cache} €`)[0] ?? null : null;
};

export function parserAmazon(html, { pays = 'fr', source = 'Amazon' } = {}) {
  const offres = [];
  const blocs = String(html).split(/data-component-type="s-search-result"/).slice(1);
  const morceaux = blocs.length ? blocs : String(html).split(/data-asin="/).slice(1).map((b) => `data-asin="${b}`);
  for (const bloc of morceaux) {
    const asin = bloc.match(/data-asin="([A-Z0-9]{10})"/)?.[1];
    if (!asin) continue;
    const titre = sansHtml(
      bloc.match(/<h2[^>]*>[\s\S]*?<span[^>]*>([\s\S]*?)<\/span>/)?.[1]
      ?? bloc.match(/aria-label="([^"]{10,})"/)?.[1]
      ?? bloc.match(/alt="([^"]{10,})"/)?.[1] ?? '',
    );
    if (!titre) continue;
    const prix = prixAmazon(bloc);
    if (!(prix > 0)) continue;
    // Prix barré : le bloc a-text-price, distinct du prix actuel.
    const barreBrut = bloc.match(/a-text-price[^>]*>[\s\S]*?a-offscreen"[^>]*>\s*([\d\s.,]+)\s*€/)?.[1];
    const avant = barreBrut ? montantsEuros(`${barreBrut} €`)[0] ?? null : null;
    const vendeur = sansHtml(bloc.match(/(?:Vendu par|Verkauf durch|Venduto da|Vendido por)\s*:?\s*<[^>]*>([^<]+)/i)?.[1] ?? '') || null;
    const coupon = bloc.match(/s-coupon-unclipped[^>]*>[\s\S]*?([\d.,]+)\s*€/)?.[1];
    const note = bloc.match(/a-icon-alt"[^>]*>\s*([\d.,]+)\s*(?:sur|von|su|de)\s*5/)?.[1];
    const image = bloc.match(/<img[^>]+src="([^"]+)"/)?.[1] ?? null;
    offres.push({
      titre, prix, avant: avant && avant > prix ? avant : null,
      url: `https://www.amazon.${pays}/dp/${asin}`,
      source: `${source} ${pays.toUpperCase()}`, type: 'boutique',
      asin, pays, vendeur,
      vendeurTiers: Boolean(vendeur && !/amazon/i.test(vendeur)),
      ...(coupon && { coupon: montantsEuros(`${coupon} €`)[0] }),
      ...(note && { note: Number(note.replace(',', '.')) }),
      ...(image && { image }),
    });
  }
  // Dédoublonner par ASIN dans la page (blocs sponsorisés répétés).
  const vus = new Set();
  return offres.filter((o) => (vus.has(o.asin) ? false : (vus.add(o.asin), true)));
}

// Autres vendeurs / neuf et occasion (encart sous le bouton d'achat) :
// retours clients Warehouse et vendeurs tiers, souvent là que se cachent
// les prix cassés. Blocs aod-offer de la page produit (?aod=1).
export function parserOffresVendeursAmazon(html, { asin, pays = 'fr', titre = '' } = {}) {
  const offres = [];
  const blocs = String(html).split(/id="aod-offer"/).slice(1);
  for (const bloc of blocs) {
    const prix = prixAmazon(bloc);
    if (!(prix > 0)) continue;
    const etat = sansHtml(bloc.match(/aod-offer-heading[^>]*>([\s\S]*?)<\//)?.[1]
      ?? bloc.match(/(Occasion[^<]{0,60}|Neuf[^<]{0,40}|Comme neuf[^<]{0,40})/)?.[1] ?? '') || null;
    const vendeur = sansHtml(bloc.match(/aod-offer-soldBy[\s\S]*?<a[^>]*>([^<]+)<\//)?.[1] ?? '') || null;
    offres.push({
      titre: titre || `ASIN ${asin}`, prix, avant: null,
      url: `https://www.amazon.${pays}/dp/${asin}?aod=1`,
      source: `Amazon ${pays.toUpperCase()} autres vendeurs`, type: 'boutique',
      asin, pays, vendeur, etat,
      vendeurTiers: Boolean(vendeur && !/amazon/i.test(vendeur)),
    });
  }
  return offres.sort((a,b)=>a.prix-b.prix);
}

// --- Repli HTML générique (cartes produit) ---
// Constat PC Steven 2027-01-02 : 60 sites examinés, 0 activé, parce que
// les pages rayons classiques (PrestaShop, WooCommerce, Magento, Shopify,
// custom) n'exposent ni JSON-LD ni microdata. On lit donc les cartes :
// lien + titre + prix € (+ barré, image), en écartant port, mensualités,
// prix au kilo et accessoires évidents.
const ACCESSOIRE_EVIDENT = /^(coque|housse|étui|etui|câble|cable|chargeur|support|protection|film|verre trempé|bracelet|sangle|adaptateur)\b/i;
const CONTEXTE_EXCLU = /livraison|frais de port|shipping|versand|par mois|\/mois|mensualit|per month|monatlich|en \d+ fois|\d+\s*x\s*sans frais|\/kg|le kg|100\s*g\b|éco-?part|remise de|économisez|economisez|you save|rabatt/i;

const nombrePrix = (brut) => {
  let b = String(brut).replace(/[\s ]/g, '');
  if (b.includes(',') && b.includes('.')) b = b.replace(/\./g, '').replace(',', '.');
  else if (b.includes(',')) b = b.replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(b)) b = b.replace(/\./g, '');
  const v = Number(b);
  return v > 0 ? v : null;
};

// Montants € d'un fragment, classés par le contexte HTML qui les entoure
// (pile de balises/classes) : barré (del/s/old/regular/compare), courant
// (ins/special/sale), exclu (port, mensualité, remise annoncée...).
function montantsClasses(fragment) {
  const montants = [];
  const pile = [];
  const motif = /(?:€|EUR)\s*(\d{1,3}(?:[ .]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)|(\d{1,3}(?:[ .]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(?:€|EUR)/g;
  const classer = (valeur, contexte, autour) => {
    if (!valeur) return;
    const exclu = CONTEXTE_EXCLU.test(autour) || /(^|\s)(shipping|installment|monthly|mensuel)(\s|$)/i.test(contexte);
    const barre = /(^|\s)(del|s)(\s|$)|old|regular|compare|was-price|barre|barré|rrp|ancien|list-price|uvp/i.test(contexte);
    const courant = /(^|\s)ins(\s|$)|special|sale|current|final|selling|promo/i.test(contexte);
    montants.push({ valeur, barre, courant, exclu });
  };
  for (const jeton of String(fragment).match(/<[^>]+>|[^<]+/g) ?? []) {
    if (jeton.startsWith('<')) {
      const fermante = jeton.match(/^<\/([a-z0-9-]+)/i)?.[1]?.toLowerCase();
      if (fermante) {
        const i = pile.map((p) => p.balise).lastIndexOf(fermante);
        if (i >= 0) pile.length = i;
        continue;
      }
      const balise = jeton.match(/^<([a-z0-9-]+)/i)?.[1]?.toLowerCase();
      if (!balise || /^(img|br|hr|input|meta|link|source)$/.test(balise) || /\/>$/.test(jeton)) {
        // data-price-amount (Magento) / content itemprop, même sur balise vide.
        const dataPrix = jeton.match(/data-price-amount="([\d.,]+)"/)?.[1]
          ?? (jeton.includes('itemprop="price"') ? jeton.match(/content="([\d.,]+)"/)?.[1] : null);
        if (dataPrix) classer(nombrePrix(dataPrix), `${pile.map((p) => `${p.balise} ${p.classe}`).join(' ')} ${jeton}`, '');
        continue;
      }
      const classe = jeton.match(/class="([^"]*)"/)?.[1] ?? '';
      const dataPrix = jeton.match(/data-price-amount="([\d.,]+)"/)?.[1];
      if (dataPrix) classer(nombrePrix(dataPrix), `${pile.map((p) => `${p.balise} ${p.classe}`).join(' ')} ${balise} ${classe}`, '');
      pile.push({ balise, classe });
      continue;
    }
    const texte = decoder(jeton);
    for (const m of texte.matchAll(motif)) {
      const autour = texte.slice(Math.max(0, m.index - 45), m.index + m[0].length + 30);
      classer(nombrePrix(m[1] ?? m[2]), pile.map((p) => `${p.balise} ${p.classe}`).join(' '), autour);
    }
  }
  return montants.filter((m) => !m.exclu && m.valeur >= 1);
}

function prixCarte(fragment) {
  const montants = montantsClasses(fragment);
  if (!montants.length) return null;
  const courants = montants.filter((m) => m.courant && !m.barre);
  const barres = montants.filter((m) => m.barre);
  const neutres = montants.filter((m) => !m.barre && !m.courant);
  // Prix courant : marqué sale/special d'abord, sinon plus petit neutre
  // (le barré et les montants exclus sont déjà sortis).
  let prix = courants.length ? Math.min(...courants.map((m) => m.valeur))
    : neutres.length ? Math.min(...neutres.map((m) => m.valeur))
    : Math.min(...barres.map((m) => m.valeur)); // regular seul = prix plein
  const avantCandidats = barres.map((m) => m.valeur).filter((v) => v > prix);
  // Sans barré marqué, un 2e montant nettement supérieur peut être l'ancien
  // prix ; ratio borné pour ne pas prendre un accessoire/une option.
  if (!avantCandidats.length && neutres.length > 1) {
    const autre = Math.max(...neutres.map((m) => m.valeur));
    if (autre > prix && autre <= prix * 8) avantCandidats.push(autre);
  }
  return { prix, avant: avantCandidats.length ? Math.max(...avantCandidats) : null };
}

const attribut = (balise, nom) => balise.match(new RegExp(`${nom}="([^"]*)"`, 'i'))?.[1] ?? null;

function offreDepuisCarte(carte, { nom, urlBase }) {
  const prixLu = prixCarte(carte);
  if (!prixLu) return null;
  const liens = [...carte.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>/gi)]
    .map((m) => decoder(m[1]).trim())
    .filter((u) => u && !/^(#|javascript:|mailto:|tel:)/i.test(u)
      && !/\/(cart|panier|wishlist|compare|comparateur|quickview|login|compte|checkout)\b/i.test(u));
  if (!liens.length) return null;
  const lienTitre = carte.match(/<h[234][^>]*>\s*<a\b[^>]*href="([^"]+)"/i)?.[1];
  const lien = (lienTitre && liens.includes(decoder(lienTitre)) ? decoder(lienTitre) : null)
    ?? liens.find((u) => /product|produit|\.html|\/p\/|-\d{4,}/i.test(u)) ?? liens[0];
  let url;
  try { url = new URL(lien, urlBase).href; } catch { return null; }
  if (!/^https?:/.test(url)) return null;
  const titreBrut = carte.match(/class="[^"]*(?:product-title|product-name|card__heading|woocommerce-loop-product__title|product-item-name)[^"]*"[^>]*>([\s\S]*?)<\/(?:h[234]|strong|div|span|a)>/i)?.[1]
    ?? carte.match(/<h[234][^>]*>\s*<a\b[^>]*>([\s\S]*?)<\/a>/i)?.[1]
    ?? [...carte.matchAll(/<a\b[^>]*title="([^"]{8,160})"/gi)].map((m) => m[1]).sort((a, b) => b.length - a.length)[0]
    ?? carte.match(/<img\b[^>]*alt="([^"]{8,160})"/i)?.[1]
    ?? [...carte.matchAll(/<a\b[^>]*>([^<]{8,160})<\/a>/gi)].map((m) => m[1])
      .filter((t) => !/ajouter|panier|voir|détails?/i.test(t)).sort((a, b) => b.length - a.length)[0] ?? '';
  const titre = sansHtml(titreBrut).replace(/\s*\d[\d .]*[.,]\d{2}\s*€.*$/, '').trim();
  if (titre.length < 4 || ACCESSOIRE_EVIDENT.test(titre)
    || /^(ajouter|voir|détails?|details?|en savoir|acheter|add to)/i.test(titre)) return null;
  const img = carte.match(/<img\b[^>]*>/i)?.[0] ?? '';
  const srcBrut = attribut(img, 'data-src') ?? attribut(img, 'data-original')
    ?? attribut(img, 'src') ?? attribut(img, 'srcset')?.split(/[\s,]+/)[0];
  let image = null;
  if (srcBrut && !/^(data:|.*(?:placeholder|logo|sprite|blank))/i.test(srcBrut)) {
    try { image = new URL(decoder(srcBrut), urlBase).href; } catch { /* image optionnelle */ }
  }
  return { titre, prix: prixLu.prix, avant: prixLu.avant, url, source: nom, type: 'boutique', ...(image && { image }) };
}

export function parserCartesHtml(html, { nom, urlBase } = {}) {
  const propre = String(html).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ');
  const marqueur = /<(?:article|li|div|section)\b[^>]*class="[^"]*(?:product-miniature|product-card|product-item|product-tile|card-wrapper|product-grid-item|grid-product)[^"]*"|<li\b[^>]*class="[^"]*\bproduct\b[^"]*"/gi;
  const debuts = [...propre.matchAll(marqueur)].map((m) => m.index);
  let cartes = debuts.map((d, i) => propre.slice(d, debuts[i + 1] ?? d + 12000).slice(0, 12000));
  let offres = cartes.map((c) => offreDepuisCarte(c, { nom, urlBase })).filter(Boolean);
  if (!debuts.length) {
    // Custom sans classes produit : fenêtre autour de chaque lien.
    const ancres = [...propre.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>/gi)].slice(0, 400);
    const fenetres = ancres.map((m, i) => {
      // Fenêtre bornée au prochain lien différent : pas de prix du voisin.
      const suivant = ancres.slice(i + 1).find((a) => a[1] !== m[1]);
      return propre.slice(m.index, Math.min(suivant?.index ?? m.index + 3000, m.index + 3000));
    });
    offres = [...offres, ...fenetres.map((c) => offreDepuisCarte(c, { nom, urlBase })).filter(Boolean)];
  }
  // Dédoublonner par URL (lien image + lien titre), garder la plus complète.
  const parUrl = new Map();
  for (const o of offres) {
    const cle = o.url.split('#')[0];
    const deja = parUrl.get(cle);
    const score = (x) => (x.avant ? 2 : 0) + (x.image ? 1 : 0) + Math.min(x.titre.length, 60) / 100;
    if (!deja || score(o) > score(deja)) parUrl.set(cle, o);
  }
  return [...parUrl.values()].slice(0, 200);
}

// Enseigne générique : page de rayon quelconque, extraction JSON-LD
// (Product/Offer), microdata itemprop, puis repli cartes HTML.
// Pour ajouter un site sans réécrire le moteur : une URL suffit souvent.
export function parserEnseigne(html, { nom, urlBase } = {}) {
  const offres = [];
  for (const bloc of String(html).matchAll(/<script[^>]+type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)) {
    let donnees;
    try { donnees = JSON.parse(decoder(bloc[1])); } catch { continue; }
    const produits = [];
    const visiter = (noeud) => {
      if (!noeud || typeof noeud !== 'object') return;
      if (noeud['@type'] === 'Product') produits.push(noeud);
      for (const valeur of Object.values(noeud)) {
        if (Array.isArray(valeur)) valeur.forEach(visiter);
        else if (valeur && typeof valeur === 'object') visiter(valeur);
      }
    };
    visiter(donnees);
    for (const produit of produits) {
      const offer = Array.isArray(produit.offers) ? produit.offers[0] : produit.offers;
      const prix = Number(offer?.price ?? offer?.lowPrice);
      if (!produit.name || !(prix > 0)) continue;
      const url = produit.url ?? offer?.url ?? urlBase;
      offres.push({
        titre: sansHtml(produit.name), prix,
        avant: Number(offer?.highPrice) > prix ? Number(offer.highPrice) : null,
        url: url?.startsWith('http') ? url : new URL(url ?? '/', urlBase).href,
        source: nom, type: 'boutique', marque: produit.brand?.name ?? produit.brand ?? '',
      });
    }
  }
  if (offres.length >= 3) return offres;
  // Repli microdata : blocs itemscope Product avec itemprop name/price.
  for (const bloc of String(html).split(/itemscope/).slice(1)) {
    const titre = sansHtml(bloc.match(/itemprop="name"[^>]*>([\s\S]*?)<\//)?.[1] ?? '');
    const prixBrut = bloc.match(/itemprop="price"[^>]*content="([\d.,]+)"/)?.[1]
      ?? bloc.match(/itemprop="price"[^>]*>\s*([\d\s.,]+)\s*€/)?.[1];
    const prix = prixBrut ? Number(prixBrut.replace(/\s/g, '').replace(',', '.')) : null;
    if (!titre || !(prix > 0)) continue;
    const lien = bloc.match(/itemprop="url"[^>]*href="([^"]+)"/)?.[1] ?? bloc.match(/href="([^"]+)"/)?.[1];
    offres.push({
      titre, prix, avant: null,
      url: lien ? new URL(decoder(lien), urlBase).href : urlBase,
      source: nom, type: 'boutique',
    });
  }
  if (offres.length >= 3) return offres;
  // Repli cartes HTML, complété sans doublon d'URL.
  const urls = new Set(offres.map((o) => o.url.split('#')[0]));
  for (const o of parserCartesHtml(html, { nom, urlBase })) {
    if (!urls.has(o.url.split('#')[0])) offres.push(o);
  }
  return offres;
}

// robots.txt basique : groupes User-agent *, règles Disallow/Allow.
export function robotsAutorise(texteRobots, chemin) {
  let pourTous = false;
  let meilleure = null;
  for (const ligneBrute of String(texteRobots ?? '').split(/\r?\n/)) {
    const ligne = ligneBrute.replace(/#.*/, '').trim();
    const m = ligne.match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const [cle, valeur] = [m[1].toLowerCase(), m[2].trim()];
    if (cle === 'user-agent') { pourTous = valeur === '*'; continue; }
    if (!pourTous || !valeur || (cle !== 'disallow' && cle !== 'allow')) continue;
    // Motif robots : * = n'importe quoi, $ = fin d'adresse.
    const regex = new RegExp('^' + valeur.split('*').map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*').replace(/\\\$$/, '$'));
    if (regex.test(chemin) && (!meilleure || valeur.length >= meilleure.motif.length)) {
      meilleure = { motif: valeur, autorise: cle === 'allow' };
    }
  }
  return meilleure ? meilleure.autorise : true;
}
