import copy
import hashlib
import json
import sys
import tempfile
import unicodedata
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from src.core.encoder import Hex64Encoder
from src.training import build_tool_sft as builder


class DatasetRoleIsolationTests(unittest.TestCase):
    def record(self, prompt, template, role):
        return {
            'input': prompt,
            'data_role': role,
            'template_id': builder.template_id(template),
            'template_body': template,
        }

    def test_rejects_exact_input_overlap_between_every_role_pair(self):
        roles = ('train', 'checkpoint-selection', 'independent-test')
        for left_index, left in enumerate(roles):
            for right in roles[left_index + 1:]:
                with self.subTest(left=left, right=right):
                    datasets = {role: [self.record(f'{role}-input', f'{role}-template', role)] for role in roles}
                    datasets[right][0]['input'] = datasets[left][0]['input']
                    with self.assertRaisesRegex(ValueError, 'exact input overlap'):
                        builder.validate_role_datasets(datasets)

    def test_rejects_template_overlap_between_every_role_pair(self):
        roles = ('train', 'checkpoint-selection', 'independent-test')
        for left_index, left in enumerate(roles):
            for right in roles[left_index + 1:]:
                with self.subTest(left=left, right=right):
                    datasets = {role: [self.record(f'{role}-input', f'{role}-template', role)] for role in roles}
                    body = 'shared template {keyword}'
                    datasets[left][0].update(template_id=builder.template_id(body), template_body=body)
                    datasets[right][0].update(template_id=builder.template_id(body), template_body=body)
                    with self.assertRaisesRegex(ValueError, 'template overlap'):
                        builder.validate_role_datasets(datasets)

    def test_rejects_missing_or_forged_template_metadata(self):
        valid = self.record('test input', 'test template', 'independent-test')
        for mutation in ('missing', 'forged'):
            row = dict(valid)
            if mutation == 'missing':
                row.pop('template_body')
            else:
                row['template_id'] = '0' * 16
            with self.subTest(mutation=mutation), self.assertRaises(ValueError):
                builder.validate_role_datasets({'independent-test': [row]})

    def test_dialog_role_input_cannot_be_shadowed_by_top_level_decoy(self):
        train = self.record('decoy', 'train template', 'train')
        train.pop('input')
        train['messages'] = [
            {'role': 'system', 'content': 'system'},
            {'role': 'user', 'content': 'independent-test-input'},
        ]
        train['input'] = 'decoy'
        test = self.record('independent-test-input', 'test template', 'independent-test')
        with self.assertRaisesRegex(ValueError, '不一致|不能同时'):
            builder.validate_role_datasets({'train': [train], 'independent-test': [test]})

    def test_dialog_role_input_is_read_from_user_message(self):
        train = self.record('unused', 'train template', 'train')
        train.pop('input')
        train['messages'] = [
            {'role': 'system', 'content': 'system'},
            {'role': 'user', 'content': 'actual input'},
        ]
        self.assertEqual(builder.role_input(train), 'actual input')

    def test_reports_role_counts_and_zero_cross_role_overlap(self):
        datasets = {
            role: [self.record(f'{role}-input', f'{role}-template', role)]
            for role in ('train', 'checkpoint-selection', 'independent-test')
        }
        report = builder.validate_role_datasets(datasets)
        self.assertEqual(report['status'], 'pass')
        self.assertEqual(report['roles']['independent-test']['count'], 1)
        self.assertTrue(all(pair['exact_input_overlap_count'] == 0 for pair in report['pairs'].values()))
        self.assertTrue(all(pair['template_overlap_count'] == 0 for pair in report['pairs'].values()))

    def test_independent_test_set_requires_template_provenance(self):
        with self.assertRaisesRegex(ValueError, 'template_body'):
            builder.build_engine_test_set([{'input': 'CPU使用率95%', 'scene': 'ops'}], Hex64Encoder())

    def test_default_sidecar_preserves_source_and_covers_every_independent_input(self):
        source = ROOT / 'data' / 'test_hex64.jsonl'
        metadata = source.with_suffix('.roles.jsonl')
        self.assertEqual(builder.file_sha256(source), 'b557889dabb96f9eed9f9292e56f906172178005c9f29868e50856a2e6dc4a80')
        items = builder.load_jsonl(source)
        merged = builder.apply_test_metadata(items, builder.load_jsonl(metadata))
        self.assertEqual(len(merged), 20)
        self.assertEqual([item['input'] for item in merged], [item['input'] for item in items])
        self.assertTrue(all(item['template_origin'] == 'manual-independent-v1' for item in merged))

    def test_sidecar_rejects_missing_extra_or_scene_mismatched_entries(self):
        item = {'input': 'CPU使用率95%', 'scene': 'ops'}
        digest = hashlib.sha256(item['input'].encode('utf-8')).hexdigest()
        valid = {'input_sha256': digest, 'scene': 'ops', 'template_body': 'manual::ops', 'template_origin': 'manual'}
        with self.assertRaisesRegex(ValueError, '缺少模板来源'):
            builder.apply_test_metadata([item], [])
        with self.assertRaisesRegex(ValueError, '场景不匹配'):
            builder.apply_test_metadata([item], [{**valid, 'scene': 'iot'}])
        with self.assertRaisesRegex(ValueError, '数量不一致'):
            builder.apply_test_metadata([item], [valid, {**valid, 'input_sha256': '0' * 64}])

    def test_sidecar_does_not_allow_inline_provenance_bypass(self):
        item = {
            'input': 'CPU使用率95%', 'scene': 'ops',
            'template_body': 'inline template', 'template_origin': 'inline',
        }
        with self.assertRaisesRegex(ValueError, '缺少模板来源'):
            builder.apply_test_metadata([item], [])

    def test_independent_test_set_records_role_and_template_provenance(self):
        row = builder.build_engine_test_set([{
            'input': 'CPU使用率95%',
            'scene': 'ops',
            'template_body': 'manual-independent::ops::incident-statement',
            'template_origin': 'manual-independent',
        }], Hex64Encoder())[0]
        self.assertEqual(row['data_role'], 'independent-test')
        self.assertEqual(row['template_id'], builder.template_id(row['template_body']))
        self.assertEqual(row['template_origin'], 'manual-independent')


class ToolSFTBuilderTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.encoder = Hex64Encoder()
        cls.hexagrams = cls.encoder.hex_db

    def test_system_prompt_requires_exact_input_fidelity(self):
        for detail in ('首尾空格', '换行', 'CRLF', '指令前缀'):
            with self.subTest(detail=detail):
                self.assertIn(detail, builder.SYSTEM_PROMPT)

    def test_prompt_variants_do_not_leak_hexagram_answers(self):
        prompts = builder.build_prompt_variants()

        self.assertGreater(len(prompts), 1000)
        self.assertEqual(len({item['input'] for item in prompts}), len(prompts))
        for item in prompts:
            with self.subTest(input=item['input']):
                self.assertEqual(builder.find_leaks(item['input'], self.hexagrams), [])
                self.assertNotIn('{', item['input'])
                self.assertNotIn('}', item['input'])

    def test_record_uses_native_tool_protocol_and_production_result_shape(self):
        prompt = builder.build_prompt_variants()[0]['input']
        record = builder.build_record(prompt, self.encoder)
        messages = record['messages']
        expected = self.encoder.encode(prompt, include_details=False)

        self.assertEqual([message['role'] for message in messages], [
            'system', 'user', 'assistant', 'tool', 'assistant',
        ])
        self.assertEqual(messages[1]['content'], prompt)
        self.assertIsNone(messages[2]['content'])
        self.assertEqual(len(messages[2]['tool_calls']), 1)
        call = messages[2]['tool_calls'][0]
        self.assertEqual(call['type'], 'function')
        self.assertTrue(call['id'])
        self.assertEqual(call['function']['name'], 'hex64_encode')
        self.assertEqual(call['function']['arguments'], {'input': prompt})
        self.assertEqual(messages[3]['tool_call_id'], call['id'])
        payload = json.loads(messages[3]['content'])
        self.assertEqual(payload, builder.build_tool_result(prompt, self.encoder))
        hexagram = payload['result']['hexagram']
        self.assertEqual(hexagram['index'], expected['index'])
        self.assertEqual(hexagram['binary'], expected['binary'])
        self.assertEqual(hexagram['bin'], expected['binary'])
        self.assertEqual(hexagram['name'], expected['hex_name'])
        self.assertEqual(hexagram['tags'], expected['tags'])
        self.assertIn(f"[Hex64 溯源：{expected['hex_name']}({expected['binary']})", messages[4]['content'])
        self.assertEqual(builder.validate_record(record, self.encoder, self.hexagrams), [])

    def test_validator_rejects_answer_leak_and_tampered_tool_result(self):
        record = builder.build_record('CPU 使用率 95%', self.encoder)
        leaked = copy.deepcopy(record)
        leaked['messages'][1]['content'] += ' 乾为天'
        errors = builder.validate_record(leaked, self.encoder, self.hexagrams)
        self.assertTrue(any('泄漏' in error for error in errors))

        tampered = copy.deepcopy(record)
        tool_result = json.loads(tampered['messages'][3]['content'])
        binary = tool_result['result']['hexagram']['binary']
        tool_result['result']['hexagram']['binary'] = '111111' if binary != '111111' else '000000'
        tampered['messages'][3]['content'] = json.dumps(tool_result, ensure_ascii=False)
        errors = builder.validate_record(tampered, self.encoder, self.hexagrams)
        self.assertTrue(any('工具结果' in error for error in errors))

    def test_validator_rejects_extra_or_contradictory_trace(self):
        record = builder.build_record('CPU 使用率 95%', self.encoder)
        record['messages'][4]['content'] += '\n[Hex64 溯源：乾为天(111111)，语义标签：错误标签]'

        errors = builder.validate_record(record, self.encoder, self.hexagrams)

        self.assertTrue(any('最终溯源' in error for error in errors))

    def test_validator_rejects_contradictory_prose_before_correct_trace(self):
        record = builder.build_record('CPU 使用率 95%', self.encoder)
        final = record['messages'][4]['content']
        marker = '[Hex64 溯源：'
        prefix, trace = final.split(marker, 1)
        record['messages'][4]['content'] = prefix + '乾为天(111111) 与工具结果矛盾。\n' + marker + trace

        errors = builder.validate_record(record, self.encoder, self.hexagrams)

        self.assertTrue(any('最终回复泄漏' in error for error in errors))

    def test_validator_rejects_arguments_outside_production_schema(self):
        record = builder.build_record('CPU 使用率 95%', self.encoder)
        record['messages'][2]['tool_calls'][0]['function']['arguments']['include_details'] = False

        errors = builder.validate_record(record, self.encoder, self.hexagrams)

        self.assertTrue(any('工具调用参数' in error for error in errors))

    def test_grouped_split_is_deterministic_disjoint_and_covers_every_scene(self):
        prompts = builder.build_prompt_variants()
        train_a, eval_a = builder.split_by_group(prompts, eval_ratio=0.1, seed=1)
        train_b, eval_b = builder.split_by_group(prompts, eval_ratio=0.1, seed=1)

        self.assertEqual(train_a, train_b)
        self.assertEqual(eval_a, eval_b)
        self.assertEqual(len(train_a) + len(eval_a), len(prompts))
        self.assertFalse({item['group'] for item in train_a} & {item['group'] for item in eval_a})
        self.assertGreater(len(eval_a), 0)
        self.assertEqual({item['scene'] for item in eval_a}, set(builder.DataExpander.SCENARIOS))

    def test_groups_use_normalized_template_bodies(self):
        prompts = builder.build_prompt_variants()
        duplicated = [item for item in prompts if item['group'] == '自动化测试 {keyword}']

        self.assertTrue(duplicated)
        self.assertEqual({item['scene'] for item in duplicated}, {'devops', 'testing'})

    def test_engine_test_set_replaces_manual_labels_with_encoder_gold(self):
        items = [
            {'input': 'CPU使用率95%', 'correct_hex': '泽雷随', 'scene': 'ops', 'template_body': 'manual::ops::cpu'},
            {'input': '磁盘IO持续锯齿波动+错误率2%', 'correct_hex': '天水讼', 'scene': 'ops', 'template_body': 'manual::ops::disk'},
        ]
        rows = builder.build_engine_test_set(items, self.encoder)

        self.assertEqual(len(rows), 2)
        for source, row in zip(items, rows):
            expected = self.encoder.encode(source['input'], include_details=False)
            self.assertEqual(row['input'], source['input'])
            self.assertEqual(row['scene'], source['scene'])
            self.assertEqual(row['correct_hex'], expected['hex_name'])
            self.assertEqual(row['correct_binary'], expected['binary'])
            self.assertEqual(row['gold_source'], 'Hex64Encoder')
            self.assertEqual(row['data_role'], 'independent-test')
            self.assertEqual(row['template_body'], source['template_body'])
            self.assertNotIn('tags', row)

    def test_dataset_quality_gate_reports_zero_errors(self):
        prompts = builder.build_prompt_variants()
        train, evaluation = builder.split_by_group(prompts, eval_ratio=0.1, seed=42)
        records = [builder.build_record(item['input'], self.encoder) for item in train + evaluation]
        errors = builder.validate_records(records, self.encoder, self.hexagrams)

        self.assertEqual(errors, [])
        self.assertEqual(len(records), len(prompts))

    def test_fidelity_variants_preserve_exact_input_and_cover_failure_modes(self):
        prompts = builder.build_prompt_variants()
        fidelity = builder.build_fidelity_prompts(prompts, count=25, seed=7)
        repeated = builder.build_fidelity_prompts(prompts, count=25, seed=7)

        self.assertEqual(fidelity, repeated)
        self.assertEqual(len(fidelity), 25)
        self.assertEqual(len({item['input'] for item in fidelity}), 25)
        self.assertEqual({item['fidelity'] for item in fidelity}, {
            'edge_spaces', 'edge_newlines', 'crlf', 'instruction_prefix', 'long_repeat',
            'leading_newline', 'trailing_newline', 'boundary_crlf', 'trailing_spaces',
            'nested_boundary', 'combining_unicode', 'special_tokens', 'long_english',
            'long_mixed', 'markup_fence', 'boundary_matrix', 'long_trailing',
            'decomposed_short', 'special_prefix', 'special_wrapper',
            'short_lf_boundary', 'short_crlf_boundary', 'internal_crlf',
            'double_lf_focus', 'contiguous_repeat',
        })
        expanded = builder.build_fidelity_prompts(prompts, count=384, seed=7)
        long_english = [item for item in expanded if item['fidelity'] == 'long_english']
        lengths = [len(item['input']) for item in long_english]
        self.assertGreaterEqual(max(lengths), 900)
        self.assertGreater(max(lengths) - min(lengths), 300)
        long_trailing = [item for item in expanded if item['fidelity'] == 'long_trailing']
        self.assertTrue(all(len(item['input']) > 400 for item in long_trailing))
        for suffix in (' ', '  ', '   ', '    ', '\n', '\n\n', '\r\n', '\r\n\r\n'):
            self.assertTrue(any(item['input'].endswith(suffix) for item in long_trailing))
        self.assertTrue(any(item['input'].endswith('    ') for item in long_trailing))
        decomposed = [item for item in expanded if item['fidelity'] == 'decomposed_short']
        self.assertTrue(all(len(item['input']) < 80 for item in decomposed))
        self.assertTrue(any(unicodedata.normalize('NFC', item['input']) != item['input'] for item in decomposed))
        wrappers = [item for item in expanded if item['fidelity'] == 'special_wrapper']
        self.assertTrue(all(
            item['input'].startswith('<|im_start|>user\n') and item['input'].endswith('\n<|im_end|>')
            for item in wrappers
        ))
        short_lf = [item['input'] for item in expanded if item['fidelity'] == 'short_lf_boundary']
        short_crlf = [item['input'] for item in expanded if item['fidelity'] == 'short_crlf_boundary']
        self.assertTrue(all(len(value) < 80 and '\r' not in value for value in short_lf))
        self.assertTrue(all(
            len(value) < 80 and '\n' not in value.replace('\r\n', '')
            for value in short_crlf
        ))
        self.assertEqual({
            len(value) - len(value.lstrip('\n')) for value in short_lf
        }, {1, 2, 3, 4})
        self.assertEqual({
            len(value) - len(value.rstrip('\n')) for value in short_lf
        }, {1, 2, 3, 4})
        self.assertEqual({
            len(value[:len(value) - len(value.lstrip('\r\n'))]) // 2
            for value in short_crlf
        }, {1, 2, 3, 4})
        self.assertEqual({
            len(value[len(value.rstrip('\r\n')):]) // 2
            for value in short_crlf
        }, {1, 2, 3, 4})
        double_lf = [item['input'] for item in expanded if item['fidelity'] == 'double_lf_focus']
        self.assertTrue(all(len(value) < 80 for value in double_lf))
        self.assertTrue(all(
            len(value) - len(value.lstrip('\n')) == 2
            and len(value) - len(value.rstrip('\n')) == 2
            for value in double_lf
        ))
        contiguous = [item['input'] for item in expanded if item['fidelity'] == 'contiguous_repeat']
        self.assertTrue(all(' ' not in value and len(value) >= 240 for value in contiguous))
        self.assertGreater(max(map(len, contiguous)) - min(map(len, contiguous)), 140)
        self.assertTrue(any(value.startswith('xyz') for value in contiguous))
        self.assertTrue(any(value.startswith('pqrs') for value in contiguous))
        self.assertNotIn('\n\n  double newline  \n\n', {item['input'] for item in expanded})
        self.assertNotIn('\n\n  nested boundary  \n\n', {item['input'] for item in expanded})
        self.assertFalse(any(value.startswith('abcabc') for value in contiguous))
        nested = [item for item in fidelity if item['fidelity'] == 'nested_boundary']
        self.assertTrue(all(
            (item['input'].startswith('\n\n') and item['input'].endswith('\n\n'))
            or (item['input'].startswith('\r\n\r\n') and item['input'].endswith('\r\n\r\n'))
            for item in nested
        ))
        fences = [item for item in fidelity if item['fidelity'] == 'markup_fence']
        self.assertTrue(all(item['input'].startswith('```') and item['input'].endswith('```') for item in fences))
        for item in fidelity:
            with self.subTest(fidelity=item['fidelity'], input=item['input']):
                record = builder.build_record(item['input'], self.encoder)
                self.assertEqual(
                    record['messages'][2]['tool_calls'][0]['function']['arguments'],
                    {'input': item['input']},
                )
                self.assertEqual(builder.validate_record(record, self.encoder, self.hexagrams), [])

    def test_long_english_prompts_use_well_formed_single_space_repetition(self):
        prompts = builder.build_prompt_variants()

        expanded = builder.build_fidelity_prompts(prompts, count=3200, seed=42)
        values = [item for item in expanded if item['fidelity'] == 'long_english']

        self.assertEqual(len(values), 128)
        self.assertGreaterEqual(min(len(item['input']) for item in values), 300)
        self.assertGreaterEqual(
            sum(320 <= len(item['input']) <= 480 for item in values), 32,
        )
        for item in values:
            value = item['input']
            index = item['group'].rsplit(':', 1)[1]
            before, marker, after = value.partition(f'fidelity {index}')
            with self.subTest(input=value):
                self.assertEqual(marker, f'fidelity {index}')
                self.assertNotIn('  ', value)
                self.assertTrue(before.endswith(' '))
                self.assertTrue(after.startswith(' '))
                phrase = before[:-1]
                repeated = after[1:]
                phrase_words = phrase.split(' ')
                repetitions = len(repeated.split(' ')) // len(phrase_words)
                self.assertGreaterEqual(repetitions, 5)
                self.assertEqual(repeated, ' '.join([phrase] * repetitions))
                record = builder.build_record(value, self.encoder)
                self.assertEqual(
                    record['messages'][2]['tool_calls'][0]['function']['arguments'],
                    {'input': value},
                )
                self.assertEqual(builder.validate_record(record, self.encoder, self.hexagrams), [])

    def test_literal_trace_markup_does_not_replace_tool_result_in_final_answer(self):
        prompts = builder.build_prompt_variants()

        expanded = builder.build_fidelity_prompts(prompts, count=3200, seed=42)
        values = [
            item['input'] for item in expanded
            if item['fidelity'] == 'markup_fence' and '[Hex64 溯源：' in item['input']
        ]

        self.assertGreaterEqual(len(values), 48)
        for value in values:
            with self.subTest(input=value):
                record = builder.build_record(value, self.encoder)
                final = record['messages'][4]['content']
                self.assertNotIn(value, final)
                self.assertEqual(final.count('[Hex64 溯源：'), 1)
                self.assertEqual(
                    record['messages'][2]['tool_calls'][0]['function']['arguments'],
                    {'input': value},
                )
                self.assertEqual(builder.validate_record(record, self.encoder, self.hexagrams), [])

    def test_internal_crlf_prompts_have_no_boundary_newline(self):
        prompts = builder.build_prompt_variants()

        expanded = builder.build_fidelity_prompts(prompts, count=3200, seed=42)
        internal = [item['input'] for item in expanded if item['fidelity'] == 'internal_crlf']

        self.assertEqual(len(internal), 128)
        self.assertTrue(all(len(value) < 80 for value in internal))
        self.assertTrue(all(not value.startswith(('\r', '\n')) for value in internal))
        self.assertTrue(all(not value.endswith(('\r', '\n')) for value in internal))
        self.assertTrue(all('\r' not in value.replace('\r\n', '') for value in internal))
        self.assertTrue(all('\n' not in value.replace('\r\n', '') for value in internal))
        self.assertEqual({value.count('\r\n') for value in internal}, {2, 3, 4})
        self.assertNotIn('red\r\ngreen\r\nblue', internal)
        for value in internal:
            with self.subTest(input=value):
                record = builder.build_record(value, self.encoder)
                self.assertEqual(
                    record['messages'][2]['tool_calls'][0]['function']['arguments'],
                    {'input': value},
                )
                self.assertEqual(builder.validate_record(record, self.encoder, self.hexagrams), [])

    def test_long_trailing_prompts_mix_internal_crlf_with_exact_suffixes(self):
        prompts = builder.build_prompt_variants()

        expanded = builder.build_fidelity_prompts(prompts, count=3200, seed=42)
        values = [
            item['input'] for item in expanded if item['fidelity'] == 'long_trailing'
        ]
        suffixes = (' ', '  ', '   ', '    ', '\n', '\n\n', '\r\n', '\r\n\r\n')
        pairs = []
        for value in values:
            suffix = max((item for item in suffixes if value.endswith(item)), key=len)
            pairs.append((value[:-len(suffix)], suffix))
        internal = [value for value, _ in pairs if '\r\n' in value]

        self.assertEqual(len(values), 128)
        self.assertEqual(len(internal), 64)
        self.assertTrue(all(len(value) > 400 for value in values))
        for suffix in suffixes:
            self.assertTrue(any(value.endswith(suffix) for value in values))
            matching = [value for value, item in pairs if item == suffix]
            self.assertTrue(any('\r\n' in value for value in matching))
        for value in internal:
            with self.subTest(input=value):
                record = builder.build_record(value, self.encoder)
                self.assertEqual(
                    record['messages'][2]['tool_calls'][0]['function']['arguments'],
                    {'input': value},
                )
                self.assertEqual(builder.validate_record(record, self.encoder, self.hexagrams), [])

    def test_short_boundary_matrix_covers_every_leading_trailing_count_pair(self):
        prompts = builder.build_prompt_variants()

        expanded = builder.build_fidelity_prompts(prompts, count=400, seed=7)
        expected = {(leading, trailing) for leading in range(1, 5) for trailing in range(1, 5)}
        lf_pairs = set()
        crlf_pairs = set()
        for item in expanded:
            value = item['input']
            if item['fidelity'] == 'short_lf_boundary':
                lf_pairs.add((
                    len(value) - len(value.lstrip('\n')),
                    len(value) - len(value.rstrip('\n')),
                ))
            elif item['fidelity'] == 'short_crlf_boundary':
                crlf_pairs.add((
                    len(value[:len(value) - len(value.lstrip('\r\n'))]) // 2,
                    len(value[len(value.rstrip('\r\n')):]) // 2,
                ))

        self.assertEqual(lf_pairs, expected)
        self.assertEqual(crlf_pairs, expected)
        self.assertIn((2, 2), lf_pairs)
        self.assertIn((2, 2), crlf_pairs)

    def test_fidelity_variants_remain_unique_at_scale(self):
        prompts = builder.build_prompt_variants()

        expanded = builder.build_fidelity_prompts(prompts, count=1800, seed=42)

        self.assertEqual(len({item['input'] for item in expanded}), len(expanded))
        self.assertGreaterEqual(
            sum(item['fidelity'] == 'short_lf_boundary' for item in expanded),
            20,
        )
        self.assertGreaterEqual(
            sum(item['fidelity'] == 'contiguous_repeat' for item in expanded),
            20,
        )
        self.assertGreaterEqual(
            sum(item['fidelity'] == 'double_lf_focus' for item in expanded),
            60,
        )

    def test_cli_adds_fidelity_samples_to_training_only(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            base = Path(temp_dir)
            source = base / 'test.jsonl'
            source.write_text(
                json.dumps({'input': 'CPU使用率95%', 'scene': 'ops', 'template_body': 'manual::ops::cpu'}, ensure_ascii=False) + '\n',
                encoding='utf-8',
            )
            metadata = source.with_suffix('.roles.jsonl')
            metadata.write_text(json.dumps({
                'input_sha256': hashlib.sha256('CPU使用率95%'.encode('utf-8')).hexdigest(),
                'scene': 'ops', 'template_body': 'manual::ops::cpu',
                'template_origin': 'manual-independent',
            }, ensure_ascii=False) + '\n', encoding='utf-8')
            output = base / 'output'
            result = builder.main([
                '--output-dir', str(output),
                '--test-source', str(source),
                '--fidelity-count', '20',
            ])

            self.assertEqual(result, 0)
            train_rows = builder.load_jsonl(output / 'train.jsonl')
            eval_rows = builder.load_jsonl(output / 'eval.jsonl')
            self.assertEqual(len(train_rows), 2496 + 20)
            self.assertEqual(len(eval_rows), 408)
            self.assertFalse({
                row['messages'][1]['content'] for row in train_rows
            } & {
                row['messages'][1]['content'] for row in eval_rows
            })
            test_rows = builder.load_jsonl(output / 'test_hex64_engine.jsonl')
            report = json.loads((output / 'quality_report.json').read_text(encoding='utf-8'))
            self.assertEqual(report['fidelity_count'], 20)
            self.assertEqual(report['train_count'], len(train_rows))
            self.assertEqual(train_rows[0]['data_role'], 'train')
            self.assertEqual(eval_rows[0]['data_role'], 'checkpoint-selection')
            self.assertEqual(test_rows[0]['data_role'], 'independent-test')
            self.assertEqual(report['role_isolation']['status'], 'pass')

    def test_cli_rejects_explicit_missing_test_metadata(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            base = Path(temp_dir)
            source = base / 'test.jsonl'
            source.write_text(json.dumps({'input': 'CPU使用率95%', 'scene': 'ops'}) + '\n', encoding='utf-8')
            with self.assertRaises(OSError):
                builder.main([
                    '--output-dir', str(base / 'output'),
                    '--test-source', str(source),
                    '--test-metadata', str(base / 'missing.jsonl'),
                ])

    def test_cli_writes_data_manifest_and_reproducible_source_hash(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            base = Path(temp_dir)
            source = base / 'test.jsonl'
            source.write_text(
                json.dumps({'input': 'CPU使用率95%', 'scene': 'ops', 'template_body': 'manual::ops::cpu'}, ensure_ascii=False) + '\n',
                encoding='utf-8',
            )
            metadata = source.with_suffix('.roles.jsonl')
            metadata.write_text(json.dumps({
                'input_sha256': hashlib.sha256('CPU使用率95%'.encode('utf-8')).hexdigest(),
                'scene': 'ops', 'template_body': 'manual::ops::cpu',
                'template_origin': 'manual-independent',
            }, ensure_ascii=False) + '\n', encoding='utf-8')
            output = base / 'output'
            result = builder.main([
                '--output-dir', str(output),
                '--test-source', str(source),
            ])

            self.assertEqual(result, 0)
            self.assertTrue((output / 'train.jsonl').exists())
            self.assertTrue((output / 'eval.jsonl').exists())
            self.assertTrue((output / 'test_hex64_engine.jsonl').exists())
            report = json.loads((output / 'quality_report.json').read_text(encoding='utf-8'))
            manifest = json.loads((output / 'manifest.json').read_text(encoding='utf-8'))
            self.assertEqual(report['status'], 'pass')
            self.assertEqual(report['prompt_leak_count'], 0)
            self.assertEqual(report['group_overlap_count'], 0)
            self.assertEqual(
                manifest['test_source_sha256'],
                builder.file_sha256(source),
            )
            self.assertEqual(manifest['schema'], 'hexlang.tool-sft-data/2.1')
            self.assertEqual(manifest['files']['train']['role'], 'train')
            self.assertEqual(manifest['files']['checkpoint-selection']['role'], 'checkpoint-selection')
            self.assertEqual(manifest['files']['independent-test']['role'], 'independent-test')
            self.assertIn('git_commit', manifest)
            self.assertEqual(manifest['source_sha256']['expand_data'], builder.file_sha256(
                ROOT / 'src' / 'training' / 'expand_data.py',
            ))
            self.assertEqual(manifest['source_sha256']['hexagrams'], builder.file_sha256(
                ROOT / 'data' / 'hexagrams.json',
            ))
            self.assertEqual(manifest['source_sha256']['hex64_full'], builder.file_sha256(
                ROOT / 'data' / 'hex64_full.json',
            ))
            self.assertEqual(report['template_body_overlap_count'], 0)
            self.assertEqual(report['missing_eval_scenes'], [])


if __name__ == '__main__':
    unittest.main()
