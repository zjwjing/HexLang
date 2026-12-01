---
library_name: peft
model_name: hex64-qwen3.5-4b-smoke-b2
tags:
- base_model:adapter:/mnt/i/HexLang/models/Qwen3.5-4B
- lora
- sft
- transformers
- trl
- unsloth
licence: license
base_model: /mnt/i/HexLang/models/Qwen3.5-4B
pipeline_tag: text-generation
---

# Model Card for hex64-qwen3.5-4b-smoke-b2

This model is a fine-tuned version of [None](https://huggingface.co/None).
It has been trained using [TRL](https://github.com/huggingface/trl).

## Quick start

```python
from transformers import pipeline

question = "If you had a time machine, but could only go to the past or the future once and never return, which would you choose and why?"
generator = pipeline("text-generation", model="None", device_map="auto")
output = generator([{"role": "user", "content": question}], max_new_tokens=128, return_full_text=False)[0]
print(output["generated_text"])
```

## Training procedure

 



This model was trained with SFT.

### Framework versions

- PEFT 0.22.0
- TRL: 1.15.0
- Transformers: 5.17.0
- Pytorch: 2.14.1+cu132
- Datasets: 4.8.5
- Tokenizers: 0.23.3

## Citations



Cite TRL as:
    
```bibtex
@software{vonwerra2020trl,
  title   = {{TRL: Transformers Reinforcement Learning}},
  author  = {von Werra, Leandro and Belkada, Younes and Tunstall, Lewis and Beeching, Edward and Thrush, Tristan and Lambert, Nathan and Huang, Shengyi and Rasul, Kashif and Gallouédec, Quentin},
  license = {Apache-2.0},
  url     = {https://github.com/huggingface/trl},
  year    = {2020}
}
```