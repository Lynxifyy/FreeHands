"""Intent classification: slash commands, rules, and the trained model tier."""

from __future__ import annotations

import unittest

from oli_brain.intents import Intent, IntentClassifier


class IntentClassifierTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.classifier = IntentClassifier()

    def test_slash_command_wins_over_everything(self) -> None:
        result = self.classifier.classify("/diff")

        self.assertEqual(result.intent, Intent.GIT_DIFF)
        self.assertEqual(result.tier, "slash")
        self.assertEqual(result.confidence, 1.0)

    def test_rule_tier_handles_unambiguous_phrasing(self) -> None:
        cases = {
            "where is the oli route registered": Intent.SEARCH_CODE,
            "commit these changes": Intent.GIT_COMMIT,
            "run the test suite": Intent.RUN_TESTS,
            "stop": Intent.CANCEL,
        }

        for text, expected in cases.items():
            with self.subTest(text=text):
                result = self.classifier.classify(text)
                self.assertEqual(result.intent, expected)
                self.assertEqual(result.tier, "rule")

    def test_diff_wins_over_commit_for_past_tense_phrasing(self) -> None:
        result = self.classifier.classify("what changed since the last commit")

        self.assertEqual(result.intent, Intent.GIT_DIFF)

    def test_model_tier_answers_phrasing_the_rules_do_not_cover(self) -> None:
        result = self.classifier.classify("make the conversation boxes have outlines")

        self.assertEqual(result.tier, "model")
        self.assertGreater(result.confidence, 0.0)
        self.assertLessEqual(len(result.candidates), 3)
        self.assertIn(result.intent, {Intent.PATCH_EDIT, Intent.EXPLAIN_SYMBOL})

    def test_empty_input_is_unknown_rather_than_a_guess(self) -> None:
        self.assertEqual(self.classifier.classify("   ").intent, Intent.UNKNOWN)


if __name__ == "__main__":
    unittest.main()
