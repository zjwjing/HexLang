import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from src.training.feedback_manager import FeedbackManager


class FeedbackManagerVersionTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.base_dir = Path(self.temp_dir.name)
        self.manager = FeedbackManager(str(self.base_dir))
        self.active_adapter = self.base_dir / 'adapters' / 'hex64-v1'
        self.active_adapter.mkdir(parents=True)
        (self.active_adapter / 'adapter.bin').write_text('original', encoding='utf-8')

    def tearDown(self):
        self.temp_dir.cleanup()

    def test_save_version_records_label_and_preserves_adapter(self):
        version = self.manager.save_version(str(self.active_adapter), label='v1.2.3')

        self.assertEqual(version['version'], 'v1.2.3')
        self.assertEqual(version['label'], 'v1.2.3')
        self.assertEqual(
            (self.base_dir / 'adapters' / 'v1.2.3' / 'adapter.bin').read_text(encoding='utf-8'),
            'original',
        )
        self.assertEqual(self.manager.list_versions()[0]['version'], 'v1.2.3')

    def test_relative_adapter_path_resolves_from_project_root(self):
        version = self.manager.save_version('adapters/hex64-v1', label='v1.2.4')

        self.assertEqual(version['source'], 'adapters/hex64-v1')
        self.assertTrue((self.base_dir / 'adapters' / 'v1.2.4' / 'adapter.bin').exists())

    def test_rollback_restores_saved_adapter(self):
        self.manager.save_version(str(self.active_adapter), label='v1.2.3')
        (self.active_adapter / 'adapter.bin').write_text('changed', encoding='utf-8')

        self.assertTrue(self.manager.rollback('v1.2.3'))
        self.assertEqual((self.active_adapter / 'adapter.bin').read_text(encoding='utf-8'), 'original')

    def test_rollback_rejects_path_traversal(self):
        outside = self.base_dir / 'outside'
        outside.mkdir()
        (outside / 'adapter.bin').write_text('outside', encoding='utf-8')

        self.assertFalse(self.manager.rollback('../outside'))
        self.assertEqual((self.active_adapter / 'adapter.bin').read_text(encoding='utf-8'), 'original')


if __name__ == '__main__':
    unittest.main()
