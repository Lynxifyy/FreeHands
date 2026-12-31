"""Entity extraction, slot filling, context resolution and the dialogue FSM."""

from __future__ import annotations

import unittest

from oli_brain.intents import Intent
from oli_brain.state import (
    ContextTracker,
    DialogueManager,
    DialogueState,
    Proposal,
    detect_entities,
    fill_slots,
    missing_slots,
)


class EntityExtractionTest(unittest.TestCase):
    def test_reads_paths_spans_symbols_and_quotes(self) -> None:
        entities = detect_entities(
            'fix deriveOliStatus in src/utils/oli-activity.ts:12-30 and rename '
            '"SIDEBAR$OLI"'
        )

        self.assertEqual(entities.paths, ["src/utils/oli-activity.ts"])
        self.assertEqual(entities.symbols, ["deriveOliStatus"])
        self.assertEqual(entities.quoted, ["SIDEBAR$OLI"])
        self.assertEqual(entities.line_ranges[0].start, 12)
        self.assertEqual(entities.line_ranges[0].end, 30)

    def test_bare_filename_is_kept_unless_the_full_path_is_also_given(self) -> None:
        bare = detect_entities("read routes.ts")
        both = detect_entities("read routes.ts and src/routes.ts")

        self.assertEqual(bare.file_refs, ["routes.ts"])
        self.assertEqual(bare.paths, [])
        self.assertEqual(both.paths, ["src/routes.ts"])
        self.assertEqual(both.file_refs, [])


class SlotFillingTest(unittest.TestCase):
    def test_patch_edit_keeps_the_instruction_and_the_path(self) -> None:
        text = "fix the sidebar link in sidebar-rail-body.tsx"
        slots = fill_slots(
            Intent.PATCH_EDIT, text, detect_entities(text), ContextTracker()
        )

        self.assertEqual(slots["path"], "sidebar-rail-body.tsx")
        self.assertEqual(slots["instruction"], text)

    def test_patch_edit_reads_a_literal_find_and_replace_pair(self) -> None:
        text = "replace settings/agents with settings/oli in src/sidebar.tsx"
        slots = fill_slots(
            Intent.PATCH_EDIT, text, detect_entities(text), ContextTracker()
        )

        self.assertEqual(slots["path"], "src/sidebar.tsx")
        self.assertEqual(slots["find"], "settings/agents")
        self.assertEqual(slots["replace"], "settings/oli")
        self.assertEqual(missing_slots(Intent.PATCH_EDIT, slots), ())

    def test_patch_edit_strips_quotes_from_the_pair(self) -> None:
        text = 'replace "SIDEBAR$OLI" with "OLI$SIDEBAR" in src/routes.tsx'
        slots = fill_slots(
            Intent.PATCH_EDIT, text, detect_entities(text), ContextTracker()
        )

        self.assertEqual(slots["find"], "SIDEBAR$OLI")
        self.assertEqual(slots["replace"], "OLI$SIDEBAR")

    def test_search_query_drops_intent_words(self) -> None:
        text = "where is the oli route registered"
        slots = fill_slots(
            Intent.SEARCH_CODE, text, detect_entities(text), ContextTracker()
        )

        self.assertEqual(slots["query"], "oli route registered")

    def test_commit_message_falls_back_when_nothing_is_quoted(self) -> None:
        text = "commit the staged changes"
        slots = fill_slots(
            Intent.GIT_COMMIT, text, detect_entities(text), ContextTracker()
        )

        self.assertTrue(slots["message"])
        self.assertNotIn("commit", slots["message"].lower())

    def test_reports_the_slots_that_are_still_missing(self) -> None:
        text = "fix it"
        slots = fill_slots(
            Intent.PATCH_EDIT, text, detect_entities(text), ContextTracker()
        )

        self.assertIn("path", missing_slots(Intent.PATCH_EDIT, slots))


class ContextTest(unittest.TestCase):
    def test_pronoun_resolves_to_the_last_file(self) -> None:
        context = ContextTracker()
        context.remember(detect_entities("read src/routes.ts"))

        self.assertEqual(context.resolve("now open it")["path"], "src/routes.ts")

    def test_ordinal_picks_from_the_last_search_results(self) -> None:
        context = ContextTracker()
        context.remember(
            detect_entities("find sidebar"), search_results=["a.ts", "b.ts"]
        )

        self.assertEqual(context.resolve("show me the second one")["path"], "b.ts")

    def test_test_command_is_reused_for_rerun_requests(self) -> None:
        context = ContextTracker()
        context.remember(detect_entities("run tests"), test_command="cargo test")

        self.assertEqual(
            context.resolve("run those again")["test_command"], "cargo test"
        )


class DialogueManagerTest(unittest.TestCase):
    def test_accepts_a_pending_patch_on_yes(self) -> None:
        dialogue = DialogueManager()
        dialogue.propose_patch(Proposal(kind="patch", prompt="apply?", patch_id="p1"))

        resolution, proposal = dialogue.resolve_pending("yes")

        self.assertEqual(resolution, "accept")
        self.assertEqual(proposal.patch_id, "p1")
        self.assertEqual(dialogue.state, DialogueState.CHATTING)

    def test_rejects_on_no_and_clears_the_proposal(self) -> None:
        dialogue = DialogueManager()
        dialogue.propose_patch(Proposal(kind="patch", prompt="apply?"))

        resolution, _ = dialogue.resolve_pending("no")

        self.assertEqual(resolution, "reject")
        self.assertIsNone(dialogue.pending)

    def test_numeric_reply_selects_a_clarification_option(self) -> None:
        dialogue = DialogueManager()
        dialogue.ask_slot("which file?", Intent.READ_FILE, {}, ["a.ts", "b.ts"])

        resolution, proposal = dialogue.resolve_pending("2")

        self.assertEqual(resolution, "choose")
        self.assertEqual(proposal.slots["path"], "b.ts")

    def test_unrelated_text_leaves_the_proposal_open(self) -> None:
        dialogue = DialogueManager()
        dialogue.ask_slot("which file?", Intent.READ_FILE, {}, ["a.ts"])

        resolution, proposal = dialogue.resolve_pending("what is a monad")

        self.assertEqual(resolution, "unrelated")
        self.assertIsNotNone(proposal)
        self.assertEqual(dialogue.state, DialogueState.CLARIFYING_SLOT)


if __name__ == "__main__":
    unittest.main()
