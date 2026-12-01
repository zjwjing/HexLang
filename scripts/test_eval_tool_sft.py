import hashlib
import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

_spec = importlib.util.spec_from_file_location('hexlang_eval_tool_sft', Path(__file__).with_name('eval_tool_sft.py'))
eval_tool_sft = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(eval_tool_sft)

OPEN_TOOL_CALL = '<' + 'tool_call>'
OPEN_FUNCTION = '<' + 'function='
OPEN_PARAMETER = '<' + 'parameter=input>'
OPEN_EXTRA_PARAMETER = '<' + 'parameter=include_details>'
END_PARAMETER = '<' + '/parameter>'
END_FUNCTION = '<' + '/function>'
END_TOOL_CALL = '<' + '/tool_call>'


def tool_call(prompt='CPU使用率95%', name='hex64_encode'):
    return OPEN_TOOL_CALL + '\n' + OPEN_FUNCTION + name + '>\n' + OPEN_PARAMETER + '\n' + prompt + '\n' + END_PARAMETER + END_FUNCTION + END_TOOL_CALL


class ParserTests(unittest.TestCase):
    def test_parses_native_qwen_tool_call(self):
        self.assertEqual(eval_tool_sft.parse_tool_calls(tool_call()), [('hex64_encode', {'input': 'CPU使用率95%'})])

    def test_rejects_wrong_tool_extra_parameters_and_duplicate_calls(self):
        extra = OPEN_EXTRA_PARAMETER + 'true\n' + END_PARAMETER
        invalid = [tool_call(name='shell_exec'), tool_call() + extra, tool_call() + tool_call(), '[回复] 直接回答']
        for response in invalid:
            with self.subTest(response=response), self.assertRaises(ValueError):
                eval_tool_sft.parse_tool_calls(response)

    def test_rejects_prefix_prose_and_junk_inside_function_body(self):
        call = tool_call()
        junk = call.replace(OPEN_PARAMETER, 'JUNK' + OPEN_PARAMETER).replace(END_PARAMETER, END_PARAMETER + 'JUNK')
        for response in ('preamble\n' + call, junk):
            with self.subTest(response=response), self.assertRaises(ValueError):
                eval_tool_sft.parse_tool_calls(response)


class FinalAnswerTests(unittest.TestCase):
    def setUp(self):
        from src.core.encoder import Hex64Encoder
        self.encoder = Hex64Encoder()
        self.result = self.encoder.encode('CPU使用率95%', include_details=False)

    def answer(self, name=None, binary=None):
        name = name or self.result['hex_name']
        binary = binary or self.result['binary']
        return '[回复] 已完成编码。' + f"[Hex64 溯源：{name}({binary})，语义标签：{', '.join(self.result['tags'])}]"

    def test_accepts_exact_trace_and_rejects_contradictory_or_duplicate_trace(self):
        self.assertTrue(eval_tool_sft.verify_final_answer(self.answer(), self.result, self.encoder.hex_db))
        invalid = [self.answer(name='乾为天'), self.answer() + self.answer(name='坤为地'), '[回复] 本卦: 乾为天 (二进制: 111111)']
        for answer in invalid:
            with self.subTest(answer=answer):
                self.assertFalse(eval_tool_sft.verify_final_answer(answer, self.result, self.encoder.hex_db))


class MigrationEvidenceVersioningTests(unittest.TestCase):
    def test_required_migration_evidence_is_not_ignored(self):
        required = [
            'data/test_hex64.roles.jsonl',
            'data/training/hex64_tool_sft_v13/manifest.json',
            'data/training/hex64_tool_sft_v13/train.jsonl',
            'data/training/hex64_tool_sft_v13/eval.jsonl',
            'data/training/hex64_tool_sft_v13/test_hex64_engine.jsonl',
            'data/training/hex64_tool_sft_v13/eval_v13_holdout_408_report.json',
            'data/training/hex64_tool_sft_v13/eval_v13_holdout_408_report.jsonl',
            'data/training/hex64_tool_sft_v13/eval_v13_strict_20_report.json',
            'data/training/hex64_tool_sft_v13/eval_v13_strict_20_report.jsonl',
            'data/training/hex64_tool_sft_v13/eval_v13_role_correction.json',
            'data/training/hex64_tool_sft_v13_2_1/manifest.json',
            'data/training/hex64_tool_sft_v13_2_1/train.jsonl',
            'data/training/hex64_tool_sft_v13_2_1/eval.jsonl',
            'data/training/hex64_tool_sft_v13_2_1/test_hex64_engine.jsonl',
            'adapters/hex64-qwen3.5-4b-v13/training_manifest.json',
            'adapters/hex64-qwen3.5-4b-v13/training_manifest_1_1.json',
        ]
        for relative in required:
            with self.subTest(path=relative):
                self.assertTrue((ROOT / relative).is_file(), relative)
                result = subprocess.run(
                    ['git', 'check-ignore', '-q', relative], cwd=ROOT,
                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                )
                self.assertEqual(result.returncode, 1, f'{relative} must be versionable')

    def test_runtime_training_artifacts_remain_ignored(self):
        excluded = [
            'data/training/hex64_tool_sft_v13/train_v13.log',
            'data/training/hex64_tool_sft_v13/eval_v13_smoke_12_report.json',
            'data/training/hex64_tool_sft_v13_2_1/quality_report.json',
            'adapters/hex64-qwen3.5-4b-future/adapter_model.safetensors',
        ]
        for relative in excluded:
            with self.subTest(path=relative):
                result = subprocess.run(
                    ['git', 'check-ignore', '-q', relative], cwd=ROOT,
                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                )
                self.assertEqual(result.returncode, 0, f'{relative} must remain ignored')


class EvaluationIsolationTests(unittest.TestCase):
    def sample(self, prompt, role):
        return {
            'input': prompt,
            'scene': 'ops',
            'correct_hex': '泽火革',
            'correct_binary': '101110',
            'gold_source': 'Hex64Encoder',
            'data_role': role,
            'template_id': eval_tool_sft.tool_sft.template_id(f'{role} template'),
            'template_body': f'{role} template',
        }

    def manifest(self, root, datasets):
        files = {}
        for role, rows in datasets.items():
            path = root / f'{role}.jsonl'
            path.write_text(''.join(json.dumps(row, ensure_ascii=False) + '\n' for row in rows), encoding='utf-8')
            files[role] = {
                'role': role,
                'path': str(path),
                'sha256': hashlib.sha256(path.read_bytes()).hexdigest(),
            }
        manifest = {'schema': 'hexlang.tool-sft-data/2.1', 'files': files}
        path = root / 'manifest.json'
        path.write_text(json.dumps(manifest), encoding='utf-8')
        return path, files

    def training_manifest(self, root, files):
        path = root / 'training_manifest.json'
        path.write_text(json.dumps({
            'schema': 'hexlang.training-manifest/1.1',
            'status': 'complete',
            'data_mode': 'tool-sft',
            'data_file': str((root / 'train.jsonl').resolve()),
            'data_sha256': files['train']['sha256'],
            'selection_data_file': str((root / 'checkpoint-selection.jsonl').resolve()),
            'selection_data_sha256': files['checkpoint-selection']['sha256'],
            'train_role': 'train',
            'selection_role': 'checkpoint-selection',
            'selection_purpose': 'best_checkpoint_by_eval_loss',
        }), encoding='utf-8')
        return path

    def test_requires_explicit_role_and_data_manifest(self):
        with self.assertRaises(SystemExit):
            eval_tool_sft.parse_args(['--adapter', 'adapter'])
        args = eval_tool_sft.parse_args([
            '--adapter', 'adapter', '--role', 'test', '--data-manifest', 'manifest.json',
        ])
        self.assertEqual(args.role, 'test')
        self.assertEqual(args.data_manifest, 'manifest.json')

    def test_rejects_wrong_role_and_missing_template_metadata(self):
        for row in (
            self.sample('input', 'checkpoint-selection'),
            {key: value for key, value in self.sample('input', 'independent-test').items() if key != 'template_body'},
        ):
            with self.subTest(row=row), self.assertRaises(ValueError):
                eval_tool_sft.validate_evaluation_role([row], 'test')

    def test_rejects_malformed_manifest_data_paths(self):
        datasets = {
            'train': [self.sample('train input', 'train')],
            'checkpoint-selection': [self.sample('selection input', 'checkpoint-selection')],
            'independent-test': [self.sample('test input', 'independent-test')],
        }
        with tempfile.TemporaryDirectory() as directory:
            manifest_path, _ = self.manifest(Path(directory), datasets)
            manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
            for value in (None, 42, '', '../outside.jsonl'):
                manifest['files']['train']['path'] = value
                manifest_path.write_text(json.dumps(manifest), encoding='utf-8')
                with self.subTest(value=value), self.assertRaises(ValueError):
                    eval_tool_sft.validate_evaluation_isolation(
                        datasets['independent-test'], 'test', manifest_path,
                    )

    def test_relative_data_paths_are_resolved_beside_manifest(self):
        datasets = {
            'train': [self.sample('train input', 'train')],
            'checkpoint-selection': [self.sample('selection input', 'checkpoint-selection')],
            'independent-test': [self.sample('test input', 'independent-test')],
        }
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            manifest_path, files = self.manifest(root, datasets)
            manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
            for role, entry in files.items():
                path = Path(entry['path'])
                entry['path'] = path.name
                path.rename(root / path.name)
            manifest_path.write_text(json.dumps(manifest), encoding='utf-8')
            training_manifest = self.training_manifest(root, files)
            report = eval_tool_sft.validate_evaluation_isolation(
                datasets['independent-test'], 'test', manifest_path,
                training_manifest=training_manifest,
            )
            self.assertEqual(Path(report['data_files']['train']), root / 'train.jsonl')

    def test_binds_evaluation_to_training_manifest_and_file_hashes(self):
        datasets = {
            'train': [self.sample('train input', 'train')],
            'checkpoint-selection': [self.sample('selection input', 'checkpoint-selection')],
            'independent-test': [self.sample('test input', 'independent-test')],
        }
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            data_manifest, files = self.manifest(root, datasets)
            adapter = root / 'adapter'
            adapter.mkdir()
            training_manifest = adapter / 'training_manifest.json'
            training = {
                'schema': 'hexlang.training-manifest/1.1',
                'status': 'complete',
                'data_mode': 'tool-sft',
                'data_file': files['train']['path'],
                'data_sha256': files['train']['sha256'],
                'selection_data_file': files['checkpoint-selection']['path'],
                'selection_data_sha256': files['checkpoint-selection']['sha256'],
                'train_role': 'train',
                'selection_role': 'checkpoint-selection',
                'selection_purpose': 'best_checkpoint_by_eval_loss',
            }
            training_manifest.write_text(json.dumps(training), encoding='utf-8')
            isolation = eval_tool_sft.validate_evaluation_isolation(
                datasets['independent-test'], 'test', data_manifest,
                training_manifest=training_manifest,
            )
            self.assertEqual(
                isolation['training_manifest']['sha256'],
                hashlib.sha256(training_manifest.read_bytes()).hexdigest(),
            )

            training['data_sha256'] = '0' * 64
            training_manifest.write_text(json.dumps(training), encoding='utf-8')
            with self.assertRaisesRegex(ValueError, '训练.*hash|训练.*哈希|不一致'):
                eval_tool_sft.validate_evaluation_isolation(
                    datasets['independent-test'], 'test', data_manifest,
                    training_manifest=training_manifest,
                )

    def test_rejects_evaluation_for_conversation_training_manifest(self):
        datasets = {
            'train': [self.sample('train input', 'train')],
            'checkpoint-selection': [self.sample('selection input', 'checkpoint-selection')],
            'independent-test': [self.sample('test input', 'independent-test')],
        }
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            data_manifest, _ = self.manifest(root, datasets)
            training_manifest = root / 'training.json'
            training_manifest.write_text(json.dumps({
                'schema': 'hexlang.training-manifest/1.1', 'data_mode': 'conversation',
            }), encoding='utf-8')
            with self.assertRaisesRegex(ValueError, 'tool-sft'):
                eval_tool_sft.validate_evaluation_isolation(
                    datasets['independent-test'], 'test', data_manifest,
                    training_manifest=training_manifest,
                )

    def test_checks_manifest_hashes_and_cross_role_isolation_before_inference(self):
        datasets = {
            'train': [self.sample('train input', 'train')],
            'checkpoint-selection': [self.sample('selection input', 'checkpoint-selection')],
            'independent-test': [self.sample('test input', 'independent-test')],
        }
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            manifest_path, files = self.manifest(root, datasets)
            training_manifest = self.training_manifest(root, files)
            report = eval_tool_sft.validate_evaluation_isolation(
                datasets['independent-test'], 'test', manifest_path,
                training_manifest=training_manifest,
            )
            self.assertEqual(report['status'], 'pass')
            self.assertEqual(report['data_role'], 'independent-test')
            self.assertEqual(report['manifest_sha256'], hashlib.sha256(manifest_path.read_bytes()).hexdigest())

            leaked = [dict(datasets['independent-test'][0], input='train input')]
            target = Path(files['independent-test']['path'])
            target.write_text(''.join(json.dumps(row, ensure_ascii=False) + '\n' for row in leaked), encoding='utf-8')
            updated_manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
            updated_manifest['files']['independent-test']['sha256'] = hashlib.sha256(target.read_bytes()).hexdigest()
            manifest_path.write_text(json.dumps(updated_manifest), encoding='utf-8')
            with self.assertRaisesRegex(ValueError, 'exact input overlap'):
                eval_tool_sft.validate_evaluation_isolation(
                    leaked, 'test', manifest_path, training_manifest=training_manifest,
                )

            target = Path(files['independent-test']['path'])
            target.write_text(target.read_text(encoding='utf-8') + '\n', encoding='utf-8')
            with self.assertRaisesRegex(ValueError, 'sha256 mismatch'):
                eval_tool_sft.validate_evaluation_isolation(
                    datasets['independent-test'], 'test', manifest_path,
                    training_manifest=training_manifest,
                )


class LegacyRoleCorrectionTests(unittest.TestCase):
    def test_v13_correction_preserves_original_artifact_hashes_and_roles(self):
        path = ROOT / 'data/training/hex64_tool_sft_v13/eval_v13_role_correction.json'
        correction = json.loads(path.read_text(encoding='utf-8'))
        self.assertFalse(correction['model_rerun'])
        self.assertFalse(correction['training_rerun'])
        self.assertFalse(correction['production_parity_verified'])
        self.assertEqual(correction['role_isolation']['status'], 'pass')
        selection = correction['evaluations']['408_record']
        independent = correction['evaluations']['20_record']
        self.assertEqual(selection['corrected_data_role'], 'checkpoint-selection')
        self.assertFalse(selection['independent_test'])
        self.assertEqual(independent['corrected_data_role'], 'independent-test')
        self.assertTrue(independent['independent_test'])
        for evaluation in (selection, independent):
            original = ROOT / evaluation['original_report']
            self.assertEqual(
                evaluation['report']['verified']['report_sha256'],
                hashlib.sha256(original.read_bytes()).hexdigest(),
            )


class MetadataMigrationBindingTests(unittest.TestCase):
    roles = ('train', 'checkpoint-selection', 'independent-test')

    def metadata(self, role):
        return {
            'data_role': role,
            'scene': 'ops',
            'template_id': eval_tool_sft.tool_sft.template_id(f'{role} template'),
            'template_body': f'{role} template',
            'template_origin': 'migration-test',
        }

    def write_jsonl(self, path, rows):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(''.join(json.dumps(row, ensure_ascii=False) + '\n' for row in rows), encoding='utf-8')

    def fixtures(self, root):
        legacy = root / 'legacy'
        migrated = root / 'migrated'
        adapter = root / 'adapter'
        legacy_rows = {
            'train': [{'messages': [
                {'role': 'system', 'content': 'system'},
                {'role': 'user', 'content': 'legacy train input'},
            ]}],
            'checkpoint-selection': [{'messages': [
                {'role': 'system', 'content': 'system'},
                {'role': 'user', 'content': 'legacy selection input'},
            ]}],
            'independent-test': [{'input': 'legacy test input', 'scene': 'ops'}],
        }
        current_rows = {
            role: [{**row, **self.metadata(role)} for row in rows]
            for role, rows in legacy_rows.items()
        }
        legacy_files = {}
        for role, rows in legacy_rows.items():
            path = legacy / f'{role}.jsonl'
            self.write_jsonl(path, rows)
            legacy_files[role] = {'path': path.name, 'sha256': hashlib.sha256(path.read_bytes()).hexdigest()}
        legacy_manifest = legacy / 'manifest.json'
        legacy_manifest.write_text(json.dumps({
            'schema': 'hexlang.tool-sft-data/2.0',
            'files': {
                'train': legacy_files['train'],
                'eval': legacy_files['checkpoint-selection'],
                'test': legacy_files['independent-test'],
            },
        }), encoding='utf-8')

        current_files = {}
        migration_files = {}
        for role, rows in current_rows.items():
            path = migrated / f'{role}.jsonl'
            self.write_jsonl(path, rows)
            current_files[role] = {'role': role, 'path': path.name, 'sha256': hashlib.sha256(path.read_bytes()).hexdigest()}
            migration_files[role] = {
                'source_path': f'../legacy/{role}.jsonl',
                'source_sha256': legacy_files[role]['sha256'],
            }
        data_manifest = migrated / 'manifest.json'
        data_manifest.write_text(json.dumps({
            'schema': 'hexlang.tool-sft-data/2.1',
            'files': current_files,
            'migration': {
                'source_schema': 'hexlang.tool-sft-data/2.0',
                'source_manifest': '../legacy/manifest.json',
                'source_manifest_sha256': hashlib.sha256(legacy_manifest.read_bytes()).hexdigest(),
                'record_transform': 'add_role_and_template_metadata_only',
                'files': migration_files,
            },
        }), encoding='utf-8')

        adapter.mkdir()
        source_training_manifest = legacy / 'training_manifest.json'
        source_training_manifest.write_text(json.dumps({
            'schema': 'hexlang.training-manifest/1.0',
            'status': 'complete',
            'data_mode': 'tool-sft',
            'data_file': str((legacy / 'train.jsonl').resolve()),
            'data_sha256': legacy_files['train']['sha256'],
            'eval_data_file': str((legacy / 'checkpoint-selection.jsonl').resolve()),
            'eval_data_sha256': legacy_files['checkpoint-selection']['sha256'],
        }), encoding='utf-8')
        training_manifest = adapter / 'training_manifest.json'
        training_manifest.write_text(json.dumps({
            'schema': 'hexlang.training-manifest/1.1',
            'status': 'complete',
            'data_mode': 'tool-sft',
            'data_file': str((legacy / 'train.jsonl').resolve()),
            'data_sha256': legacy_files['train']['sha256'],
            'selection_data_file': str((legacy / 'checkpoint-selection.jsonl').resolve()),
            'selection_data_sha256': legacy_files['checkpoint-selection']['sha256'],
            'train_role': 'train',
            'selection_role': 'checkpoint-selection',
            'selection_purpose': 'best_checkpoint_by_eval_loss',
            'source_training_manifest': {
                'path': str(source_training_manifest.resolve()),
                'sha256': hashlib.sha256(source_training_manifest.read_bytes()).hexdigest(),
                'schema': 'hexlang.training-manifest/1.0',
            },
            'migration': {
                'data_manifest': str(data_manifest.resolve()),
                'data_manifest_sha256': hashlib.sha256(data_manifest.read_bytes()).hexdigest(),
                'record_transform': 'add_role_and_template_metadata_only',
                'training_rerun': False,
                'model_rerun': False,
                'production_parity_verified': False,
            },
        }), encoding='utf-8')
        return current_rows, data_manifest, training_manifest

    def test_binds_metadata_only_migration_to_original_training_hashes(self):
        with tempfile.TemporaryDirectory() as directory:
            datasets, data_manifest, training_manifest = self.fixtures(Path(directory))
            report = eval_tool_sft.validate_evaluation_isolation(
                datasets['independent-test'], 'test', data_manifest,
                training_manifest=training_manifest,
            )
            self.assertEqual(report['status'], 'pass')
            self.assertEqual(report['training_manifest']['migration']['record_transform'], 'add_role_and_template_metadata_only')

    def test_rejects_tampered_training_migration_bindings(self):
        cases = (
            ('data_manifest_path', '迁移数据 manifest 路径不一致'),
            ('data_manifest_sha256', '迁移数据 manifest sha256 mismatch'),
            ('source_path', '源训练 manifest 不存在'),
            ('source_schema', '源训练 manifest schema 不一致'),
            ('source_sha256', '源训练 manifest sha256 mismatch'),
            ('record_transform', '训练清单迁移内容变换声明错误'),
            ('training_rerun', '训练清单迁移不得声明重训'),
            ('model_rerun', '训练清单迁移不得声明重跑模型'),
            ('production_parity_verified', '训练清单迁移不得声明生产一致性已验证'),
        )
        for mutation, message in cases:
            with self.subTest(mutation=mutation), tempfile.TemporaryDirectory() as directory:
                datasets, data_manifest, training_manifest = self.fixtures(Path(directory))
                training = json.loads(training_manifest.read_text(encoding='utf-8'))
                if mutation == 'data_manifest_path':
                    training['migration']['data_manifest'] = str((data_manifest.parent / 'other.json').resolve())
                elif mutation == 'data_manifest_sha256':
                    training['migration']['data_manifest_sha256'] = '0' * 64
                elif mutation == 'source_path':
                    training['source_training_manifest']['path'] = str((data_manifest.parent / 'missing.json').resolve())
                elif mutation == 'source_schema':
                    training['source_training_manifest']['schema'] = 'hexlang.training-manifest/9.9'
                elif mutation == 'source_sha256':
                    training['source_training_manifest']['sha256'] = '0' * 64
                elif mutation == 'record_transform':
                    training['migration']['record_transform'] = 'rewrite_content'
                else:
                    training['migration'][mutation] = True
                training_manifest.write_text(json.dumps(training), encoding='utf-8')
                with self.assertRaisesRegex(ValueError, message):
                    eval_tool_sft.validate_evaluation_isolation(
                        datasets['independent-test'], 'test', data_manifest,
                        training_manifest=training_manifest,
                    )

    def test_rejects_migrated_content_changes_beyond_metadata(self):
        for mutation in ('message', 'scene'):
            with self.subTest(mutation=mutation), tempfile.TemporaryDirectory() as directory:
                datasets, data_manifest, training_manifest = self.fixtures(Path(directory))
                role = 'train' if mutation == 'message' else 'independent-test'
                target = data_manifest.parent / f'{role}.jsonl'
                changed = datasets[role][0]
                if mutation == 'message':
                    changed['messages'][1]['content'] = 'changed training content'
                else:
                    changed['scene'] = 'changed scene'
                self.write_jsonl(target, [changed])
                manifest = json.loads(data_manifest.read_text(encoding='utf-8'))
                manifest['files'][role]['sha256'] = hashlib.sha256(target.read_bytes()).hexdigest()
                data_manifest.write_text(json.dumps(manifest), encoding='utf-8')
                with self.assertRaisesRegex(ValueError, '迁移.*内容|source.*content'):
                    eval_tool_sft.validate_evaluation_isolation(
                        datasets['independent-test'], 'test', data_manifest,
                        training_manifest=training_manifest,
                    )

    def test_v13_migrated_dataset_passes_both_evaluation_role_gates_offline(self):
        data_manifest = ROOT / 'data/training/hex64_tool_sft_v13_2_1/manifest.json'
        training_manifest = ROOT / 'adapters/hex64-qwen3.5-4b-v13/training_manifest_1_1.json'
        manifest = json.loads(data_manifest.read_text(encoding='utf-8'))
        self.assertEqual(manifest['schema'], 'hexlang.tool-sft-data/2.1')
        for role, expected_count in (('selection', 408), ('test', 20)):
            entry = manifest['files'][eval_tool_sft.EVALUATION_ROLES[role]]
            samples = eval_tool_sft.load_samples(data_manifest.parent / entry['path'])
            report = eval_tool_sft.validate_evaluation_isolation(
                samples, role, data_manifest, training_manifest=training_manifest,
            )
            self.assertEqual(report['status'], 'pass')
            self.assertEqual(len(samples), expected_count)
            self.assertTrue(all(
                pair['exact_input_overlap_count'] == 0 and pair['template_overlap_count'] == 0
                for pair in report['roles']['pairs'].values()
            ))

    def test_v13_migration_preserves_history_and_does_not_claim_rerun(self):
        data_manifest = ROOT / 'data/training/hex64_tool_sft_v13_2_1/manifest.json'
        training_manifest = ROOT / 'adapters/hex64-qwen3.5-4b-v13/training_manifest_1_1.json'
        migrated_training = json.loads(training_manifest.read_text(encoding='utf-8'))
        self.assertEqual(migrated_training['schema'], 'hexlang.training-manifest/1.1')
        self.assertFalse(migrated_training['migration']['training_rerun'])
        self.assertFalse(migrated_training['migration']['model_rerun'])
        self.assertFalse(migrated_training['migration']['production_parity_verified'])
        self.assertEqual(
            migrated_training['migration']['data_manifest_sha256'],
            hashlib.sha256(data_manifest.read_bytes()).hexdigest(),
        )
        correction = json.loads((ROOT / 'data/training/hex64_tool_sft_v13/eval_v13_role_correction.json').read_text(encoding='utf-8'))
        self.assertEqual(
            migrated_training['source_training_manifest']['sha256'],
            correction['training_manifest']['sha256'],
        )
        self.assertEqual(
            hashlib.sha256((ROOT / migrated_training['source_training_manifest']['path']).read_bytes()).hexdigest(),
            correction['training_manifest']['sha256'],
        )
        self.assertEqual(
            hashlib.sha256((ROOT / correction['data_manifest']['path']).read_bytes()).hexdigest(),
            correction['data_manifest']['sha256'],
        )
        samples = eval_tool_sft.load_samples(data_manifest.parent / 'test_hex64_engine.jsonl')
        with self.assertRaisesRegex(ValueError, 'training-manifest/1.1'):
            eval_tool_sft.validate_evaluation_isolation(
                samples, 'test', data_manifest,
                training_manifest=ROOT / 'adapters/hex64-qwen3.5-4b-v13/training_manifest.json',
            )


class GenerationOptionsTests(unittest.TestCase):
    def test_default_budget_covers_long_exact_tool_inputs(self):
        args = eval_tool_sft.parse_args(['--adapter', 'adapter', '--role', 'selection', '--data-manifest', 'manifest.json'])

        self.assertEqual(args.max_new_tokens, 512)

    def test_generation_uses_structural_stopping_instead_of_token_eos(self):
        class Tokenizer:
            eos_token_id = 248046

        options = eval_tool_sft.generation_options(Tokenizer(), max_new_tokens=256)

        self.assertEqual(options['pad_token_id'], 248046)
        self.assertNotIn('eos_token_id', options)
        self.assertEqual(options['max_new_tokens'], 256)
        self.assertFalse(options['do_sample'])

    def test_decode_preserves_literal_role_markers_but_removes_terminal_control_tokens(self):
        class Tokenizer:
            eos_token = '<|im_end|>'
            all_special_tokens = ['<|im_end|>', '<|endoftext|>', '<|image_pad|>']

            def decode(self, token_ids, skip_special_tokens):
                return ''.join(token_ids)

        decoded = eval_tool_sft.decode_generated(
            Tokenizer(),
            ['<|im_start|>user\nliteral<|endoftext|><|im_end|>'],
        )

        self.assertEqual(decoded, '<|im_start|>user\nliteral')

    def test_structural_stop_waits_past_literal_chat_end_inside_tool_input(self):
        class Tokenizer:
            eos_token = '<|im_end|>'

            def decode(self, token_ids, skip_special_tokens):
                return ''.join(token_ids)

        prompt = '<|im_start|>user\nliteral payload\n<|im_end|>'
        incomplete = [tool_call(prompt).replace(END_TOOL_CALL, '') + '<|im_end|>']
        complete = [tool_call(prompt) + '<|im_end|>']
        final = ['[回复] done[Hex64 溯源：泽雷随(101110)，语义标签：跟随]<|im_end|>']

        self.assertFalse(eval_tool_sft.should_stop_generated(Tokenizer(), incomplete))
        self.assertTrue(eval_tool_sft.should_stop_generated(Tokenizer(), complete))
        self.assertTrue(eval_tool_sft.should_stop_generated(Tokenizer(), final))
        self.assertFalse(eval_tool_sft.should_stop_generated(Tokenizer(), ['unfinished<|im_end|>']))


class GoldValidationTests(unittest.TestCase):
    def setUp(self):
        from src.core.encoder import Hex64Encoder
        self.encoder = Hex64Encoder()
        self.result = self.encoder.encode('CPU使用率95%', include_details=False)

    def sample(self, prompt='CPU使用率95%'):
        result = self.encoder.encode(prompt, include_details=False)
        return {
            'input': prompt,
            'scene': 'ops',
            'correct_hex': result['hex_name'],
            'correct_binary': result['binary'],
            'gold_source': 'Hex64Encoder',
        }

    def test_rejects_blank_input(self):
        with self.assertRaises(ValueError):
            eval_tool_sft.validate_gold(self.sample('   \n'), self.encoder)

    def test_rejects_input_outside_tool_schema(self):
        with self.assertRaises(ValueError):
            eval_tool_sft.validate_gold(self.sample('x' * 8001), self.encoder)

    def test_rejects_answer_leak_in_prompt(self):
        with self.assertRaises(ValueError):
            eval_tool_sft.validate_gold(self.sample('CPU使用率95% 乾为天'), self.encoder)


class EvaluationTests(unittest.TestCase):
    def test_runs_two_stage_protocol_without_preinjecting_answer(self):
        from src.core.encoder import Hex64Encoder
        encoder = Hex64Encoder()
        prompt = 'CPU使用率95%'
        result = encoder.encode(prompt, include_details=False)
        requests = []

        def generate(messages, tools):
            requests.append((messages, tools))
            if len(requests) == 1:
                return tool_call(prompt)
            return '[回复] 已按完整输入完成确定性 Hex64 编码。' + f"[Hex64 溯源：{result['hex_name']}({result['binary']})，语义标签：{', '.join(result['tags'])}]"

        sample = {'input': prompt, 'scene': 'ops', 'correct_hex': result['hex_name'], 'correct_binary': result['binary'], 'gold_source': 'Hex64Encoder'}
        evaluation = eval_tool_sft.evaluate_sample(sample, encoder, generate)
        self.assertTrue(evaluation['tool_call_valid'])
        self.assertTrue(evaluation['tool_input_exact'])
        self.assertTrue(evaluation['trace_exact'])
        self.assertTrue(evaluation['pass'])
        self.assertEqual(len(requests), 2)
        self.assertEqual([message['role'] for message in requests[0][0]], ['system', 'user'])
        self.assertNotIn(result['hex_name'], requests[0][0][1]['content'])
        self.assertEqual(requests[1][0][3]['role'], 'tool')
        self.assertEqual(json.loads(requests[1][0][3]['content'])['result']['hexagram']['name'], result['hex_name'])

    def test_wrong_input_is_not_executed_or_counted_as_pass(self):
        from src.core.encoder import Hex64Encoder
        encoder = Hex64Encoder()
        requests = []

        def generate(messages, tools):
            requests.append(messages)
            return tool_call('另一个输入')

        sample = {'input': 'CPU使用率95%', 'scene': 'ops', 'correct_hex': '泽火革', 'correct_binary': '101110', 'gold_source': 'Hex64Encoder'}
        evaluation = eval_tool_sft.evaluate_sample(sample, encoder, generate)
        self.assertTrue(evaluation['tool_call_valid'])
        self.assertFalse(evaluation['tool_input_exact'])
        self.assertFalse(evaluation['pass'])
        self.assertEqual(len(requests), 1)

    def test_rejects_invalid_gold_before_inference(self):
        from src.core.encoder import Hex64Encoder
        sample = {'input': 'CPU使用率95%', 'scene': 'ops', 'correct_hex': '乾为天', 'correct_binary': '111111', 'gold_source': 'Hex64Encoder'}
        with self.assertRaises(ValueError):
            eval_tool_sft.evaluate_sample(sample, Hex64Encoder(), lambda messages, tools: '')


class ReportTests(unittest.TestCase):
    def test_report_records_artifact_hashes_and_generation_contract(self):
        import hashlib

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            model = root / 'model'
            model.mkdir()
            (model / 'config.json').write_text('{}', encoding='utf-8')
            adapter = root / 'adapter'
            adapter.mkdir()
            (adapter / 'adapter_model.safetensors').write_bytes(b'adapter')
            test_set = root / 'test.jsonl'
            test_set.write_bytes(b'{}\n')
            output = root / 'report.json'
            records = [{
                'input': 'CPU使用率95%',
                'scene': 'ops',
                'tool_call_valid': True,
                'tool_input_exact': True,
                'trace_exact': True,
                'pass': True,
            }]

            report = eval_tool_sft.write_reports(
                output,
                records,
                model_path=str(model),
                adapter_path=str(adapter),
                test_set_path=str(test_set),
                max_new_tokens=256,
                data_role='test',
                isolation={
                    'status': 'pass', 'data_role': 'independent-test',
                    'training_manifest': {
                        'path': str(root / 'adapter' / 'training_manifest.json'),
                        'sha256': '0' * 64, 'data_mode': 'tool-sft',
                    },
                },
            )

            self.assertEqual(report['details_path'], str(output.with_suffix('.jsonl')))
            self.assertEqual(report['evaluation_scope'], 'native_tool_sft')
            self.assertEqual(report['data_role'], 'independent-test')
            self.assertFalse(report['used_for_checkpoint_selection'])
            self.assertTrue(report['independent_test'])
            self.assertEqual(report['evaluation_isolation']['data_role'], 'independent-test')
            self.assertEqual(report['evaluation_isolation']['training_manifest']['data_mode'], 'tool-sft')
            self.assertFalse(report['production_parity_verified'])
            self.assertEqual(report['generation'], {
                'max_new_tokens': 256,
                'do_sample': False,
                'enable_thinking': False,
                'stopping_criteria': 'complete_tool_call_or_trace',
            })
            self.assertEqual(report['artifacts']['model_config_sha256'], hashlib.sha256(b'{}').hexdigest())
            self.assertEqual(report['artifacts']['adapter_sha256'], hashlib.sha256(b'adapter').hexdigest())
            self.assertEqual(report['artifacts']['evaluation_data_sha256'], hashlib.sha256(b'{}\n').hexdigest())
            self.assertEqual(report['artifacts']['evaluator_sha256'], hashlib.sha256(Path(eval_tool_sft.__file__).read_bytes()).hexdigest())
            details = output.with_suffix('.jsonl')
            self.assertEqual(report['artifacts']['details_sha256'], hashlib.sha256(details.read_bytes()).hexdigest())


if __name__ == '__main__':
    unittest.main()
