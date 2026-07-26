"""
HexLang - 符号编码系统

Copyright (c) 2026 zjwjing
MIT License

通用工具函数
"""

import sys
import io


def ensure_utf8_stdout():
    """确保stdout使用UTF-8编码，处理encoding为None的情况"""
    if getattr(sys.stdout, 'encoding', None) and sys.stdout.encoding.lower() != 'utf-8':
        try:
            sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8')
        except (AttributeError, ValueError):
            pass
