import hashlib
import json
from collections import Counter
from pathlib import Path
from typing import Any, Dict, Optional

from .encoder import Hex64Encoder


HEX_CONTEXT_SCHEMA = 'hexlang.hex-context/1.0'
DEFAULT_KNOWLEDGE_ROOT = Path(__file__).resolve().parents[2] / 'data' / 'knowledge'


def _load_json(path: Path) -> Dict[str, Any]:
    with path.open('r', encoding='utf-8') as handle:
        return json.load(handle)


def _djb2_u32(text: str) -> int:
    value = 5381
    for char in text:
        value = ((value << 5) + value + ord(char)) & 0xFFFFFFFF
    return value


def _index_embedding(index: int) -> list:
    vector = [0.0] * 64
    vector[index] = 1.0
    for distance in (1, 2):
        for offset in (-distance, distance):
            vector[(index + offset) % 64] += 0.3 if distance == 1 else 0.1
    norm = sum(value * value for value in vector) ** 0.5
    return [value / norm for value in vector]


class HexContextBuilder:
    def __init__(self, knowledge_root: Optional[Path] = None, encoder: Optional[Hex64Encoder] = None):
        self.knowledge_root = Path(knowledge_root) if knowledge_root else DEFAULT_KNOWLEDGE_ROOT
        self.encoder = encoder or Hex64Encoder()
        self.manifest = _load_json(self.knowledge_root / 'manifest.json')
        self.hexagrams = _load_json(self.knowledge_root / 'canonical' / 'hexagrams.json')['hexagrams']
        self.trigrams = _load_json(self.knowledge_root / 'canonical' / 'trigrams.json')['trigrams']
        self.lines = _load_json(self.knowledge_root / 'canonical' / 'najia-lines.json')['lines']
        self.hex_by_binary = {item['binary']: item for item in self.hexagrams}
        self.trigram_by_key = {item['key']: item for item in self.trigrams}
        self.lines_by_hexagram: Dict[str, list] = {}
        for line in self.lines:
            self.lines_by_hexagram.setdefault(line['hexagram_id'], []).append(line)

    @staticmethod
    def _hexagram_ref(hexagram: Dict[str, Any]) -> Dict[str, Any]:
        return {
            'id': hexagram['id'],
            'king_wen': hexagram['king_wen'],
            'name': hexagram.get('full_name') or hexagram['name'],
            'binary': hexagram['binary'],
        }

    @staticmethod
    def _trigram_ref(trigram: Dict[str, Any]) -> Dict[str, Any]:
        return {
            'key': trigram['key'],
            'name': trigram['name'],
            'binary': trigram['binary'],
            'element': trigram['element'],
        }

    @staticmethod
    def _transform_binary(binary: str, operation: str) -> str:
        if operation == 'cuo':
            return ''.join('0' if bit == '1' else '1' for bit in binary)
        if operation == 'zong':
            return binary[::-1]
        if operation == 'hu':
            return binary[1] + binary[2] + binary[3] + binary[2] + binary[3] + binary[4]
        if operation == 'jiao':
            return binary[3:6] + binary[0:3]
        raise ValueError(f'unknown transformation: {operation}')

    def build(self, input_text: str) -> Dict[str, Any]:
        if not isinstance(input_text, str) or not input_text:
            raise ValueError('input 必须是非空字符串')
        encoded = self.encoder.encode(input_text)
        binary = encoded['binary']
        hexagram = self.hex_by_binary[binary]
        lower = self.trigram_by_key[hexagram['lower']]
        upper = self.trigram_by_key[hexagram['upper']]
        lines = self.lines_by_hexagram[hexagram['id']]
        relatives = dict(Counter(line['six_relative'] for line in lines))
        elements = dict(Counter(line['branch_element'] for line in lines))
        transformations = {
            operation: self._hexagram_ref(self.hex_by_binary[self._transform_binary(binary, operation)])
            for operation in ('cuo', 'zong', 'hu', 'jiao')
        }
        operations = []
        tag_to_op = getattr(self.encoder, 'tag_to_op', {})
        for tag in encoded.get('tags', []):
            operation = tag_to_op.get(tag, str(tag).upper())
            if operation not in operations:
                operations.append(operation)
        source_ids = list(dict.fromkeys(
            hexagram.get('source_ids', []) + lower.get('source_ids', []) + upper.get('source_ids', [])
        ))

        context = {
            'schema': HEX_CONTEXT_SCHEMA,
            'deterministic': True,
            'input': {
                'sha256': hashlib.sha256(input_text.encode('utf-8')).hexdigest(),
                'bytes': len(input_text.encode('utf-8')),
            },
            'encoding': {
                'algorithm': 'djb2-u32-mod64',
                'hash': _djb2_u32(input_text),
                'index': encoded['index'],
                'binary': binary,
                'convention': self.manifest['binary_convention'],
            },
            'hexagram': {
                'id': hexagram['id'],
                'king_wen': hexagram['king_wen'],
                'name': hexagram['name'],
                'full_name': hexagram['full_name'],
                'glyph': hexagram['glyph'],
                'binary': binary,
                'category': encoded.get('category', ''),
                'tags': encoded.get('tags', []),
                'shi_yao': hexagram['shi_yao'],
                'ying_yao': hexagram['ying_yao'],
            },
            'structure': {
                'lower': self._trigram_ref(lower),
                'upper': self._trigram_ref(upper),
                'palace': {
                    'key': hexagram['palace'],
                    'name': self.trigram_by_key[hexagram['palace']]['name'],
                    'element': hexagram['palace_element'],
                    'generation': hexagram['palace_generation'],
                    'shi': hexagram['shi_yao'],
                    'ying': hexagram['ying_yao'],
                },
                'line_stats': {
                    'total': len(lines),
                    'relatives': relatives,
                    'elements': elements,
                },
                'transformations': transformations,
            },
            'semantics': {
                'engineering_tags': encoded.get('tags', []),
                'operations': operations,
                'note': '确定性输入指纹与结构计算，不构成用户意图、语义结论或预测。',
            },
            'sources': {
                'knowledge_version': self.manifest['version'],
                'source_ids': source_ids,
            },
            'features': {
                'index_embedding_64d': _index_embedding(encoded['index']),
            },
        }
        fingerprint = {
            'schema': context['schema'],
            'input_sha256': context['input']['sha256'],
            'algorithm': context['encoding']['algorithm'],
            'hash': context['encoding']['hash'],
            'index': context['encoding']['index'],
            'binary': context['encoding']['binary'],
            'hexagram_id': context['hexagram']['id'],
            'knowledge_version': context['sources']['knowledge_version'],
            'transformations': {
                key: value['binary'] for key, value in transformations.items()
            },
        }
        canonical = json.dumps(
            fingerprint,
            ensure_ascii=False,
            sort_keys=True,
            separators=(',', ':'),
        )
        context['context_sha256'] = hashlib.sha256(canonical.encode('utf-8')).hexdigest()
        return context


def build_hex_context(input_text: str, builder: Optional[HexContextBuilder] = None) -> Dict[str, Any]:
    return (builder or HexContextBuilder()).build(input_text)


def format_hex_context(context: Dict[str, Any]) -> str:
    payload = json.dumps(context, ensure_ascii=False, indent=2)
    return f'[HexContext]\n以下内容为确定性编码与结构计算，仅作为可核对上下文，不是预测或权威语义结论。\n{payload}\n[/HexContext]'
