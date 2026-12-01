import sys
import unittest
from pathlib import Path

try:
    import torch
except ModuleNotFoundError:
    torch = None

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

if torch is not None:
    from src.models.qwen_loader import QwenLoader


class FakeInputs(dict):
    def __init__(self, input_ids):
        super().__init__(input_ids=input_ids)
        self.input_ids = input_ids

    def to(self, device):
        return self


class FakeTokenizer:
    eos_token_id = 248046

    def apply_chat_template(self, messages, tokenize, add_generation_prompt):
        return 'prompt'

    def __call__(self, text, return_tensors):
        return FakeInputs(input_ids=torch.tensor([[1, 2]]))

    def decode(self, token_ids, skip_special_tokens):
        return 'answer'


class FakeModel:
    device = 'cpu'

    def __init__(self):
        self.kwargs = None

    def generate(self, **kwargs):
        self.kwargs = kwargs
        return torch.tensor([[1, 2, 3]])


@unittest.skipIf(torch is None, 'torch is not installed')
class QwenLoaderGenerationTests(unittest.TestCase):
    def test_chat_stops_on_tokenizer_chat_end_token(self):
        loader = QwenLoader.__new__(QwenLoader)
        loader.tokenizer = FakeTokenizer()
        loader.model = FakeModel()

        self.assertEqual(loader.chat([{'role': 'user', 'content': 'hello'}]), 'answer')
        self.assertEqual(loader.model.kwargs['eos_token_id'], loader.tokenizer.eos_token_id)
        self.assertEqual(loader.model.kwargs['pad_token_id'], loader.tokenizer.eos_token_id)


if __name__ == '__main__':
    unittest.main()
