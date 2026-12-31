"""Retrieval: chunk indexing, BM25 ordering, incremental rebuild, AST symbols."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from oli_brain.retrieval import CodeIndex, find_symbol, symbols_in_file


class CodeIndexTest(unittest.TestCase):
    def setUp(self) -> None:
        self._tempdir = tempfile.TemporaryDirectory()
        self.root = Path(self._tempdir.name)
        (self.root / "src").mkdir()
        (self.root / "src" / "sidebar.ts").write_text(
            "export function sidebarLink() {\n"
            '  return "/settings/agents";\n'
            "}\n",
            encoding="utf-8",
        )
        (self.root / "src" / "theme.ts").write_text(
            "export const themeTokens = ['surface', 'border'];\n",
            encoding="utf-8",
        )
        (self.root / "node_modules").mkdir()
        (self.root / "node_modules" / "ignored.ts").write_text(
            "sidebarLink sidebarLink\n", encoding="utf-8"
        )

    def tearDown(self) -> None:
        self._tempdir.cleanup()

    def test_build_indexes_sources_and_skips_ignored_directories(self) -> None:
        with CodeIndex(self.root / ".oli" / "index.sqlite") as index:
            stats = index.build(self.root)

            self.assertEqual(stats["indexed"], 2)
            hits = index.search("sidebarLink")
            self.assertEqual([hit.path for hit in hits], ["src/sidebar.ts"])

    def test_search_reports_the_line_span_and_a_preview(self) -> None:
        with CodeIndex(self.root / ".oli" / "index.sqlite") as index:
            index.build(self.root)
            hit = index.search("settings agents")[0]

            self.assertEqual(hit.path, "src/sidebar.ts")
            self.assertEqual(hit.start_line, 1)
            self.assertIn("settings/agents", hit.preview)
            self.assertGreater(hit.score, 0)

    def test_second_build_skips_unchanged_files_and_picks_up_edits(self) -> None:
        with CodeIndex(self.root / ".oli" / "index.sqlite") as index:
            index.build(self.root)
            again = index.build(self.root)
            self.assertEqual(again["indexed"], 0)
            self.assertEqual(again["skipped"], 2)

            target = self.root / "src" / "theme.ts"
            target.write_text(
                "export const themeTokens = ['surface', 'border', 'phosphor'];\n",
                encoding="utf-8",
            )
            third = index.build(self.root)

            self.assertEqual(third["indexed"], 1)
            self.assertEqual(
                [hit.path for hit in index.search("phosphor")], ["src/theme.ts"]
            )

    def test_search_with_no_usable_terms_returns_nothing(self) -> None:
        with CodeIndex(self.root / ".oli" / "index.sqlite") as index:
            index.build(self.root)

            self.assertEqual(index.search("   "), [])


class SymbolTest(unittest.TestCase):
    def test_python_symbols_come_from_the_ast(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            module = root / "brain.py"
            module.write_text(
                "class Planner:\n"
                "    def build(self, intent):\n"
                "        return intent\n",
                encoding="utf-8",
            )

            symbols = symbols_in_file(module, root)

            self.assertEqual(
                [(symbol.name, symbol.kind) for symbol in symbols],
                [("Planner", "class"), ("build", "function")],
            )
            self.assertEqual(symbols[1].signature, "def build(self, intent)")

    def test_other_languages_fall_back_to_a_signature_scan(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            module = root / "sidebar.tsx"
            module.write_text(
                "export function OliRail() {\n  return null;\n}\n",
                encoding="utf-8",
            )

            symbols = symbols_in_file(module, root)

            self.assertEqual([symbol.name for symbol in symbols], ["OliRail"])

    def test_find_symbol_locates_the_declaration(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "a.py").write_text("def target():\n    pass\n", encoding="utf-8")

            matches = find_symbol("target", root)

            self.assertEqual(matches[0].path, "a.py")
            self.assertEqual(matches[0].line, 1)


if __name__ == "__main__":
    unittest.main()
