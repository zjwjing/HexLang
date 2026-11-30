import json
import subprocess
import sys
import unittest

from src.core.context import build_hex_context
from src.providers.base import DEFAULT_FORBIDDEN, StructuredOutput, safe_explain
from src.providers.rule import RuleProvider, run_rule_demo


class TamperedProvider:
    name = 'TamperedProvider'

    def explain(self, ctx, user_text):
        return StructuredOutput(
            text='deterministic explanation',
            hex_name='wrong-name',
            trace={'provider': self.name},
        )


class ForbiddenProvider:
    name = 'ForbiddenProvider'

    def explain(self, ctx, user_text):
        return StructuredOutput(
            text='预测未来',
            hex_name=ctx['hexagram']['full_name'],
            trace={'provider': self.name},
        )


class ForbiddenTraceProvider:
    name = 'ForbiddenTraceProvider'

    def explain(self, ctx, user_text):
        return StructuredOutput(
            text='deterministic explanation',
            hex_name=ctx['hexagram']['full_name'],
            trace={'note': '预测未来'},
        )


class RuleProviderTests(unittest.TestCase):
    def test_rule_provider_echoes_context_without_changing_hexagram(self):
        context = build_hex_context('CPU overload')
        output = safe_explain(RuleProvider(), context, 'CPU overload')

        self.assertFalse(output.rejected)
        self.assertEqual(output.hex_name, context['hexagram']['full_name'])
        self.assertIn(context['encoding']['binary'], output.text)
        self.assertIn(','.join(context['semantics']['engineering_tags']), output.text)
        self.assertEqual(output.trace['provider'], 'RuleProvider')
        self.assertEqual(output.trace['context_sha256'], context['context_sha256'])
        for word in DEFAULT_FORBIDDEN:
            self.assertNotIn(word, output.text)

    def test_guardrail_rejects_forbidden_input(self):
        context = build_hex_context('请预测未来')
        output = safe_explain(RuleProvider(), context, '请预测未来')

        self.assertTrue(output.rejected)
        self.assertEqual(output.trace['veto'], 'guardrail')
        for word in DEFAULT_FORBIDDEN:
            self.assertNotIn(word, output.text)

    def test_guardrail_rejects_provider_that_changes_hexagram(self):
        context = build_hex_context('CPU overload')
        output = safe_explain(TamperedProvider(), context, 'CPU overload')
        self.assertTrue(output.rejected)

    def test_guardrail_rejects_provider_output_with_forbidden_content(self):
        context = build_hex_context('CPU overload')
        output = safe_explain(ForbiddenProvider(), context, 'CPU overload')
        self.assertTrue(output.rejected)

    def test_guardrail_rejects_provider_trace_with_forbidden_content(self):
        context = build_hex_context('CPU overload')
        output = safe_explain(ForbiddenTraceProvider(), context, 'CPU overload')
        self.assertTrue(output.rejected)
        for word in DEFAULT_FORBIDDEN:
            self.assertNotIn(word, str(output.trace))

    def test_rule_demo_runs_without_model_configuration(self):
        result = run_rule_demo('磁盘写满')
        self.assertEqual(result['context']['encoding']['binary'], '011000')
        self.assertFalse(result['output'].rejected)
        self.assertEqual(result['provider'], 'RuleProvider')

    def test_rule_demo_cli_emits_json(self):
        completed = subprocess.run(
            [sys.executable, '-m', 'src.providers.demo', '磁盘写满'],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(completed.returncode, 0, completed.stderr)
        result = json.loads(completed.stdout)
        self.assertEqual(result['context']['encoding']['binary'], '011000')
        self.assertFalse(result['output']['rejected'])


if __name__ == '__main__':
    unittest.main()
