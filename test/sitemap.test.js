import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parserSitemap, estIndexSitemap, urlsFraiches } from '../src/sitemap.js';

const maintenant = Date.parse('2026-12-28T22:00:00Z');
const xml = `<?xml version="1.0"?>
<urlset>
 <url><loc>https://boutique.fr/products/frais</loc><lastmod>2026-12-28T21:30:00Z</lastmod></url>
 <url><loc>https://boutique.fr/products/vieux</loc><lastmod>2026-12-20T10:00:00Z</lastmod></url>
 <url><loc>https://boutique.fr/products/sans-date</loc></url>
</urlset>`;

test('sitemap : seules les pages fraîches non vues remontent', () => {
  const entrees = parserSitemap(xml);
  assert.equal(entrees.length, 3);
  const fraiches = urlsFraiches(entrees, { maintenant, fenetreMs: 6 * 3_600_000, vues: {} });
  assert.deepEqual(fraiches.map((e) => e.loc), ['https://boutique.fr/products/frais']);
  const dejaVues = urlsFraiches(entrees, {
    maintenant, fenetreMs: 6 * 3_600_000,
    vues: { 'https://boutique.fr/products/frais': Date.parse('2026-12-28T21:30:00Z') },
  });
  assert.equal(dejaVues.length, 0);
});

test('index de sitemaps reconnu', () => {
  assert.equal(estIndexSitemap('<sitemapindex><sitemap><loc>x</loc></sitemap></sitemapindex>'), true);
  assert.equal(estIndexSitemap(xml), false);
});
