import argparse
import hashlib
import json
import re
from collections import Counter, defaultdict
from pathlib import Path


TRACE_RE = re.compile(r'\[Hex64 溯源：([^（(]+)[（(]([01]{6})[）)]')
ANSWER_PREFIX_RE = re.compile(r'^[^\s（(]+[（(][01]{6}[）)]\s*')


def audit_legacy_dataset(path):
    source = Path(path)
    records = 0
    invalid_json_records = 0
    invalid_record_records = 0
    missing_trace_records = 0
    answer_prefix_records = 0
    placeholder_occurrences = 0
    users = set()
    bodies = set()
    labels = Counter()
    body_labels = defaultdict(set)

    with source.open('r', encoding='utf-8') as stream:
        for line in stream:
            if not line.strip():
                continue
            try:
                row = json.loads(line)
            except json.JSONDecodeError:
                invalid_json_records += 1
                continue
            records += 1
            try:
                messages = row['messages']
                user = next(item['content'] for item in messages if item.get('role') == 'user')
                assistant = next(item['content'] for item in messages if item.get('role') == 'assistant')
            except (KeyError, TypeError, StopIteration):
                invalid_record_records += 1
                continue
            if not isinstance(user, str) or not isinstance(assistant, str):
                invalid_record_records += 1
                continue

            users.add(user)
            placeholder_occurrences += user.count('[{hex}]') + assistant.count('[{hex}]')
            if ANSWER_PREFIX_RE.match(user):
                answer_prefix_records += 1
            body = ANSWER_PREFIX_RE.sub('', user)
            bodies.add(body)

            match = TRACE_RE.search(assistant)
            if match is None:
                missing_trace_records += 1
                continue
            label = (match.group(1), match.group(2))
            labels[label] += 1
            body_labels[body].add(label)

    label_counts = [count for _, count in labels.items()]
    status = 'reject' if (
        invalid_json_records
        or invalid_record_records
        or missing_trace_records
        or answer_prefix_records
        or placeholder_occurrences
        or any(len(values) == 64 for values in body_labels.values())
    ) else 'pass'

    return {
        'schema': 'hexlang.legacy-data-audit/1.0',
        'source_path': str(source),
        'source_sha256': hashlib.sha256(source.read_bytes()).hexdigest(),
        'status': status,
        'records': records,
        'invalid_json_records': invalid_json_records,
        'invalid_record_records': invalid_record_records,
        'missing_trace_records': missing_trace_records,
        'unique_user_exact': len(users),
        'unique_body_inputs': len(bodies),
        'unique_labels': len(labels),
        'label_count_min': min(label_counts) if label_counts else 0,
        'label_count_max': max(label_counts) if label_counts else 0,
        'label_distribution': dict(sorted(Counter(name for name, _ in labels.elements()).items())),
        'bodies_with_multiple_labels': sum(len(values) > 1 for values in body_labels.values()),
        'bodies_with_all_64_labels': sum(len(values) == 64 for values in body_labels.values()),
        'max_labels_per_body': max((len(values) for values in body_labels.values()), default=0),
        'answer_prefix_records': answer_prefix_records,
        'placeholder_occurrences': placeholder_occurrences,
    }


def main():
    parser = argparse.ArgumentParser(description='Audit legacy HexLang chat-format training data.')
    parser.add_argument('path', type=Path)
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    report = audit_legacy_dataset(args.path)
    payload = json.dumps(report, ensure_ascii=False, indent=2) + '\n'
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(payload, encoding='utf-8')
    else:
        print(payload, end='')


if __name__ == '__main__':
    main()
