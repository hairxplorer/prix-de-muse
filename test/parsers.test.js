import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parserRss, parserTelegram, parserShopify, parserAmazon, parserEnseigne, prixDepuisTexte, montantsEuros, robotsAutorise } from '../src/parsers.js';

test('montants et prix depuis un titre', () => {
  assert.deepEqual(montantsEuros('1 299,99 € et 9,99€'), [1299.99, 9.99]);
  assert.deepEqual(prixDepuisTexte('Casque Sony à 49,99 € au lieu de 199,99 €'), { prix: 49.99, avant: 199.99 });
  assert.deepEqual(prixDepuisTexte('Kopfhörer für 49,99 € statt 199,99 €'), { prix: 49.99, avant: 199.99 });
  assert.deepEqual(prixDepuisTexte('Sin precio'), { prix: null, avant: null });
});

test('RSS Dealabs : titre, lien, prix, erreur signalée', () => {
  const xml = `<rss><channel>
    <item><title><![CDATA[Erreur de prix : Lego Icons à 19,99 € au lieu de 99,99 €]]></title>
    <link>https://www.dealabs.com/bons-plans/lego-123</link>
    <description>Vu sur Amazon</description></item>
    <item><title>Promo café à 5 €</title><link>https://www.dealabs.com/bons-plans/cafe-124</link></item>
  </channel></rss>`;
  const offres = parserRss(xml, { source: 'Dealabs erreurs de prix', erreurSignalee: true });
  assert.equal(offres.length, 2);
  assert.equal(offres[0].prix, 19.99);
  assert.equal(offres[0].avant, 99.99);
  assert.equal(offres[0].erreurSignalee, true);
  assert.equal(offres[0].type, 'humain');
});

test('Telegram public : texte, lien Amazon, ASIN', () => {
  const html = `<div class="tgme_widget_message_wrap"><div class="tgme_widget_message">
    <div class="tgme_widget_message_text">Preisfehler! Sony Kopfhörer 29,99 € statt 149,99 €</div>
    <a href="https://www.amazon.de/dp/B012345678">Amazon</a></div></div>`;
  const offres = parserTelegram(html, { canal: 'preisfehler_deals' });
  assert.equal(offres.length, 1);
  assert.equal(offres[0].prix, 29.99);
  assert.equal(offres[0].avant, 149.99);
  assert.equal(offres[0].asin, 'B012345678');
  assert.equal(offres[0].erreurSignalee, true);
});

test('Shopify products.json : variantes remisées en stock seulement', () => {
  const json = { products: [
    { title: 'Phone (1)', handle: 'phone-1', vendor: 'Nothing', variants: [
      { title: 'Default Title', price: '99.00', compare_at_price: '399.00', available: true },
      { title: 'Noir', price: '89.00', compare_at_price: '399.00', available: false },
    ] },
    { title: 'Coque', handle: 'coque', vendor: 'Nothing', variants: [
      { title: 'Default Title', price: '19.00', compare_at_price: null, available: true },
    ] },
  ] };
  const offres = parserShopify(json, { nom: 'Nothing EU', urlBase: 'https://eu.nothing.tech' });
  assert.equal(offres.length, 1);
  assert.equal(offres[0].prix, 99);
  assert.equal(offres[0].avant, 399);
  assert.equal(offres[0].url, 'https://eu.nothing.tech/products/phone-1');
  assert.equal(offres[0].type, 'boutique');
});

test('Amazon recherche : ASIN, prix, barré, vendeur, coupon, note', () => {
  const html = `
  <div data-component-type="s-search-result" data-asin="B012345678">
    <h2><a href="/dp/B012345678"><span>Casque Sony WH-1000XM5 Noir</span></a></h2>
    <img src="https://images.example/x.jpg">
    <span class="a-price"><span class="a-offscreen">49,99 €</span>
    <span class="a-price-whole">49<span class="a-price-decimal">,</span></span><span class="a-price-fraction">99</span></span>
    <span class="a-price a-text-price"><span class="a-offscreen">399,99 €</span></span>
    <span class="s-coupon-unclipped">Coupon 5,00 €</span>
    <span class="a-icon-alt">4,6 sur 5 étoiles</span>
    <div>Vendu par <a href="#">Boutique Tiers</a></div>
  </div>
  <div data-component-type="s-search-result" data-asin="B087654321">
    <h2><span>Produit sans barré</span></h2>
    <span class="a-price"><span class="a-price-whole">1 299</span><span class="a-price-fraction">00</span></span>
  </div>`;
  const offres = parserAmazon(html, { pays: 'fr' });
  assert.equal(offres.length, 2);
  assert.equal(offres[0].asin, 'B012345678');
  assert.equal(offres[0].prix, 49.99);
  assert.equal(offres[0].avant, 399.99);
  assert.equal(offres[0].vendeur, 'Boutique Tiers');
  assert.equal(offres[0].vendeurTiers, true);
  assert.equal(offres[0].coupon, 5);
  assert.equal(offres[0].note, 4.6);
  assert.equal(offres[0].url, 'https://www.amazon.fr/dp/B012345678');
  assert.equal(offres[1].prix, 1299);
  assert.equal(offres[1].avant, null); // sans barré : nourrit l'historique
});

test('Enseigne générique : JSON-LD Product', () => {
  const html = `<script type="application/ld+json">{"@type":"ItemList","itemListElement":[
    {"@type":"Product","name":"Perceuse Bosch 18V","brand":{"name":"Bosch"},
     "url":"/produit/perceuse","offers":{"@type":"Offer","price":"59.99","highPrice":"179.99"}}]}</script>`;
  const offres = parserEnseigne(html, { nom: 'Exemple', urlBase: 'https://exemple.fr/rayon' });
  assert.equal(offres.length, 1);
  assert.equal(offres[0].prix, 59.99);
  assert.equal(offres[0].avant, 179.99);
  assert.equal(offres[0].url, 'https://exemple.fr/produit/perceuse');
  assert.equal(offres[0].marque, 'Bosch');
});

test('robots.txt : Disallow respecté, Allow plus précis gagne', () => {
  const robots = 'User-agent: *\nDisallow: /products.json\nAllow: /products.json?limit=250\nDisallow: /admin/';
  assert.equal(robotsAutorise(robots, '/products.json'), false);
  assert.equal(robotsAutorise('', '/products.json'), true);
  assert.equal(robotsAutorise('User-agent: googlebot\nDisallow: /', '/products.json'), true);
  // Règles Shopify à joker : /*/recommendations ne ferme pas /products.json
  assert.equal(robotsAutorise('User-agent: *\nDisallow: /*/recommendations/products\nDisallow: /cart', '/products.json'), true);
});

import { parserOffresVendeursAmazon } from '../src/parsers.js';
test('autres vendeurs : occasion Warehouse extraite et triée', () => {
  const html = `<div id="aod-offer"><span class="a-offscreen">899,00 €</span><div id="aod-offer-heading">Neuf</div></div>
  <div id="aod-offer"><span class="a-offscreen">412,50 €</span><div id="aod-offer-heading">Occasion - Comme neuf</div><div id="aod-offer-soldBy"><a>Amazon Warehouse</a></div></div>`;
  const offres = parserOffresVendeursAmazon(html, { asin: 'B012345678', titre: 'Produit test' });
  assert.equal(offres.length, 2);
  assert.equal(offres[0].prix, 412.5);
  assert.match(offres[0].etat, /Occasion/);
});
