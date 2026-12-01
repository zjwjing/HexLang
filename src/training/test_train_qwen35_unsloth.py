import argparse
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from src.training import build_tool_sft as builder
from src.training import train_qwen35_unsloth as training


def conversation(text='answer'):
    return {
        'messages': [
            {'role': 'user', 'content': 'question'},
            {'role': 'assistant', 'content': text},
        ]
    }


class Qwen35TrainingTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.base_dir = Path(self.temp_dir.name)
        self.data_file = self.base_dir / 'train.jsonl'
        self.records = [conversation(f'answer-{index}') for index in range(10)]
        self.data_file.write_text(
            ''.join(json.dumps(record, ensure_ascii=False) + '\n' for record in self.records),
            encoding='utf-8',
        )

    def tearDown(self):
        self.temp_dir.cleanup()

    def args(self, *extra):
        return training.parse_args([
            '--data', str(self.data_file),
            '--data-mode', 'conversation',
            *extra,
        ])

    def tool_args(self, *extra):
        return training.parse_args(['--data', str(self.data_file), *extra])

    def write_records(self, records):
        self.data_file.write_text(
            ''.join(json.dumps(record, ensure_ascii=False) + '\n' for record in records),
            encoding='utf-8',
        )

    def test_defaults_use_bf16_lora_for_qwen35_4b(self):
        args = self.args()

        self.assertEqual(args.model, 'unsloth/Qwen3.5-4B')
        self.assertEqual(training.model_options(args), {
            'model_name': 'unsloth/Qwen3.5-4B',
            'max_seq_length': 2048,
            'load_in_4bit': False,
            'load_in_16bit': True,
            'full_finetuning': False,
        })
        self.assertEqual(training.lora_options(args), {
            'r': 16,
            'target_modules': [
                'q_proj', 'k_proj', 'v_proj', 'o_proj',
                'gate_proj', 'up_proj', 'down_proj',
            ],
            'lora_alpha': 16,
            'lora_dropout': 0,
            'bias': 'none',
            'use_gradient_checkpointing': 'unsloth',
            'random_state': 42,
            'use_rslora': False,
            'loftq_config': None,
        })

    def test_sft_options_mask_prompts_and_do_not_pack_samples(self):
        options = training.training_options(self.args('--max-steps', '20'))

        self.assertIs(options['bf16'], True)
        self.assertIs(options['fp16'], False)
        self.assertIs(options['assistant_only_loss'], True)
        self.assertIs(options['packing'], False)
        self.assertIs(options['gradient_checkpointing'], True)
        self.assertEqual(options['per_device_train_batch_size'], 1)
        self.assertEqual(options['gradient_accumulation_steps'], 4)
        self.assertEqual(options['max_steps'], 20)
        self.assertEqual(options['max_length'], 2048)
        self.assertEqual(options['warmup_steps'], 1)
        self.assertNotIn('warmup_ratio', options)
        self.assertEqual(options['eval_strategy'], 'steps')
        self.assertTrue(options['load_best_model_at_end'])

    def test_full_training_uses_supported_fixed_warmup_steps(self):
        options = training.training_options(self.args())

        self.assertEqual(options['warmup_steps'], 200)
        self.assertNotIn('warmup_ratio', options)
        self.assertEqual(options['num_train_epochs'], 3)

    def test_trainer_uses_processing_class_for_current_trl(self):
        self.assertTrue(hasattr(training, 'trainer_kwargs'))
        tokenizer = object()
        train_dataset = object()
        eval_dataset = object()

        options = training.trainer_kwargs(tokenizer, train_dataset, eval_dataset)

        self.assertIs(options['processing_class'], tokenizer)
        self.assertIs(options['train_dataset'], train_dataset)
        self.assertIs(options['eval_dataset'], eval_dataset)
        self.assertNotIn('tokenizer', options)

    def test_load_conversations_preserves_valid_records(self):
        self.assertEqual(
            training.load_conversations(str(self.data_file), data_mode='conversation'),
            self.records,
        )

    def tool_record(self, prompt, role, template):
        record = builder.build_record(prompt, builder.Hex64Encoder())
        record.update({
            'data_role': role,
            'template_id': builder.template_id(template),
            'template_body': template,
            'scene': 'ops',
        })
        return record

    def test_tool_sft_mode_loads_native_tool_messages(self):
        encoder = builder.Hex64Encoder()
        record = self.tool_record('CPU使用率95%', 'train', 'train template')
        self.write_records([record])

        loaded = training.load_conversations(str(self.data_file), data_mode='tool-sft')

        self.assertEqual(loaded, [{**record, 'tools': [encoder.get_tool_schema()]}])
        self.assertEqual(loaded[0]['tools'][0]['function']['name'], 'hex64_encode')
        self.assertEqual([message['role'] for message in loaded[0]['messages']], [
            'system', 'user', 'assistant', 'tool', 'assistant',
        ])

    def test_tool_sft_mode_rejects_legacy_text_tool_protocol(self):
        legacy = {
            'messages': [
                {'role': 'system', 'content': 'system'},
                {'role': 'user', 'content': 'CPU使用率95%'},
                {'role': 'assistant', 'content': '[工具调用] {"name":"hex64_encode","arguments":{"input_str":"CPU使用率95%"}}'},
                {'role': 'user', 'content': '[工具结果] {"binary":"101110"}'},
                {'role': 'assistant', 'content': '[回复] done'},
            ]
        }
        self.write_records([legacy])

        with self.assertRaisesRegex(ValueError, '工具调用契约'):
            training.load_conversations(str(self.data_file), data_mode='tool-sft')

    def test_tool_sft_mode_rejects_direct_answer_leakage(self):
        leaked = self.tool_record('CPU使用率95%', 'train', 'train template')
        leaked['messages'][1]['content'] += '，正确卦名是泽火革，二进制101110'
        self.write_records([leaked])

        with self.assertRaisesRegex(ValueError, '用户输入泄漏'):
            training.load_conversations(str(self.data_file), data_mode='tool-sft')

    def test_tool_sft_rejects_independent_test_as_training_or_selection_data(self):
        for role in ('train', 'checkpoint-selection'):
            with self.subTest(role=role):
                row = self.tool_record('CPU使用率95%', 'independent-test', 'test template')
                self.write_records([row])
                with self.assertRaisesRegex(ValueError, 'independent-test'):
                    training.load_conversations(str(self.data_file), data_mode='tool-sft', expected_role=role)

    def test_tool_sft_rejects_cross_role_input_and_template_overlap(self):
        for overlap in ('input', 'template'):
            with self.subTest(overlap=overlap):
                train = self.tool_record('CPU使用率95%', 'train', 'train template')
                selection = self.tool_record(
                    'CPU使用率95%' if overlap == 'input' else '内存泄漏进程逐步增长',
                    'checkpoint-selection',
                    'train template' if overlap == 'template' else 'selection template',
                )
                self.write_records([train])
                selection_file = self.base_dir / 'selection.jsonl'
                selection_file.write_text(json.dumps(selection, ensure_ascii=False) + '\n', encoding='utf-8')
                args = training.parse_args([
                    '--data', str(self.data_file), '--selection-data', str(selection_file),
                ])
                with self.assertRaisesRegex(ValueError, 'exact input overlap' if overlap == 'input' else 'template overlap'):
                    training.load_datasets(args)

    def test_tool_sft_manifest_records_selection_purpose_and_isolation(self):
        train = self.tool_record('CPU使用率95%', 'train', 'train template')
        selection = self.tool_record('内存泄漏进程逐步增长', 'checkpoint-selection', 'selection template')
        self.write_records([train])
        selection_file = self.base_dir / 'selection.jsonl'
        selection_file.write_text(json.dumps(selection, ensure_ascii=False) + '\n', encoding='utf-8')
        args = training.parse_args([
            '--data', str(self.data_file), '--selection-data', str(selection_file),
        ])
        train_rows, selection_rows = training.load_datasets(args)
        manifest = training.build_manifest(args, train_rows, selection_rows)
        self.assertEqual(manifest['train_role'], 'train')
        self.assertEqual(manifest['selection_role'], 'checkpoint-selection')
        self.assertTrue(manifest['used_for_checkpoint_selection'])
        self.assertEqual(manifest['selection_purpose'], 'best_checkpoint_by_eval_loss')
        self.assertEqual(manifest['dataset_isolation']['status'], 'pass')
        self.assertEqual(manifest['selection_data_sha256'], hashlib.sha256(selection_file.read_bytes()).hexdigest())

    def test_qwen_training_template_with_tools_masks_results_and_supervises_both_assistant_turns(self):
        try:
            from transformers import AutoTokenizer
            from trl.chat_template_utils import get_training_chat_template
        except ImportError:
            self.skipTest('需要 Transformers 5 和 TRL 1.15')
        tokenizer_path = ROOT / 'models' / 'Qwen3.5-4B'
        if not (tokenizer_path / 'tokenizer_config.json').exists():
            self.skipTest('本地 Qwen3.5 tokenizer 不存在')
        tokenizer = AutoTokenizer.from_pretrained(str(tokenizer_path), local_files_only=True)
        builder.enable_input_fidelity_chat_template(tokenizer)
        template = get_training_chat_template(tokenizer)
        self.assertIsNone(template)
        record = builder.build_record('CPU使用率95%', builder.Hex64Encoder())
        messages = record['messages']
        tools = [builder.Hex64Encoder().get_tool_schema()]

        def encode(count):
            return tokenizer.apply_chat_template(
                messages[:count],
                tools=tools,
                tokenize=True,
                return_dict=True,
                return_assistant_tokens_mask=True,
                chat_template=template,
            )

        prompt_only = encode(2)
        tool_call = encode(3)
        tool_result = encode(4)
        complete = encode(5)
        self.assertEqual(sum(prompt_only['assistant_masks']), 0)
        self.assertGreater(sum(tool_call['assistant_masks']), 0)
        self.assertEqual(sum(tool_result['assistant_masks']), sum(tool_call['assistant_masks']))
        self.assertGreater(sum(complete['assistant_masks']), sum(tool_call['assistant_masks']))
        supervised = tokenizer.decode([
            token_id for token_id, mask in zip(complete['input_ids'], complete['assistant_masks']) if mask
        ])
        self.assertIn('hex64_encode', supervised)
        self.assertIn('[回复]', supervised)
        self.assertNotIn('<tool_response>', supervised)
        self.assertNotIn('"hash"', supervised)

    def test_fidelity_chat_template_preserves_user_edge_whitespace(self):
        try:
            from transformers import AutoTokenizer
        except ImportError:
            self.skipTest('需要 Transformers 5')
        tokenizer_path = ROOT / 'models' / 'Qwen3.5-4B'
        if not (tokenizer_path / 'tokenizer_config.json').exists():
            self.skipTest('本地 Qwen3.5 tokenizer 不存在')
        tokenizer = AutoTokenizer.from_pretrained(str(tokenizer_path), local_files_only=True)
        prompt = '  line one\r\nline two  '
        messages = [
            {'role': 'user', 'content': prompt},
            {'role': 'assistant', 'content': 'done'},
        ]

        builder.enable_input_fidelity_chat_template(tokenizer)
        rendered = tokenizer.apply_chat_template(messages, tokenize=False)

        self.assertIn('\n' + prompt + '<|im_end|>', rendered)

    def test_fidelity_tokenizer_preserves_decomposed_unicode_in_prompt_and_target(self):
        try:
            from transformers import AutoTokenizer
        except ImportError:
            self.skipTest('需要 Transformers 5')
        tokenizer_path = ROOT / 'models' / 'Qwen3.5-4B'
        if not (tokenizer_path / 'tokenizer_config.json').exists():
            self.skipTest('本地 Qwen3.5 tokenizer 不存在')
        tokenizer = AutoTokenizer.from_pretrained(str(tokenizer_path), local_files_only=True)
        builder.enable_input_fidelity_chat_template(tokenizer)
        prompt = 'decomposed a\u030a e\u0301 o\u0308 fidelity'
        record = builder.build_record(prompt, builder.Hex64Encoder())
        encoded = tokenizer.apply_chat_template(
            record['messages'],
            tools=[builder.Hex64Encoder().get_tool_schema()],
            tokenize=True,
            return_dict=True,
        )
        decoded = tokenizer.decode(encoded['input_ids'], skip_special_tokens=False)

        self.assertIsNone(tokenizer.backend_tokenizer.normalizer)
        self.assertIn(prompt, decoded)
        self.assertGreaterEqual(decoded.count(prompt), 2)

    def test_targeted_fidelity_records_fit_training_token_budget(self):
        try:
            from transformers import AutoTokenizer
        except ImportError:
            self.skipTest('需要 Transformers 5')
        tokenizer_path = ROOT / 'models' / 'Qwen3.5-4B'
        if not (tokenizer_path / 'tokenizer_config.json').exists():
            self.skipTest('本地 Qwen3.5 tokenizer 不存在')
        tokenizer = AutoTokenizer.from_pretrained(str(tokenizer_path), local_files_only=True)
        builder.enable_input_fidelity_chat_template(tokenizer)
        prompts, _ = builder.split_by_group(builder.build_prompt_variants(), eval_ratio=0.1, seed=42)
        fidelity = builder.build_fidelity_prompts(prompts, count=3200, seed=42)
        encoder = builder.Hex64Encoder()
        tools = [encoder.get_tool_schema()]
        targeted = {
            'short_lf_boundary', 'short_crlf_boundary', 'double_lf_focus',
            'contiguous_repeat',
        }
        lengths = []
        for item in fidelity:
            if item['fidelity'] not in targeted:
                continue
            record = builder.build_record(item['input'], encoder)
            encoded = tokenizer.apply_chat_template(
                record['messages'],
                tools=tools,
                tokenize=True,
                return_dict=True,
            )
            lengths.append(len(encoded['input_ids']))

        self.assertEqual(len(lengths), 512)
        self.assertLessEqual(max(lengths), 1280)

    def test_targeted_fidelity_inputs_are_supervised_in_tool_call_target(self):
        try:
            from transformers import AutoTokenizer
        except ImportError:
            self.skipTest('需要 Transformers 5')
        tokenizer_path = ROOT / 'models' / 'Qwen3.5-4B'
        if not (tokenizer_path / 'tokenizer_config.json').exists():
            self.skipTest('本地 Qwen3.5 tokenizer 不存在')
        tokenizer = AutoTokenizer.from_pretrained(str(tokenizer_path), local_files_only=True)
        builder.enable_input_fidelity_chat_template(tokenizer)
        prompts, _ = builder.split_by_group(builder.build_prompt_variants(), eval_ratio=0.1, seed=42)
        fidelity = builder.build_fidelity_prompts(prompts, count=3200, seed=42)
        encoder = builder.Hex64Encoder()
        tools = [encoder.get_tool_schema()]
        targeted = {
            'short_lf_boundary', 'short_crlf_boundary', 'double_lf_focus',
            'contiguous_repeat',
        }
        checked = set()
        for item in fidelity:
            if item['fidelity'] not in targeted or item['fidelity'] in checked:
                continue
            record = builder.build_record(item['input'], encoder)
            encoded = tokenizer.apply_chat_template(
                record['messages'],
                tools=tools,
                tokenize=True,
                return_dict=True,
                return_assistant_tokens_mask=True,
            )
            supervised = tokenizer.decode([
                token_id
                for token_id, mask in zip(encoded['input_ids'], encoded['assistant_masks'])
                if mask
            ], skip_special_tokens=False)
            self.assertIn(item['input'], supervised)
            checked.add(item['fidelity'])
        self.assertEqual(checked, targeted)

    def test_load_conversations_rejects_malformed_or_invalid_data(self):
        invalid_lines = [
            '{bad json}\n',
            json.dumps({'messages': [None]}) + '\n',
            json.dumps({'text': 'plain text'}) + '\n',
            json.dumps({'messages': [
                {'role': 'user', 'content': 'only user'},
            ]}) + '\n',
            json.dumps({'messages': [
                {'role': 'user', 'content': 'question'},
                {'role': 'assistant', 'content': '   '},
            ]}) + '\n',
            json.dumps({'messages': [
                {'role': 'tool', 'content': 'unsupported'},
                {'role': 'assistant', 'content': 'answer'},
            ]}) + '\n',
        ]
        for line in invalid_lines:
            with self.subTest(line=line):
                self.data_file.write_text(line, encoding='utf-8')
                with self.assertRaises(ValueError):
                    training.load_conversations(str(self.data_file))

    def test_split_is_deterministic_disjoint_and_preserves_all_records(self):
        train_a, eval_a = training.split_dataset(self.records, eval_ratio=0.2, seed=7)
        train_b, eval_b = training.split_dataset(self.records, eval_ratio=0.2, seed=7)

        self.assertEqual(train_a, train_b)
        self.assertEqual(eval_a, eval_b)
        self.assertEqual(len(eval_a), 2)
        self.assertEqual(len(train_a), 8)
        self.assertEqual({json.dumps(item, sort_keys=True) for item in train_a + eval_a}, {
            json.dumps(item, sort_keys=True) for item in self.records
        })
        self.assertFalse({json.dumps(item, sort_keys=True) for item in train_a} & {
            json.dumps(item, sort_keys=True) for item in eval_a
        })

    def test_split_rejects_invalid_ratios_and_small_datasets(self):
        with self.assertRaises(ValueError):
            training.split_dataset(self.records, eval_ratio=-0.1)
        with self.assertRaises(ValueError):
            training.split_dataset(self.records, eval_ratio=1)
        with self.assertRaises(ValueError):
            training.split_dataset([conversation()], eval_ratio=0.1)

    def test_explicit_eval_data_bypasses_random_split_and_records_hash(self):
        evaluation = [conversation('eval-a'), conversation('eval-b')]
        eval_file = self.base_dir / 'eval.jsonl'
        eval_file.write_text(
            ''.join(json.dumps(record, ensure_ascii=False) + '\n' for record in evaluation),
            encoding='utf-8',
        )
        args = self.args('--eval-data', str(eval_file))

        train, actual_evaluation = training.load_datasets(args)

        self.assertEqual(train, self.records)
        self.assertEqual(actual_evaluation, evaluation)
        manifest = training.build_manifest(args, train, actual_evaluation)
        self.assertEqual(manifest['train_samples'], len(self.records))
        self.assertEqual(manifest['eval_samples'], len(evaluation))
        self.assertEqual(manifest['selection_data_sha256'], hashlib.sha256(eval_file.read_bytes()).hexdigest())

    def test_manifest_records_data_hash_configuration_and_counts(self):
        train, evaluation = training.split_dataset(self.records, eval_ratio=0.2)
        manifest = training.build_manifest(self.args(), train, evaluation)

        self.assertEqual(manifest['base_model'], 'unsloth/Qwen3.5-4B')
        self.assertEqual(manifest['data_mode'], 'conversation')
        self.assertEqual(manifest['train_samples'], 8)
        self.assertEqual(manifest['eval_samples'], 2)
        self.assertEqual(manifest['precision'], 'bf16')
        self.assertEqual(manifest['data_sha256'], hashlib.sha256(self.data_file.read_bytes()).hexdigest())
        self.assertEqual(manifest['config']['lora']['r'], 16)
        self.assertEqual(manifest['config']['sft']['assistant_only_loss'], True)
        self.assertIn('code_sha256', manifest)
        self.assertIn('packages', manifest)

    def test_write_manifest_is_atomic(self):
        target = self.base_dir / 'training_manifest.json'
        training.write_manifest(target, {'status': 'complete'})
        training.write_manifest(target, {'status': 'updated'})

        self.assertEqual(json.loads(target.read_text(encoding='utf-8')), {'status': 'updated'})
        self.assertFalse((self.base_dir / 'training_manifest.json.tmp').exists())

    def test_transformers_version_check_requires_v5(self):
        self.assertEqual(training.validate_transformers_version('5.2.0'), '5.2.0')
        with self.assertRaises(RuntimeError):
            training.validate_transformers_version('4.57.1')

    def test_resume_checkpoint_requires_trainer_state_and_is_recorded(self):
        self.assertIsNone(self.args().resume_from_checkpoint)
        checkpoint = self.base_dir / 'checkpoint-4000'
        checkpoint.mkdir()
        args = self.args('--resume-from-checkpoint', str(checkpoint))

        with self.assertRaisesRegex(ValueError, 'trainer_state.json'):
            training.resume_checkpoint_path(args)

        (checkpoint / 'trainer_state.json').write_text('{}', encoding='utf-8')

        self.assertEqual(training.resume_checkpoint_path(args), str(checkpoint))
        (checkpoint / 'trainer_state.json').unlink()
        train, evaluation = training.split_dataset(self.records, eval_ratio=0.2)
        manifest = training.build_manifest(args, train, evaluation)
        self.assertEqual(manifest['resumed_from_checkpoint'], str(checkpoint))

    def test_dry_run_validates_without_training_dependencies_or_output(self):
        output = self.base_dir / 'adapter'
        result = subprocess.run(
            [
                sys.executable,
                str(ROOT / 'src' / 'training' / 'train_qwen35_unsloth.py'),
                '--data', str(self.data_file),
                '--output', str(output),
                '--eval-ratio', '0.2',
                '--data-mode', 'conversation',
                '--dry-run',
            ],
            cwd=ROOT,
            env={**os.environ, 'PYTHONIOENCODING': 'utf-8'},
            capture_output=True,
            text=True,
            encoding='utf-8',
            timeout=30,
        )

        self.assertEqual(result.returncode, 0, result.stderr)
        plan = json.loads(result.stdout)
        self.assertEqual(plan['dry_run'], True)
        self.assertEqual(plan['train_samples'], 8)
        self.assertEqual(plan['eval_samples'], 2)
        self.assertEqual(plan['model']['load_in_4bit'], False)
        self.assertEqual(plan['model']['load_in_16bit'], True)
        self.assertEqual(plan['sft']['assistant_only_loss'], True)
        self.assertFalse(output.exists())


if __name__ == '__main__':
    unittest.main()
