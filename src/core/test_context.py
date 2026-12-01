import hashlib
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from src.core.context import build_hex_context, format_hex_context
from src.core import context as context_module
from src.core.encoder import Hex64Encoder


VECTORS = json.loads((Path(__file__).with_name('hex_context_vectors.json')).read_text(encoding='utf-8'))


class HexContextTests(unittest.TestCase):
    def test_builds_same_language_neutral_schema(self):
        text = 'CPU overload'
        context = build_hex_context(text)
        encoded = Hex64Encoder().encode(text)

        self.assertEqual(context['schema'], 'hexlang.hex-context/1.0')
        self.assertTrue(context['deterministic'])
        self.assertEqual(context['input']['sha256'], hashlib.sha256(text.encode('utf-8')).hexdigest())
        self.assertEqual(context['encoding']['index'], encoded['index'])
        self.assertEqual(context['encoding']['binary'], encoded['binary'])
        self.assertEqual(context['hexagram']['binary'], encoded['binary'])
        self.assertTrue(context['hexagram']['id'].startswith('hex-'))
        self.assertTrue(context['structure']['lower']['key'])
        self.assertTrue(context['structure']['upper']['key'])
        self.assertEqual(context['structure']['palace']['shi'], context['hexagram']['shi_yao'])
        self.assertEqual(context['structure']['line_stats']['total'], 6)
        for key in ('cuo', 'zong', 'hu', 'jiao'):
            self.assertEqual(len(context['structure']['transformations'][key]['binary']), 6)
        self.assertTrue(context['sources']['knowledge_version'])
        self.assertTrue(context['sources']['source_ids'])

    def test_matches_cross_language_golden_vectors(self):
        feature = VECTORS['index_feature']
        for vector in VECTORS['vectors']:
            with self.subTest(input=vector['input']):
                context = build_hex_context(vector['input'])
                self.assertEqual(context['encoding']['binary'], vector['binary'])
                self.assertEqual(context['context_sha256'], vector['context_sha256'])
                embedding = context['features']['index_embedding_64d']
                self.assertEqual(len(embedding), feature['dim'])
                self.assertAlmostEqual(embedding[vector['index']], feature['center'])
                self.assertAlmostEqual(embedding[(vector['index'] - 1) % 64], feature['distance_1'])
                self.assertAlmostEqual(embedding[(vector['index'] + 2) % 64], feature['distance_2'])
                self.assertEqual(sum(value != 0 for value in embedding), feature['nonzero_count'])

    def test_formats_explicit_context_block(self):
        formatted = format_hex_context(build_hex_context('hello'))
        self.assertIn('[HexContext]', formatted)
        self.assertIn('hexlang.hex-context/1.0', formatted)
        self.assertIn('确定性', formatted)

    def test_rejects_empty_input(self):
        with self.assertRaises(ValueError):
            build_hex_context('')

    def test_canonical_files_resolve_from_project_root(self):
        context = build_hex_context('磁盘写满')
        self.assertEqual(context['encoding']['binary'], '011000')

    def test_validates_a_freshly_built_context(self):
        self.assertEqual(context_module.validate_hex_context(build_hex_context('CPU overload')), [])

    def test_rejects_fields_outside_the_frozen_schema(self):
        context = build_hex_context('CPU overload')
        context['unexpected'] = True
        self.assertTrue(any('unexpected' in error for error in context_module.validate_hex_context(context)))

    def test_detects_authoritative_content_changed_without_updating_digest(self):
        context = build_hex_context('CPU overload')
        context['hexagram']['category'] = 'tampered'
        self.assertTrue(any('context_sha256' in error for error in context_module.validate_hex_context(context)))

    def test_detects_a_changed_derived_index_feature(self):
        context = build_hex_context('CPU overload')
        context['features']['index_embedding_64d'][0] += 0.5
        self.assertTrue(any('index_embedding_64d' in error for error in context_module.validate_hex_context(context)))

    def test_rejects_boolean_const_when_integer_is_supplied(self):
        context = build_hex_context('CPU overload')
        context['deterministic'] = 1
        self.assertTrue(any('deterministic' in error for error in context_module.validate_hex_context(context)))

    def test_rejects_non_finite_index_features(self):
        context = build_hex_context('CPU overload')
        context['features']['index_embedding_64d'][0] = float('nan')
        self.assertTrue(any('index_embedding_64d' in error for error in context_module.validate_hex_context(context)))


if __name__ == '__main__':
    unittest.main()
