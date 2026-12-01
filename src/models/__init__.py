"""
HexLang - 符号编码系统

Copyright (c) 2026 zjwjing

MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
"""

# src/models/ - AI 模型模块
"""
AI 模型加载和管理模块
支持 Qwen3-8B 及其各种量化版本
支持 Ollama API 调用
"""

__all__ = ['QwenLoader', 'load_qwen', 'OllamaLoader', 'load_ollama']


def __getattr__(name):
    if name in {'QwenLoader', 'load_qwen'}:
        from .qwen_loader import QwenLoader, load_qwen
        return {'QwenLoader': QwenLoader, 'load_qwen': load_qwen}[name]
    if name in {'OllamaLoader', 'load_ollama'}:
        from .ollama_loader import OllamaLoader, load_ollama
        return {'OllamaLoader': OllamaLoader, 'load_ollama': load_ollama}[name]
    raise AttributeError(name)
