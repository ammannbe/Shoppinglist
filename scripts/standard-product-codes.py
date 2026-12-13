#!/usr/bin/env python3
"""Standard product codes from the Open Food Facts data export (ODbL), see scripts/README.md.

Two steps, both offline and with the standard library only (run with `python3 -I`):

  extract  streams the CSV export (en.openfoodfacts.org.products.csv.gz, tab separated, ~1.6 GB gzip) and writes
           the products sold in Switzerland (`en:switzerland` in countries_tags) with a valid GTIN-13/GTIN-8 that is
           no in-store code and a name to a small TSV (never the whole export in memory).
  map      maps that TSV to the app's standard products (database/data/standard-products.csv) and writes
           database/data/standard-product-codes.csv (code, standard_product_name, brand, source) plus the review
           report docs/standard-product-codes-report.md.

Mapping (quality over quantity):
  1. category: the product's OFF categories_tags contain a tag of CATEGORY_TAGS for exactly one standard product
     (when several match, the most specific tag, i.e. the one with the fewest products, decides; a tie is
     ambiguous and skipped). EXCLUDE_TAGS drop products carrying a tag that contradicts the standard product.
  2. name: no category match, but a German product name contains the standard product name as a whole word
     (accents and case ignored) or as the head of a compound (the word ends with it, at least 5 letters), and
     the OFF categories agree with the app category of the standard product (APP_CATEGORY_TAGS). Several
     standard names in one product name: the longest one if it contains the others, otherwise skipped.
  Then at most TOP codes per standard product, the most popular first (Swiss scan rank of the latest years from
  popularity_tags, then unique_scans_n).
"""

import argparse
import csv
import gzip
import json
import random
import re
import sys
import unicodedata
from collections import Counter, defaultdict
from datetime import date

TOP = 5

FIELDS = ['code', 'product_name', 'abbreviated_product_name', 'generic_name', 'quantity', 'brands', 'categories',
          'categories_tags', 'unique_scans_n', 'ch_rank', 'main_category']

# ---------------------------------------------------------------------------------------------------------------
# GTIN helpers (same rules as App\Support\Gtin and resources/js/barcodes.js)


def check_digit(body):
    total = 0
    for i, digit in enumerate(reversed(body)):
        total += int(digit) * (3 if i % 2 == 0 else 1)
    return (10 - total % 10) % 10


def valid_gtin(code):
    return bool(re.fullmatch(r'\d{8}|\d{13}', code)) and check_digit(code[:-1]) == int(code[-1])


def gtin14(code):
    return code.rjust(14, '0')


def in_store(code14):
    """Restricted circulation numbers: GTIN-13 prefixes 02, 04, 20-29; GTIN-8 starting with 0 or 2."""
    if code14.startswith('000000'):
        return code14[6] in '02'
    return code14[0] == '0' and (code14[1] == '2' or code14.startswith('002') or code14.startswith('004'))


def reserved(code14):
    """GS1 prefix 05 (GTIN-13 05x = UPC-A number system 5: coupons, never a product): OFF data errors."""
    return code14.startswith('005')


# Codes of the export that are wrong although valid (reviewed by hand; see database/data/README.md).
EXCLUDE_CODES = {
    '8627593289036',  # «Vollkornbrot, Coop» with the Serbian prefix 862: doubtful
}


# ---------------------------------------------------------------------------------------------------------------
# extract


def swiss_rank(popularity_tags):
    """Best (smallest) N of `top-N-ch-scans-<year>` of the latest year that has one; 10**9 without."""
    best = {}
    for tag in popularity_tags.split(','):
        match = re.fullmatch(r'top-(\d+)-ch-scans-(\d{4})', tag.strip())
        if match:
            year, n = int(match.group(2)), int(match.group(1))
            best[year] = min(best.get(year, n), n)
    if not best:
        return 10 ** 9
    return best[max(best)]


def extract_rows(lines):
    """Rows of the Swiss subset from the lines of the CSV export (header first)."""
    csv.field_size_limit(sys.maxsize)
    reader = csv.reader(lines, delimiter='\t', quoting=csv.QUOTE_NONE)
    header = next(reader)
    index = {name: i for i, name in enumerate(header)}
    need = ['code', 'product_name', 'abbreviated_product_name', 'generic_name', 'quantity', 'brands', 'categories',
            'categories_tags', 'countries_tags', 'unique_scans_n', 'popularity_tags', 'main_category']
    missing = [name for name in need if name not in index]
    if missing:
        raise SystemExit(f'Columns missing in the export: {missing}')
    width = max(index[name] for name in need)
    for row in reader:
        if len(row) <= width:
            continue
        if 'en:switzerland' not in row[index['countries_tags']].split(','):
            continue
        code = row[index['code']].strip()
        if len(code) == 12 and code.isdigit():
            code = '0' + code  # UPC-A as EAN-13
        if not valid_gtin(code) or in_store(gtin14(code)) or reserved(gtin14(code)) or code in EXCLUDE_CODES:
            continue
        name = row[index['product_name']].strip() or row[index['generic_name']].strip()
        if not name:
            continue
        yield {
            'code': code,
            'product_name': row[index['product_name']].strip(),
            'abbreviated_product_name': row[index['abbreviated_product_name']].strip(),
            'generic_name': row[index['generic_name']].strip(),
            'quantity': row[index['quantity']].strip(),
            'brands': row[index['brands']].strip(),
            'categories': row[index['categories']].strip(),
            'categories_tags': row[index['categories_tags']].strip(),
            'unique_scans_n': row[index['unique_scans_n']].strip() or '0',
            'ch_rank': str(swiss_rank(row[index['popularity_tags']])),
            'main_category': row[index['main_category']].strip(),
        }


def extract(dump, out):
    count = 0
    with gzip.open(dump, 'rt', encoding='utf-8', errors='replace', newline='') as lines, \
            open(out, 'w', encoding='utf-8', newline='') as target:
        writer = csv.DictWriter(target, FIELDS, delimiter='\t', quoting=csv.QUOTE_MINIMAL)
        writer.writeheader()
        seen = set()
        for row in extract_rows(lines):
            if row['code'] in seen:
                continue
            seen.add(row['code'])
            writer.writerow({key: clean(value) for key, value in row.items()})
            count += 1
    print(f'{count} Swiss products written to {out}')


def clean(value):
    return re.sub(r'[\t\r\n]+', ' ', value)


# ---------------------------------------------------------------------------------------------------------------
# map

# Standard product → OFF category tags meaning exactly it (checked against the Swiss subset, see the report).
CATEGORY_TAGS = {
    # Fresh produce (PROCESSED_TAGS rule out canned, frozen, dried … ones)
    'Äpfel': ['en:apples'],
    'Bananen': ['en:bananas'],
    'Birnen': ['en:pears'],
    'Orangen': ['en:oranges'],
    'Zitronen': ['en:lemons'],
    'Kiwi': ['en:kiwis'],
    'Avocado': ['en:avocados'],
    'Tomaten': ['en:tomatoes'],
    'Rüebli': ['en:carrots'],
    'Kartoffeln': ['en:potatoes'],
    'Zwiebeln': ['en:onions'],
    'Knoblauch': ['en:garlic'],
    'Broccoli': ['en:broccoli'],
    'Spargeln': ['en:asparagus'],
    'Champignons': ['en:champignon-mushrooms'],
    'Gurke': ['en:cucumbers'],
    # Dairy
    'Milch': ['en:milks', 'en:semi-skimmed-milks', 'en:uht-milks', 'en:pasteurised-milks', 'en:microfiltered-milks'],
    'Vollmilch': ['en:whole-milks'],
    'Magermilch': ['en:skimmed-milks'],
    'Laktosefreie Milch': ['en:lactose-free-milk', 'en:low-lactose-milk'],
    'Hafermilch': ['en:oat-based-drinks'],
    'Sojamilch': ['en:soy-based-drinks'],
    'Mandelmilch': ['en:almond-based-drinks'],
    'Reismilch': ['en:rice-based-drinks'],
    'Butter': ['en:butters'],
    'Margarine': ['en:margarines'],
    'Rahm': ['en:creams'],
    'Sauerrahm': ['en:sour-creams'],
    'Joghurt': ['en:yogurts'],
    'Naturjoghurt': ['en:plain-yogurts'],
    'Griechischer Joghurt': ['en:greek-style-yogurts'],
    'Quark': ['en:quarks'],
    'Magerquark': ['en:lean-quark'],
    'Hüttenkäse': ['en:cottage-cheeses'],
    'Buttermilch': ['en:buttermilks'],
    'Eier': ['en:eggs', 'en:chicken-eggs'],
    'Kondensmilch': ['en:sweetened-condensed-milks', 'en:condensed-milks'],
    'Vanillecreme': ['en:vanilla-creamy-puddings'],
    'Milchreis': ['en:rice-puddings'],
    # Cheese
    'Käse': ['en:cheeses'],
    'Reibkäse': ['en:grated-cheese'],
    'Parmesan': ['en:parmigiano-reggiano'],
    'Mozzarella': ['en:mozzarella'],
    'Feta': ['en:feta'],
    'Halloumi': ['en:halloumi'],
    'Gruyère': ['en:swiss-gruyeres', 'en:gruyere-cheeses'],
    'Emmentaler': ['en:emmentaler', 'en:emmental', 'en:emmentaler-aop'],
    'Appenzeller': ['en:appenzeller-cheese'],
    'Tilsiter': ['en:tilsit', 'en:tilsiter'],
    'Raclettekäse': ['en:raclette', 'en:raclette-cheeses'],
    'Fonduemischung': ['en:preparations-for-fondue', 'en:grated-cheeses-for-fondue', 'fr:fondue-moitie-moitie'],
    'Gouda': ['en:gouda'],
    'Brie': ['en:bries'],
    'Camembert': ['en:camemberts'],
    'Frischkäse': ['en:cream-cheeses'],
    'Mascarpone': ['en:mascarpone'],
    'Ricotta': ['en:ricotta'],
    'Sbrinz': ['en:sbrinz'],
    'Grana Padano': ['en:grana-padano'],
    'Tête de Moine': ['fr:tetes-de-moine'],
    # Meat, fish
    'Pouletbrust': ['en:chicken-breasts'],
    'Bratwurst': ['en:bratwursts'],
    'Cervelat': ['en:cervelat'],
    'Wienerli': ['en:wiener-sausages', 'en:vienna-sausages', 'en:frankfurter-sausages'],
    'Speck': ['en:bacon', 'en:smoked-bacon'],
    'Schinken': ['en:white-hams'],
    'Rohschinken': ['en:cured-hams', 'en:dried-hams', 'en:serrano-ham'],
    'Salami': ['en:salami'],
    'Räucherlachs': ['en:smoked-salmons'],
    'Lachs': ['en:salmons'],
    'Thon': ['en:canned-tunas', 'en:tunas'],
    'Crevetten': ['en:shrimps', 'en:prawns'],
    'Sardinen': ['en:sardines'],
    'Trockenfleisch': ['en:dried-meats', 'en:bundnerfleisch'],
    'Fischstäbchen': ['en:fish-fingers'],
    'Chicken Nuggets': ['en:chicken-nuggets'],
    # Vegetarian
    'Tofu': ['en:tofu'],
    'Räuchertofu': ['en:smoked-tofu'],
    'Seitan': ['en:seitan'],
    'Tempeh': ['en:tempeh'],
    'Falafel': ['en:falafels'],
    'Hummus': ['en:hummus'],
    # Bread, bakery
    'Toastbrot': ['en:sliced-breads'],
    'Knäckebrot': ['en:crispbreads'],
    'Zwieback': ['en:rusks'],
    'Blätterteig': ['en:puff-pastry-sheets'],
    'Kuchenteig': ['en:shortcrust-pastry'],
    'Pizzateig': ['en:pizza-dough'],
    'Tortillas': ['en:tortillas', 'en:wheat-tortillas'],
    'Grissini': ['en:grissini', 'en:breadsticks'],
    'Panettone': ['en:panettone'],
    # Staples
    'Spaghetti': ['en:spaghetti'],
    'Penne': ['en:penne'],
    'Hörnli': ['en:durum-wheat-macaroni', 'en:macaronis', 'en:durum-wheat-macaronis'],
    'Lasagneblätter': ['en:lasagna-sheets', 'en:lasagne-sheets'],
    'Ravioli': ['en:ravioli'],
    'Tortellini': ['en:tortellini'],
    'Gnocchi': ['en:gnocchi'],
    'Spätzli': ['en:spatzle'],
    'Tagliatelle': ['en:tagliatelle'],
    'Reis': ['en:rices'],
    'Risottoreis': ['en:risotto-rices', 'en:arborio-rices', 'en:carnaroli-rices'],
    'Basmatireis': ['en:basmati-rices'],
    'Jasminreis': ['en:jasmine-rice'],
    'Couscous': ['en:couscous'],
    'Bulgur': ['en:bulgur'],
    'Quinoa': ['en:quinoa'],
    'Polenta': ['en:polenta'],
    'Linsen': ['en:lentils'],
    'Rote Linsen': ['en:red-lentils'],
    'Kichererbsen': ['en:chickpeas'],
    'Rote Bohnen': ['en:canned-red-kidney-beans', 'en:dried-red-kidney-beans'],
    'Weisse Bohnen': ['en:white-beans'],
    'Mehl': ['en:flours', 'en:wheat-flours'],
    'Dinkelmehl': ['en:spelt-flours'],
    'Vollkornmehl': ['en:whole-wheat-flours'],
    'Maizena': ['en:corn-starch'],
    'Zucker': ['en:sugars', 'en:white-sugars'],
    'Rohzucker': ['en:cane-sugars', 'en:raw-cane-sugars', 'en:brown-sugars'],
    'Puderzucker': ['en:powdered-sugars', 'en:icing-sugars'],
    'Vanillezucker': ['en:vanilla-sugars'],
    'Ahornsirup': ['en:maple-syrups'],
    'Backpulver': ['en:baking-powders'],
    'Hefe': ['en:baker-s-yeast'],
    'Kakaopulver': ['en:cocoa-powders', 'en:unsweetened-cocoa-powders'],
    'Kochschokolade': ['en:dark-chocolate-bars-for-cooking'],
    'Haferflocken': ['en:rolled-oats', 'en:oat-flakes'],
    'Müesli': ['en:mueslis'],
    'Cornflakes': ['en:cornflakes', 'en:corn-flakes'],
    'Mandeln': ['en:almonds'],
    'Gemahlene Mandeln': ['en:ground-almonds'],
    'Haselnüsse': ['en:hazelnuts'],
    'Gemahlene Haselnüsse': ['en:ground-hazelnuts'],
    'Baumnüsse': ['en:walnuts'],
    'Cashewnüsse': ['en:cashew-nuts'],
    'Erdnüsse': ['en:peanuts'],
    'Pistazien': ['en:pistachios'],
    'Pinienkerne': ['en:pine-nuts'],
    'Sonnenblumenkerne': ['en:sunflower-seeds'],
    'Kürbiskerne': ['en:pumpkin-seeds'],
    'Chiasamen': ['en:chia'],
    'Sesam': ['en:sesame', 'en:husked-sesame-seed'],
    'Rosinen': ['en:raisins'],
    'Cranberries': ['en:dried-cranberries'],
    'Datteln': ['en:dates'],
    'Kokosflocken': ['en:desiccated-coconut', 'en:grated-coconut'],
    'Pelati': ['en:peeled-tomatoes'],
    'Tomatenpüree': ['en:tomato-pastes', 'en:tomato-concentrates'],
    'Passata': ['en:tomato-passata', 'en:strained-tomatoes'],
    'Tomatensauce': ['en:tomato-sauces'],
    'Kokosmilch': ['en:coconut-milks'],
    'Mais (Dose)': ['en:canned-sweet-corn', 'en:canned-corn'],
    'Essiggurken': ['en:pickled-gherkins', 'en:gherkins'],
    'Oliven': ['en:olives'],
    'Kapern': ['en:capers'],
    'Bouillon': ['en:broths', 'en:bouillon-cubes'],
    'Gemüsebouillon': ['en:vegetable-broths', 'en:vegetable-bouillon-cubes'],
    'Fleischbouillon': ['en:meat-broths', 'en:beef-broths'],
    'Apfelmus': ['en:applesauces', 'en:apple-compotes'],
    'Griess': ['en:semolinas', 'en:durum-wheat-semolinas'],
    'Instant-Nudeln': ['en:instant-noodles'],
    'Noriblätter': ['en:nori-seaweeds', 'en:dried-nori-seaweeds'],
    'Suppe': ['en:soups'],
    'Süssstoff': ['en:sweeteners'],
    'Vollkornteigwaren': ['en:dried-wholemeal-pasta', 'en:whole-wheat-spaghetti', 'en:whole-wheat-noodles'],
    'Teigwaren': ['en:pastas', 'en:dry-pastas'],
    'Nudeln': ['en:noodles'],
    # Spices, sauces
    'Salz': ['en:salts', 'en:table-salts'],
    'Meersalz': ['en:sea-salts'],
    'Pfeffer': ['en:black-peppers', 'en:peppers-spice'],
    'Paprika': ['en:paprika', 'en:paprika-powders'],
    'Curry': ['en:curry-powders'],
    'Zimt': ['en:cinnamon', 'en:ground-cinnamon'],
    'Muskatnuss': ['en:nutmeg'],
    'Kreuzkümmel': ['en:cumin'],
    'Olivenöl': ['en:olive-oils', 'en:extra-virgin-olive-oils'],
    'Rapsöl': ['en:rapeseed-oils', 'en:colza-oils'],
    'Sonnenblumenöl': ['en:sunflower-oils'],
    'Kokosöl': ['en:coconut-oils'],
    'Essig': ['en:vinegars'],
    'Apfelessig': ['en:cider-vinegars', 'en:apple-cider-vinegars'],
    'Balsamico': ['en:balsamic-vinegars', 'en:balsamic-vinegars-of-modena'],
    'Senf': ['en:mustards'],
    'Ketchup': ['en:ketchup'],
    'Mayonnaise': ['en:mayonnaises'],
    'Salatsauce': ['en:salad-dressings'],
    'Sojasauce': ['en:soy-sauces'],
    'Pesto': ['en:pestos'],
    'Zitronensaft': ['en:lemon-juice'],
    'Guacamole': ['en:guacamoles'],
    'Barbecuesauce': ['en:barbecue-sauces'],
    'Sauce Hollandaise': ['en:hollandaise-sauce'],
    # Spreads
    'Konfitüre': ['en:jams'],
    'Nutella': ['en:cocoa-and-hazelnuts-spreads', 'en:hazelnut-spreads'],
    'Erdnussbutter': ['en:peanut-butters'],
    'Haselnussmus': ['en:hazelnut-butters'],
    'Mandelmus': ['en:almond-butters'],
    'Honig': ['en:honeys'],
    # Sweets, snacks
    'Schokolade': ['en:chocolates'],
    'Guetzli': ['en:biscuits'],
    'Chips': ['en:crisps', 'en:potato-crisps'],
    'Popcorn': ['en:popcorn'],
    'Gummibärchen': ['en:gummy-bears', 'en:gummies'],
    'Cracker': ['en:crackers'],
    'Marzipan': ['en:marzipan'],
    'Meringues': ['en:meringues'],
    'Pralinés': ['en:pralines', 'en:filled-chocolates'],
    'Reiswaffeln': ['en:puffed-rice-cakes', 'en:rice-cakes'],
    # Drinks
    'Mineralwasser': ['en:mineral-waters', 'en:natural-mineral-waters'],
    'Orangensaft': ['en:orange-juices'],
    'Apfelsaft': ['en:apple-juices'],
    'Ananassaft': ['en:pineapple-juices'],
    'Sirup': ['en:syrups', 'en:flavoured-syrups'],
    'Eistee': ['en:iced-teas'],
    'Cola': ['en:colas'],
    'Bier': ['en:beers'],
    'Weisswein': ['en:white-wines'],
    'Rotwein': ['en:red-wines'],
    'Prosecco': ['en:prosecco'],
    'Kaffeebohnen': ['en:coffee-beans'],
    'Kaffeekapseln': ['en:coffee-capsules', 'en:coffee-pods'],
    'Kaffee': ['en:ground-coffees', 'en:instant-coffees', 'en:coffees'],
    'Tee': ['en:teas', 'en:tea-bags'],
    'Pfefferminztee': ['en:mint-teas'],
    'Trinkschokolade': ['en:cocoa-and-chocolate-powders'],
    'Schoggidrink': ['en:chocolate-milks'],
    'Gin': ['en:gins'],
    'Vodka': ['en:vodka'],
    'Rum': ['en:rums'],
    'Whisky': ['en:whisky'],
    'Tequila': ['en:tequilas'],
    'Tonic Water': ['en:tonic-water'],
    'Energy Drink': ['en:energy-drinks'],
    'Glühwein': ['en:mulled-wines'],
    'Limonade': ['en:lemonades'],
    'Sekt': ['en:sparkling-wines'],
    'Wein': ['en:wines'],
    # Frozen
    'Tiefkühlpizza': ['en:frozen-pizzas'],
    'Pommes frites': ['en:frozen-fries', 'en:french-fries'],
    'Rösti': ['en:rostis'],
    'Tiefkühlgemüse': ['en:frozen-vegetables'],
    'Spinat (tiefgekühlt)': ['en:frozen-spinachs', 'en:frozen-spinach'],
    'Beeren (tiefgekühlt)': ['en:frozen-berries', 'en:frozen-red-fruits'],
    'Glace': ['en:ice-creams'],
    'Frühlingsrollen': ['en:spring-rolls'],
    'Edamame': ['en:edamame'],
    # Baby, pets
    'Babynahrung': ['en:baby-foods'],
    'Schoppenpulver': ['en:baby-milks', 'en:infant-formulas'],
    'Katzenfutter': ['en:cat-food'],
    'Hundefutter': ['en:dog-food'],
}

# Tags that rule a product out for a standard product although a tag of it matched (e.g. a chocolate MILK drink is
# no milk, a cream cheese is no cream).
EXCLUDE_TAGS = {
    'Milch': ['en:chocolate-milks', 'en:flavoured-milks', 'en:milk-drinks', 'en:plant-based-milk-substitutes', 'en:fermented-milk-products', 'en:condensed-milks', 'en:milk-powders'],
    'Rahm': ['en:cream-cheeses', 'en:ice-creams', 'en:desserts', 'en:plant-based-creams', 'en:sour-creams', 'en:coffee-creamers', 'en:creme-fraiche'],
    'Joghurt': ['en:plant-based-yogurts', 'en:yogurt-drinks', 'en:frozen-yogurts', 'en:fruit-yogurts-with-cereals'],
    'Käse': ['en:cheese-fondues', 'en:cheese-spreads', 'en:cheese-snacks', 'en:cheese-crackers', 'en:pizzas', 'en:meals', 'en:sandwiches'],
    'Schokolade': ['en:chocolate-drinks', 'en:chocolate-biscuits', 'en:chocolate-spreads', 'en:cocoa-and-hazelnuts-spreads', 'en:filled-chocolates', 'en:pralines', 'en:chocolate-candies-with-filling', 'en:cooking-chocolates', 'en:couvertures', 'en:chocolate-bunnies', 'en:advent-calendars'],
    'Reis': ['en:rice-cakes', 'en:puffed-rice-cakes', 'en:rice-puddings', 'en:meals', 'en:rice-based-drinks', 'en:rice-noodles'],
    'Mehl': ['en:mixes', 'en:cake-mixes', 'en:bread-mixes'],
    'Zucker': ['en:sweeteners', 'en:confectioneries', 'en:syrups'],
    'Teigwaren': ['en:meals', 'en:filled-pastas', 'en:pasta-dishes', 'en:fresh-filled-pastas'],
    'Nudeln': ['en:meals', 'en:instant-noodles'],
    'Bier': ['en:non-alcoholic-beers'],
    'Wein': ['en:mulled-wines', 'en:sparkling-wines', 'en:vinegars', 'en:vermouth', 'en:wine-based-drinks'],
    'Tee': ['en:iced-teas'],
    'Seitan': ['en:vegetarian-sausages'],
    'Pfefferminztee': ['en:green-teas-with-mint', 'en:iced-teas-with-mint-flavor'],
    'Sesam': ['en:sesame-oils', 'en:vegetable-oils', 'en:salty-sesame-snacks'],
    'Guacamole': ['en:guacamole-spice-mix'],
    'Schinken': ['en:ham-sandwiches', 'en:ham-pizzas', 'en:pizzas'],
    'Salami': ['en:pizzas', 'en:sandwiches'],
    'Kaffee': ['en:coffee-capsules', 'en:coffee-pods', 'en:coffee-beans', 'en:iced-coffees', 'en:coffee-drinks', 'en:dairy-drinks', 'en:dairies'],
    'Essig': ['en:glazes-with-vinegar'],
    'Balsamico': ['en:glazes-with-vinegar'],
    'Kakaopulver': ['en:spreads', 'en:sweet-spreads'],
    'Griess': ['en:pre-cooked-whole-wheat', 'en:wheats'],
    'Guetzli': ['en:crackers', 'en:savory-biscuits', 'en:salty-snacks', 'en:appetizers'],
    'Suppe': ['en:broths', 'en:bouillon-cubes'],
    'Bouillon': ['en:soups'],
    'Sirup': ['en:maple-syrups', 'en:cough-syrups', 'en:sweeteners', 'en:agave-syrups'],
    'Chips': ['en:tortilla-chips'],
    'Eier': ['en:chocolate-eggs', 'en:easter-eggs', 'en:egg-pastas', 'en:pastas', 'en:egg-white', 'en:egg-whites', 'en:liquid-eggs'],
    'Butter': ['en:peanut-butters', 'en:nut-butters', 'en:almond-butters', 'en:hazelnut-butters', 'en:cocoa-butters', 'en:plant-based-spreads', 'en:biscuits', 'en:butter-cookies'],
    'Speck': ['en:diced-bacon', 'en:bacon-bits'],
    'Lachs': ['en:smoked-salmons'],
    'Pfeffer': ['en:bell-peppers', 'en:sweet-peppers'],
    'Salz': ['en:salted-snacks', 'en:herbal-salts', 'en:sea-salts'],
    'Hefe': ['en:dry-yeasts', 'en:nutritional-yeasts'],
    'Popcorn': ['en:popcorn-kernels'],
}

# Words (accents folded, any language) in the OFF name that rule a product out for a standard product.
EXCLUDE_WORDS = {
    'Jasminreis': ['basmati'], 'Basmatireis': ['jasmin', 'jasmine'],
    'Kaffee': ['latte', 'drink', 'macchiato'],
    'Kakaopulver': ['drink', 'ovomaltine', 'chocodrink', 'heisse', 'instant', 'nesquik', 'caotina'],
    'Kapern': ['cornichon', 'cornichons'],
    'Joghurt': ['vegan', 'soja', 'soy', 'kokos', 'coco', 'hafer', 'oat', 'avoine', 'kefir'],
    'Naturjoghurt': ['kefir', 'grecque', 'greek'], 'Griechischer Joghurt': ['skyr'],
    'Quark': ['skyr', 'dessert', 'fruchtzwerge'], 'Magerquark': ['skyr'],
    'Griess': ['couscous', 'cous', 'griessbrei', 'brei', 'perles', 'cereales'],
    'Hefe': ['stevia'],
    'Magermilch': ['pulver', 'poudre', 'magermilchpulver'],
    'Mehl': ['flocken', 'flakes'],
    'Sirup': ['cubes'],
    'Rüebli': ['lentilles', 'smoked'], 'Tomaten': ['gehackte', 'concassees'],
    'Schoggidrink': ['meal', 'energy', 'protein'],
    'Pfefferminztee': ['vert', 'green', 'herbs'], 'Tee': ['kombucha'],
    'Toastbrot': ['steinofenbrot'],
    'Tonic Water': ['bitter'],
    'Vollkornteigwaren': ['asian'],
    'Weisse Bohnen': ['tomatensauce', 'tomato', 'sauce'],
    'Sauerrahm': ['sauermilch', 'sauces'],
    'Salz': ['herbamare', 'legumes', 'herbes', 'krauter'], 'Meersalz': ['herbamare', 'plantes', 'herbes', 'krauter'],
    'Pfeffer': ['sauce'],
    'Rote Linsen': ['strozzapreti', 'gelb'],
    'Lachs': ['sauce', 'riz'],
    'Sonnenblumenöl': ['topping', 'pizza'],
    'Erdnüsse': ['wasabi', 'honey', 'coated', 'melange'],
    'Emmentaler': ['schmelzkase', 'gruyere'],
    'Appenzeller': ['mostbrockli', 'fondue', 'bier'],
    'Broccoli': ['suppe', 'kase'],
    'Babynahrung': ['lc1'],
    'Buttermilch': ['whey', 'protein'],
    'Couscous': ['salat', 'salade'],
    'Curry': ['paste'],
    'Kartoffeln': ['gnocchi', 'sautees', 'rosti'],
    'Puderzucker': ['tres'],
    'Spargeln': ['spargelspitzen'],
    'Äpfel': ['rondelles', 'mus', 'compote', 'morceaux'],
    'Sesam': ['tahina', 'tahini', 'creme', 'puree', 'mus'],
}

# Prepared dishes, salads and sandwiches are no basic product (except these standard products).
MEAL_TAGS = ['en:meals', 'en:prepared-salads', 'en:sandwiches', 'en:salads', 'en:pizzas-pies-and-quiches']
MEAL_OK = {'Ravioli', 'Tortellini', 'Gnocchi', 'Spätzli', 'Suppe', 'Instant-Nudeln', 'Frühlingsrollen', 'Falafel',
           'Hummus', 'Rösti', 'Fonduemischung', 'Tiefkühlpizza', 'Chicken Nuggets', 'Fischstäbchen'}

# Placeholder or broken records of the database.
GARBAGE = re.compile(r'do not|barcode|test product|unknown|^\W*$', re.IGNORECASE)

# Fresh produce standard products (app categories fruit, vegetables, salad, herbs) never get processed products.
PROCESSED_TAGS = ['en:processed-vegetables', 'en:canned-foods', 'en:canned-fruits', 'en:canned-vegetables', 'en:canned-tomatoes', 'en:frozen-foods',
                  'en:frozen-vegetables', 'en:meals', 'en:dried-fruits', 'en:fruits-in-syrup', 'en:compotes', 'en:juices',
                  'en:fruit-juices', 'en:jams', 'en:soups', 'en:sauces', 'en:pickles', 'en:fermented-foods', 'en:snacks',
                  'en:fruit-preserves', 'en:dried-vegetables', 'en:tomato-sauces', 'en:spices', 'en:condiments',
                  'en:potato-crisps', 'en:chips-and-fries', 'en:desserts', 'en:beverages', 'en:dried-products']
FRESH_CATEGORIES = {'fruit', 'vegetables', 'salad', 'herbs'}
# Brands of preserved vegetables and fruit (their products are pickled, canned or jarred).
PRESERVE_BRANDS = {'reitzel', 'hero', 'bonduelle', 'kuhne', 'cirio', 'mutti', 'chirat', 'del monte'}

# Product families: a product carrying one (by tag, or for meat by a word of its name) that the app category of the
# standard product does not allow is skipped (catches wrong OFF tags like a dried meat tagged as muesli).
FAMILY_TAGS = {
    'meat': ['en:meats', 'en:prepared-meats', 'en:fishes', 'en:seafood', 'en:meats-and-their-products', 'en:sausages', 'en:hams'],
    'dairy': ['en:dairies', 'en:cheeses', 'en:milks', 'en:yogurts'],
    'beverages': ['en:beverages'],
    'salty_snacks': ['en:salty-snacks', 'en:crisps'],
    'sweets': ['en:sweet-snacks', 'en:confectioneries', 'en:chocolates', 'en:biscuits-and-cakes', 'en:desserts'],
}
MEAT_WORDS = {'viande', 'fleisch', 'jambon', 'schinken', 'salami', 'poulet', 'boeuf', 'wurst', 'saucisse', 'prosciutto',
              'carne', 'speck', 'lardons', 'poisson', 'fisch', 'thon', 'lachs', 'saumon', 'huhn', 'hahnchen', 'chicken',
              'beef', 'pork', 'porc', 'cervelat', 'bratwurst', 'kalbfleisch', 'rindfleisch', 'steak', 'mostbrockli',
              'bundnerfleisch', 'trockenfleisch'}
ALL_FAMILIES = set(FAMILY_TAGS)
ALLOWED_FAMILIES = {
    'fruit': {'sweets'}, 'vegetables': set(), 'salad': set(), 'herbs': set(),
    'bread': {'sweets', 'dairy'},
    'dairy': {'dairy', 'beverages', 'sweets'},
    'cheese': {'dairy'},
    'meat_fish': {'meat'},
    'vegetarian': {'salty_snacks'},
    'spreads': {'sweets', 'dairy'},
    'pantry': {'sweets', 'salty_snacks', 'dairy', 'beverages'},
    'spices_sauces': {'dairy', 'beverages'},
    'sweets_snacks': {'sweets', 'salty_snacks', 'dairy'},
    'frozen': ALL_FAMILIES,
    'drinks': {'beverages', 'dairy', 'sweets'},
    'baby': ALL_FAMILIES, 'pet': ALL_FAMILIES,
    'household': set(), 'personal_care': set(), 'other': set(),
}

# Too generic for a name match (category tags or nothing): «Thai Öl», «Eiweissbrot», «Pouletfleisch» …
NAME_SKIP = {'Fleisch', 'Fisch', 'Gemüse', 'Früchte', 'Kräuter', 'Nüsse', 'Öl', 'Wasser', 'Salat', 'Kuchen', 'Brot',
             'Suppe', 'Burger', 'Chili', 'Paprika', 'Poulet', 'Schnitzel', 'Pilze', 'Beeren', 'Steak', 'Käse', 'Milch',
             'Wein', 'Tee', 'Kaffee', 'Sirup', 'Brötli', 'Weissbrot', 'Rindfleisch', 'Geschnetzeltes', 'Mais (Dose)'}

# Composite names («… mit …», «… in …», lists) describe something else than the standard product.
CONNECTORS = re.compile(r'(\s(mit|und|in|an|auf|aus|avec|et|aux|au|con|e|di|with|and|in)\s)|[,:;&+/]', re.IGNORECASE)

# App category (product-categories.json) → OFF tags that agree with it (name matches only).
APP_CATEGORY_TAGS = {
    'fruit': ['en:fruits', 'en:fresh-fruits', 'en:dried-fruits'],
    'vegetables': ['en:vegetables', 'en:fresh-vegetables', 'en:canned-vegetables', 'en:mushrooms'],
    'salad': ['en:salads', 'en:leaf-vegetables'],
    'herbs': ['en:herbs', 'en:aromatic-plants'],
    'bread': ['en:breads', 'en:bakery-products', 'en:viennoiseries', 'en:doughs', 'en:pastries', 'en:cakes', 'en:crispbreads'],
    'dairy': ['en:dairies', 'en:milks', 'en:creams', 'en:yogurts', 'en:butters', 'en:eggs', 'en:fermented-milk-products', 'en:dairy-desserts', 'en:margarines'],
    'cheese': ['en:cheeses'],
    'meat_fish': ['en:meats', 'en:fishes', 'en:seafood', 'en:prepared-meats', 'en:poultries', 'en:sausages', 'en:hams'],
    'vegetarian': ['en:meat-analogues', 'en:tofu', 'en:plant-based-foods', 'en:legumes', 'en:spreads'],
    'spreads': ['en:spreads', 'en:sweet-spreads', 'en:jams', 'en:honeys', 'en:nut-butters'],
    'pantry': ['en:cereals-and-potatoes', 'en:pastas', 'en:cereal-grains', 'en:flours', 'en:sugars', 'en:legumes', 'en:nuts', 'en:seeds', 'en:canned-foods', 'en:breakfast-cereals', 'en:groceries', 'en:dried-fruits', 'en:baking-decorations', 'en:soups', 'en:broths'],
    'spices_sauces': ['en:condiments', 'en:sauces', 'en:spices', 'en:vegetable-oils', 'en:vinegars', 'en:salts', 'en:groceries', 'en:dips'],
    'sweets_snacks': ['en:snacks', 'en:sweet-snacks', 'en:salty-snacks', 'en:confectioneries', 'en:chocolates', 'en:biscuits'],
    'frozen': ['en:frozen-foods', 'en:ice-creams'],
    'drinks': ['en:beverages', 'en:alcoholic-beverages', 'en:waters', 'en:juices'],
    'household': [],
    'personal_care': [],
    'baby': ['en:baby-foods'],
    'pet': ['en:pet-food'],
    'other': [],
}


def fold(text):
    """Lowercase without accents and with ß as ss, umlauts as plain vowels (like normalizeName on the client)."""
    text = unicodedata.normalize('NFKD', text.replace('ß', 'ss'))
    return ''.join(ch for ch in text if not unicodedata.combining(ch)).lower()


def words(text):
    return [word for word in re.split(r'[^a-z0-9]+', fold(text)) if word]


def read_standard(path, categories_path):
    with open(categories_path, encoding='utf-8') as source:
        by_csv = {entry['csv']: entry['key'] for entry in json.load(source)}
    with open(path, encoding='utf-8', newline='') as source:
        reader = csv.reader(source)
        next(reader)
        return {row[0].strip(): by_csv.get((row[1] if len(row) > 1 else '').strip(), 'other') for row in reader if row and row[0].strip()}


def name_key(name):
    """Words of a standard name without bracket notes: «Mais (Dose)» → ['mais']."""
    return words(re.sub(r'\(.*?\)', ' ', name))


def name_matches(product_words, standard_words):
    """Standard name in the product's words as consecutive whole words."""
    n = len(standard_words)
    return any(product_words[i:i + n] == standard_words for i in range(len(product_words) - n + 1))


def looks_german(row):
    """A name in German (the standard names are German): umlauts/ß or typical German words, no French/Italian ones."""
    text = ' '.join([row['product_name'], row['generic_name']])
    folded = ' ' + fold(text) + ' '
    foreign = [' avec ', ' de ', ' du ', ' des ', ' et ', ' au ', ' aux ', ' con ', ' di ', ' al ', ' alla ', ' the ', ' with ', ' and ', ' la ', ' le ']
    if any(token in folded for token in foreign):
        return False
    if re.search(r'[äöüß]', text.lower()):
        return True
    german = [' mit ', ' und ', ' ohne ', 'milch', 'kase', 'brot', 'wurst', 'fleisch', 'schokolade', 'joghurt', 'butter', 'nudeln', 'rahm', 'saft', 'mehl', 'zucker']
    return any(token in folded for token in german)


def popularity(row):
    return (int(row['ch_rank']), -int(row['unique_scans_n'] or 0), row['code'])


def families(row, tags):
    found = {family for family, family_tags in FAMILY_TAGS.items() if tags.intersection(family_tags)}
    if MEAT_WORDS.intersection(words(row['product_name'] + ' ' + row['generic_name'])):
        found.add('meat')
    return found


def plausible(row, tags, name, app_category, keys):
    """No contradicting tag, word, family or other standard product name in the product name."""
    title = row['product_name'] or row['generic_name']
    if GARBAGE.search(title):
        return 'placeholder record'
    if tags.intersection(EXCLUDE_TAGS.get(name, [])):
        return 'excluded tag'
    if set(words(title + ' ' + row['generic_name'])).intersection(EXCLUDE_WORDS.get(name, [])):
        return 'excluded word'
    if name not in MEAL_OK and app_category not in {'frozen', 'baby', 'pet', 'salad'} and tags.intersection(MEAL_TAGS):
        return 'prepared dish'
    if app_category in FRESH_CATEGORIES and (tags.intersection(PROCESSED_TAGS)
                                             or any(brand in fold(row['brands']) for brand in PRESERVE_BRANDS)):
        return 'processed (fresh produce)'
    if families(row, tags) - ALLOWED_FAMILIES.get(app_category, set()):
        return 'other product family'
    product_words = words(row['product_name'] or row['generic_name'])
    own = ' '.join(keys[name])
    for other in keys:
        if other == name or not keys[other]:
            continue
        other_key = ' '.join(keys[other])
        if other_key in own or own in other_key:
            continue
        if name_matches(product_words, keys[other]) and not name_matches(product_words, keys[name]):
            return 'names another standard product'
    return None


def map_rows(rows, standard):
    """Matches per standard product: {name: [(row, method)]} plus stats (ambiguous, rejected, by method)."""
    tags_of = {name: tags for name, tags in CATEGORY_TAGS.items() if name in standard}
    tag_count = Counter()
    for row in rows:
        tag_count.update(set(row['categories_tags'].split(',')) - {''})
    keys = {name: name_key(name) for name in standard}
    stats = Counter()
    matches = defaultdict(list)
    for row in rows:
        tags = set(row['categories_tags'].split(',')) - {''}
        candidates = []
        for name, wanted in tags_of.items():
            hit = [tag for tag in wanted if tag in tags]
            if hit:
                candidates.append((min(tag_count[tag] for tag in hit), name))
        if candidates:
            candidates.sort()
            if len(candidates) > 1 and candidates[0][0] == candidates[1][0]:
                stats['category: ambiguous'] += 1
                continue
            name = candidates[0][1]
            reason = plausible(row, tags, name, standard[name], keys)
            if reason:
                stats[f'category: skipped, {reason}'] += 1
                continue
            matches[name].append((row, 'category'))
            stats['category: matched'] += 1
            continue
        if not looks_german(row):
            continue
        title = row['product_name'] or row['generic_name']
        product_words = words(title)
        named = [name for name, key in keys.items() if key and name not in NAME_SKIP and name_matches(product_words, key)]
        if not named:
            continue
        if CONNECTORS.search(title) or len(product_words) > 5:
            stats['name: skipped, composite name'] += 1
            continue
        named.sort(key=lambda name: -len(' '.join(keys[name])))
        best = named[0]
        if any(' '.join(keys[other]) not in ' '.join(keys[best]) for other in named[1:]):
            stats['name: ambiguous'] += 1
            continue
        agreeing = APP_CATEGORY_TAGS.get(standard[best], [])
        if not agreeing or not tags.intersection(agreeing):
            stats['name: skipped, category does not agree'] += 1
            continue
        reason = plausible(row, tags, best, standard[best], keys)
        if reason:
            stats[f'name: skipped, {reason}'] += 1
            continue
        matches[best].append((row, 'name'))
        stats['name: matched'] += 1
    return matches, stats


def first_brand(brands):
    """The first brand; none when OFF has a quantity or a placeholder there («250 g», «-»)."""
    brand = brands.split(',')[0].strip()[:255]
    if re.fullmatch(r'[\d.,\s]*(g|kg|ml|cl|dl|l|x|stk|st)?[\d.,\s]*|\W*', brand, re.IGNORECASE):
        return ''
    return brand


def top_codes(matches, top=TOP):
    picked = {}
    for name, found in matches.items():
        found = sorted(found, key=lambda pair: popularity(pair[0]))
        picked[name] = found[:top]
    return picked


def read_subset(path):
    csv.field_size_limit(sys.maxsize)
    with open(path, encoding='utf-8', newline='') as source:
        return list(csv.DictReader(source, delimiter='\t'))


def write_codes(picked, path):
    rows = []
    for name in sorted(picked, key=fold):
        for row, method in picked[name]:
            rows.append([row['code'], name, first_brand(row['brands']), f'openfoodfacts:{method}'])
    with open(path, 'w', encoding='utf-8', newline='') as target:
        writer = csv.writer(target, lineterminator='\n')
        writer.writerow(['code', 'standard_product_name', 'brand', 'source'])
        writer.writerows(rows)
    return rows


METHOD = '''## Method

1. Swiss subset of the export: `en:switzerland` in `countries_tags`, valid GTIN-13/GTIN-8 (UPC-A as EAN-13), no
   in-store code (prefixes 02, 04, 20–29; EAN-8 starting with 0 or 2), no reserved GS1 prefix 05 (coupons), not in
   `EXCLUDE_CODES` (doubtful codes reviewed by hand), a product or generic name.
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
'''


def report(path, *, subset, standard, matches, picked, stats, sample_size, seed, dump_info):
    lines = []
    total = sum(len(found) for found in picked.values())
    lines += ['# Standard product codes: review report', '',
              f'Generated {date.today().isoformat()} by `scripts/standard-product-codes.py map` (see `scripts/README.md`).', '',
              '## Source', '', dump_info, '', METHOD,
              f'- Swiss subset: {len(subset)} products (`en:switzerland` in countries_tags, valid GTIN-13/GTIN-8, no in-store code, with a name).',
              f'- Standard products: {len(standard)}; mapped: {len(picked)}; codes kept: {total} (max. {TOP} per product, most popular in Switzerland first).',
              '', '## Matching counts (all candidates before the top-5 cut)', '']
    for key, value in sorted(stats.items()):
        lines.append(f'- {key}: {value}')
    lines += ['', '## Codes per standard product', '', '| Standard product | Candidates | Kept | Top product (brand) |', '|---|---|---|---|']
    for name in sorted(picked, key=fold):
        top = picked[name][0][0]
        lines.append(f'| {name} | {len(matches[name])} | {len(picked[name])} | {md(top["product_name"] or top["generic_name"])} ({md(first_brand(top["brands"]))}) |')
    unmatched = sorted((name for name in standard if name not in picked), key=fold)
    lines += ['', f'## Unmatched standard products ({len(unmatched)})', '', ', '.join(unmatched), '']
    flat = [(name, row, method) for name in picked for row, method in picked[name]]
    rng = random.Random(seed)
    sample = rng.sample(flat, min(sample_size, len(flat)))
    lines += [f'## Random sample ({len(sample)} kept codes, seed {seed})', '',
              '| Code | Standard product | OFF name | Brand | Method | OK |', '|---|---|---|---|---|---|']
    for name, row, method in sample:
        lines.append(f'| {row["code"]} | {name} | {md(row["product_name"] or row["generic_name"])} | {md(first_brand(row["brands"]))} | {method} | |')
    with open(path, 'w', encoding='utf-8') as target:
        target.write('\n'.join(lines) + '\n')


def md(text):
    return text.replace('|', '/').strip()


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest='command', required=True)
    p_extract = sub.add_parser('extract')
    p_extract.add_argument('dump')
    p_extract.add_argument('out')
    p_map = sub.add_parser('map')
    p_map.add_argument('subset')
    p_map.add_argument('--standard', default='database/data/standard-products.csv')
    p_map.add_argument('--categories', default='database/data/product-categories.json')
    p_map.add_argument('--out', default='database/data/standard-product-codes.csv')
    p_map.add_argument('--report', default='docs/standard-product-codes-report.md')
    p_map.add_argument('--sample', type=int, default=60)
    p_map.add_argument('--seed', type=int, default=6)
    p_map.add_argument('--dump-info', default='')
    args = parser.parse_args(argv)
    if args.command == 'extract':
        extract(args.dump, args.out)
        return
    standard = read_standard(args.standard, args.categories)
    subset = read_subset(args.subset)
    matches, stats = map_rows(subset, standard)
    picked = top_codes(matches)
    rows = write_codes(picked, args.out)
    report(args.report, subset=subset, standard=standard, matches=matches, picked=picked, stats=stats,
           sample_size=args.sample, seed=args.seed, dump_info=args.dump_info)
    print(f'{len(rows)} codes for {len(picked)} standard products written to {args.out}, report {args.report}')


if __name__ == '__main__':
    main()
