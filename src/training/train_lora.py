"""
Hex64 QLoRA 微调脚本（Unsloth 版）

使用 unsloth 对 Qwen3/Qwen3.5 进行 LoRA 微调，让模型学习 Hex64 的编码规则和输出格式。
本版本修补了以下已确认问题：
- 默认数据路径从 561 字节的 train_hex64.json 改为 110720 条的 train_hex64.jsonl
- 手写对话模板改为 tokenizer.apply_chat_template()，与推理路径一致
- 增加 10% 验证集、早停（load_best_model_at_end）与 eval loss 监控
- 步数由 epochs 控制，修正 max_steps = epochs × 样本数的错误公式
- 基座选择优先 Qwen3-8B；Qwen3.5 VL 仅作 fallback 并给出兼容性警告
- 保存 training_manifest.json，记录基座、数据版本与超参，供持续学习追溯

使用方式：
    python src/training/train_lora.py --data data/train_hex64.jsonl --epochs 3
"""

import os
import json
import random
from datetime import datetime
from pathlib import Path
from typing import List, Dict, Any, Tuple

try:
    from src.utils import ensure_utf8_stdout
    ensure_utf8_stdout()
except ImportError:
    pass


def load_training_data(data_file: str = None) -> List[Dict[str, Any]]:
    """加载训练数据，支持 JSON 数组与 JSONL 两种格式。"""
    if data_file is None:
        base_dir = Path(__file__).resolve().parent.parent.parent
        data_file = str(base_dir / 'data' / 'train_hex64.jsonl')

    try:
        with open(data_file, 'r', encoding='utf-8') as f:
            if str(data_file).lower().endswith('.jsonl'):
                return [json.loads(line) for line in f if line.strip()]
            return json.load(f)
    except FileNotFoundError:
        print(f"⚠️  训练数据文件不存在: {data_file}")
        return []
    except json.JSONDecodeError as e:
        print(f"❌ 训练数据格式错误: {data_file}: {e}")
        return []


def split_eval(data: List[Dict[str, Any]], ratio: float = 0.1, seed: int = 42) -> Tuple[List, List]:
    """按固定种子划分训练/验证集，避免验证集泄漏。"""
    if ratio <= 0 or len(data) < 2:
        return data, []
    items = list(data)
    random.Random(seed).shuffle(items)
    n_eval = max(1, int(len(items) * ratio))
    return items[n_eval:], items[:n_eval]


def create_conversation_dataset(training_data: List[Dict[str, Any]], tokenizer) -> List[str]:
    """使用模型官方 chat template 生成对话文本。"""
    conversations = []
    for sample in training_data:
        messages = sample.get('messages', [])
        if not messages:
            continue
        conversations.append(
            tokenizer.apply_chat_template(
                messages,
                tokenize=False,
                add_generation_prompt=False,
            )
        )
    return conversations


def detect_model_path() -> str:
    """优先选择 Qwen3-8B；Qwen3.5 VL 与 LoRA 兼容性未验证，仅作 fallback。"""
    base_dir = Path(__file__).resolve().parent.parent.parent
    models_dir = base_dir / 'models'
    if not models_dir.exists():
        raise FileNotFoundError(f"模型目录不存在: {models_dir}")

    entries = [item for item in models_dir.iterdir() if item.is_dir()]
    for needle in ('qwen3-8b', 'qwen3_8b', 'qwen3'):
        for item in entries:
            if needle in item.name.lower() and 'qwen3.5' not in item.name.lower():
                return str(item)
    for item in entries:
        if 'qwen3.5' in item.name.lower():
            print("⚠️  仅找到 Qwen3.5（VL 架构），LoRA 兼容性未验证；建议使用 Qwen3-8B")
            return str(item)
    raise FileNotFoundError("未在 models/ 中找到 Qwen3 模型，请使用 --model 显式指定")


def train_lora(
    model_path: str = None,
    training_data_file: str = None,
    adapter_path: str = "adapters/hex64-v1",
    max_epochs: int = 3,
    steps: int = None,
    lora_rank: int = 16,
    learning_rate: float = 2e-4,
    batch_size: int = 4,
    use_4bit: bool = True,
    max_seq_length: int = 2048,
    eval_ratio: float = 0.1,
):
    """执行 LoRA 微调，返回 adapter 路径。"""
    model_path = model_path or detect_model_path()
    if training_data_file is None:
        training_data_file = str(Path(__file__).resolve().parent.parent.parent / 'data' / 'train_hex64.jsonl')

    print(f"\n=== Hex64 QLoRA 微调 (Unsloth) ===")
    print(f"基础模型: {model_path}")
    print(f"训练数据: {training_data_file}")
    print(f"适配器输出: {adapter_path}")
    print(f"轮数: {max_epochs} | 步数: {steps or '由轮数决定'} | Rank: {lora_rank} | LR: {learning_rate}")
    print("=" * 60 + "\n")

    training_data = load_training_data(training_data_file)
    if not training_data:
        print("❌ 训练数据为空，无法开始微调")
        return None
    train_data, eval_data = split_eval(training_data, ratio=eval_ratio)
    print(f"✅ 样本 {len(training_data)} 条 → 训练 {len(train_data)} / 验证 {len(eval_data)}")

    try:
        from unsloth import FastLanguageModel
        from trl import SFTTrainer
        from datasets import Dataset
        from transformers import TrainingArguments
        import inspect
    except ImportError:
        print("❌ 缺少必要依赖，请运行: pip install unsloth trl datasets transformers")
        return None

    print("🔄 加载模型...")
    dtype = None
    model, tokenizer = FastLanguageModel.from_pretrained(
        model_name=model_path,
        max_seq_length=max_seq_length,
        load_in_4bit=use_4bit,
        dtype=dtype,
    )

    print("🔄 添加 LoRA 适配器...")
    model = FastLanguageModel.get_peft_model(
        model,
        r=lora_rank,
        target_modules=["q_proj", "k_proj", "v_proj", "o_proj",
                        "gate_proj", "up_proj", "down_proj"],
        lora_alpha=lora_rank * 2,
        lora_dropout=0.05,
        bias="none",
        use_gradient_checkpointing="unsloth",
        use_rslora=True,
        loftq_config=None,
    )
    model.print_trainable_parameters()

    train_texts = create_conversation_dataset(train_data, tokenizer)
    eval_texts = create_conversation_dataset(eval_data, tokenizer)
    train_dataset = Dataset.from_dict({"text": train_texts})
    eval_dataset = Dataset.from_dict({"text": eval_texts}) if eval_texts else None

    eval_key = (
        "eval_strategy"
        if "eval_strategy" in inspect.signature(TrainingArguments.__init__).parameters
        else "evaluation_strategy"
    )
    args_dict = {
        "per_device_train_batch_size": batch_size,
        "gradient_accumulation_steps": 4,
        "warmup_ratio": 0.03,
        "learning_rate": learning_rate,
        "fp16": not use_4bit,
        "bf16": use_4bit,
        "logging_steps": 10,
        "optim": "adamw_8bit",
        "weight_decay": 0.01,
        "lr_scheduler_type": "cosine",
        "seed": 42,
        "save_steps": 200,
        "save_total_limit": 2,
        eval_key: "steps",
        "eval_steps": 100,
        "load_best_model_at_end": True,
        "metric_for_best_model": "eval_loss",
        "greater_is_better": False,
    }
    if steps is not None:
        args_dict["max_steps"] = steps
    else:
        args_dict["num_train_epochs"] = max_epochs

    trainer = SFTTrainer(
        model=model,
        tokenizer=tokenizer,
        train_dataset=train_dataset,
        eval_dataset=eval_dataset,
        dataset_text_field="text",
        max_seq_length=max_seq_length,
        packing=True,
        args=args_dict,
    )

    print("\n🚀 开始训练...")
    trainer.train()

    print(f"\n💾 保存适配器到 {adapter_path}...")
    os.makedirs(adapter_path, exist_ok=True)
    model.save_pretrained(adapter_path)
    tokenizer.save_pretrained(adapter_path)

    manifest = {
        "adapter_format": "unsloth-lora",
        "base_model": model_path,
        "data_file": str(training_data_file),
        "train_samples": len(train_data),
        "eval_samples": len(eval_data),
        "lora_rank": lora_rank,
        "learning_rate": learning_rate,
        "epochs": max_epochs,
        "steps": steps,
        "max_seq_length": max_seq_length,
        "scheduler": "cosine",
        "created_at": datetime.now().isoformat(timespec="seconds"),
    }
    with open(os.path.join(adapter_path, "training_manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)

    adapter_file = next(
        (name for name in ("adapter_model.bin", "adapter_model.safetensors")
         if os.path.exists(os.path.join(adapter_path, name))),
        None,
    )
    size_mb = os.path.getsize(os.path.join(adapter_path, adapter_file)) / 1024 / 1024 if adapter_file else 0
    print("\n" + "=" * 60)
    print("✅ 微调完成！")
    print(f"   适配器大小: {size_mb:.1f} MB")
    print(f"   版本清单: {os.path.join(adapter_path, 'training_manifest.json')}")
    print("=" * 60 + "\n")
    return adapter_path


def main():
    import argparse

    parser = argparse.ArgumentParser(description='Hex64 QLoRA 微调工具')
    parser.add_argument('--model', type=str, help='基础模型路径（默认自动选择 Qwen3-8B）')
    parser.add_argument('--data', type=str, help='训练数据文件路径（JSON 或 JSONL）')
    parser.add_argument('--output', type=str, default='adapters/hex64-v1', help='适配器输出路径')
    parser.add_argument('--epochs', type=int, default=3, help='训练轮数')
    parser.add_argument('--steps', type=int, default=None, help='显式步数（覆盖 epochs）')
    parser.add_argument('--rank', type=int, default=16, help='LoRA 秩')
    parser.add_argument('--lr', type=float, default=2e-4, help='学习率')
    parser.add_argument('--batch-size', type=int, default=4, help='批次大小')
    parser.add_argument('--max-seq-length', type=int, default=2048, help='最大序列长度')
    parser.add_argument('--eval-ratio', type=float, default=0.1, help='验证集比例')
    parser.add_argument('--no-4bit', action='store_true', help='不使用 4 位量化')

    args = parser.parse_args()
    try:
        train_lora(
            model_path=args.model,
            training_data_file=args.data,
            adapter_path=args.output,
            max_epochs=args.epochs,
            steps=args.steps,
            lora_rank=args.rank,
            learning_rate=args.lr,
            batch_size=args.batch_size,
            use_4bit=not args.no_4bit,
            max_seq_length=args.max_seq_length,
            eval_ratio=args.eval_ratio,
        )
    except Exception as e:
        print(f"\n❌ 训练失败: {e}")
        import traceback
        traceback.print_exc()


if __name__ == '__main__':
    main()
