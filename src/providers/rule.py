from typing import Any, Dict

from src.core.context import build_hex_context
from src.providers.base import StructuredOutput, safe_explain


class RuleProvider:
    name = 'RuleProvider'

    def explain(self, context: Dict[str, Any], user_text: str) -> StructuredOutput:
        hexagram = context['hexagram']
        tags = ','.join(context['semantics']['engineering_tags'])
        return StructuredOutput(
            text=(
                f"{hexagram['full_name']}（{hexagram['binary']}）；"
                f"确定性指纹：{context['context_sha256']}；工程标签：{tags}。"
            ),
            hex_name=hexagram['full_name'],
            trace={},
        )


def run_rule_demo(user_text: str):
    context = build_hex_context(user_text)
    provider = RuleProvider()
    output = safe_explain(provider, context, user_text)
    return {
        'provider': provider.name,
        'context': context,
        'output': output,
    }
