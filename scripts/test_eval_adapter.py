import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

_spec = importlib.util.spec_from_file_location(
    'hexlang_eval_adapter',
    Path(__file__).with_name('eval_adapter.py'),
)
eval_adapter = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(eval_adapter)


class FakeLoader:
    def __init__(self, response):
        self.response = response

    def chat_with_history(self, input_text, system_prompt):
        return self.response


class EvalAdapterTests(unittest.TestCase):
    def test_extracts_hexagram_from_real_output_format(self):
        response = '[Hex64] 本卦: 泽雷随 (二进制: 010111) | 互卦: 水天需'
        self.assertEqual(eval_adapter.extract_hex_name(response), '泽雷随')

    def test_evaluation_uses_loader_outputs_instead_of_simulated_hits(self):
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / 'results.jsonl'
            test_set = Path(tmp) / 'test.jsonl'
            test_set.write_text(
                json.dumps({'input': 'CPU 过载', 'correct_hex': '泽雷随', 'scene': 'ops'}, ensure_ascii=False) + '\n',
                encoding='utf-8',
            )

            def factory(model_type):
                if model_type == 'base':
                    return FakeLoader('[Hex64] 本卦: 坤为地 (000000)')
                return FakeLoader('[Hex64] 本卦: 泽雷随 (010111)')

            results = eval_adapter.run_evaluation(
                model_type='both',
                loader_factory=factory,
                output_path=str(output),
                test_set_path=str(test_set),
            )

            self.assertEqual(len(results), 1)
            self.assertFalse(results[0]['hit_base'])
            self.assertTrue(results[0]['hit_adapter'])
            self.assertIn('坤为地', results[0]['base_output'])
            self.assertIn('泽雷随', results[0]['adapter_output'])
            self.assertTrue(output.exists())

    def test_inference_failure_does_not_write_fake_report(self):
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / 'results.jsonl'

            def factory(model_type):
                raise RuntimeError('model unavailable')

            with self.assertRaisesRegex(RuntimeError, 'model unavailable'):
                eval_adapter.run_evaluation(
                    model_type='base',
                    loader_factory=factory,
                    output_path=str(output),
                )
            self.assertFalse(output.exists())


if __name__ == '__main__':
    unittest.main()
