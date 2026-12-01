@echo off
cd /d I:\HexLang
python src/training/train_lora.py --model models/qwen3-8b --data data/train_hex64.jsonl --output adapters/hex64-qwen3-8b-5000steps --steps 5000 --rank 32 --lr 2e-4 --batch-size 1
pause
