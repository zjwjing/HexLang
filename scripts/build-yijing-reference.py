#!/usr/bin/env python3
"""
Build unified YiJing reference library from CC0 structural dataset.
Output: data/yijing_reference.json

All data is structural/symbolic (no divination or prediction), consistent with
HexLang's positioning as a symbol-encoding research project.
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REF = ROOT / 'data' / 'reference'
OUT = ROOT / 'data' / 'yijing_reference.json'

# 八卦属性 — canonical Shuo Gua (说卦传) correspondences, encoded as structural metadata.
# bit order: bottom->top (初爻 first), 1=yang, 0=yin — matches Zenodo convention.
TRIGRAMS = [
    {'key':'qian',  'name':'乾', 'symbol':'☰', 'binary':'111', 'nature':'天', 'element':'金', 'direction':'西北', 'season':'秋冬之交', 'family':'父', 'image':'健', 'yang':3},
    {'key':'dui',   'name':'兑', 'symbol':'☱', 'binary':'110', 'nature':'泽', 'element':'金', 'direction':'西',   'season':'秋',   'family':'少女', 'image':'悦', 'yang':2},
    {'key':'li',    'name':'离', 'symbol':'☲', 'binary':'101', 'nature':'火', 'element':'火', 'direction':'南',   'season':'夏',   'family':'中女', 'image':'丽', 'yang':2},
    {'key':'zhen',  'name':'震', 'symbol':'☳', 'binary':'100', 'nature':'雷', 'element':'木', 'direction':'东',   'season':'春',   'family':'长男', 'image':'动', 'yang':1},
    {'key':'xun',   'name':'巽', 'symbol':'☴', 'binary':'011', 'nature':'风', 'element':'木', 'direction':'东南', 'season':'春夏之交', 'family':'长女', 'image':'入', 'yang':1},
    {'key':'kan',   'name':'坎', 'symbol':'☵', 'binary':'010', 'nature':'水', 'element':'水', 'direction':'北',   'season':'冬',   'family':'中男', 'image':'陷', 'yang':1},
    {'key':'gen',   'name':'艮', 'symbol':'☶', 'binary':'001', 'nature':'山', 'element':'土', 'direction':'东北', 'season':'冬春之交', 'family':'少男', 'image':'止', 'yang':1},
    {'key':'kun',   'name':'坤', 'symbol':'☷', 'binary':'000', 'nature':'地', 'element':'土', 'direction':'西南', 'season':'夏秋之交', 'family':'母', 'image':'顺', 'yang':0},
]

# 先天八卦序（邵雍）— 乾兑离震巽坎艮坤
XIANTIAN = ['qian','dui','li','zhen','xun','kan','gen','kun']

def main():
    hex_data = json.load(open(REF / 'zenodo-hexagrams-cc0.json', encoding='utf-8'))
    line_data = json.load(open(REF / 'zenodo-lines-cc0.json', encoding='utf-8'))

    trigrams = {t['binary']: t for t in TRIGRAMS}
    assert len(trigrams) == 8, 'trigram binary keys must be unique'

    hexagrams = []
    for h in hex_data['hexagrams']:
        b = h['binary']
        entry = {
            'king_wen': h['king_wen'],
            'glyph': h['glyph'],
            'name': h['chinese'],
            'pinyin': h['pinyin'],
            'english': h['english_name'],
            'binary': b,
            'lower': h['lower_trigram'],
            'upper': h['upper_trigram'],
            'lower_element': h['lower_trigram_element'],
            'upper_element': h['upper_trigram_element'],
            'palace': h['palace'],
            'palace_element': h['palace_element'],
            'generation': h['palace_generation'],
            'shi': h['shi_yao'],
            'ying': h['ying_yao'],
        }
        # map palace key -> trigram name for readability
        for t in TRIGRAMS:
            if h['palace'] == t['key']:
                entry['palace_name'] = t['name']
        hexagrams.append(entry)

    lines = []
    for l in line_data['lines']:
        lines.append({
            'king_wen': l['king_wen'],
            'position': l['position'],  # 1=bottom
            'yin_yang': l['yin_yang'],
            'gan_zhi': l['gan_zhi'],
            'branch_element': l['branch_element'],
            'six_relative': l['six_relative'],
            'shi': l['is_shi'],
            'ying': l['is_ying'],
        })

    out = {
        'meta': {
            'name': 'HexLang YiJing Reference Library',
            'version': '1.0.0',
            'generated': '2026-11-28',
            'nature': 'structural symbolic data only — no divination/prediction',
            'binary_convention': 'six bits bottom->top, 1=yang 0=yin',
            'sources': [
                {
                    'id': 'zenodo-23971953',
                    'title': 'I Ching hexagram dataset: 64 hexagrams and 384 lines with najia stems, six relatives and shi/ying positions',
                    'author': 'Chen, Yanfan',
                    'doi': '10.5281/zenodo.23971953',
                    'url': 'https://zenodo.org/records/23971953',
                    'code': 'https://github.com/frankchen-sketch/iching-dataset',
                    'license': 'CC0-1.0 (public domain dedication)',
                    'note': 'Deterministic-engine structural data; used verbatim for 64 hexagrams + 384 lines.',
                },
                {
                    'id': 'hexlang-trigrams',
                    'title': 'Eight trigrams attributes (elements/directions/family/image)',
                    'author': 'HexLang project (derived from Shuo Gua canonical correspondences)',
                    'license': 'MIT',
                    'note': 'Structural metadata; public-domain classical correspondences.',
                },
            ],
            'counts': {
                'trigrams': len(TRIGRAMS),
                'hexagrams': len(hexagrams),
                'lines': len(lines),
            },
        },
        'trigrams': TRIGRAMS,
        'orders': {'xiantian': XIANTIAN},
        'hexagrams': hexagrams,
        'lines': lines,
    }
    with open(OUT, 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False, indent=2)
    print(f'wrote {OUT} ({OUT.stat().st_size} bytes)')
    print(f'  trigrams={len(TRIGRAMS)} hexagrams={len(hexagrams)} lines={len(lines)}')

if __name__ == '__main__':
    main()
