# Standard product codes: review report

Generated 2026-12-13 by `scripts/standard-product-codes.py map` (see `scripts/README.md`).

## Source

- Export: `en.openfoodfacts.org.products.csv.gz` from https://static.openfoodfacts.org/data/en.openfoodfacts.org.products.csv.gz (redirect to the OFF S3 bucket), 1,566,842,284 bytes (1.57 GB gzip; the JSONL export was 14.1 GB and the Parquet export 7.9 GB, both over the 4 GB limit), Last-Modified 2026-12-12 10:18 UTC, downloaded once on 2026-12-13 with curl, SHA-256 `020f9174368a81cd90fa8240cc244224e867866bb55e4c2991e8d768512b86ee`, streamed by `extract` (line by line, never loaded into memory as a whole) and deleted afterwards.
- Licence: Open Food Facts database, Open Database License (ODbL) 1.0, https://world.openfoodfacts.org/data. `database/data/standard-product-codes.csv` is a derived database: it stays under the ODbL (share-alike) and its `source` column marks every row as derived from Open Food Facts (`openfoodfacts:category` = matched by OFF category tags, `openfoodfacts:name` = matched by the German product name).

## Method

1. Swiss subset of the export: `en:switzerland` in `countries_tags`, valid GTIN-13/GTIN-8 (UPC-A as EAN-13), no
   in-store code (prefixes 02, 04, 20–29; EAN-8 starting with 0 or 2), a product or generic name.
2. **category**: the OFF `categories_tags` contain a tag of `CATEGORY_TAGS` (a reviewed list of OFF taxonomy tags per
   standard product, checked against the subset); several standard products → the most specific tag (fewest
   products) wins, a tie is skipped.
3. **name** (only without a category match): a German product name (umlauts/German words, no French/Italian
   connectors) contains the standard name as whole words, is a simple name (no «mit», «und», «in», lists, at most 5
   words), the standard name is not too generic (`NAME_SKIP`) and the OFF categories agree with the app category of
   the standard product (`APP_CATEGORY_TAGS`).
4. Both: skipped when a tag (`EXCLUDE_TAGS`) or a word (`EXCLUDE_WORDS`) contradicts, the product is a prepared dish
   (`MEAL_TAGS`), fresh produce is processed (`PROCESSED_TAGS`, preserve brands), the product belongs to a family the
   app category does not allow (meat in a muesli, sweets in a spice …; `FAMILY_TAGS`, meat words of the name) or its
   name contains another standard product's name.
5. At most 5 codes per standard product, the most popular in Switzerland first (best `top-N-ch-scans-<year>` of the
   latest year in `popularity_tags`, then `unique_scans_n`).

- Swiss subset: 85027 products (`en:switzerland` in countries_tags, valid GTIN-13/GTIN-8, no in-store code, with a name).
- Standard products: 552; mapped: 274; codes kept: 1240 (max. 5 per product, most popular in Switzerland first).
- Review 2026-12-13 (after this run): 3 rows removed by hand from the CSV, now 1237 codes for 274 products:
  `0540100002059` and `0540101001358` (Bananen; GS1 prefix 05 = coupons, OFF data errors) and `8627593289036`
  (Vollkornbrot, Coop; prefix 862, doubtful). The script now skips the prefix 05 and `EXCLUDE_CODES`, so a rebuild
  keeps them out; this report and its sample still show the run before the review.

## Matching counts (all candidates before the top-5 cut)

- category: matched: 26584
- category: skipped, excluded tag: 721
- category: skipped, excluded word: 245
- category: skipped, names another standard product: 1510
- category: skipped, other product family: 343
- category: skipped, placeholder record: 1
- category: skipped, prepared dish: 151
- category: skipped, processed (fresh produce): 274
- name: ambiguous: 107
- name: matched: 156
- name: skipped, category does not agree: 1126
- name: skipped, composite name: 574
- name: skipped, excluded tag: 2
- name: skipped, excluded word: 3
- name: skipped, other product family: 1
- name: skipped, processed (fresh produce): 5

## Precision check

Every kept code is a row of a random sample, judged by reading the OFF name against the standard product (is a
package with this code a «<standard product>» for a shopper?). Two rounds on 2026-12-13:

1. First sample (60 codes, seed 613), before the last rule changes: **56 / 60 correct (93 %)**. Wrong: «Sucre très fin»
   as Puderzucker (caster sugar), pickled cucumbers (Hugo Reitzel) as Gurke, jarred asparagus tips as Spargeln, vegan
   sausages tagged seitan as Seitan. These four patterns were excluded afterwards (EXCLUDE_WORDS, PRESERVE_BRANDS,
   EXCLUDE_TAGS), so this sample no longer counts as independent.
2. Independent sample (50 codes, seed 1213, drawn after those fixes): **48 / 50 correct (96 %; 95 % Wilson interval
   ≈ 87–99 %)**. Wrong: see the table. Both patterns were excluded afterwards too (the final CSV no longer contains
   these two codes); the estimate is the one measured BEFORE that fix, i.e. conservative.

**Estimated precision: about 93–96 %** (expect roughly one wrong code in 20). Typical borderline cases that were
counted as correct: a close variant of the standard product (Coquillettes as Hörnli, Skyr-style Greek yogurt as
Griechischer Joghurt, a rosé as Wein, a flavoured buttermilk as Buttermilch). A wrong standard
code only pre-fills the product dialog («Standard»); the user overrides it by assigning the code to another product
(own codes win).

| Code | Standard product | OFF name | Brand | Method | OK |
|---|---|---|---|---|---|
| 7610198074788 | Äpfel | morceaux de pommes | Volg | category | ✗ apple pieces (dried/processed), not fresh apples |
| 7613404199084 | Kuchenteig | Kuchenteig | M Classic | category | ✓ |
| 4061459304220 | Broccoli | Broccoli Bimi |  | category | ✓ |
| 8076809513388 | Tomatensauce | Arrabbiata | Barilla | category | ✓ |
| 4104420180918 | Tomatenpüree | Tomatenmark zweifach konzentriert | Alnatura | category | ✓ |
| 8076809514439 | Hörnli | COQUILLETTES N°32 | Barilla | category | ✓ |
| 7613269460879 | Tortellini | Tortellini tre colori basilico (tricolores au basilic) | m classic | category | ✓ |
| 7610039000419 | Meersalz | Meersalz | Salz.ch | category | ✓ |
| 7610029140491 | Äpfel | Mela gala | Denner | category | ✓ |
| 7613269171522 | Kiwi | Kiwi new zealand | MIGROS | category | ✓ |
| 7623186685323 | Hüttenkäse | Cottage Cheese Nature | Migros | category | ✓ |
| 5099873090473 | Whisky | Whiskey | Brown-Forman Netherlands B.V. | category | ✓ |
| 7613312280683 | Ravioli | Tofu Ravioli | Migros | category | ✓ |
| 7610800016540 | Weisse Bohnen | Haricots séchés | Coop | category | ✓ |
| 5281117012536 | Sesam | TAHINA | al wadi | category | ✗ tahini (sesame paste), not sesame seeds |
| 7613312261767 | Cranberries | Cranberries | Sun Queen | category | ✓ |
| 7610200375339 | Raclettekäse | Raclette | Léger | category | ✓ |
| 4056489426196 | Laktosefreie Milch | Free From Lactose | Milbona | category | ✓ |
| 4104420112186 | Tiefkühlgemüse | Sommergemüse | Alnatura | category | ✓ |
| 3083680996136 | Mais (Dose) | Maïs Bio Français SSA 1/2 | Bonduelle | category | ✓ |
| 7613413794300 | Kokosflocken | Noix de coco râpé | Coop | category | ✓ |
| 7610200328076 | Sonnenblumenkerne | Organic  sunflower seeds | Migros Bio | category | ✓ |
| 7613404200599 | Pizzateig | Pizzateig | M-Classic Bake it! | category | ✓ |
| 7623186175503 | Ravioli | Fiori | Fiori | category | ✓ |
| 7627535124686 | Kondensmilch | Laid condensé | Coop Prix Garantie | category | ✓ |
| 10614594 | Emmentaler | Heumilch Emmentaler | Milsani | category | ✓ |
| 7613269419815 | Vollmilch | Vollmilch Lait entier Latte intero | MIGROS | category | ✓ |
| 7610807061895 | Tortellini | Tortellini Spinat Ricotta | Betty Bossi | category | ✓ |
| 7640129855735 | Salz | Himalaya Salz | FK | category | ✓ |
| 8715035110106 | Sojasauce | Sojasaus | Kikkoman | category | ✓ |
| 7613404555972 | Griechischer Joghurt | Yogos Nature | Yogos | category | ✓ |
| 4061459375992 | Apfelessig | Apfelessig | Aldi | category | ✓ |
| 7610029172799 | Muskatnuss | Noix de muscade | Denner | category | ✓ |
| 4056489476955 | Falafel | Bio Falafel original | Vemondo | category | ✓ |
| 7613312347843 | Puderzucker | Puderzucker | Migros Bio | category | ✓ |
| 7610071221261 | Muskatnuss | noce moscata polvere | Mccormick | category | ✓ |
| 4062300308466 | Babynahrung | Hippis | Hipp | category | ✓ |
| 4099200120621 | Crevetten | Cooked Shrimp | Almare | category | ✓ |
| 7613379673015 | Hefe | trockenhefe | Naturaplan | category | ✓ |
| 7610352400200 | Salami | Salame Classico | Ticinella | category | ✓ |
| 7617027948715 | Landjäger | Landjäger - Gendarmes | M Budget | name | ✓ |
| 4260397821121 | Tempeh | TEMPEH Soja-Tempeh Gyros-Gewürz | tempehmanufaktur | category | ✓ |
| 7613312406618 | Konfitüre | confiture Abricot bio | bïschofszell | category | ✓ |
| 4061462196744 | Rote Bohnen | Rote Kidney-Bohnen | Nature's Gold | category | ✓ |
| 7627534302207 | Thon | Rosa Thon Thon rosé Tonno rosa | Coop | category | ✓ |
| 7624841520928 | Basmatireis | Basmati | Coop | category | ✓ |
| 7610994000547 | Schoppenpulver | Bimbosan Bio-Prontosan |  | category | ✓ |
| 8005068002166 | Prosecco | Prosecco - Porto Leone | Porta Leone | category | ✓ |
| 7627536984425 | Fladenbrot | Fladenbrot | Coop | name | ✓ |
| 3279231500000 | Milchreis | Riz au Lait Vanille de Madagascar 2 x 160g | La Fermière | category | ✓ |

## Codes per standard product

| Standard product | Candidates | Kept | Top product (brand) |
|---|---|---|---|
| Ahornsirup | 39 | 5 | Ahornsirup Grad A (Alnatura) |
| Ananassaft | 22 | 5 | Jus d'ananas (Gold) |
| Äpfel | 24 | 5 | Pommes Gala II 60+ (Aldi) |
| Apfelessig | 45 | 5 | Kressi (Essig) |
| Apfelmus | 198 | 5 | Apfel Pomme Sans Sucres Ajoutés (Andros) |
| Apfelsaft | 123 | 5 | Jus de pomme (M Classic) |
| Appenzeller | 10 | 5 | Appenzeller (Lidl) |
| Aprikosen | 1 | 1 | Türkische Aprikosen () |
| Aufbackbrötli | 1 | 1 | Aufbackbrötli () |
| Avocado | 16 | 5 | avocat (Marque Repère) |
| Babynahrung | 119 | 5 | Nestle Baby Cereals Pyjama Apf Birne Cereal 250 G (Nestlé) |
| Backerbsen | 1 | 1 | Backerbsen (Alnatura) |
| Backpulver | 2 | 2 | Poudre à lever (Coop Prix Garantie) |
| Baguette | 3 | 3 | Baguette-Brötchen (Sinnack) |
| Balsamico | 75 | 5 | Aceto Balsamico Di Modena (Ponti) |
| Bananen | 28 | 5 | Banane (Coop) |
| Barbecuesauce | 49 | 5 | ORIGINAL BBQ SAUCE (BULL'S-EYE) |
| Basmatireis | 78 | 5 | Riz Parfumé Basmati (Migros) |
| Baumnüsse | 47 | 5 | Walnusskerne (Migros Bio) |
| Beeren (tiefgekühlt) | 24 | 5 | Wildheidelbeeren (Alnatura) |
| Bier | 396 | 5 | Birra Moretti (Birra Moretti) |
| Birnen | 2 | 2 | Poires (M-Budget) |
| Blätterteig | 55 | 5 | Puff pastry (Leisi) |
| Bouillon | 96 | 5 | Bouillon légumes (Knorr) |
| Bratwurst | 20 | 5 | Bratwurst Bio (Migros) |
| Brie | 19 | 5 | BRIE (M Budget) |
| Broccoli | 12 | 5 | Rosettes De Brocoli (Farmer's Best) |
| Brotaufstrich | 2 | 2 | Milky Way Brotaufstrich (Mars) |
| Bulgur | 15 | 5 | Boulgour (Migros) |
| Butter | 233 | 5 | Le beurre de crème pasteurisée (BO Butter GmbH) |
| Buttermilch | 17 | 5 | Babeurre acidulé Fraise () |
| Camembert | 40 | 5 | French CAMEMBERT Classic (Milbona) |
| Cashewnüsse | 117 | 5 | BIO CASHEWNÜSSE (Coop naturaplan) |
| Cervelat | 59 | 5 | Cervelats (M-Classic) |
| Champignons | 28 | 5 | Champignons de paris (MAJESTIC) |
| Chiasamen | 32 | 5 | Chiasamen Graines de chia Semi di chia (Migros BIO) |
| Chicken Nuggets | 52 | 5 | chicken nuggets (Coop) |
| Chips | 512 | 5 | vaya BEAN SALT SNACK (ZWEIFEL) |
| Cola | 170 | 5 | Coca-Cola Zero 500ml (COCA-COLA SERVICES SA/NV) |
| Cornflakes | 53 | 5 | Cornflakes (Coop) |
| Cracker | 2 | 2 | Il Cracker Senza Granelli di Sale in Superficie (Gran Pavesi) |
| Cranberries | 28 | 5 | Cranberries (Coop naturaplan) |
| Crevetten | 140 | 5 | Crevettes Prix Garantie ASC (Coop Prix Garantie) |
| Curry | 13 | 5 | Golden Curry - Relevé (S&B) |
| Datteln | 25 | 5 | Dattel Khudri (Mekka) |
| Dinkelflocken | 1 | 1 | Dinkelflocken Großblatt (Alnatura) |
| Dinkelmehl | 14 | 5 | UrDinkel Mehl (Coop naturaplan) |
| Dörrfrüchte | 1 | 1 | Dörrfrüchte Pflaumen (Alnatura) |
| Edamame | 17 | 5 | Edamame (M Classic) |
| Eier | 291 | 5 | Prix Garantie Pic-Nic Eier (Coop prix garantie) |
| Eistee | 303 | 5 | Ice Tea (Migros) |
| Emmentaler | 25 | 5 | Heumilch Emmentaler (Milsani) |
| Energy Drink | 139 | 5 | Energy Drink (Red Bull) |
| Erbsen | 1 | 1 | Grüne Erbsen (Migros Bio) |
| Erdnussbutter | 126 | 5 | Erdnussmus fein (Alnatura) |
| Erdnüsse | 89 | 5 | Erdnüsse geröstet und gesalzen (ültje) |
| Essig | 118 | 5 | Rice Vinegar (Saitaku) |
| Essiggurken | 90 | 5 | Cornichon (Chirat) |
| Falafel | 60 | 5 | Falafel (Karma) |
| Feta | 51 | 5 | Feta (Migros BIO) |
| Fischstäbchen | 36 | 5 | Batonnnets de poisson (M-Budget) |
| Fladenbrot | 3 | 3 | Fladenbrot (Migros) |
| Fleischbouillon | 25 | 5 | Hühnerbouillon / Bouillon de poule (Knorr) |
| Fleischkäse | 5 | 5 | Fleischkäse Terra Natura (Maestrade) |
| Fonduemischung | 37 | 5 | Fondue Moitié-Moitié (Coop) |
| Frischkäse | 103 | 5 | Philadelphia Original cream cheese (Philadelphia) |
| Frühlingsrollen | 48 | 5 | Vietnamese Mini Springrolls (Karma) |
| Gemahlene Mandeln | 18 | 5 | Amandes moulues (Delicia) |
| Gemüsebouillon | 100 | 5 | Bouillon vegetables (Coop naturaplan) |
| Gin | 25 | 5 | Bio Gin (Organic) |
| Glace | 615 | 5 | Gruvi Pistacchio (Sammontana) |
| Glühwein | 1 | 1 | Roter Glühwein () |
| Gnocchi | 91 | 5 | Kartoffelgnocchi (M-Budget) |
| Gouda | 24 | 5 | Gouda (Milsani) |
| Grana Padano | 46 | 5 | Käse, Grana Padano gerieben (Coop) |
| Griechischer Joghurt | 92 | 5 | Yogos Nature (Yogos) |
| Griess | 7 | 5 | Getreide: Hartweizengries (Zwicky) |
| Grissini | 56 | 5 | Snac grissini (Coop) |
| Gruyère | 70 | 5 | Le Gruyère râpé (Migros) |
| Guacamole | 29 | 5 | GUACAMOLE AVOCADOCREME (Chef Select) |
| Guetzli | 1524 | 5 | Shortbread Highlanders (Walkers) |
| Gummibärchen | 38 | 5 | Haribo Goldbären (Haribo) |
| Gurke | 6 | 5 | Bio concombre (Migros) |
| Hackfleisch | 7 | 5 | Hackfleisch light (MIGROS) |
| Haferflocken | 83 | 5 | Schweizer Haferflöckli (Migros Bio) |
| Hafermilch | 95 | 5 | Unsweetened Oat Drink (Danone Belux nv) |
| Halbrahm | 1 | 1 | Halbrahm (Coop) |
| Halbweissbrot | 3 | 3 | Halbweissbrot (Coop Prix Garantie) |
| Halloumi | 20 | 5 | Halloumi (Taverna) |
| Haselnüsse | 65 | 5 | Noisettes (Coop) |
| Haselnussmus | 2 | 2 | Nocciola 100% (Damiano) |
| Hefe | 27 | 5 | Bakery yeast (Migros) |
| Honig | 532 | 5 | Blütenhonig (M Budget) |
| Hörnli | 3 | 3 | COQUILLETTES N°32 (Barilla) |
| Hummus | 149 | 5 | Bio hummus nature (Coop) |
| Hundefutter | 1 | 1 | Mini bites - i love my dog (Multifit) |
| Hüttenkäse | 82 | 5 | Cottage Cheese Nature (HIRZ) |
| Instant-Nudeln | 64 | 5 | SHIN RAMYUN kpoptészta (NONGSHIM) |
| Jasminreis | 31 | 5 | Bio perfume rice (Coop) |
| Joghurt | 1614 | 5 | Skyr Icelandic Style (You) |
| Kaffee | 348 | 5 | Incarom Original (Incarom) |
| Kaffeebohnen | 39 | 5 | Café Chicco d‘Oro Tradition - Bohnen (6828 Balerna) |
| Kaffeekapseln | 189 | 5 | incarom latte (Nescafé Dolce Gusto) |
| Kakaopulver | 54 | 5 | Bio Cacao (Naturaplan coop) |
| Kapern | 1 | 1 | Capers (Condy) |
| Kartoffeln | 69 | 5 | Pomme de terre suisses fermes à la cuisson (Migros Bio) |
| Käse | 951 | 5 | Cottage Cheese Nature (Migros) |
| Katzenfutter | 6 | 5 | HFC CompleteMaquereau avec Patates Douces (Almo Nature) |
| Ketchup | 164 | 5 | Tomato Ketchup (Heinz) |
| Kichererbsen | 79 | 5 | Kichererbsen (Alnatura) |
| Kiwi | 2 | 2 | Kiwi new zealand (MIGROS) |
| Knäckebrot | 52 | 5 | Gluten Free Sesame & Sea Salt (wasa) |
| Kochschokolade | 4 | 4 | Nestlé dessert Noir (Nestlé) |
| Kokosflocken | 13 | 5 | Noix de coco rapée (Coop) |
| Kokosmilch | 5 | 5 | Lait de coco () |
| Kokosöl | 47 | 5 | Kokosöl (Alnatura) |
| Kondensmilch | 4 | 4 | Kondensmilch gezuckert (Migros) |
| Konfitüre | 605 | 5 | Extra Fit & Well Fraises (Migros) |
| Kräutersalz | 1 | 1 | Kräutersalz (Coop) |
| Kreuzkümmel | 4 | 4 | Cumin grain (Coop) |
| Kuchenteig | 30 | 5 | Pâte à gâteau brisée (Anna’s Best) |
| Kürbiskerne | 31 | 5 | Pumpkin Seeds (Bio Coop) |
| Lachs | 100 | 5 | Wildlachs (Pelican) |
| Laktosefreie Milch | 21 | 5 | Milch 1.5% (Migros-Genossenschafts-Bund) |
| Landjäger | 9 | 5 | Landjäger (Bell) |
| Lasagneblätter | 13 | 5 | Lasagne all'Uovo n.199 (Barilla) |
| Lebkuchengewürz | 1 | 1 | Lebkuchengewürz (Migros Delica) |
| Limonade | 49 | 5 | Fever-Tree Premium Ginger Beer (Fever-Tree) |
| Linsen | 80 | 5 | Lentilles vertes (Delica) |
| Magermilch | 10 | 5 | Lait écrémé (Léger) |
| Magerquark | 51 | 5 | Magerquark (Budget) |
| Mais (Dose) | 70 | 5 | Maïs Bio Français SSA 1/2 (Bonduelle) |
| Maizena | 9 | 5 | Maizena Reine Maisstärke (MAIZENA) |
| Mandelmilch | 50 | 5 | Mandeldrink (My Vay) |
| Mandelmus | 32 | 5 | Mandelmus braun (ALNATURA) |
| Mandeln | 84 | 5 | BIO Almonds (Coop Naturalplan) |
| Mango | 1 | 1 | Mango würfel (Naturaplan) |
| Margarine | 119 | 5 | Becel Classic, reich an Omega 3 (Becel) |
| Marzipan | 48 | 5 | Marzipan Zartbitte (Alnatura) |
| Mascarpone | 33 | 5 | Mascarpone (M-Budget) |
| Mayonnaise | 157 | 5 | Mayonaise (Nestlé) |
| Meersalz | 35 | 5 | FLEUR DE SEL (Le Saunier de Camargue) |
| Mehl | 217 | 5 | Weissmehl (M-Classic) |
| Meringues | 41 | 5 | Meringues (Migros) |
| Milch | 357 | 5 | Milch Drink UHT 1,5% Milchfett (Valflora) |
| Milchdrink | 1 | 1 | Erdbeer MilchDrink (Edeka) |
| Milchreis | 30 | 5 | Riz au lait vanille (M-Classic) |
| Mineralwasser | 254 | 5 | Evian Mineralwasser, PET, 1.5L (Evian) |
| Mozzarella | 210 | 5 | Mozzarella (Galbani) |
| Müesli | 528 | 5 | Waldbeere-Hafer-Crunchy (Alnatura) |
| Muskatnuss | 13 | 5 | Muskatnüsse gemahlen (Delica) |
| Naturjoghurt | 98 | 5 | Yogos Nature (Migros) |
| Nektarinen | 1 | 1 | Nektarinen gelbfleischig (Migros) |
| Nelken | 1 | 1 | Nelken (Delica) |
| Nudeln | 134 | 5 | Nudeln Trofie (Barilla) |
| Nüsslisalat | 2 | 2 | nüsslisalat (Migros) |
| Nutella | 153 | 5 | Nutella 750g (Ferrero) |
| Oliven | 272 | 5 | Olives grecques Kalamata (Migros) |
| Olivenöl | 390 | 5 | Olivenöl extra vergine (Filippo Berio) |
| Orangen | 16 | 5 | Oranges blondes (Migros) |
| Orangensaft | 214 | 5 | Orangensaft (M Classic) |
| Ovomaltine | 1 | 1 | Ovomaltine Original ohne Zuckerzusatz (Ovomaltine) |
| Panettone | 180 | 5 | San Antonio Panettone (Migros) |
| Paniermehl | 6 | 5 | Paniermehl (M Classic) |
| Paprika | 25 | 5 | Paprika Doux (Delica) |
| Parmesan | 43 | 5 | Parmigiano Reggiano (cucinanobile) |
| Passata | 31 | 5 | passata (Alnatura) |
| Pelati | 32 | 5 | Pomodori pelati TRITURATI (LONGOBARDI) |
| Penne | 80 | 5 | Rigatoni Penne Rigate Nº73 (Barilla) |
| Pesto | 198 | 5 | Pesto Rosso 200g (Barilla) |
| Pfeffer | 21 | 5 | Pfeffer Schwarz körnig (Migros) |
| Pfefferminztee | 5 | 5 | Pfefferminztee (Migros bio) |
| Pfirsiche | 1 | 1 | Pfirsiche Gelbfleischig Astoria (Nectalia cieza S.L.) |
| Pinienkerne | 15 | 5 | Pinienkerne (bella) |
| Pistazien | 49 | 5 | Pistachios (Wonderful - The Wonderful Company) |
| Pizzateig | 52 | 5 | pizzateig (Migros) |
| Polenta | 1 | 1 | Polenta du paysan () |
| Pommes frites | 8 | 5 | Offen frites léger (M Classic) |
| Popcorn | 105 | 5 | Popcorn Mais (Alnatura) |
| Pouletbrust | 24 | 5 | Pouletbrust Curry (Coop) |
| Pralinés | 136 | 5 | Ragusa Classique (Camille Bloch) |
| Prosecco | 12 | 5 | Prosecco extra dry (Coop naturaplan Bio - Raphael Dal Bo) |
| Puderzucker | 9 | 5 | Puderzucker (M Classic) |
| Punsch | 1 | 1 | Frucht Punsch Holunder (Alnatura) |
| Quark | 52 | 5 | Bio quark (Naturaplan) |
| Quinoa | 62 | 5 | Quinoa tricolore (Coop) |
| Raclettekäse | 47 | 5 | Plateau Raclette (RichesMonts) |
| Rahm | 189 | 5 | valdlora (Valflora) |
| Rapsöl | 65 | 5 | Rapsöl (IP-Suisse) |
| Räucherlachs | 174 | 5 | Wildlachs Sockeye (Migros) |
| Räuchertofu | 14 | 5 | Uzené tofu (Vemondo) |
| Ravioli | 61 | 5 | Gemüse Ravioli (Alnatura) |
| Reibkäse | 35 | 5 | Mélange de fromages pour pizza, gratin (M Budget) |
| Reis | 216 | 5 | Sushi Rice (Saitaku) |
| Reismilch | 53 | 5 | Reis (Alnatura) |
| Reiswaffeln | 101 | 5 | vollkornreiswaffeln (M Classic) |
| Ricotta | 21 | 5 | RICOTTA (SAPORI D'ITALIA) |
| Rindshackfleisch | 4 | 4 | Rindshackfleisch (Coop) |
| Risottoreis | 24 | 5 | Riz CARNAROLI (Migros) |
| Rivella | 1 | 1 | Rivella ROT (Rivella) |
| Rohschinken | 78 | 5 | Bündner Rohschinken (Migros) |
| Rohzucker | 24 | 5 | Béghin Say : La Perruche : Brauner Rohrzucker (Béghin Say) |
| Rosinen | 47 | 5 | Sultaninen (Coop) |
| Rösti | 68 | 5 | Rösti (Naturaplan) |
| Rote Bohnen | 16 | 5 | Rote Kidneybohnen (M Classic) |
| Rote Linsen | 19 | 5 | Red lentils (Migros Bio) |
| Rotwein | 132 | 5 | Rocca Alata Amarone Della Valpolicella 2013 (Cadis 1898) |
| Ruchbrot | 7 | 5 | Ruchbrot (Coop Prix Garantie) |
| Rüebli | 30 | 5 | Carottes lavées (Betty Bossi) |
| Rum | 13 | 5 | Carta Blanca (Bacardi) |
| Salami | 160 | 5 | Salami (M-Budget) |
| Salatsauce | 300 | 5 | French Dressing (ELSA) |
| Salz | 45 | 5 | Sel 1 kg (JuraSel) |
| Sauce Hollandaise | 20 | 5 | Hollandaise (Thomy) |
| Sauerrahm | 18 | 5 | Sauerrahm (Valflora) |
| Sbrinz | 2 | 2 | Qualité & Prix Sbrinz Grated (Coop) |
| Schinken | 112 | 5 | Jambon Le Prestige (Del maitre) |
| Schinkenwürfeli | 2 | 2 | VORDER-SCHINKENWÜRFELI (MIGROS) |
| Schoggidrink | 32 | 5 | Choco Drink (M-Classic) |
| Schokolade | 1366 | 5 | CHOCOLAT NOIR BIO 87% DE CACAO TRINITARIO (naturaplan) |
| Schoppenpulver | 138 | 5 | Aptamil Junior 12+ Milupa 800 Gr, 1 Boîte (milupa) |
| Seitan | 19 | 5 | Seitan (Migros Bio) |
| Sekt | 60 | 5 | Carta Nevada šumivé víno (FREIXENET) |
| Senf | 232 | 5 | Senf - Mild (Nestlé) |
| Sesam | 28 | 5 | Sesam ungeschält (Alnatura) |
| Sirup | 373 | 5 | Sirop au goût Grenadine rouge (Morand) |
| Sojamilch | 60 | 5 | Milch Soya (Alnatura) |
| Sojasauce | 76 | 5 | Sojasaus (Kikkoman) |
| Sonnenblumenkerne | 31 | 5 | Organic  sunflower seeds (Migros Bio) |
| Sonnenblumenöl | 42 | 5 | Sunflower oil (M Classic) |
| Spaghetti | 124 | 5 | Spaghetti Nº5 (Barilla) |
| Spargeln | 18 | 5 | Spargelstangen (Freshona) |
| Spätzli | 45 | 5 | Spätzli aux légumes (Coop Betty Bossi) |
| Speck | 31 | 5 | Speckwürfeli (Migros Bio) |
| Speckwürfeli | 1 | 1 | Speckwürfeli (Qualité Suisse) |
| Spinat (tiefgekühlt) | 31 | 5 | Rahmspinat /epinards a la creme (Bio+) |
| Suppe | 411 | 5 | Gazpacho Original (Alvalle) |
| Süssstoff | 72 | 5 | Stevia Sweet Crystal : Sans Calories (Assugrin) |
| Tagliatelle | 35 | 5 | Tagliatelle n.16 (Barilla) |
| Tee | 484 | 5 | PURE GREEN TEA (TWININGS) |
| Teigwaren | 490 | 5 | Dinkel-Vollkorn Drelli (Bio Organic) |
| Tempeh | 22 | 5 | TEMPEH Soja-Tempeh Gyros-Gewürz (tempehmanufaktur) |
| Tequila | 4 | 4 | Tequila Gold (Sierra) |
| Tête de Moine | 21 | 5 | Tête de Moine (Migros) |
| Thon | 256 | 5 | THON ROSE (MIGROS) |
| Tiefkühlgemüse | 99 | 5 | Haricots verts suisses extra-fins (Coop) |
| Tiefkühlpizza | 60 | 5 | Pizza Vegetale (Alnatura) |
| Tilsiter | 8 | 5 | Tilsiter à la crème bio () |
| Toastbrot | 155 | 5 | Toast Vollkorn / Complet / Integrale (Migros) |
| Tofu | 60 | 5 | Tofu geräuchert (Migros Bio) |
| Tomaten | 63 | 5 | TOMATE SNACK DATTES (Migros) |
| Tomatenpüree | 33 | 5 | Tomatenpurée (M-Classic) |
| Tomatensauce | 231 | 5 | barilla Basilicosaus (Barilla) |
| Tonic Water | 22 | 5 | Schweppes Indian Tonic (Schweppes) |
| Tortellini | 66 | 5 | Tortellini tre colori basilico (tricolores au basilic) (m classic) |
| Tortillas | 10 | 5 | Big Tortillas (6 Stück) (Pancho Villa) |
| Trinkschokolade | 105 | 5 | Caotina Original (Caotina) |
| Trockenfleisch | 124 | 5 | Beef jerky (M Budget) |
| Vanillecreme | 12 | 5 | Creme Dessert Vanille (Migros) |
| Vanillezucker | 16 | 5 | Alnatura Bourbon Vanillezucker (Alnatura) |
| Vodka | 32 | 5 | Żołądkowa Gorzka (Żołądkowa Gorzka) |
| Vollkornbrot | 6 | 5 | Körniges Vollkornbrot () |
| Vollkornmehl | 3 | 3 | Farine de blé complète - T150 (Francine) |
| Vollkornteigwaren | 5 | 5 | Vollkorn Farfalle (Alnatura) |
| Vollmilch | 96 | 5 | Lait entier (Migros) |
| Wein | 797 | 5 | Vin rosé (Maison Gilliard) |
| Weisse Bohnen | 23 | 5 | Weisse Riesen-Bohnen (Migros) |
| Weisswein | 44 | 5 | Epicuro () |
| Whisky | 49 | 5 | Whisky 40% (JAMESON) |
| Wienerli | 5 | 5 | Mini Wini Würstchenkette (Meica) |
| Zimt | 19 | 5 | Zimt (Migros Bio) |
| Zitronen | 8 | 5 | Bio - Lemons (Migros) |
| Zitronensaft | 32 | 5 | Zitronensaft (Sicilia) |
| Zwieback | 59 | 5 | Zwieback Classic (Roland) |

## Unmatched standard products (278)

Abfallmarken, Abfallsäcke, Abwaschlappen, Abwaschmittel, Adventskalender, Allzweckreiniger, Alufolie, Amaranth, Ameisengift, Ananas, Anzündhilfe, Apérogebäck, Aromat, Asia-Nudeln, Aubergine, Aufschnitt, Backpapier, Badeschaum, Badreiniger, Balsamico bianco, Basilikum, Batterien, Beeren, Blaukraut, Bleistifte, Blumen, Blumenerde, Blumenkohl, Bodylotion, Bratensauce, Brätkügeli, Brennholz, Brennpaste, Brillenputztücher, Brombeeren, Brot, Brötli, Buchweizenmehl, Burger, Burgerbrötli, Cherrytomaten, Chicorée, Chili, Chiliflocken, Chinakohl, Cocktailsauce, Couscous, Couverts, Couverture, Crème fraîche, Deo, Destilliertes Wasser, Dill, Druckerpapier, Dübel, Dünger, Duschmittel, Earl Grey, Ebly, Eierfarben, Eisbergsalat, Eiswürfel, Endivien, Entkalker, Erdbeeren, Feigen, Fenchel, Feuchtes WC-Papier, Feuchttücher, Feuerzeug, Fisch, Fischfilet, Flammkuchenteig, Fleisch, Fleischersatz, Frischhaltefolie, Früchte, Frühlingszwiebeln, Gallseife, Geburtstagskarten, Gefrierbeutel, Gehackte Tomaten, Gelierzucker, Gemahlene Haselnüsse, Gemüse, Geschenkbändeli, Geschenkpapier, Geschirrspültabs, Geschirrtücher, Geschnetzeltes, Gesichtscreme, Ginger Ale, Gipfeli, Glasnudeln, Glühbirnen, Granatapfel, Grapefruit, Grillkäse, Grillkohle, Grüne Bohnen, Gummihandschuhe, Haarschaum, Haferrahm, Hagelzucker, Halbweissmehl, Halsbonbons, Handcreme, Haushaltspapier, Heidelbeeren, Himbeeren, Hustensirup, Imprägnierspray, Ingwer, Insektenspray, Javelwasser, Joghurt (vegan), Johannisbeeren, Kabelbinder, Kaffeerahm, Kalbfleisch, Kamillentee, Kardamom, Karotten, Katzenmilch, Katzenstreu, Kerzen, Kinderzahnbürste, Kirschen, Klarspüler, Klebband, Knoblauch, Knöpfli, Kohlrabi, Kompostsäckli, Kopfsalat, Koriander, Kosmetiktücher, Kräuter, Kresse, Kuchen, Kühlelemente, Kürbis, Lauch, Leberpain, Lichterkette, Limetten, Lollo, Magnesium, Maiskolben, Malerklebeband, Mandarinen, Mandelblättchen, Mangold, Marroni, Maultaschen, Mehrfachstecker, Melone, Minze, Mottenschutz, Mundwasser, Mürbeteig, Natron, Noriblätter, Notizblock, Nuggi, Nüsse, Ofenreiniger, Öl, Oregano, Panaché, Peperoni, Peterli, Petersilie, Pflaster, Pilze, Pitabrot, Pizzakäse, Plätzli, Poulet, Pouletflügeli, Pouletschenkel, Putzessig, Radiergummi, Radieschen, Randen, Rasierklingen, Raumduft, Regeneriersalz, Rettich, Rindfleisch, Rosenkohl, Rosmarin, Rote Zwiebeln, Ruchmehl, Rucola, Salat, Salbei, Salsa, Salzstangen, Sardinen, Saucenrahm, Sauerkraut, Schalotten, Scheuermilch, Schmelzkäse, Schmerztabletten, Schnittlauch, Schnitzel, Schoggihase, Schupfnudeln, Schwämme, Schwarze Bohnen, Schweinefleisch, Schweinsfilet, Seife, Sellerie, Servietten, Shampoo, Siedfleisch, Slipeinlagen, Sonnencreme, Spinat, Spülmaschinenreiniger, Spülmaschinensalz, Spülung, Stangensellerie, Staubsaugersäcke, Steak, Sternanis, Süsskartoffeln, Tampons, Taschentücher, Teelichter, Thymian, Tortilla Chips, Trauben, Traubenzucker, Trockenhefe, Vegi-Aufschnitt, Vegi-Burger, Vegi-Hack, Vegi-Nuggets, Vegi-Schnitzel, Vogelfutter, Vollrahm, Waschmittel, Wasser, Wassermelone, Wattepads, Wattestäbchen, WC-Bürste, WC-Ente, WC-Papier, WC-Reiniger, WC-Steine, Weichspüler, Weihnachtsbaum, Weihnachtskarten, Weissbrot, Weisskohl, Weissleim, Weissmehl, Windeln, Wirz, Zahnbürste, Zahnpasta, Zahnseide, Zahnstocher, Zigerstöckli, Zimtstangen, Zopf, Zopfmehl, Zucchetti, Zucker, Zuckermais, Zündhölzer, Zwetschgen, Zwiebeln

## Random sample (20 kept codes, seed 2026)

| Code | Standard product | OFF name | Brand | Method | OK |
|---|---|---|---|---|---|
| 12145188 | Jasminreis | Jasmin Reis | Le Dragon | category | |
| 90162602 | Energy Drink | Red Bull Energy Drink | Red Bull | category | |
| 7613404200599 | Pizzateig | Pizzateig | M-Classic Bake it! | category | |
| 7613312306123 | Kaffeebohnen | Espresso en grains | Migros Bio | category | |
| 8076809523547 | Pesto | Pesto Rosso 200g | Barilla | category | |
| 7610900234769 | Raclettekäse | Raclette pure selection | Emmi | category | |
| 6163724087970 | Halbweissbrot | Halbweissbrot | Migros | name | |
| 7627534165673 | Ruchbrot | Ruchbrot | Coop Prix Garantie | name | |
| 7610827598166 | Dinkelmehl | Farina di spelta bianca | Qualité & Prix | category | |
| 8076809514439 | Hörnli | COQUILLETTES N°32 | Barilla | category | |
| 4099200423630 | Zitronen | Citrons |  | category | |
| 7610807057287 | Kuchenteig | BIO KUCHENTEIG | naturaplan | category | |
| 7610071227508 | Kreuzkümmel | Kreuzkümmel gemahlen | McCormick | category | |
| 7613269184966 | Beeren (tiefgekühlt) | Framboise | M Budget | category | |
| 7610161127886 | Mayonnaise | Mayonnaise suisse Hugo | Hugo Reitzel | category | |
| 7613312365946 | Lachs | Wildlachs | Pelican | category | |
| 8715700208602 | Barbecuesauce | ORIGINAL BBQ SAUCE | BULL'S-EYE | category | |
| 4099200413433 | Bouillon | Gemüsebuillon | Nature Active Bio | category | |
| 7610200040503 | Sonnenblumenöl | Sunflower oil | M Classic | category | |
| 8715700017006 | Ketchup | Tomato Ketchup | Heinz | category | |
