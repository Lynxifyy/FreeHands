"""End-to-end: the brain service over a real socket pair, driven by a stand-in
for `oli-core` that answers `tool.invoke` the way the Rust permission gate does.

Nothing in the brain is mocked here — the pipeline, FSM, index and templates all
run; only the peer on the other end of the socket is a test double, because that
is a process boundary.
"""

from __future__ import annotations

import socket
import tempfile
import threading
import unittest
from pathlib import Path

from oli_brain.rpc import SocketChannel
from oli_brain.server import BrainConfig, build_server

TOOL_RESULTS = {
    "search_text": "src/sidebar.tsx:231: sidebar-oli-link",
    "find_files": "src/sidebar.tsx",
    "read_file": 'export function Sidebar() {\n  return "/oli";\n}',
    "git_status": "## main\n M src/sidebar.tsx",
    "git_diff": "--- a/src/sidebar.tsx\n+++ b/src/sidebar.tsx\n-a\n+b",
    "run_tests": "test result: ok. 42 passed; 0 failed",
    "git_commit": "[main abc1234] fix sidebar",
    "ast_inspect": "def sidebar()",
    "patch_file": '{"patch_id": "p1", "path": "src/sidebar.tsx", '
    '"diff": "--- a\\n+++ b\\n-a\\n+b", "added": 1, "removed": 1}',
}


class StandInCore:
    """Plays the Rust side: executes tools, records every frame it saw."""

    def __init__(self, channel: SocketChannel) -> None:
        self.channel = channel
        self.frames: list[dict] = []

    def call(self, method: str, params: dict, request_id: int = 1) -> dict:
        self.channel.send(
            {"jsonrpc": "2.0", "id": request_id, "method": method, "params": params}
        )
        while True:
            message = self.channel.read()
            if message is None:
                raise AssertionError("brain closed the channel")
            self.frames.append(message)
            if message.get("method") == "tool.invoke" and "id" in message:
                tool = message["params"]["tool"]
                self.channel.send(
                    {
                        "jsonrpc": "2.0",
                        "id": message["id"],
                        "result": {
                            "ok": tool in TOOL_RESULTS,
                            "output": TOOL_RESULTS.get(tool, ""),
                            "duration_ms": 7,
                            "error": None if tool in TOOL_RESULTS else "denied",
                        },
                    }
                )
                continue
            if message.get("id") == request_id:
                return message

    def notifications(self, method: str | None = None) -> list[dict]:
        return [
            frame
            for frame in self.frames
            if "method" in frame
            and "id" not in frame
            and (method is None or frame["method"] == method)
        ]


class BrainServiceTest(unittest.TestCase):
    def setUp(self) -> None:
        self._tempdir = tempfile.TemporaryDirectory()
        self.root = Path(self._tempdir.name)
        (self.root / "src").mkdir()
        (self.root / "src" / "sidebar.tsx").write_text(
            'export const sidebarOliLink = "/settings/agents";\n', encoding="utf-8"
        )

        brain_socket, core_socket = socket.socketpair()
        self.core_channel = SocketChannel(core_socket)
        self.server, self.brain = build_server(
            SocketChannel(brain_socket),
            BrainConfig(workspace=self.root, skills=["git-helper"]),
        )
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.core = StandInCore(self.core_channel)

    def tearDown(self) -> None:
        self.core_channel.close()
        self.thread.join(timeout=2)
        self.brain.index.close()
        self._tempdir.cleanup()

    def test_search_turn_walks_the_phase_machine_and_emits_traces(self) -> None:
        # Arrange
        self.brain.index.build(self.root)

        # Act
        response = self.core.call(
            "brain.handle_turn", {"text": "where is the sidebar oli link"}
        )

        # Assert: the turn finished and produced a grounded answer.
        self.assertEqual(response["result"]["phase"], "idle")
        self.assertIn("src/sidebar.tsx", response["result"]["message"])

        phases = [frame["params"]["phase"] for frame in self.core.notifications("agent.phase")]
        self.assertEqual(
            phases,
            ["parsing", "planning", "executing", "responding", "idle"],
        )

        traces = self.core.notifications("trace.event")
        self.assertTrue(traces)
        self.assertEqual(traces[0]["params"]["tool"], "search_text")
        self.assertEqual(traces[0]["params"]["status"], "ok")

    def test_patch_request_waits_for_confirmation_before_writing(self) -> None:
        # Act
        response = self.core.call(
            "brain.handle_turn",
            {"text": "replace settings/agents with settings/oli in src/sidebar.tsx"},
        )

        # Assert: the engine parked at the confirmation gate.
        self.assertTrue(response["result"]["awaiting_confirmation"])
        self.assertEqual(response["result"]["phase"], "awaiting_confirmation")
        diffs = self.core.notifications("agent.diff")
        self.assertEqual(len(diffs), 1)
        self.assertEqual(diffs[0]["params"]["patch_id"], "p1")

        # Act: the user approves.
        confirmed = self.core.call("session.confirm", {"patch_id": "p1"}, request_id=2)

        # Assert: only now does an apply run, and the gate is released.
        self.assertTrue(confirmed["result"]["ok"])
        self.assertIsNone(self.brain.dialogue.pending)

    def test_a_vague_edit_asks_for_both_sides_instead_of_a_fake_patch(self) -> None:
        # Act
        response = self.core.call(
            "brain.handle_turn",
            {"text": "fix the sidebar link in src/sidebar.tsx"},
        )

        # Assert: no empty diff is offered for approval.
        self.assertEqual(self.core.notifications("agent.diff"), [])
        self.assertIn("replace", response["result"]["message"])
        self.assertEqual(response["result"]["phase"], "awaiting_confirmation")

    def test_cancel_returns_to_idle(self) -> None:
        self.core.call("brain.handle_turn", {"text": "run the test suite"})

        response = self.core.call("session.cancel", {}, request_id=3)

        self.assertTrue(response["result"]["ok"])
        self.assertEqual(
            self.core.notifications("agent.phase")[-1]["params"]["phase"], "idle"
        )

    def test_skills_list_reports_what_the_core_loaded(self) -> None:
        response = self.core.call("skills.list", {}, request_id=4)

        self.assertEqual(response["result"]["skills"][0]["id"], "git-helper")

    def test_unknown_method_is_reported_not_swallowed(self) -> None:
        response = self.core.call("brain.does_not_exist", {}, request_id=5)

        self.assertIn("error", response)
        self.assertEqual(response["error"]["code"], -32601)

    def test_index_build_reports_counts(self) -> None:
        response = self.core.call("index.build", {}, request_id=6)

        self.assertEqual(response["result"]["indexed"], 1)


if __name__ == "__main__":
    unittest.main()
