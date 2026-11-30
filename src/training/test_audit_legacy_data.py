import json
import tempfile
import unittest
from pathlib import Path

from src.training.audit_legacy_data import audit_legacy_dataset


def record(user, name, binary):
    return {
        'messages': [
            {'role': 'system', 'content': 'system'},
            {'role': 'user', 'content': user},
            {'role': 'assistant', 'content': f'[Hex64 溯源：{name}({binary})，语义标签：test]'},
        ]
    }


class LegacyDataAuditTests(unittest.TestCase):
    def test_detects_label_independence_and_answer_prefix_leakage(self):
        rows = [record('CPU overload', f'卦{i}', format(i, '06b')) for i in range(64)]
        rows.append(record('乾为地(111111) [{hex}]', '乾为地', '111111'))
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'legacy.jsonl'
            path.write_text('\n'.join(json.dumps(row, ensure_ascii=False) for row in rows), encoding='utf-8')
            report = audit_legacy_dataset(path)

        self.assertEqual(report['records'], 65)
        self.assertEqual(report['unique_user_exact'], 2)
        self.assertEqual(report['unique_body_inputs'], 2)
        self.assertEqual(report['bodies_with_all_64_labels'], 1)
        self.assertEqual(report['answer_prefix_records'], 1)
        self.assertEqual(report['placeholder_occurrences'], 1)
        self.assertEqual(report['status'], 'reject')

    def test_counts_malformed_json_without_losing_valid_records(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'legacy.jsonl'
            valid = json.dumps(record('disk full', '乾为地', '111111'), ensure_ascii=False)
            path.write_text(f'{valid}\nnot-json\n', encoding='utf-8')
            report = audit_legacy_dataset(path)

        self.assertEqual(report['records'], 1)
        self.assertEqual(report['invalid_json_records'], 1)
        self.assertEqual(report['missing_trace_records'], 0)


if __name__ == '__main__':
    unittest.main()
