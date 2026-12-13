"""Unit tests of scripts/standard-product-codes.py (standard library only).

Run: python3 -I -m unittest discover -s scripts/tests
"""

import csv
import importlib.util
import io
import os
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
SPEC = importlib.util.spec_from_file_location('standard_product_codes', os.path.join(HERE, '..', 'standard-product-codes.py'))
spc = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(spc)

HEADER = ['code', 'url', 'product_name', 'abbreviated_product_name', 'generic_name', 'quantity', 'brands', 'categories',
          'categories_tags', 'countries_tags', 'unique_scans_n', 'popularity_tags', 'main_category']


def export_line(**values):
    return '\t'.join(values.get(name, '') for name in HEADER) + '\n'


def row(code, name, tags, rank=10 ** 9, scans=0, brands='', generic=''):
    return {'code': code, 'product_name': name, 'abbreviated_product_name': '', 'generic_name': generic, 'quantity': '',
            'brands': brands, 'categories': '', 'categories_tags': ','.join(tags), 'unique_scans_n': str(scans),
            'ch_rank': str(rank), 'main_category': ''}


STANDARD = {'Milch': 'dairy', 'Vollmilch': 'dairy', 'Müesli': 'pantry', 'Butter': 'dairy', 'Rüebli': 'vegetables',
            'Fonduemischung': 'cheese', 'Käse': 'cheese', 'Ruchbrot': 'bread', 'Jasminreis': 'pantry'}


class GtinTest(unittest.TestCase):
    def test_check_digits_and_in_store_codes(self):
        self.assertTrue(spc.valid_gtin('7610200000002'))
        self.assertTrue(spc.valid_gtin('96385074'))
        self.assertFalse(spc.valid_gtin('7610200000003'))
        self.assertFalse(spc.valid_gtin('761020000000'))
        self.assertTrue(spc.in_store(spc.gtin14('2112345012506')))
        self.assertTrue(spc.in_store(spc.gtin14('21234569')))
        self.assertTrue(spc.in_store(spc.gtin14('01234565')))
        self.assertFalse(spc.in_store(spc.gtin14('7610200000002')))
        # GS1 prefix 05: coupons (UPC-A number system 5), never a product.
        self.assertTrue(spc.reserved(spc.gtin14('0540100002059')))
        self.assertFalse(spc.reserved(spc.gtin14('7610200000002')))
        self.assertFalse(spc.reserved(spc.gtin14('0036000291452')))

    def test_brand_without_quantities_or_placeholders(self):
        self.assertEqual(spc.first_brand('Valflora, Migros'), 'Valflora')
        self.assertEqual(spc.first_brand('250 g'), '')
        self.assertEqual(spc.first_brand('-'), '')
        self.assertEqual(spc.first_brand('365'), '')
        self.assertEqual(spc.first_brand('M-Classic'), 'M-Classic')

    def test_swiss_rank_of_the_latest_year(self):
        tags = 'top-1000-ch-scans-2025,top-500-ch-scans-2025,top-50-ch-scans-2019,top-100-de-scans-2026'
        self.assertEqual(spc.swiss_rank(tags), 500)
        self.assertEqual(spc.swiss_rank(''), 10 ** 9)


class ExtractTest(unittest.TestCase):
    def test_keeps_swiss_products_with_a_valid_gtin_and_a_name(self):
        lines = io.StringIO(
            '\t'.join(HEADER) + '\n'
            + export_line(code='7610200000002', product_name='Vollmilch', countries_tags='en:france,en:switzerland',
                          categories_tags='en:milks', popularity_tags='top-100-ch-scans-2026', unique_scans_n='7')
            + export_line(code='4006381333931', product_name='Butter', countries_tags='en:germany')
            + export_line(code='7610200000003', product_name='Falsche Prüfziffer', countries_tags='en:switzerland')
            + export_line(code='2112345012506', product_name='Käse vom Laden', countries_tags='en:switzerland')
            + export_line(code='4006381333948', product_name='', countries_tags='en:switzerland')
            + export_line(code='036000291452', generic_name='UPC product', countries_tags='en:switzerland')
            + export_line(code='0540100002059', product_name='Bananen', countries_tags='en:switzerland')
            + export_line(code='540101001358', product_name='Bananen Bio', countries_tags='en:switzerland')
            + export_line(code='8627593289036', product_name='Vollkornbrot', countries_tags='en:switzerland')
            + 'broken\tline\n'
        )
        rows = list(spc.extract_rows(lines))
        self.assertEqual([r['code'] for r in rows], ['7610200000002', '0036000291452'])
        self.assertEqual(rows[0]['ch_rank'], '100')
        self.assertEqual(rows[0]['unique_scans_n'], '7')

    def test_writes_a_tsv_from_a_gzip_export(self):
        import gzip
        with tempfile.TemporaryDirectory() as tmp:
            dump = os.path.join(tmp, 'dump.csv.gz')
            with gzip.open(dump, 'wt', encoding='utf-8') as target:
                target.write('\t'.join(HEADER) + '\n')
                target.write(export_line(code='7610200000002', product_name='Vollmilch UHT', countries_tags='en:switzerland'))
            out = os.path.join(tmp, 'swiss.tsv')
            spc.extract(dump, out)
            subset = spc.read_subset(out)
        self.assertEqual(len(subset), 1)


class MapTest(unittest.TestCase):
    def test_category_tags_the_most_specific_wins(self):
        rows = [
            row('7610200000002', 'Lait entier', ['en:dairies', 'en:milks', 'en:whole-milks']),
            row('7610200000019', 'Lait UHT', ['en:dairies', 'en:milks', 'en:uht-milks']),
            row('7610200000026', 'Lait', ['en:dairies', 'en:milks']),
        ]
        matches, stats = spc.map_rows(rows, STANDARD)
        self.assertEqual([r['code'] for r, _ in matches['Vollmilch']], ['7610200000002'])
        self.assertEqual(sorted(r['code'] for r, _ in matches['Milch']), ['7610200000019', '7610200000026'])
        self.assertEqual(stats['category: matched'], 3)

    def test_contradicting_tags_words_and_families_are_skipped(self):
        rows = [
            # A dried meat wrongly tagged as muesli, a chocolate milk, skyr-like words, pickled carrots.
            row('7610200000033', 'Viande séchée', ['en:breakfast-cereals', 'en:mueslis']),
            row('7610200000040', 'Choco Milch', ['en:dairies', 'en:milks', 'en:chocolate-milks']),
            row('7610200000057', 'Carottes', ['en:vegetables', 'en:carrots', 'en:canned-foods']),
            row('7610200000064', 'Basmati Rice', ['en:rices', 'en:jasmine-rice']),
            row('7610200000071', 'Rüebli', ['en:vegetables', 'en:carrots'], brands='Hero'),
        ]
        matches, stats = spc.map_rows(rows, STANDARD)
        self.assertEqual(dict(matches), {})
        self.assertEqual(stats['category: skipped, other product family'], 1)
        self.assertEqual(stats['category: skipped, excluded tag'], 1)
        self.assertEqual(stats['category: skipped, processed (fresh produce)'], 2)
        self.assertEqual(stats['category: skipped, excluded word'], 1)

    def test_a_product_naming_another_standard_product_is_skipped(self):
        rows = [row('7610200000088', 'Käse Fondue Moitié', ['en:preparations-for-fondue'])]
        matches, stats = spc.map_rows(rows, STANDARD)
        self.assertEqual(dict(matches), {})
        self.assertEqual(stats['category: skipped, names another standard product'], 1)

    def test_german_names_need_a_simple_name_and_an_agreeing_category(self):
        rows = [
            row('7610200000095', 'St. Galler Ruchbrot', ['en:breads']),
            row('7610200000101', 'Ruchbrot mit Nüssen', ['en:breads']),
            row('7610200000118', 'Ruchbrot', ['en:snacks']),
            row('7610200000125', 'Pain bis', ['en:breads']),
        ]
        matches, stats = spc.map_rows(rows, STANDARD)
        self.assertEqual([(r['code'], method) for r, method in matches['Ruchbrot']], [('7610200000095', 'name')])
        self.assertEqual(stats['name: skipped, composite name'], 1)
        self.assertEqual(stats['name: skipped, category does not agree'], 1)

    def test_top_codes_by_swiss_popularity_and_the_csv(self):
        rows = [row(f'76102000001{n}{spc.check_digit("76102000001" + str(n))}', 'Butter', ['en:butters'], rank=rank, scans=scans)
                for n, rank, scans in [(1, 10 ** 9, 50), (2, 500, 1), (3, 100, 1), (4, 10 ** 9, 60), (5, 1000, 0), (6, 10 ** 9, 0)]]
        matches, _ = spc.map_rows(rows, STANDARD)
        picked = spc.top_codes(matches)
        self.assertEqual([r['product_name'] for r, _ in picked['Butter']], ['Butter'] * 5)
        self.assertEqual([r['ch_rank'] for r, _ in picked['Butter']][:3], ['100', '500', '1000'])
        self.assertEqual([r['unique_scans_n'] for r, _ in picked['Butter']][3:], ['60', '50'])
        with tempfile.TemporaryDirectory() as tmp:
            out = os.path.join(tmp, 'codes.csv')
            spc.write_codes(picked, out)
            with open(out, encoding='utf-8') as source:
                lines = list(csv.reader(source))
        self.assertEqual(lines[0], ['code', 'standard_product_name', 'brand', 'source'])
        self.assertEqual(len(lines), 6)
        self.assertEqual(lines[1][1:], ['Butter', '', 'openfoodfacts:category'])


if __name__ == '__main__':
    unittest.main()
