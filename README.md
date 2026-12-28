# Prix de Muse

Détecteur d'erreurs de prix **anti-bruit**, en vrai scraping autonome, Node.js zéro dépendance.
Il tourne sur ton PC, lit les pages publiques lui-même, et construit **son propre historique
de prix**. Aucune API tierce, aucune clé, **on ne dépend ni de Keepa ni de CamelCamelCamel**.

## Le principe

Les autres bots relaient : une chaîne Telegram, un flux Camel, un prix barré que le site
peut gonfler. Ici, le cœur est un scraper :

1. **Amazon en direct** : offres du jour, coupons, recherches par mots-clés triées par prix
   croissant (les erreurs remontent en premier), Warehouse/seconde main. Extraction ASIN,
   titre, prix, prix barré, vendeur, coupon, note, image. Pays fr/de/it/es configurables.
2. **Historique maison** : chaque relevé est stocké en local (`data/historique.json`).
   La référence d'un produit = **médiane de nos relevés précédents** du même ASIN.
   Une chute contre cette médiane, c'est un vrai prix passé qui s'effondre : preuve 3/3.
   Le prix barré du site ne sert qu'en attendant d'avoir assez de relevés (3 minimum).
   C'est notre propre Keepa, construit au fil des passages, gratuitement.
3. **Variantes isolées** : une couleur/taille à moitié prix de ses sœurs dans la même page,
   signal classique d'erreur Amazon, détectée sans historique.
4. **Sources humaines** en renfort : Dealabs/mydealz/Chollometro (RSS), chaînes Telegram
   publiques. Des gens qui signalent une erreur, c'est une preuve 2/3.
5. **Boutiques Shopify** (`/products.json`, robots.txt respecté) et **enseignes génériques**
   (URL de rayon + extraction JSON-LD/microdata) : ajouter un site = une ligne de config.

## Anti-bruit : ce qui change

Ton bot actuel alerte dès −50 %, sans gain minimum : ~935 alertes/jour, des cuillères à
8,63 € au milieu des vraies erreurs. Ici :

- **Seuils par source** : historique maison ≥ 50 % vs médiane, humain ≥ 55 %,
  boutiques/prix barré ≥ 70 %, catégories à prix gonflés (mode, chaussures, jeux) ≥ 85 %.
- **Gain minimum 25 €**, sauf remise ≥ 90 % ou erreur confirmée par des humains.
- **Score de preuve** : historique (3) > humain (2) > prix barré seul (1).
  Prix barré seul sans marque cherchée = rejeté, même à −80 %.
- Blacklist (coque, cover, ebook, poster...), marques cherchées configurables,
  mots-clés favoris avec seuil abaissé à 30 % pour ce que TU cherches.
- **Déduplication persistante 48 h**, ré-alerte si baisse supplémentaire de 20 %.
- Niveaux : **urgent** (≥ 85 % et gain ≥ 60 €), **fort** (≥ 70 %), normal sinon.
  Tri par score = gain × remise × preuve. Les bonnes idées de ton bot actuel sont gardées :
  vérification avant alerte, tri par niveau de remise, dédup — sans copier son code.

## Lancer sur Windows

Node.js ≥ 20 (https://nodejs.org), puis dans le dossier :

```
node src\main.js --sources        :: état des sources
node src\main.js --once --dry-run :: un passage, alertes en console seulement
node src\main.js --watch          :: boucle continue, cadences par source
npm test                          :: les tests
```

Par défaut **dry-run console** : rien n'est envoyé, les alertes ne sont pas marquées
comme vues — mais l'historique, lui, apprend à chaque passage, même en dry-run.
Les premiers jours, le bot construit ses médianes ; il devient vraiment bon quand
l'historique a quelques jours de recul sur tes recherches.

Alertes Discord : crée un salon **« prix-de-muse »**, un webhook dessus, copie
`.env.example` en `.env` et mets l'URL dans `DISCORD_WEBHOOK_URL`, puis `--watch`
sans `--dry-run`. Sans webhook, tout reste en console.

Réglages dans `config.json` : seuils, gain minimum, recherches Amazon (mots-clés,
pays, Warehouse), boutiques Shopify, enseignes, canaux Telegram, favoris
(ex. `["technics az100", "devialet gemini"]`).

## Cadence et blocages : tenir dans la durée

- Amazon : une page toutes les 4 à 8 secondes (aléatoire), passages toutes les 15 minutes.
  C'est ton IP résidentielle : la cadence est faite pour ne pas la griller.
- **Captcha ou refus (403/429) = arrêt propre de la source**, backoff exponentiel
  (1 h, 2 h, 4 h... max 24 h), reprise automatique après pause.
  Aucun contournement de captcha, aucune rotation d'IP ou de proxy.
- Shopify/enseignes : robots.txt respecté, ~1 requête/4 s par site.

## Limites honnêtes

- Amazon bloque parfois les robots, surtout depuis une IP datacenter (serveur, VPN).
  Depuis ton PC, IP résidentielle, ça passe beaucoup mieux — mais un blocage reste
  possible : le bot se met alors en pause au lieu de forcer, et les autres sources
  continuent. Si Amazon te bloque souvent, baisse la cadence (`cadencesSecondes.amazon`)
  et réduis les recherches.
- L'historique maison ne vaut que pour les produits que le bot relit souvent :
  tes recherches Amazon et les pages deals. Un produit jamais vu n'a pas de médiane,
  il est jugé sur prix barré + marque, donc plus sévèrement.
- Prix hors frais de port, stock non garanti. Vendeur tiers anormalement bas =
  alerte marquée « prudence » : ça peut être une erreur, ou un vendeur fantôme.
- Une erreur de prix peut être annulée par le vendeur : commande, attends l'expédition
  avant de revendre quoi que ce soit.

## Arborescence

```
config.json        seuils, sources, recherches Amazon, marques, favoris
.env.example       webhook Discord du salon « prix-de-muse » (aucun secret livré)
src/main.js        CLI : --once, --watch, --sources, --dry-run
src/engine.js      anti-bruit : seuils, gain, preuve, niveaux, score
src/history.js     historique maison : médianes, variantes isolées
src/sources.js     scrapers Amazon, RSS, Telegram, Shopify, enseignes + backoff
src/parsers.js     parsers purs testés sur fixtures HTML
src/store.js       dédup persistante + état de backoff (data/*.json, ignorés par git)
src/notify.js      console et webhook Discord
test/              node:test, zéro dépendance
```
