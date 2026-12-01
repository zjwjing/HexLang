import importlib.util
import sys
import types
import unittest
from tempfile import TemporaryDirectory
from pathlib import Path

try:
    import torch  # noqa: F401
except ModuleNotFoundError:
    sys.modules['torch'] = types.ModuleType('torch')

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

_qwen_path = Path(__file__).resolve().parents[2] / 'src' / 'models' / 'qwen_loader.py'
_spec = importlib.util.spec_from_file_location('hexlang_qwen_loader', _qwen_path)
_qwen_module = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_qwen_module)
SemanticCache = _qwen_module.SemanticCache


class MemoryOnlySemanticCache(SemanticCache):
    def _save(self):
        pass


class SemanticCacheRequestKeyTests(unittest.TestCase):
    def setUp(self):
        self.tmp = TemporaryDirectory()
        self.cache = MemoryOnlySemanticCache(
            str(Path(self.tmp.name) / 'cache.json'),
            max_size=10,
        )
        self.hex_result = {
            'binary': '001011',
            'hex_name': '乾为天',
            'yao_weights': [0.1, 0.2, 0.3, 0.4, 0.5, 0.6],
        }
        self.request = {
            'user_id': 'user-a',
            'message': 'query-12',
            'history': [{'role': 'user', 'content': 'previous'}],
            'system_prompt': 'system-a',
            'model_id': 'qwen3-8b',
            'adapter_id': 'adapter-v1',
        }

    def tearDown(self):
        self.tmp.cleanup()

    def test_same_request_has_stable_key(self):
        first = self.cache._make_key(self.hex_result, self.request)
        second = self.cache._make_key(self.hex_result, self.request)
        self.assertEqual(first, second)
        self.assertEqual(len(first), 64)

    def test_different_questions_with_same_hex_do_not_share_key(self):
        other = {**self.request, 'message': 'query-30'}
        self.assertNotEqual(
            self.cache._make_key(self.hex_result, self.request),
            self.cache._make_key(self.hex_result, other),
        )

    def test_request_context_and_versions_are_part_of_key(self):
        variants = [
            {**self.request, 'user_id': 'user-b'},
            {**self.request, 'history': []},
            {**self.request, 'system_prompt': 'system-b'},
            {**self.request, 'model_id': 'qwen3-other'},
            {**self.request, 'adapter_id': 'adapter-v2'},
        ]
        base = self.cache._make_key(self.hex_result, self.request)
        for variant in variants:
            with self.subTest(variant=variant):
                self.assertNotEqual(base, self.cache._make_key(self.hex_result, variant))

    def test_get_and_put_require_request_context(self):
        with self.assertRaises(TypeError):
            self.cache.get(self.hex_result)
        with self.assertRaises(TypeError):
            self.cache.put(self.hex_result, 'answer')

    def test_cached_answer_is_scoped_to_full_request(self):
        self.assertIsNone(self.cache.get(self.hex_result, self.request))
        self.cache.put(self.hex_result, 'answer-a', self.request)
        self.assertEqual(self.cache.get(self.hex_result, self.request), 'answer-a')
        self.assertIsNone(self.cache.get(self.hex_result, {**self.request, 'message': 'query-30'}))
        self.assertIsNone(self.cache.get(self.hex_result, {**self.request, 'user_id': 'user-b'}))

    def test_chat_with_history_injects_structured_hex_context(self):
        class FakeEncoder:
            def encode(self, text):
                return {
                    'index': 11,
                    'hex_name': '乾为天',
                    'binary': '001011',
                    'category': 'system',
                    'tags': ['alert'],
                    'weight': 0.5,
                    'yao_weights': [0.1] * 6,
                    'inter_hex': {'hex_name': '无', 'binary': '-'},
                }

        captured = []
        loader = _qwen_module.QwenLoader.__new__(_qwen_module.QwenLoader)
        loader.cache = None
        loader.model_path = 'test-model'
        loader.adapter_path = None
        loader.use_adapter = False
        loader._get_encoder = lambda: FakeEncoder()
        loader.chat = lambda messages, **kwargs: captured.extend(messages) or 'answer'

        loader.chat_with_history('CPU overload', user_id='user-a')

        user_content = captured[-1]['content']
        self.assertIn('[HexContext]', user_content)
        self.assertIn('hexlang.hex-context/1.0', user_content)
        self.assertIn('CPU overload', user_content)


if __name__ == '__main__':
    unittest.main()
