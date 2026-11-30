from dataclasses import dataclass, field, replace
from typing import Any, Dict, Protocol, runtime_checkable


DEFAULT_FORBIDDEN = ("预测", "运势", "吉凶", "风水", "算命")


@dataclass(frozen=True)
class StructuredOutput:
    text: str
    hex_name: str
    trace: Dict[str, Any] = field(default_factory=dict)
    rejected: bool = False


@runtime_checkable
class Provider(Protocol):
    name: str

    def explain(self, context: Dict[str, Any], user_text: str) -> StructuredOutput:
        ...


def _rejection(context, provider, reason):
    return StructuredOutput(
        text='该请求或输出未通过 Hex64 工程解释护栏校验。',
        hex_name=context['hexagram']['full_name'],
        rejected=True,
        trace={
            'provider': provider.name,
            'context_sha256': context['context_sha256'],
            'veto': 'guardrail',
            'reason': reason,
        },
    )


def safe_explain(provider: Provider, context: Dict[str, Any], user_text: str) -> StructuredOutput:
    if any(word in user_text for word in DEFAULT_FORBIDDEN):
        return _rejection(context, provider, 'forbidden-input')

    result = provider.explain(context, user_text)
    if not isinstance(result, StructuredOutput):
        return _rejection(context, provider, 'invalid-output')
    if any(word in result.text or word in str(result.trace) for word in DEFAULT_FORBIDDEN):
        return _rejection(context, provider, 'forbidden-output')
    if result.hex_name != context['hexagram']['full_name']:
        return _rejection(context, provider, 'hexagram-mismatch')

    trace = dict(result.trace)
    trace.update({
        'provider': provider.name,
        'context_sha256': context['context_sha256'],
    })
    return replace(result, trace=trace)
