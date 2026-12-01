"""Qwen3.5-4B BF16 LoRA trainer for HexLang."""

import argparse
import hashlib
import importlib.metadata
import json
import random
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from src.training import build_tool_sft as tool_sft


TARGET_MODULES = [
    'q_proj', 'k_proj', 'v_proj', 'o_proj',
    'gate_proj', 'up_proj', 'down_proj',
]
ALLOWED_ROLES = {'system', 'user', 'assistant'}


def positive_int(value):
    number = int(value)
    if number < 1:
        raise argparse.ArgumentTypeError('必须是正整数')
    return number


def parse_args(argv=None):
    parser = argparse.ArgumentParser(
        description='使用 Unsloth 对 Qwen3.5-4B 进行 BF16 LoRA SFT。',
    )
    parser.add_argument('--model', default='unsloth/Qwen3.5-4B', help='模型 ID 或本地目录')
    parser.add_argument('--data', required=True, help='JSONL 对话数据，每行包含 messages')
    parser.add_argument(
        '--data-mode',
        choices=('tool-sft', 'conversation'),
        default='tool-sft',
        help='tool-sft 执行 Hex64 原生工具契约门禁；conversation 仅校验通用对话结构',
    )
    parser.add_argument('--output', default='adapters/hex64-qwen3.5-4b', help='适配器输出目录')
    parser.add_argument('--epochs', type=positive_int, default=3)
    parser.add_argument('--max-steps', type=positive_int)
    parser.add_argument('--batch-size', type=int, choices=(1, 2), default=1)
    parser.add_argument('--grad-accum', type=positive_int, default=4)
    parser.add_argument('--rank', type=positive_int, default=16)
    parser.add_argument('--lr', type=float, default=2e-4)
    parser.add_argument('--max-seq-length', type=positive_int, default=2048)
    parser.add_argument('--eval-ratio', type=float, default=0.1)
    parser.add_argument(
        '--selection-data', '--eval-data',
        dest='selection_data',
        help='模型选择验证集 JSONL；仅用于按 eval_loss 选择最佳 checkpoint',
    )
    parser.add_argument('--seed', type=int, default=42)
    parser.add_argument('--save-steps', type=positive_int, default=200)
    parser.add_argument('--resume-from-checkpoint', help='从包含 trainer_state.json 的 Trainer checkpoint 恢复')
    parser.add_argument('--dry-run', action='store_true', help='只校验数据和配置，不加载模型')
    args = parser.parse_args(argv)
    if args.lr <= 0:
        parser.error('--lr 必须大于 0')
    if not 0 <= args.eval_ratio < 1:
        parser.error('--eval-ratio 必须在 [0, 1) 范围内')
    return args


def load_conversations(data_file, data_mode='tool-sft', expected_role='train'):
    if data_mode not in {'tool-sft', 'conversation'}:
        raise ValueError(f'不支持的数据模式: {data_mode}')
    path = Path(data_file)
    records = []
    encoder = tool_sft.Hex64Encoder() if data_mode == 'tool-sft' else None
    with path.open('r', encoding='utf-8') as stream:
        for line_number, line in enumerate(stream, 1):
            if not line.strip():
                continue
            try:
                record = json.loads(line)
            except json.JSONDecodeError as error:
                raise ValueError(f'{path}:{line_number}: JSON 格式错误: {error.msg}') from error
            if not isinstance(record, dict) or not isinstance(record.get('messages'), list):
                raise ValueError(f'{path}:{line_number}: 每行必须包含 messages 数组')
            messages = record['messages']
            if data_mode == 'tool-sft':
                errors = tool_sft.validate_record(record, encoder, encoder.hex_db)
                if errors:
                    raise ValueError(
                        f'{path}:{line_number}: 工具调用契约校验失败: {"; ".join(errors)}'
                    )
                try:
                    tool_sft.validate_role_record(record, expected_role)
                except ValueError as error:
                    raise ValueError(f'{path}:{line_number}: 数据角色校验失败: {error}') from error
            else:
                for message in messages:
                    if not isinstance(message, dict) or message.get('role') not in ALLOWED_ROLES:
                        raise ValueError(f'{path}:{line_number}: 仅支持 system/user/assistant 角色')
                    if not isinstance(message.get('content'), str) or not message['content'].strip():
                        raise ValueError(f'{path}:{line_number}: 消息 content 必须是非空字符串')
                if not messages or messages[-1].get('role') != 'assistant':
                    raise ValueError(f'{path}:{line_number}: 最后一条消息必须是 assistant')
                if not any(message.get('role') == 'assistant' for message in messages):
                    raise ValueError(f'{path}:{line_number}: 至少需要一条 assistant 消息')
            loaded_record = {'messages': messages}
            if data_mode == 'tool-sft':
                loaded_record.update({
                    key: record[key]
                    for key in ('data_role', 'scene', 'template_id', 'template_body', 'template_origin')
                    if key in record
                })
                loaded_record['tools'] = [encoder.get_tool_schema()]
            records.append(loaded_record)
    if not records:
        raise ValueError(f'{path}: 数据为空')
    return records


def split_dataset(records, eval_ratio=0.1, seed=42):
    if not 0 <= eval_ratio < 1:
        raise ValueError('eval_ratio 必须在 [0, 1) 范围内')
    if not records:
        raise ValueError('数据集不能为空')
    if eval_ratio == 0:
        return list(records), []
    if len(records) < 2:
        raise ValueError('至少需要两条样本才能划分验证集')
    shuffled = list(records)
    random.Random(seed).shuffle(shuffled)
    eval_size = max(1, int(len(shuffled) * eval_ratio))
    return shuffled[eval_size:], shuffled[:eval_size]


def load_datasets(args):
    records = load_conversations(args.data, data_mode=args.data_mode, expected_role='train')
    if args.data_mode == 'tool-sft':
        if not args.selection_data:
            raise ValueError('tool-sft 必须显式提供 --selection-data，禁止隐式随机选择验证集')
        selection = load_conversations(
            args.selection_data,
            data_mode=args.data_mode,
            expected_role='checkpoint-selection',
        )
        tool_sft.validate_role_datasets({'train': records, 'checkpoint-selection': selection})
        return records, selection
    if args.selection_data:
        return records, load_conversations(args.selection_data, data_mode=args.data_mode)
    return split_dataset(records, args.eval_ratio, args.seed)


def resume_checkpoint_path(args):
    value = args.resume_from_checkpoint
    if value is None:
        return None
    checkpoint = Path(value)
    if not (checkpoint / 'trainer_state.json').is_file():
        raise ValueError(f'恢复 checkpoint 缺少 trainer_state.json: {checkpoint}')
    return str(checkpoint)


def model_options(args):
    return {
        'model_name': args.model,
        'max_seq_length': args.max_seq_length,
        'load_in_4bit': False,
        'load_in_16bit': True,
        'full_finetuning': False,
    }


def lora_options(args):
    return {
        'r': args.rank,
        'target_modules': TARGET_MODULES,
        'lora_alpha': args.rank,
        'lora_dropout': 0,
        'bias': 'none',
        'use_gradient_checkpointing': 'unsloth',
        'random_state': args.seed,
        'use_rslora': False,
        'loftq_config': None,
    }


def training_options(args, has_eval=True):
    options = {
        'output_dir': args.output,
        'max_length': args.max_seq_length,
        'per_device_train_batch_size': args.batch_size,
        'gradient_accumulation_steps': args.grad_accum,
        'warmup_steps': max(1, round(args.max_steps * 0.03)) if args.max_steps is not None else 200,
        'learning_rate': args.lr,
        'logging_steps': 10,
        'save_steps': args.save_steps,
        'save_total_limit': 2,
        'save_strategy': 'steps',
        'optim': 'adamw_8bit',
        'weight_decay': 0.01,
        'lr_scheduler_type': 'cosine',
        'bf16': True,
        'fp16': False,
        'gradient_checkpointing': True,
        'gradient_checkpointing_kwargs': {'use_reentrant': False},
        'assistant_only_loss': True,
        'packing': False,
        'dataset_num_proc': 1,
        'dataloader_num_workers': 0,
        'remove_unused_columns': False,
        'report_to': 'none',
        'seed': args.seed,
    }
    if args.max_steps is not None:
        options['max_steps'] = args.max_steps
    else:
        options['num_train_epochs'] = args.epochs
    if has_eval:
        options['eval_strategy'] = 'steps'
        options['eval_steps'] = (
            min(args.save_steps, max(1, args.max_steps // 2))
            if args.max_steps is not None else args.save_steps
        )
        options['load_best_model_at_end'] = True
        options['metric_for_best_model'] = 'eval_loss'
        options['greater_is_better'] = False
    return options


def validate_transformers_version(version):
    try:
        major = int(version.split('.', 1)[0])
    except (AttributeError, ValueError) as error:
        raise RuntimeError(f'无法识别 Transformers 版本: {version}') from error
    if major < 5:
        raise RuntimeError(f'Qwen3.5 需要 Transformers v5，当前为 {version}')
    return version


def package_version(name):
    try:
        return importlib.metadata.version(name)
    except importlib.metadata.PackageNotFoundError:
        return None


def build_manifest(args, train_records, eval_records):
    return {
        'schema': 'hexlang.training-manifest/1.1',
        'created_at': datetime.now(timezone.utc).isoformat(),
        'status': 'complete',
        'adapter_format': 'unsloth-lora',
        'base_model': args.model,
        'precision': 'bf16',
        'data_mode': args.data_mode,
        'data_file': str(args.data),
        'data_sha256': hashlib.sha256(Path(args.data).read_bytes()).hexdigest(),
        'selection_data_file': str(args.selection_data) if args.selection_data else None,
        'selection_data_sha256': (
            hashlib.sha256(Path(args.selection_data).read_bytes()).hexdigest()
            if args.selection_data else None
        ),
        'train_role': 'train',
        'selection_role': 'checkpoint-selection',
        'selection_purpose': 'best_checkpoint_by_eval_loss',
        'used_for_checkpoint_selection': bool(eval_records),
        'dataset_isolation': (
            tool_sft.validate_role_datasets({'train': train_records, 'checkpoint-selection': eval_records})
            if args.data_mode == 'tool-sft' else {'status': 'not_applicable', 'data_mode': args.data_mode}
        ),
        'code_sha256': hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
        'train_samples': len(train_records),
        'eval_samples': len(eval_records),
        'seed': args.seed,
        'resumed_from_checkpoint': args.resume_from_checkpoint,
        'packages': {
            name: package_version(name)
            for name in ('unsloth', 'unsloth_zoo', 'transformers', 'torch', 'trl', 'datasets')
        },
        'config': {
            'model': model_options(args),
            'lora': lora_options(args),
            'sft': training_options(args, has_eval=bool(eval_records)),
        },
    }


def write_manifest(path, manifest):
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    temporary = target.with_name(target.name + '.tmp')
    temporary.write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + '\n',
        encoding='utf-8',
    )
    temporary.replace(target)


def trainer_kwargs(tokenizer, train_dataset, eval_dataset):
    return {
        'processing_class': tokenizer,
        'train_dataset': train_dataset,
        'eval_dataset': eval_dataset,
    }


def train(args, train_records, eval_records):
    checkpoint = resume_checkpoint_path(args)
    try:
        import torch
        from datasets import Dataset
        from trl import SFTConfig, SFTTrainer
        from transformers import __version__ as transformers_version
        from unsloth import FastLanguageModel
    except ImportError as error:
        raise RuntimeError(
            '缺少训练依赖。请在独立虚拟环境安装最新 unsloth、unsloth_zoo、torch、'
            'transformers v5、trl 和 datasets；可先运行 --dry-run。'
        ) from error

    validate_transformers_version(transformers_version)
    if not torch.cuda.is_available():
        raise RuntimeError('BF16 LoRA 训练需要可用的 NVIDIA/CUDA GPU')
    if not torch.cuda.is_bf16_supported():
        raise RuntimeError('当前 GPU 不支持 BF16 训练')

    print(f'加载模型: {args.model}', flush=True)
    model, tokenizer = FastLanguageModel.from_pretrained(**model_options(args))
    tool_sft.enable_input_fidelity_chat_template(tokenizer)
    model = FastLanguageModel.get_peft_model(model, **lora_options(args))
    model.config.use_cache = False
    model.print_trainable_parameters()

    train_dataset = Dataset.from_list(train_records)
    eval_dataset = Dataset.from_list(eval_records) if eval_records else None
    trainer = SFTTrainer(
        model=model,
        args=SFTConfig(**training_options(args, has_eval=bool(eval_records))),
        **trainer_kwargs(tokenizer, train_dataset, eval_dataset),
    )

    print(f'开始训练: {len(train_records)} 条，验证 {len(eval_records)} 条', flush=True)
    result = trainer.train(resume_from_checkpoint=checkpoint)

    output = Path(args.output)
    output.mkdir(parents=True, exist_ok=True)
    model.save_pretrained(str(output))
    tokenizer.save_pretrained(str(output))
    manifest = build_manifest(args, train_records, eval_records)
    manifest['metrics'] = {
        'train_loss': result.training_loss,
        'best_metric': trainer.state.best_metric,
    }
    write_manifest(output / 'training_manifest.json', manifest)
    print(f'适配器已保存: {output}', flush=True)
    return output


def main(argv=None):
    args = parse_args(argv)
    try:
        train_records, eval_records = load_datasets(args)
        if args.dry_run:
            plan = {
                'dry_run': True,
                'data_mode': args.data_mode,
                'model': model_options(args),
                'lora': lora_options(args),
                'sft': training_options(args, has_eval=bool(eval_records)),
                'train_samples': len(train_records),
                'eval_samples': len(eval_records),
                'resume_from_checkpoint': resume_checkpoint_path(args),
            }
            print(json.dumps(plan, ensure_ascii=False, indent=2))
            return 0
        train(args, train_records, eval_records)
        return 0
    except (OSError, ValueError, RuntimeError) as error:
        print(f'错误: {error}', file=sys.stderr)
        return 2


if __name__ == '__main__':
    raise SystemExit(main())
