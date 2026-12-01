"""Compare base Qwen3-8B with the Hex64 adapter using real model inference."""

import argparse
import json
import os
import re
import sys
from pathlib import Path

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))


def load_test_set(path='data/test_hex64.jsonl'):
    with open(path, 'r', encoding='utf-8') as f:
        return [json.loads(line.strip()) for line in f if line.strip()]


def extract_hex_name(response):
    match = re.search(r'本卦\s*[:：]\s*([^\s(|（]+)', response or '')
    if match:
        return match.group(1).strip()

    hex_names = [
        '乾为天', '坤为地', '水雷屯', '山水蒙', '水天需', '天水讼',
        '地水师', '水地比', '风天小畜', '天泽履', '地天泰', '天地否',
        '天火同人', '火天大有', '地山谦', '雷地豫', '泽雷随', '山风蛊',
        '地泽临', '风地观', '火雷噬嗑', '山火贲', '山地剥', '地雷复',
        '天雷无妄', '山天大畜', '山雷颐', '泽风大过', '坎为水', '离为火',
        '泽山咸', '雷风恒', '天山遁', '雷天大壮', '泽火革', '火风鼎',
        '震为雷', '艮为山', '风山渐', '雷泽归妹', '雷水解', '山泽损',
        '火泽睽', '天火明夷', '风火家人', '水山蹇', '雷山小过', '火山旅',
        '巽为风', '兑为泽', '风水涣', '水泽节',
    ]
    for name in hex_names:
        if name in (response or ''):
            return name
    return None


def default_loader_factory(model_type):
    from src.models.qwen_loader import QwenLoader

    adapter_path = None if model_type == 'base' else 'adapters/hex64-qwen3-8b-final/checkpoint-10000'
    return QwenLoader(adapter_path=adapter_path)


def run_evaluation(
    model_type='both',
    loader_factory=None,
    output_path='data/test_result_v1.jsonl',
    test_set_path='data/test_hex64.jsonl',
):
    if model_type not in {'base', 'adapter', 'both'}:
        raise ValueError('model_type must be base, adapter, or both')
    loader_factory = loader_factory or default_loader_factory
    test_set = load_test_set(test_set_path)
    if not test_set:
        raise ValueError('test set is empty')

    selected = ('base', 'adapter') if model_type == 'both' else (model_type,)
    loaders = {name: loader_factory(name) for name in selected}
    prompt_path = Path('src/prompts/system_hex64_v1.txt')
    system_prompt = prompt_path.read_text(encoding='utf-8') if prompt_path.exists() else None

    results = []
    for i, item in enumerate(test_set, 1):
        input_text = item['input']
        correct_hex = item['correct_hex']
        result = {
            'index': i,
            'input': input_text,
            'correct_hex': correct_hex,
            'scene': item.get('scene', ''),
            'hit_base': False,
            'hit_adapter': False,
            'base_output': '',
            'adapter_output': '',
        }
        for name in selected:
            try:
                output = loaders[name].chat_with_history(input_text, system_prompt=system_prompt)
            except Exception as exc:
                raise RuntimeError(f'{name} inference failed at sample {i}: {exc}') from exc
            result[f'{name}_output'] = output
            result[f'hit_{name}'] = extract_hex_name(output) == correct_hex
        results.append(result)

    total = len(results)
    hit_base = sum(1 for result in results if result['hit_base'])
    hit_adapter = sum(1 for result in results if result['hit_adapter'])
    summary = {
        'total': total,
        'hit_base': hit_base,
        'hit_adapter': hit_adapter,
        'base_rate': hit_base / total,
        'adapter_rate': hit_adapter / total,
    }

    output = Path(output_path)
    output.parent.mkdir(parents=True, exist_ok=True)
    temporary = output.with_suffix(output.suffix + '.tmp')
    with temporary.open('w', encoding='utf-8') as f:
        for result in results:
            f.write(json.dumps(result, ensure_ascii=False) + '\n')
    temporary.replace(output)

    print(f"测试集: {total} 条")
    print(f"Base 命中率: {hit_base}/{total} ({summary['base_rate']:.1%})")
    print(f"Adapter 命中率: {hit_adapter}/{total} ({summary['adapter_rate']:.1%})")
    print(f"详细结果: {output}")
    return results


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--model', choices=['base', 'adapter', 'both'], default='both')
    parser.add_argument('--output', default='data/test_result_v1.jsonl')
    parser.add_argument('--test-set', default='data/test_hex64.jsonl')
    args = parser.parse_args()
    run_evaluation(args.model, output_path=args.output, test_set_path=args.test_set)
