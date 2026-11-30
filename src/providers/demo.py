import argparse
import json
from dataclasses import asdict

from src.providers.rule import run_rule_demo


def main():
    parser = argparse.ArgumentParser(description='Hex64 离线规则演示')
    parser.add_argument('text', help='需要确定性编码与工程解释的文本')
    args = parser.parse_args()

    result = run_rule_demo(args.text)
    result['output'] = asdict(result['output'])
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 2 if result['output']['rejected'] else 0


if __name__ == '__main__':
    raise SystemExit(main())
