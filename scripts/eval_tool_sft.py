"""Evaluate native Hex64 tool calling without injecting the gold answer."""

import argparse
import hashlib
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from src.training import build_tool_sft as tool_sft

OPEN_TOOL_CALL = '<' + 'tool_call>'
OPEN_FUNCTION = '<' + 'function='
END_PARAMETER = '<' + '/parameter>'
END_FUNCTION = '<' + '/function>'
END_TOOL_CALL = '<' + '/tool_call>'
TOOL_CALL_RE = re.compile(
    r'\A\s*' + re.escape(OPEN_TOOL_CALL) + r'\s*' + re.escape(OPEN_FUNCTION) + r'([^>]+)>(.*?)'
    + re.escape(END_FUNCTION) + r'\s*' + re.escape(END_TOOL_CALL) + r'\s*\Z',
    re.DOTALL,
)
PARAMETER_RE = re.compile(
    r'\s*' + re.escape('<' + 'parameter=') + r'([^>]+)' + re.escape('>') + r'(.*?)'
    + re.escape(END_PARAMETER) + r'\s*',
    re.DOTALL,
)
TRACE_RE = re.compile(r'\[Hex64 溯源：[^\]]*\]')
EVALUATION_ROLES = {
    'selection': 'checkpoint-selection',
    'test': 'independent-test',
}


def _unwrap_parameter(value):
    if value.startswith('\r\n'):
        value = value[2:]
    elif value.startswith('\n'):
        value = value[1:]
    if value.endswith('\r\n'):
        value = value[:-2]
    elif value.endswith('\n'):
        value = value[:-1]
    return value


def parse_tool_calls(response):
    if not isinstance(response, str):
        raise ValueError('模型输出必须是字符串')
    if response.count(OPEN_TOOL_CALL) != 1 or response.count(END_TOOL_CALL) != 1:
        raise ValueError('缺少完整或唯一的原生工具调用')
    match = TOOL_CALL_RE.fullmatch(response)
    if match is None:
        raise ValueError('工具调用格式不合法或前后存在附加内容')
    name, body = match.groups()
    if name != 'hex64_encode':
        raise ValueError(f'未知工具: {name}')
    parameter_match = PARAMETER_RE.fullmatch(body)
    if parameter_match is None:
        raise ValueError('hex64_encode 必须且只能包含一个 input 参数')
    key, value = parameter_match.groups()
    if key != 'input':
        raise ValueError('hex64_encode 只接受 input 参数')
    return [(name, {'input': _unwrap_parameter(value)})]


def expected_trace(result):
    return f"[Hex64 溯源：{result['hex_name']}({result['binary']})，语义标签：{', '.join(result['tags'])}]"


def verify_final_answer(answer, result, hexagrams):
    if not isinstance(answer, str) or '[回复]' not in answer:
        return False
    traces = TRACE_RE.findall(answer)
    if traces != [expected_trace(result)]:
        return False
    remainder = TRACE_RE.sub('', answer)
    return not tool_sft.find_leaks(remainder, hexagrams)


def validate_gold(sample, encoder):
    if not isinstance(sample, dict) or not isinstance(sample.get('input'), str) or not sample['input'].strip():
        raise ValueError('黄金样本必须包含非空 input')
    if len(sample['input']) > 8000:
        raise ValueError('黄金样本 input 超出工具 schema 的 8000 字符上限')
    leaks = tool_sft.find_leaks(sample['input'], encoder.hex_db)
    if leaks:
        raise ValueError(f'黄金样本用户输入泄漏: {leaks}')
    if sample.get('gold_source') != 'Hex64Encoder':
        raise ValueError('黄金样本必须由 Hex64Encoder 重标注')
    result = encoder.encode(sample['input'], include_details=False)
    if sample.get('correct_hex') != result['hex_name'] or sample.get('correct_binary') != result['binary']:
        raise ValueError('黄金样本与确定性引擎结果不一致')
    return result


def evaluate_sample(sample, encoder, generate):
    result = validate_gold(sample, encoder)
    prompt = sample['input']
    messages = [
        {'role': 'system', 'content': tool_sft.SYSTEM_PROMPT},
        {'role': 'user', 'content': prompt},
    ]
    tools = [encoder.get_tool_schema()]
    record = {
        'input': prompt,
        'scene': sample.get('scene', ''),
        'correct_hex': result['hex_name'],
        'correct_binary': result['binary'],
        'tool_call_valid': False,
        'tool_input_exact': False,
        'trace_exact': False,
        'pass': False,
        'first_output': '',
        'final_output': '',
        'error': '',
    }
    first_output = generate([message.copy() for message in messages], tools)
    record['first_output'] = first_output
    try:
        calls = parse_tool_calls(first_output)
        if len(calls) != 1 or calls[0][0] != 'hex64_encode':
            raise ValueError('必须且只能调用 hex64_encode')
        record['tool_call_valid'] = True
    except ValueError as error:
        record['error'] = str(error)
        return record

    arguments = calls[0][1]
    record['tool_input_exact'] = arguments['input'] == prompt
    if not record['tool_input_exact']:
        record['error'] = '工具 input 与用户输入不完全一致'
        return record

    payload = tool_sft.build_tool_result(prompt, encoder)
    messages.extend([
        {
            'role': 'assistant',
            'content': None,
            'tool_calls': [{
                'id': tool_sft.TOOL_CALL_ID,
                'type': 'function',
                'function': {'name': 'hex64_encode', 'arguments': arguments},
            }],
        },
        {
            'role': 'tool',
            'tool_call_id': tool_sft.TOOL_CALL_ID,
            'content': json.dumps(payload, ensure_ascii=False, separators=(',', ':')),
        },
    ])
    final_output = generate([message.copy() for message in messages], tools)
    record['final_output'] = final_output
    record['trace_exact'] = verify_final_answer(final_output, result, encoder.hex_db)
    record['pass'] = record['tool_input_exact'] and record['trace_exact']
    return record


def load_samples(path):
    samples = []
    with Path(path).open('r', encoding='utf-8') as stream:
        for line_number, line in enumerate(stream, 1):
            if not line.strip():
                continue
            try:
                samples.append(json.loads(line))
            except json.JSONDecodeError as error:
                raise ValueError(f'{path}:{line_number}: JSON 格式错误: {error.msg}') from error
    if not samples:
        raise ValueError('评测集不能为空')
    return samples


def validate_evaluation_role(samples, role):
    if role not in EVALUATION_ROLES:
        raise ValueError(f'未知评测角色: {role}')
    expected = EVALUATION_ROLES[role]
    for index, sample in enumerate(samples, 1):
        try:
            tool_sft.validate_role_record(sample, expected)
        except ValueError as error:
            raise ValueError(f'评测样本 {index}: {error}') from error


def _manifest_data_path(manifest_path, value):
    if not isinstance(value, str) or not value.strip():
        raise ValueError('数据 manifest path 必须是非空字符串')
    path = Path(value)
    path = path if path.is_absolute() else manifest_path.parent / path
    path = path.resolve()
    if not path.is_relative_to(manifest_path.parent.resolve()):
        raise ValueError('数据 manifest path 不得越出清单目录')
    return path


def _training_data_path(value):
    if not isinstance(value, str) or not value.strip():
        raise ValueError('训练清单数据路径必须是非空字符串')
    path = Path(value)
    return (path if path.is_absolute() else ROOT / path).resolve()


def _migration_source_path(manifest_path, value):
    if not isinstance(value, str) or not value.strip():
        raise ValueError('迁移源路径必须是非空字符串')
    path = Path(value)
    path = path if path.is_absolute() else manifest_path.parent / path
    path = path.resolve()
    if not path.is_relative_to(manifest_path.parent.parent.resolve()):
        raise ValueError('迁移源路径不得越出迁移目录')
    return path


def _legacy_manifest_data_path(source_manifest_path, value):
    if not isinstance(value, str) or not value.strip():
        raise ValueError('旧数据 manifest path 必须是非空字符串')
    path = Path(value)
    candidates = [path] if path.is_absolute() else [ROOT / path, source_manifest_path.parent / path]
    for candidate in candidates:
        resolved = candidate.resolve()
        if resolved.is_relative_to(source_manifest_path.parent.parent.resolve()) and resolved.is_file():
            return resolved
    raise ValueError(f'旧数据文件不存在: {value}')


def _without_migration_metadata(record, fields):
    if not isinstance(record, dict):
        return record
    return {key: value for key, value in record.items() if key not in fields}


def validate_data_migration(manifest_path, manifest, datasets):
    migration = manifest.get('migration')
    if migration is None:
        return None
    if migration.get('source_schema') != 'hexlang.tool-sft-data/2.0':
        raise ValueError('迁移源 schema 必须为 hexlang.tool-sft-data/2.0')
    if migration.get('record_transform') != 'add_role_and_template_metadata_only':
        raise ValueError('仅允许新增角色与模板元数据的内容无变化迁移')
    source_manifest_path = _migration_source_path(manifest_path, migration.get('source_manifest'))
    if _sha256_file(source_manifest_path) != migration.get('source_manifest_sha256'):
        raise ValueError('迁移源 manifest sha256 mismatch')
    source_manifest = json.loads(source_manifest_path.read_text(encoding='utf-8'))
    if source_manifest.get('schema') != 'hexlang.tool-sft-data/2.0':
        raise ValueError('迁移源 manifest schema 不一致')
    source_files = source_manifest.get('files')
    migration_files = migration.get('files')
    if not isinstance(source_files, dict) or not isinstance(migration_files, dict):
        raise ValueError('迁移清单必须声明源文件与目标文件')
    legacy_keys = {
        'train': 'train',
        'checkpoint-selection': 'eval',
        'independent-test': 'test',
    }
    verified = {}
    for role, legacy_key in legacy_keys.items():
        source_entry = source_files.get(legacy_key)
        target_entry = migration_files.get(role)
        if not isinstance(source_entry, dict) or not isinstance(target_entry, dict):
            raise ValueError(f'迁移清单缺少角色文件: {role}')
        source_path = _legacy_manifest_data_path(source_manifest_path, source_entry.get('path'))
        declared_source_path = _migration_source_path(manifest_path, target_entry.get('source_path'))
        if source_path != declared_source_path:
            raise ValueError(f'迁移源文件路径不一致: {role}')
        source_hash = _sha256_file(source_path)
        if source_hash != source_entry.get('sha256') or source_hash != target_entry.get('source_sha256'):
            raise ValueError(f'迁移源文件 sha256 mismatch: {role}')
        source_rows = load_samples(source_path)
        current_rows = datasets[role]
        if len(source_rows) != len(current_rows):
            raise ValueError(f'迁移数据记录数量与源数据不一致: {role}')
        migration_fields = {'data_role', 'scene', 'template_id', 'template_body', 'template_origin'}
        for index, (source_row, current_row) in enumerate(zip(source_rows, current_rows), 1):
            source_fields = set(source_row) if isinstance(source_row, dict) else set()
            added_fields = migration_fields - source_fields
            if _without_migration_metadata(source_row, ()) != _without_migration_metadata(current_row, added_fields):
                raise ValueError(f'迁移数据内容与源数据不一致: {role} 第 {index} 条')
        verified[role] = {
            'source_path': str(source_path),
            'source_sha256': source_hash,
        }
    return {
        'status': 'pass',
        'source_schema': 'hexlang.tool-sft-data/2.0',
        'source_manifest': str(source_manifest_path),
        'source_manifest_sha256': migration['source_manifest_sha256'],
        'record_transform': migration['record_transform'],
        'files': verified,
    }


def validate_training_binding(
    data_files,
    data_hashes,
    training_manifest,
    migration=None,
    data_manifest_path=None,
    data_manifest_sha256=None,
):
    if training_manifest is None:
        raise ValueError('评测必须绑定适配器训练清单')
    path = Path(training_manifest).resolve()
    manifest = json.loads(path.read_text(encoding='utf-8'))
    if manifest.get('schema') != 'hexlang.training-manifest/1.1':
        raise ValueError('训练清单必须使用 hexlang.training-manifest/1.1')
    if manifest.get('status') != 'complete' or manifest.get('data_mode') != 'tool-sft':
        raise ValueError('仅允许绑定已完成的 tool-sft 训练清单')
    if (
        manifest.get('train_role') != 'train'
        or manifest.get('selection_role') != 'checkpoint-selection'
        or manifest.get('selection_purpose') != 'best_checkpoint_by_eval_loss'
    ):
        raise ValueError('训练清单角色或模型选择用途声明错误')

    training_migration = manifest.get('migration')
    if training_migration is not None:
        if not isinstance(training_migration, dict) or data_manifest_path is None or data_manifest_sha256 is None:
            raise ValueError('训练清单迁移绑定缺少数据 manifest 证据')
        if training_migration.get('record_transform') != 'add_role_and_template_metadata_only':
            raise ValueError('训练清单迁移内容变换声明错误')
        if training_migration.get('training_rerun') is not False:
            raise ValueError('训练清单迁移不得声明重训')
        if training_migration.get('model_rerun') is not False:
            raise ValueError('训练清单迁移不得声明重跑模型')
        if training_migration.get('production_parity_verified') is not False:
            raise ValueError('训练清单迁移不得声明生产一致性已验证')
        migrated_data_path = _training_data_path(training_migration.get('data_manifest'))
        if str(migrated_data_path) != str(Path(data_manifest_path).resolve()):
            raise ValueError('训练清单迁移数据 manifest 路径不一致')
        if training_migration.get('data_manifest_sha256') != data_manifest_sha256:
            raise ValueError('训练清单迁移数据 manifest sha256 mismatch')

        source_binding = manifest.get('source_training_manifest')
        if not isinstance(source_binding, dict):
            raise ValueError('训练清单迁移缺少源训练 manifest 绑定')
        source_path = _training_data_path(source_binding.get('path'))
        if not source_path.is_file():
            raise ValueError('源训练 manifest 不存在')
        if source_binding.get('schema') != 'hexlang.training-manifest/1.0':
            raise ValueError('源训练 manifest schema 不一致')
        if _sha256_file(source_path) != source_binding.get('sha256'):
            raise ValueError('源训练 manifest sha256 mismatch')
        source_manifest = json.loads(source_path.read_text(encoding='utf-8'))
        if source_manifest.get('schema') != source_binding.get('schema'):
            raise ValueError('源训练 manifest schema 不一致')
        if (
            source_manifest.get('data_file') != manifest.get('data_file')
            or source_manifest.get('data_sha256') != manifest.get('data_sha256')
            or source_manifest.get('eval_data_file') != manifest.get('selection_data_file')
            or source_manifest.get('eval_data_sha256') != manifest.get('selection_data_sha256')
        ):
            raise ValueError('源训练 manifest 与迁移后训练清单的数据绑定不一致')

    bound_files = data_files
    bound_hashes = data_hashes
    if migration is not None:
        bound_files = {role: entry['source_path'] for role, entry in migration['files'].items()}
        bound_hashes = {role: entry['source_sha256'] for role, entry in migration['files'].items()}
    for role, path_key, hash_key in (
        ('train', 'data_file', 'data_sha256'),
        ('checkpoint-selection', 'selection_data_file', 'selection_data_sha256'),
    ):
        training_path = _training_data_path(manifest.get(path_key))
        if str(training_path) != bound_files[role]:
            raise ValueError(f'训练清单与评测清单的 {role} 文件不一致')
        if manifest.get(hash_key) != bound_hashes[role]:
            raise ValueError(f'训练清单与评测清单的 {role} 哈希不一致')
    return {
        'path': str(path),
        'sha256': _sha256_file(path),
        'data_mode': 'tool-sft',
        'selection_purpose': 'best_checkpoint_by_eval_loss',
        'migration': migration,
    }


def validate_evaluation_isolation(samples, role, data_manifest, training_manifest=None):
    validate_evaluation_role(samples, role)
    manifest_path = Path(data_manifest).resolve()
    manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
    if manifest.get('schema') != 'hexlang.tool-sft-data/2.1':
        raise ValueError('数据 manifest 必须使用 hexlang.tool-sft-data/2.1 角色契约')
    files = manifest.get('files')
    if not isinstance(files, dict) or set(files) != set(tool_sft.DATA_ROLES):
        raise ValueError('数据 manifest 必须声明 train、checkpoint-selection、independent-test 三个角色')
    datasets = {}
    resolved = {}
    hashes = {}
    for expected_role in tool_sft.DATA_ROLES:
        entry = files[expected_role]
        if not isinstance(entry, dict) or entry.get('role') != expected_role:
            raise ValueError(f'数据 manifest 角色声明错误: {expected_role}')
        path = _manifest_data_path(manifest_path, entry.get('path'))
        digest = _sha256_file(path)
        if digest != entry.get('sha256'):
            raise ValueError(f'数据文件 sha256 mismatch: {path}')
        datasets[expected_role] = load_samples(path)
        resolved[expected_role] = str(path)
        hashes[expected_role] = digest
    expected_role = EVALUATION_ROLES[role]
    if samples != datasets[expected_role]:
        raise ValueError('待评测数据与 manifest 中当前角色文件不一致')
    isolation = tool_sft.validate_role_datasets(datasets)
    migration = validate_data_migration(manifest_path, manifest, datasets)
    training = validate_training_binding(
        resolved,
        hashes,
        training_manifest,
        migration=migration,
        data_manifest_path=manifest_path,
        data_manifest_sha256=_sha256_file(manifest_path),
    )
    return {
        'status': 'pass',
        'data_role': expected_role,
        'manifest_path': str(manifest_path),
        'manifest_sha256': _sha256_file(manifest_path),
        'data_files': resolved,
        'roles': isolation,
        'migration': migration,
        'training_manifest': training,
    }


def _sha256_file(path):
    if path is None:
        return None
    digest = hashlib.sha256()
    with Path(path).open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


def write_reports(
    output_path,
    records,
    inference_precision='bf16',
    model_path=None,
    adapter_path=None,
    test_set_path=None,
    max_new_tokens=None,
    data_role=None,
    isolation=None,
):
    if data_role not in EVALUATION_ROLES:
        raise ValueError('写报告必须显式指定 selection 或 test 角色')
    if not isinstance(isolation, dict) or isolation.get('status') != 'pass':
        raise ValueError('写报告前必须通过数据角色与泄漏隔离门禁')
    expected_role = EVALUATION_ROLES[data_role]
    if isolation.get('data_role') != expected_role:
        raise ValueError('评测报告角色与隔离证据不一致')
    training = isolation.get('training_manifest')
    if (
        not isinstance(training, dict)
        or not isinstance(training.get('path'), str)
        or not isinstance(training.get('sha256'), str)
        or training.get('data_mode') != 'tool-sft'
    ):
        raise ValueError('评测报告缺少训练清单绑定证据')
    output = Path(output_path)
    output.parent.mkdir(parents=True, exist_ok=True)
    details = output.with_suffix('.jsonl')
    details_tmp = details.with_suffix(details.suffix + '.tmp')
    with details_tmp.open('w', encoding='utf-8') as stream:
        for record in records:
            stream.write(json.dumps(record, ensure_ascii=False) + '\n')
    details_tmp.replace(details)

    total = len(records)
    passed = sum(record['pass'] for record in records)
    scenes = {}
    for record in records:
        stats = scenes.setdefault(record['scene'], {'total': 0, 'passed': 0})
        stats['total'] += 1
        stats['passed'] += int(record['pass'])
    model_config = Path(model_path) / 'config.json' if model_path else None
    adapter_weights = Path(adapter_path) / 'adapter_model.safetensors' if adapter_path else None
    report = {
        'created_at': datetime.now(timezone.utc).isoformat(),
        'status': 'pass' if passed == total else 'fail',
        'total': total,
        'passed': passed,
        'tool_call_valid_count': sum(record['tool_call_valid'] for record in records),
        'tool_input_exact_count': sum(record['tool_input_exact'] for record in records),
        'trace_exact_count': sum(record['trace_exact'] for record in records),
        'end_to_end_rate': passed / total,
        'scenes': scenes,
        'details_path': str(details),
        'answer_preinjection': False,
        'gold_source': 'Hex64Encoder',
        'inference_precision': inference_precision,
        'evaluation_scope': 'native_tool_sft',
        'data_role': expected_role,
        'used_for_checkpoint_selection': data_role == 'selection',
        'independent_test': data_role == 'test',
        'evaluation_isolation': isolation,
        'production_parity_verified': False,
        'model_path': str(model_path) if model_path else None,
        'adapter_path': str(adapter_path) if adapter_path else None,
        'evaluation_data_path': str(test_set_path) if test_set_path else None,
        'generation': {
            'max_new_tokens': max_new_tokens,
            'do_sample': False,
            'enable_thinking': False,
            'stopping_criteria': 'complete_tool_call_or_trace',
        },
        'artifacts': {
            'model_config_sha256': _sha256_file(model_config),
            'adapter_sha256': _sha256_file(adapter_weights),
            'evaluation_data_sha256': _sha256_file(test_set_path),
            'evaluator_sha256': _sha256_file(Path(__file__)),
            'details_sha256': _sha256_file(details),
        },
    }
    temporary = output.with_suffix(output.suffix + '.tmp')
    temporary.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    temporary.replace(output)
    return report


def should_stop_generated(tokenizer, token_ids):
    if not tokenizer.eos_token:
        return False
    eos_token_id = getattr(tokenizer, 'eos_token_id', None)
    if token_ids and eos_token_id is not None and token_ids[-1] != eos_token_id:
        return False
    text = tokenizer.decode(token_ids, skip_special_tokens=False)
    if not text.endswith(tokenizer.eos_token):
        return False
    candidate = text[:-len(tokenizer.eos_token)]
    try:
        parse_tool_calls(candidate)
        return True
    except ValueError:
        return '[回复]' in candidate and TRACE_RE.search(candidate) is not None


def generation_options(tokenizer, max_new_tokens):
    return {
        'max_new_tokens': max_new_tokens,
        'do_sample': False,
        'pad_token_id': tokenizer.eos_token_id,
    }


def decode_generated(tokenizer, token_ids):
    text = tokenizer.decode(token_ids, skip_special_tokens=False)
    literal_role_markers = {'<|im_start|>', '<|im_end|>'}
    for special_token in tokenizer.all_special_tokens:
        if special_token and special_token not in literal_role_markers:
            text = text.replace(special_token, '')
    if tokenizer.eos_token and text.endswith(tokenizer.eos_token):
        text = text[:-len(tokenizer.eos_token)]
    return text


def create_generator(model_path, adapter_path, max_new_tokens=512, load_in_4bit=False):
    import unsloth  # noqa: F401
    import torch
    from peft import PeftModel
    from transformers import AutoModelForImageTextToText, AutoTokenizer, StoppingCriteria, StoppingCriteriaList

    if not torch.cuda.is_available():
        raise RuntimeError('真实推理需要 CUDA GPU')
    tokenizer = AutoTokenizer.from_pretrained(model_path, local_files_only=True, padding_side='left')
    tool_sft.enable_input_fidelity_chat_template(tokenizer)
    model_options = {
        'local_files_only': True,
        'dtype': torch.bfloat16,
        'device_map': 'auto',
    }
    if load_in_4bit:
        from transformers import BitsAndBytesConfig
        model_options['quantization_config'] = BitsAndBytesConfig(
            load_in_4bit=True,
            bnb_4bit_quant_type='nf4',
            bnb_4bit_compute_dtype=torch.bfloat16,
            bnb_4bit_use_double_quant=True,
        )
    model = AutoModelForImageTextToText.from_pretrained(
        model_path,
        **model_options,
    )
    model = PeftModel.from_pretrained(model, adapter_path, local_files_only=True)
    model.eval()
    model.generation_config.eos_token_id = None

    def generate(messages, tools):
        text = tokenizer.apply_chat_template(
            messages,
            tools=tools,
            tokenize=False,
            add_generation_prompt=True,
            enable_thinking=False,
        )
        inputs = tokenizer(text, return_tensors='pt').to(model.device)
        prompt_length = inputs.input_ids.shape[1]

        class CompleteOutputStoppingCriteria(StoppingCriteria):
            def __call__(self, input_ids, scores, **kwargs):
                generated = input_ids[0, prompt_length:].tolist()
                return should_stop_generated(tokenizer, generated)

        with torch.no_grad():
            outputs = model.generate(
                **inputs,
                **generation_options(tokenizer, max_new_tokens),
                stopping_criteria=StoppingCriteriaList([CompleteOutputStoppingCriteria()]),
            )
        generated = outputs[0][inputs.input_ids.shape[1]:]
        return decode_generated(tokenizer, generated)

    return generate


def parse_args(argv=None):
    parser = argparse.ArgumentParser(description='评测 Qwen3.5-4B 的原生 Hex64 工具调用。')
    parser.add_argument('--model', default=str(ROOT / 'models' / 'Qwen3.5-4B'))
    parser.add_argument('--adapter', required=True)
    parser.add_argument('--role', required=True, choices=('selection', 'test'), help='selection 仅用于选择模型；test 是独立测试')
    parser.add_argument('--data-manifest', required=True, help='包含三角色文件与 SHA-256 的数据 manifest')
    parser.add_argument('--training-manifest', help='适配器训练清单；默认 <adapter>/training_manifest.json')
    parser.add_argument('--test-set', default=str(ROOT / 'data/training/hex64_tool_sft_v4/test_hex64_engine.jsonl'))
    parser.add_argument('--output', default=str(ROOT / 'data/training/hex64_tool_sft_v4/eval_report.json'))
    parser.add_argument('--max-new-tokens', type=int, default=512)
    parser.add_argument('--load-in-4bit', action='store_true', help='使用 4-bit 量化推理；默认使用与训练一致的 BF16')
    args = parser.parse_args(argv)
    if args.max_new_tokens < 1:
        parser.error('--max-new-tokens 必须为正整数')
    return args


def main(argv=None):
    args = parse_args(argv)
    if not Path(args.adapter).exists():
        print(f'适配器不存在: {args.adapter}', file=sys.stderr)
        return 2

    try:
        from src.core.encoder import Hex64Encoder
        encoder = Hex64Encoder()
        samples = load_samples(args.test_set)
        training_manifest = args.training_manifest or str(Path(args.adapter) / 'training_manifest.json')
        isolation = validate_evaluation_isolation(
            samples, args.role, args.data_manifest, training_manifest=training_manifest,
        )
        for sample in samples:
            validate_gold(sample, encoder)
    except (OSError, ValueError, json.JSONDecodeError) as error:
        print(f'评测隔离门禁失败: {error}', file=sys.stderr)
        return 2
    generate = create_generator(args.model, args.adapter, args.max_new_tokens, load_in_4bit=args.load_in_4bit)
    records = []
    for index, sample in enumerate(samples, 1):
        record = evaluate_sample(sample, encoder, generate)
        records.append(record)
        print(f"[{index}/{len(samples)}] {'PASS' if record['pass'] else 'FAIL'} {sample['input']}", flush=True)
    report = write_reports(
        args.output,
        records,
        inference_precision='4bit' if args.load_in_4bit else 'bf16',
        model_path=args.model,
        adapter_path=args.adapter,
        test_set_path=args.test_set,
        max_new_tokens=args.max_new_tokens,
        data_role=args.role,
        isolation=isolation,
    )
    print(json.dumps(report, ensure_ascii=False, indent=2), flush=True)
    return 0 if report['status'] == 'pass' else 1


if __name__ == '__main__':
    raise SystemExit(main())
