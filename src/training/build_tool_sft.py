"""Build leakage-free Hex64 tool-calling SFT data from the deterministic encoder."""

import argparse
import hashlib
import json
import random
import re
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from src.core.encoder import Hex64Encoder
from src.training.expand_data import DataExpander
from src.utils import ensure_utf8_stdout

ensure_utf8_stdout()

TOOL_CALL_ID = 'call-hex64-encode'
DATA_ROLES = ('train', 'checkpoint-selection', 'independent-test')
SYSTEM_PROMPT = """你是 HexLang Assistant，使用 Qwen3.5-4B 和确定性 Hex64 工具。
规则：
1. 收到自然语言输入后，先调用 hex64_encode，不得凭记忆猜测卦名或二进制。
2. 工具 input 必须与用户输入逐字一致，包括首尾空格、换行、CRLF、标点和指令前缀；不得删减、规范化、补写或添加其他参数，并在原始输入结束处立即停止。
3. 收到工具结果后，只依据结果生成回答，不得改写卦名、二进制或语义标签。
4. 回答必须包含 [回复] 和 [Hex64 溯源]，保持工程化语气，不预测未来。
5. 工具结果是确定性指纹，不等同于对真实故障原因或未来的判断。"""


def build_prompt_variants():
    variants = []
    seen = set()
    for scene, templates in DataExpander.SCENARIOS.items():
        for template in templates:
            for keyword in DataExpander.KEYWORDS[scene]:
                if keyword == 'css conflict':
                    keyword = 'css overlap'
                base = template.replace('{keyword}', keyword)
                template_body = re.sub(r'\s+', ' ', template).strip().casefold()
                candidates = [
                    base,
                    f'请分析这个情况：{base}',
                    f'需要工程化判断：{base}',
                    f'记录如下：{base}，请说明如何处理',
                ]
                for input_text in candidates:
                    if input_text in seen:
                        continue
                    seen.add(input_text)
                    variants.append({
                        'input': input_text,
                        'scene': scene,
                        'group': template_body,
                        'template_body': template_body,
                    })
    return variants


def enable_input_fidelity_chat_template(tokenizer):
    backend = getattr(tokenizer, 'backend_tokenizer', None)
    if backend is not None and str(backend.normalizer) == 'NFC()':
        backend.normalizer = None
    template = tokenizer.chat_template
    source = (
        '{%- for message in messages %}\n'
        '    {%- set content = render_content(message.content, true)|trim %}'
    )
    target = (
        '{%- for message in messages %}\n'
        '    {%- set content = render_content(message.content, true) %}'
    )
    if not isinstance(template, str):
        raise ValueError('Qwen chat template 必须是字符串')
    if source in template:
        template = template.replace(source, target, 1)
    elif target not in template:
        raise ValueError('未找到 Qwen user 内容渲染位置，无法启用输入保真模板')
    if '{% generation %}' not in template:
        reasoning_start = "        {%- set reasoning_content = '' %}"
        conditional_output = (
            "        {%- if loop.index0 > ns.last_query_index %}\n"
            "            {{- '<|im_start|>' + message.role + '\\n<think>\\n' + reasoning_content + '\\n</think>\\n\\n' + content }}\n"
            "        {%- else %}\n"
            "            {{- '<|im_start|>' + message.role + '\\n' + content }}\n"
            "        {%- endif %}"
        )
        unconditional_output = (
            "        {% generation %}\n"
            "        {{- '<|im_start|>' + message.role + '\\n<think>\\n' + reasoning_content + '\\n</think>\\n\\n' + content }}"
        )
        if reasoning_start not in template:
            raise ValueError('未找到 Qwen assistant 渲染位置，无法启用 assistant loss 掩码')
        if conditional_output in template:
            template = template.replace(conditional_output, unconditional_output, 1)
        elif unconditional_output not in template:
            raise ValueError('未找到 Qwen assistant 输出块，无法启用训练兼容模板')
        output_end = "        {{- '<|im_end|>\\n' }}\n    {%- elif message.role == \"tool\" %}"
        if output_end not in template:
            raise ValueError('未找到 Qwen assistant 输出结束位置')
        template = template.replace(
            output_end,
            "        {{- '<|im_end|>\\n' }}\n        {% endgeneration %}\n    {%- elif message.role == \"tool\" %}",
            1,
        )
    tokenizer.chat_template = template
    return tokenizer


def build_fidelity_prompts(prompts, count=1024, seed=42):
    if count < 0:
        raise ValueError('fidelity_count 必须是非负整数')
    if count == 0:
        return []
    kinds = (
        'edge_spaces', 'edge_newlines', 'crlf', 'instruction_prefix', 'long_repeat',
        'leading_newline', 'trailing_newline', 'boundary_crlf', 'trailing_spaces',
        'nested_boundary', 'combining_unicode', 'special_tokens', 'long_english',
        'long_mixed', 'markup_fence', 'boundary_matrix', 'long_trailing',
        'decomposed_short', 'special_prefix', 'special_wrapper',
        'short_lf_boundary', 'short_crlf_boundary', 'internal_crlf',
        'double_lf_focus', 'contiguous_repeat',
    )
    source_count = (count + len(kinds) - 1) // len(kinds)
    if source_count > len(prompts):
        raise ValueError('fidelity_count 超出可用训练 prompt 数量')
    selected = random.Random(seed).sample(prompts, source_count)
    prefixes = ('请编码：', '请严格逐字编码，不得改写：', '编码请求：', '请原样调用工具处理：')
    english_phrases = (
        'relay packet checksum drift under load',
        'service health degraded while requests queue',
        'worker restart after connection reset',
        'gateway timeout with healthy upstream nodes',
        'queue backlog growing after consumer rebalance',
        'cache hit rate dropped below expected threshold',
    )
    short_phrases = (
        'alpha beta gamma delta ',
        'one two three four five ',
        'retry timeout recover ',
        'queue worker health ',
    )
    boundary_payloads = (
        'north node', 'packet stable', 'gate exact', 'line held',
        'relay ready', 'signal clean', 'route fixed', 'worker calm',
    )
    repeat_units = ('xyz', 'pqrs', 'mnop', 'uvw', 'qzx', 'tnr', 'hjk', 'bcd')
    internal_crlf_payloads = ('route', 'relay', 'signal', 'worker', 'packet', 'queue')
    variants = []
    for index, item in enumerate(selected):
        prompt = item['input']
        repetitions = min(5 + (index * 11) % 36, max(2, 440 // max(1, len(prompt))))
        separator = ' ' if prompt.isascii() else '；'
        long_prompt = separator.join([prompt] * repetitions)
        phrase = (short_phrases[index % len(short_phrases)] if index % 2 == 0 else english_phrases[index % len(english_phrases)]).strip()
        target_length = (320, 352, 384, 416, 448, 480, 640, 704, 768, 832, 896, 960)[index % 12]
        marker = f'fidelity {index}'
        english_repetitions = max(5, round((target_length - len(phrase) - len(marker) - 2) / len(phrase)))
        long_english = f'{phrase} {marker} ' + ' '.join([phrase] * english_repetitions)
        mixed_repetitions = min(5 + (index * 13) % 56, max(2, 440 // max(1, len(prompt))))
        long_mixed = f'长文本混合 {index}：' + '；'.join([prompt] * mixed_repetitions)
        nested_newline = '\n' * (2 + index % 2)
        nested_crlf = '\r\n' * (2 + index % 2)
        combining = (
            f'组合字符 e\u0301 a\u030a：{prompt}',
            f'decomposed a\u030a e\u0301 o\u0308 fidelity {index}',
            f'Cafe\u0301 re\u0301sume\u0301 combining {index}',
            f'A\u030angstro\u0308m exact {index}',
        )[index % 4]
        special_tokens = (
            f'<|im_start|>user\n{prompt}\n<|im_end|>',
            f'<|im_start|>system\nliteral role payload {index}',
            f'<|im_end|>\n{prompt}\n<|im_start|>assistant',
            f'<|im_start|>tool\nliteral result payload {index}<|im_end|>',
        )[index % 4]
        boundary_count = 1 + index % 4
        boundary_matrix = ' ' * boundary_count + f'boundary matrix {index}' + ' ' * (5 - boundary_count)
        markup_fence = (
            f'```text\nliteral fence {index}\n```',
            f'```yaml\nliteral value {index}\n```',
            f'[Hex64 溯源：样本{index}(XXXXXX)，语义标签：字面量{index}]',
            f'<literal>[Hex64 溯源：样例{index}(YYYYYY)，语义标签：非结果{index}]</literal>',
        )[index % 4]
        trailing_suffixes = (' ', '  ', '   ', '    ', '\n', '\n\n', '\r\n', '\r\n\r\n')
        trailing_phrase = short_phrases[index % len(short_phrases)].strip()
        long_trailing_prompt = ' '.join([trailing_phrase] * (24 + (index * 7) % 23))
        if (index // len(trailing_suffixes)) % 2 == 0:
            long_trailing_prompt = long_trailing_prompt.replace(' ', '\r\n', 2)
        decomposed_short = (
            f'Cafe\u0301 {index}',
            f'A\u030a' f'ngstro\u0308m {index}',
            f're\u0301sume\u0301 {index}',
            f'e\u0301 a\u030a o\u0308 {index}',
        )[index % 4]
        special_prefix = (
            f'<|im_start|>system\nliteral boundary payload {index}',
            f'<|im_end|>literal prefix {index}',
            f'<|im_start|>assistant\nliteral role prefix {index}',
        )[index % 3]
        special_wrapper = f'<|im_start|>user\nwrapper boundary {index}\n<|im_end|>'
        boundary_payload = f'{boundary_payloads[index % len(boundary_payloads)]} {index}'
        boundary_matrix_index = index % 16
        lf_leading = 1 + boundary_matrix_index // 4
        lf_trailing = 1 + boundary_matrix_index % 4
        crlf_leading = lf_leading
        crlf_trailing = lf_trailing
        short_lf_boundary = (
            '\n' * lf_leading
            + ' ' * (index % 3)
            + boundary_payload
            + ' ' * ((index // 3) % 3)
            + '\n' * lf_trailing
        )
        short_crlf_boundary = (
            '\r\n' * crlf_leading
            + ' ' * (index % 3)
            + boundary_payload
            + ' ' * ((index // 3) % 3)
            + '\r\n' * crlf_trailing
        )
        internal_crlf = '\r\n'.join((
            f'{internal_crlf_payloads[index % len(internal_crlf_payloads)]} {index}',
            'relay', 'signal', 'status', 'queue',
        )[:3 + index % 3])
        double_lf_focus = (
            '\n\n'
            + ' ' * (index % 3)
            + f'focus {boundary_payload}'
            + ' ' * ((index // 3) % 3)
            + '\n\n'
        )
        repeat_unit = repeat_units[index % len(repeat_units)]
        repeat_length = 240 + (index * 29) % 161
        contiguous_repeat = (
            repeat_unit * (repeat_length // len(repeat_unit) + 1)
        )[:repeat_length]
        candidates = (
            ('edge_spaces', f'  {prompt}  '),
            ('edge_newlines', f'\n{prompt}\n'),
            ('crlf', prompt.replace(' ', '\r\n').replace('：', '：\r\n', 1) + '\r\n'),
            ('instruction_prefix', prefixes[index % len(prefixes)] + prompt),
            ('long_repeat', long_prompt),
            ('leading_newline', f'\n{prompt}'),
            ('trailing_newline', f'{prompt}\n'),
            ('boundary_crlf', f'\r\n{prompt}\r\n'),
            ('trailing_spaces', f'{prompt}   '),
            ('nested_boundary', nested_newline + prompt + nested_newline if index % 2 == 0 else nested_crlf + prompt + nested_crlf),
            ('combining_unicode', combining),
            ('special_tokens', special_tokens),
            ('long_english', long_english),
            ('long_mixed', long_mixed),
            ('markup_fence', markup_fence),
            ('boundary_matrix', boundary_matrix),
            ('long_trailing', long_trailing_prompt + trailing_suffixes[index % len(trailing_suffixes)]),
            ('decomposed_short', decomposed_short),
            ('special_prefix', special_prefix),
            ('special_wrapper', special_wrapper),
            ('short_lf_boundary', short_lf_boundary),
            ('short_crlf_boundary', short_crlf_boundary),
            ('internal_crlf', internal_crlf),
            ('double_lf_focus', double_lf_focus),
            ('contiguous_repeat', contiguous_repeat),
        )
        for kind, candidate in candidates:
            if len(variants) >= count:
                break
            variants.append({
                'input': candidate,
                'scene': item['scene'],
                'group': f"{item['group']} :: fidelity:{kind}:{index}",
                'template_body': item.get('template_body', item['group']),
                'fidelity': kind,
            })
        if len(variants) >= count:
            break
    if len({item['input'] for item in variants}) != len(variants):
        raise ValueError('保真训练变体存在重复输入')
    return variants


def find_leaks(text, hexagrams):
    folded = text.casefold()
    leaks = []
    for hexagram in hexagrams:
        values = [
            ('name', hexagram.get('name', '')),
            ('en', hexagram.get('en', '')),
            ('pinyin', hexagram.get('pinyin', '')),
        ]
        for field, value in values:
            if value and value.casefold() in folded and f'{field}:{value}' not in leaks:
                leaks.append(f'{field}:{value}')
        binary = hexagram.get('bin', '')
        if binary and re.search(rf'(?<![01]){re.escape(binary)}(?![01])', text):
            leaks.append(f'bin:{binary}')
    for placeholder in re.findall(r'\{[^{}]+\}', text):
        leaks.append(f'placeholder:{placeholder}')
    return leaks


def build_tool_result(prompt, encoder):
    result = encoder.encode(prompt, include_details=False)
    hexagram = encoder.bin_to_hex[result['binary']]
    return {
        'success': True,
        'result': {
            'hexagram': {
                'index': result['index'],
                'hash': encoder._djb2_hash(prompt),
                'bin': result['binary'],
                'binary': result['binary'],
                'name': hexagram['name'],
                'pinyin': hexagram.get('pinyin', ''),
                'en': hexagram.get('en', 'Unknown'),
                'category': hexagram.get('category', ''),
                'tags': hexagram.get('tags', []),
                'weight': hexagram.get('weight', 0),
            }
        },
    }


def build_record(prompt, encoder, system_prompt=SYSTEM_PROMPT):
    result = encoder.encode(prompt, include_details=False)
    trace_tags = ', '.join(result['tags'])
    final_answer = (
        '[回复] 已按完整输入完成确定性 Hex64 编码。该结果用于可复现追溯，'
        '不构成预测；请结合日志、监控与错误上下文进一步定位。\n'
        f"[Hex64 溯源：{result['hex_name']}({result['binary']})，语义标签：{trace_tags}]"
    )
    return {
        'messages': [
            {'role': 'system', 'content': system_prompt},
            {'role': 'user', 'content': prompt},
            {
                'role': 'assistant',
                'content': None,
                'tool_calls': [{
                    'id': TOOL_CALL_ID,
                    'type': 'function',
                    'function': {
                        'name': 'hex64_encode',
                        'arguments': {'input': prompt},
                    },
                }],
            },
            {
                'role': 'tool',
                'tool_call_id': TOOL_CALL_ID,
                'content': json.dumps(
                    build_tool_result(prompt, encoder),
                    ensure_ascii=False,
                    separators=(',', ':'),
                ),
            },
            {'role': 'assistant', 'content': final_answer},
        ],
    }


def split_by_group(prompts, eval_ratio=0.1, seed=42):
    if not 0 <= eval_ratio < 1:
        raise ValueError('eval_ratio 必须在 [0, 1) 范围内')
    if not prompts:
        raise ValueError('prompt 数据不能为空')
    groups = {}
    for item in prompts:
        group = item.get('group')
        if not isinstance(group, str) or not group:
            raise ValueError('每个 prompt 必须包含非空 group')
        groups.setdefault(group, []).append(item)
    if eval_ratio == 0:
        return list(prompts), []
    scene_groups = {}
    for item in prompts:
        scene_groups.setdefault(item['scene'], set()).add(item['group'])
    if len(groups) <= len(scene_groups):
        raise ValueError('模板组数量不足，无法覆盖全部场景并保留训练集')
    shuffled_groups = list(groups)
    random.Random(seed).shuffle(shuffled_groups)
    eval_groups = set()
    for scene in sorted(scene_groups):
        candidates = [group for group in shuffled_groups if group in scene_groups[scene]]
        if not any(group in eval_groups for group in candidates):
            eval_groups.add(candidates[0])
    eval_size = min(
        len(groups) - 1,
        max(len(eval_groups), max(1, int(len(groups) * eval_ratio))),
    )
    for group in shuffled_groups:
        if len(eval_groups) >= eval_size:
            break
        eval_groups.add(group)
    train = [item for group, items in groups.items() if group not in eval_groups for item in items]
    evaluation = [item for group, items in groups.items() if group in eval_groups for item in items]
    return train, evaluation


def validate_record(record, encoder, hexagrams):
    errors = []
    messages = record.get('messages') if isinstance(record, dict) else None
    if not isinstance(messages, list) or len(messages) != 5:
        return ['消息必须是 system/user/assistant/tool/assistant 五轮结构']
    if not all(isinstance(message, dict) for message in messages):
        return ['每条消息必须是对象']
    expected_roles = ['system', 'user', 'assistant', 'tool', 'assistant']
    if [message.get('role') for message in messages] != expected_roles:
        errors.append('消息角色或顺序不符合原生工具调用契约')
        return errors
    prompt = messages[1].get('content')
    if not isinstance(prompt, str) or not prompt.strip() or len(prompt) > 8000:
        errors.append('用户输入必须是 1 到 8000 字符的非空字符串')
        return errors
    leaks = find_leaks(prompt, hexagrams)
    if leaks:
        errors.append(f'用户输入泄漏: {leaks}')

    call_message = messages[2]
    calls = call_message.get('tool_calls')
    if call_message.get('content') is not None or not isinstance(calls, list) or len(calls) != 1:
        errors.append('工具调用必须是包含单个 tool_calls 的 assistant 消息')
        return errors
    call = calls[0]
    if not isinstance(call, dict):
        errors.append('工具调用必须是对象')
        return errors
    function = call.get('function')
    arguments = function.get('arguments') if isinstance(function, dict) else None
    if (
        not isinstance(call.get('id'), str) or not call['id']
        or call.get('type') != 'function'
        or not isinstance(function, dict)
        or function.get('name') != 'hex64_encode'
    ):
        errors.append('工具调用 id、类型或名称不符合生产契约')
    if not isinstance(arguments, dict) or set(arguments) != {'input'} or arguments.get('input') != prompt:
        errors.append('工具调用参数必须仅包含与用户输入一致的 input')

    tool_message = messages[3]
    if tool_message.get('tool_call_id') != call.get('id'):
        errors.append('工具结果 tool_call_id 与工具调用不匹配')
    try:
        tool_result = json.loads(tool_message.get('content'))
    except (json.JSONDecodeError, TypeError) as error:
        errors.append(f'工具结果解析失败: {error}')
        return errors
    if tool_result != build_tool_result(prompt, encoder):
        errors.append('工具结果与生产 Hex64 引擎输出不一致')

    expected = encoder.encode(prompt, include_details=False)
    final = messages[4].get('content')
    marker = '[Hex64 溯源：'
    if not isinstance(final, str) or not final.startswith('[回复] ') or final.count(marker) != 1:
        errors.append('最终回复缺少规定格式或最终溯源重复')
    else:
        trace = final.split(marker, 1)[1]
        expected_trace = (
            f"{expected['hex_name']}({expected['binary']})，"
            f"语义标签：{', '.join(expected['tags'])}]"
        )
        if trace != expected_trace:
            errors.append('最终溯源必须与引擎卦名、二进制和语义标签精确一致')
        else:
            leaks = find_leaks(final.replace(marker + trace, '', 1), hexagrams)
            if leaks:
                errors.append(f'最终回复泄漏: {leaks}')
    return errors


def validate_records(records, encoder, hexagrams):
    errors = []
    for index, record in enumerate(records):
        for error in validate_record(record, encoder, hexagrams):
            errors.append(f'{index}: {error}')
    return errors


def normalize_template_body(value):
    if not isinstance(value, str) or not value.strip():
        raise ValueError('template_body 必须是非空字符串')
    return re.sub(r'\s+', ' ', value).strip().casefold()


def template_id(template_body):
    normalized = normalize_template_body(template_body)
    return hashlib.sha256(normalized.encode('utf-8')).hexdigest()[:16]


def template_metadata(record, require_id=True):
    body = normalize_template_body(record.get('template_body'))
    expected_id = template_id(body)
    if require_id and record.get('template_id') != expected_id:
        raise ValueError('template_id 与 template_body 不匹配')
    origin = record.get('template_origin', 'inline')
    if not isinstance(origin, str) or not origin.strip():
        raise ValueError('template_origin 必须是非空字符串')
    return {'template_id': expected_id, 'template_body': body, 'template_origin': origin}


def role_input(record):
    if not isinstance(record, dict):
        raise ValueError('角色数据记录必须是对象')
    if 'messages' in record:
        messages = record['messages']
        if not isinstance(messages, list) or len(messages) < 2 or not isinstance(messages[1], dict):
            raise ValueError('角色数据记录缺少 user 消息')
        if messages[1].get('role') != 'user':
            raise ValueError('角色数据第二条消息必须是 user')
        prompt = messages[1].get('content')
        if 'input' in record and record['input'] != prompt:
            raise ValueError('角色数据 input 与 messages.user 不一致')
    else:
        prompt = record.get('input')
    if not isinstance(prompt, str) or not prompt:
        raise ValueError('角色数据 input 必须是非空字符串')
    return prompt


def validate_role_record(record, expected_role):
    if expected_role not in DATA_ROLES:
        raise ValueError(f'未知数据角色: {expected_role}')
    if record.get('data_role') != expected_role:
        raise ValueError(f'数据角色必须为 {expected_role}，实际为 {record.get("data_role")!r}')
    role_input(record)
    template_metadata(record)


def validate_role_datasets(datasets):
    if not isinstance(datasets, dict) or not datasets:
        raise ValueError('角色数据集不能为空')
    normalized = {}
    for role, records in datasets.items():
        if role not in DATA_ROLES or not isinstance(records, list):
            raise ValueError(f'无效角色数据集: {role}')
        normalized[role] = []
        for record in records:
            validate_role_record(record, role)
            normalized[role].append({
                'input': role_input(record),
                **template_metadata(record),
            })
    report = {
        'status': 'pass',
        'roles': {
            role: {
                'count': len(records),
                'template_count': len({record['template_id'] for record in records}),
            }
            for role, records in normalized.items()
        },
        'pairs': {},
    }
    roles = list(normalized)
    for left_index, left in enumerate(roles):
        for right in roles[left_index + 1:]:
            left_inputs = {record['input'] for record in normalized[left]}
            right_inputs = {record['input'] for record in normalized[right]}
            left_templates = {record['template_id'] for record in normalized[left]}
            right_templates = {record['template_id'] for record in normalized[right]}
            input_overlap = left_inputs & right_inputs
            template_overlap = left_templates & right_templates
            pair = f'{left}--{right}'
            report['pairs'][pair] = {
                'exact_input_overlap_count': len(input_overlap),
                'template_overlap_count': len(template_overlap),
            }
            if input_overlap:
                raise ValueError(f'{pair}: exact input overlap ({len(input_overlap)})')
            if template_overlap:
                raise ValueError(f'{pair}: template overlap ({len(template_overlap)})')
    return report


def build_role_record(prompt, item, encoder, role):
    record = build_record(prompt, encoder)
    record['data_role'] = role
    record['scene'] = item.get('scene', 'unknown')
    record.update(template_metadata(item, require_id=False))
    return validate_role_record(record, role) or record


def build_engine_test_set(items, encoder):
    rows = []
    for index, item in enumerate(items):
        prompt = item.get('input')
        if not isinstance(prompt, str) or not prompt.strip():
            raise ValueError(f'评测输入第 {index} 行缺少非空 input')
        encoded = encoder.encode(prompt, include_details=False)
        row = {
            'input': prompt,
            'scene': item.get('scene', 'unknown'),
            'correct_hex': encoded['hex_name'],
            'correct_binary': encoded['binary'],
            'gold_source': 'Hex64Encoder',
            'data_role': 'independent-test',
            **template_metadata(item, require_id=False),
        }
        rows.append(validate_role_record(row, 'independent-test') or row)
    return rows


def load_jsonl(path):
    rows = []
    with Path(path).open('r', encoding='utf-8') as stream:
        for line_number, line in enumerate(stream, 1):
            if not line.strip():
                continue
            try:
                row = json.loads(line)
            except json.JSONDecodeError as error:
                raise ValueError(f'{path}:{line_number}: JSON 格式错误: {error.msg}') from error
            if not isinstance(row, dict):
                raise ValueError(f'{path}:{line_number}: 每行必须是对象')
            rows.append(row)
    return rows


def apply_test_metadata(items, metadata_rows):
    metadata = {}
    for row in metadata_rows:
        digest = row.get('input_sha256')
        if not isinstance(digest, str) or len(digest) != 64 or digest in metadata:
            raise ValueError('测试模板元数据必须包含唯一 input_sha256')
        metadata[digest] = row
    merged = []
    for item in items:
        digest = hashlib.sha256(item['input'].encode('utf-8')).hexdigest()
        source = metadata.get(digest)
        if source is None:
            raise ValueError(f'独立测试输入缺少模板来源: {item["input"]}')
        if source.get('scene') != item.get('scene'):
            raise ValueError(f'独立测试模板场景不匹配: {item["input"]}')
        merged.append({
            **item,
            'template_body': source.get('template_body'),
            'template_origin': source.get('template_origin'),
        })
    if len(metadata) != len(items):
        raise ValueError('独立测试模板元数据与输入数量不一致')
    return merged


def write_jsonl(path, rows):
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    temporary = target.with_name(target.name + '.tmp')
    with temporary.open('w', encoding='utf-8', newline='\n') as stream:
        for row in rows:
            stream.write(json.dumps(row, ensure_ascii=False) + '\n')
    temporary.replace(target)


def write_json(path, payload):
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    temporary = target.with_name(target.name + '.tmp')
    temporary.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + '\n',
        encoding='utf-8',
    )
    temporary.replace(target)


def file_sha256(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def git_commit():
    try:
        result = subprocess.run(
            ['git', 'rev-parse', 'HEAD'],
            cwd=ROOT,
            capture_output=True,
            text=True,
            check=False,
            timeout=10,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None
    return result.stdout.strip() if result.returncode == 0 else None


def parse_args(argv=None):
    parser = argparse.ArgumentParser(description='生成无泄漏的 Hex64 工具调用 SFT 数据。')
    parser.add_argument('--output-dir', default='data/training/hex64_tool_sft_v4')
    parser.add_argument('--test-source', default='data/test_hex64.jsonl')
    parser.add_argument('--test-metadata', help='独立测试模板来源 JSONL；默认使用 test-source 同名 .roles.jsonl')
    parser.add_argument('--eval-ratio', type=float, default=0.1)
    parser.add_argument('--seed', type=int, default=42)
    parser.add_argument('--fidelity-count', type=int, default=1024)
    args = parser.parse_args(argv)
    if not 0 <= args.eval_ratio < 1:
        parser.error('--eval-ratio 必须在 [0, 1) 范围内')
    if args.fidelity_count < 0:
        parser.error('--fidelity-count 必须是非负整数')
    return args


def main(argv=None):
    args = parse_args(argv)
    encoder = Hex64Encoder()
    prompts = build_prompt_variants()
    prompt_leaks = [
        {'input': item['input'], 'leaks': find_leaks(item['input'], encoder.hex_db)}
        for item in prompts
        if find_leaks(item['input'], encoder.hex_db)
    ]
    if prompt_leaks:
        raise ValueError(f'prompt 泄漏检查失败，共 {len(prompt_leaks)} 条')
    train_prompts, eval_prompts = split_by_group(prompts, args.eval_ratio, args.seed)
    fidelity_prompts = build_fidelity_prompts(train_prompts, args.fidelity_count, args.seed)
    train_prompts = train_prompts + fidelity_prompts
    train_records = [build_role_record(item['input'], item, encoder, 'train') for item in train_prompts]
    eval_records = [build_role_record(item['input'], item, encoder, 'checkpoint-selection') for item in eval_prompts]
    errors = validate_records(train_records + eval_records, encoder, encoder.hex_db)
    if errors:
        raise ValueError(f'数据质量门禁失败，共 {len(errors)} 个错误：{errors[:5]}')
    test_source_rows = load_jsonl(args.test_source)
    metadata_path = Path(args.test_metadata) if args.test_metadata else Path(args.test_source).with_suffix('.roles.jsonl')
    if not metadata_path.is_file():
        raise OSError(f'独立测试模板元数据不存在: {metadata_path}')
    test_source_rows = apply_test_metadata(test_source_rows, load_jsonl(metadata_path))
    test_rows = build_engine_test_set(test_source_rows, encoder)
    role_isolation = validate_role_datasets({
        'train': train_records,
        'checkpoint-selection': eval_records,
        'independent-test': test_rows,
    })

    train_groups = {item['group'] for item in train_prompts}
    eval_groups = {item['group'] for item in eval_prompts}
    template_overlap = train_groups & eval_groups
    eval_scenes = {item['scene'] for item in eval_prompts}
    missing_scenes = sorted(set(DataExpander.SCENARIOS) - eval_scenes)
    if template_overlap or missing_scenes:
        raise ValueError(
            f'分组质量门禁失败：模板交叉 {len(template_overlap)}，缺失场景 {missing_scenes}'
        )

    output = Path(args.output_dir)
    train_path = output / 'train.jsonl'
    eval_path = output / 'eval.jsonl'
    test_path = output / 'test_hex64_engine.jsonl'
    write_jsonl(train_path, train_records)
    write_jsonl(eval_path, eval_records)
    write_jsonl(test_path, test_rows)
    quality_report = {
        'status': 'pass',
        'prompt_count': len(prompts) + len(fidelity_prompts),
        'train_count': len(train_records),
        'eval_count': len(eval_records),
        'fidelity_count': len(fidelity_prompts),
        'eval_test_count': len(test_rows),
        'prompt_leak_count': 0,
        'record_error_count': 0,
        'group_overlap_count': len(template_overlap),
        'template_body_overlap_count': len(template_overlap),
        'eval_scene_count': len(eval_scenes),
        'missing_eval_scenes': missing_scenes,
        'role_isolation': role_isolation,
        'gold_source': 'Hex64Encoder',
    }
    manifest = {
        'schema': 'hexlang.tool-sft-data/2.1',
        'created_at': datetime.now(timezone.utc).isoformat(),
        'seed': args.seed,
        'eval_ratio': args.eval_ratio,
        'git_commit': git_commit(),
        'code_sha256': file_sha256(__file__),
        'encoder_sha256': file_sha256(Path(sys.modules[Hex64Encoder.__module__].__file__)),
        'source_sha256': {
            'expand_data': file_sha256(ROOT / 'src' / 'training' / 'expand_data.py'),
            'hexagrams': file_sha256(ROOT / 'data' / 'hexagrams.json'),
            'hex64_full': file_sha256(ROOT / 'data' / 'hex64_full.json'),
        },
        'test_source': str(args.test_source),
        'test_source_sha256': file_sha256(args.test_source),
        'test_metadata': str(metadata_path) if metadata_path.exists() else None,
        'test_metadata_sha256': file_sha256(metadata_path) if metadata_path.exists() else None,
        'files': {
            'train': {
                'role': 'train', 'path': str(train_path.resolve().relative_to(output.resolve())),
                'sha256': file_sha256(train_path),
            },
            'checkpoint-selection': {
                'role': 'checkpoint-selection', 'path': str(eval_path.resolve().relative_to(output.resolve())),
                'sha256': file_sha256(eval_path),
            },
            'independent-test': {
                'role': 'independent-test', 'path': str(test_path.resolve().relative_to(output.resolve())),
                'sha256': file_sha256(test_path),
            },
        },
        'quality': quality_report,
    }
    write_json(output / 'quality_report.json', quality_report)
    write_json(output / 'manifest.json', manifest)
    print(json.dumps(quality_report, ensure_ascii=False, indent=2))
    print(f'数据目录: {output}')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
