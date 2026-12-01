import hashlib
import json
import math
from collections import Counter
from pathlib import Path
from typing import Any, Dict, Optional

from .encoder import Hex64Encoder


HEX_CONTEXT_SCHEMA = 'hexlang.hex-context/1.0'
DEFAULT_KNOWLEDGE_ROOT = Path(__file__).resolve().parents[2] / 'data' / 'knowledge'


def _load_json(path: Path) -> Dict[str, Any]:
    with path.open('r', encoding='utf-8') as handle:
        return json.load(handle)


CONTEXT_SCHEMA = _load_json(DEFAULT_KNOWLEDGE_ROOT / 'schemas' / 'hex-context.schema.json')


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
            key: value for key, value in context.items()
            if key not in ('features', 'context_sha256')
        }
        canonical = json.dumps(
            fingerprint,
            ensure_ascii=False,
            sort_keys=True,
            separators=(',', ':'),
        )
        context['context_sha256'] = hashlib.sha256(canonical.encode('utf-8')).hexdigest()
        return context


def _resolve_schema_ref(root: Dict[str, Any], ref: str) -> Dict[str, Any]:
    if not ref.startswith('#/'):
        raise ValueError(f'unsupported schema ref: {ref}')
    value: Any = root
    for key in ref[2:].split('/'):
        value = value[key]
    return value


def _validate_against_schema(value: Any, schema: Dict[str, Any], root: Dict[str, Any], path: str, errors: list) -> None:
    if '$ref' in schema:
        _validate_against_schema(value, _resolve_schema_ref(root, schema['$ref']), root, path, errors)
        return
    if 'const' in schema and (type(value) is not type(schema['const']) or value != schema['const']):
        errors.append(f"{path}: expected const {schema['const']!r}")
    expected_type = schema.get('type')
    valid_type = {
        'object': isinstance(value, dict),
        'array': isinstance(value, list),
        'string': isinstance(value, str),
        'boolean': isinstance(value, bool),
        'integer': isinstance(value, int) and not isinstance(value, bool),
        'number': isinstance(value, (int, float)) and not isinstance(value, bool) and (not isinstance(value, float) or math.isfinite(value)),
    }.get(expected_type, True)
    if not valid_type:
        errors.append(f'{path}: expected {expected_type}')
        return
    if isinstance(value, str) and 'pattern' in schema:
        import re
        if re.search(schema['pattern'], value) is None:
            errors.append(f"{path}: does not match {schema['pattern']}")
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        if 'minimum' in schema and value < schema['minimum']:
            errors.append(f'{path}: below minimum')
        if 'maximum' in schema and value > schema['maximum']:
            errors.append(f'{path}: above maximum')
    if isinstance(value, list):
        if 'minItems' in schema and len(value) < schema['minItems']:
            errors.append(f'{path}: too few items')
        if 'maxItems' in schema and len(value) > schema['maxItems']:
            errors.append(f'{path}: too many items')
        if 'items' in schema:
            for index, item in enumerate(value):
                _validate_against_schema(item, schema['items'], root, f'{path}[{index}]', errors)
    if isinstance(value, dict):
        for key in schema.get('required', []):
            if key not in value:
                errors.append(f'{path}: missing {key}')
        for key, item in value.items():
            if key in schema.get('properties', {}):
                _validate_against_schema(item, schema['properties'][key], root, f'{path}.{key}', errors)
            elif schema.get('additionalProperties') is False:
                errors.append(f'{path}: unexpected {key}')


def validate_hex_context(context: Dict[str, Any]) -> list:
    errors: list = []
    _validate_against_schema(context, CONTEXT_SCHEMA, CONTEXT_SCHEMA, '$', errors)
    if errors:
        return errors
    if context['encoding']['hash'] % 64 != context['encoding']['index']:
        errors.append('encoding.index does not match hash')
    if context['hexagram']['binary'] != context['encoding']['binary']:
        errors.append('hexagram.binary does not match encoding.binary')
    fingerprint = {
        key: value for key, value in context.items()
        if key not in ('features', 'context_sha256')
    }
    canonical = json.dumps(fingerprint, ensure_ascii=False, sort_keys=True, separators=(',', ':'))
    digest = hashlib.sha256(canonical.encode('utf-8')).hexdigest()
    if context['context_sha256'] != digest:
        errors.append('context_sha256 mismatch')
    expected_feature = _index_embedding(context['encoding']['index'])
    if any(abs(actual - expected) > 1e-12 for actual, expected in zip(context['features']['index_embedding_64d'], expected_feature)):
        errors.append('features.index_embedding_64d does not match encoding.index')
    return errors


def build_hex_context(input_text: str, builder: Optional[HexContextBuilder] = None) -> Dict[str, Any]:
    return (builder or HexContextBuilder()).build(input_text)


def format_hex_context(context: Dict[str, Any]) -> str:
    payload = json.dumps(context, ensure_ascii=False, indent=2)
    return f'[HexContext]\n以下内容为确定性编码与结构计算，仅作为可核对上下文，不是预测或权威语义结论。\n{payload}\n[/HexContext]'
