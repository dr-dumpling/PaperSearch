"""stdio_server: the part of MCP's stdio protocol PaperSearch uses, over real pipes in a child process."""
from __future__ import annotations

import json
import os
import subprocess
import sys
import textwrap
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

SERVER = textwrap.dedent(r'''
    import asyncio, os, sys, threading, time
    from typing import Any, Literal
    from paper_search_school.entrypoints.stdio_server import Context, StdioServer

    app = StdioServer(name="test-server", instructions="be careful", version="9.9")
    started = threading.Event()

    @app.tool()
    def echo(text: str, times: int = 1, mode: Literal["plain", "loud"] = "plain", tags: list[dict] | None = None,
             extra: dict[str, Any] | None = None, maybe: str | None = None) -> str:
        """Echo the text.

        A second paragraph."""
        print("stray output that must not reach the protocol")
        os.system("echo child process output")
        return (text.upper() if mode == "loud" else text) * times

    @app.tool(name="slow_named")
    async def _slow(seconds: float = 0.5, ctx: Context = None) -> str:
        for step in range(1, 4):
            await ctx.report_progress(progress=step, message=f"stage:{step}")
            await asyncio.sleep(seconds / 3)
        return "slow done"

    @app.tool()
    def blocking(seconds: float) -> str:
        started.set()
        time.sleep(seconds)
        return "blocking done"

    @app.tool()
    def fails() -> str:
        raise RuntimeError("it broke")

    @app.tool()
    def answer_dict() -> str:
        return '{"ok": "中文"}'

    try:
        app.run()
    finally:
        sys.stderr.write("server stopped\n")
''')


class Peer:
    """The server in a child process, spoken to line by line."""

    def __init__(self) -> None:
        env = {**os.environ, "PYTHONPATH": str(ROOT), "PYTHONIOENCODING": "utf-8"}
        self.proc = subprocess.Popen([sys.executable, "-c", SERVER], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                     stderr=subprocess.PIPE, env=env)
        self.pending: list[dict] = []

    def send(self, message: dict) -> None:
        self.proc.stdin.write((json.dumps(message, ensure_ascii=False) + "\n").encode("utf-8"))
        self.proc.stdin.flush()

    def request(self, request_id, method: str, params: dict | None = None) -> None:
        self.send({"jsonrpc": "2.0", "id": request_id, "method": method, "params": params or {}})

    def read(self) -> dict:
        line = self.proc.stdout.readline()
        if not line:
            raise AssertionError("the server closed its output: " + self.proc.stderr.read().decode()[-2000:])
        return json.loads(line)  # every line must be a whole message

    def answer(self, request_id) -> tuple[dict, list[dict]]:
        """The response to ``request_id`` and the notifications before it."""
        notes = []
        for message in list(self.pending):
            if message.get("id") == request_id:
                self.pending.remove(message)
                return message, notes
        while True:
            message = self.read()
            if "id" not in message:
                notes.append(message)
            elif message["id"] == request_id:
                return message, notes
            else:
                self.pending.append(message)

    def initialize(self) -> dict:
        self.request(1, "initialize", {"protocolVersion": "2025-06-18", "capabilities": {},
                                       "clientInfo": {"name": "test", "version": "0"}})
        answer, _ = self.answer(1)
        self.send({"jsonrpc": "2.0", "method": "notifications/initialized"})
        return answer

    def close(self) -> tuple[int, str]:
        self.proc.stdin.close()
        code = self.proc.wait(timeout=20)
        rest = self.proc.stdout.read()
        stderr = self.proc.stderr.read().decode("utf-8", "replace")
        self.proc.stdout.close()
        self.proc.stderr.close()
        return code, rest.decode("utf-8", "replace") + "\n" + stderr


class StdioServerTests(unittest.TestCase):
    def setUp(self) -> None:
        self.peer = Peer()

    def tearDown(self) -> None:
        if self.peer.proc.poll() is None:
            self.peer.proc.kill()
            self.peer.proc.wait()
        for stream in (self.peer.proc.stdin, self.peer.proc.stdout, self.peer.proc.stderr):
            if stream and not stream.closed:
                stream.close()

    def test_initialize_names_the_server_and_its_instructions(self):
        result = self.peer.initialize()["result"]
        self.assertEqual(result["serverInfo"], {"name": "test-server", "version": "9.9"})
        self.assertEqual(result["protocolVersion"], "2025-06-18")
        self.assertEqual(result["instructions"], "be careful")
        self.assertIn("tools", result["capabilities"])

    def test_an_unknown_protocol_version_gets_the_default(self):
        self.peer.request(1, "initialize", {"protocolVersion": "1999-01-01", "capabilities": {}})
        self.assertEqual(self.peer.answer(1)[0]["result"]["protocolVersion"], "2025-06-18")

    def test_tools_list_gives_the_schemas_the_mcp_package_gave(self):
        self.peer.initialize()
        self.peer.request(2, "tools/list")
        tools = {tool["name"]: tool for tool in self.peer.answer(2)[0]["result"]["tools"]}
        self.assertEqual(set(tools), {"echo", "slow_named", "blocking", "fails", "answer_dict"})
        echo = tools["echo"]
        self.assertEqual(echo["description"], "Echo the text.\n\nA second paragraph.")
        schema = echo["inputSchema"]
        self.assertEqual(schema["required"], ["text"])
        self.assertEqual(schema["title"], "echoArguments")
        self.assertEqual(schema["properties"]["text"], {"type": "string", "title": "Text"})
        self.assertEqual(schema["properties"]["times"], {"type": "integer", "title": "Times", "default": 1})
        self.assertEqual(schema["properties"]["mode"],
                         {"enum": ["plain", "loud"], "type": "string", "title": "Mode", "default": "plain"})
        self.assertEqual(schema["properties"]["tags"],
                         {"anyOf": [{"items": {"additionalProperties": True, "type": "object"}, "type": "array"},
                                    {"type": "null"}], "title": "Tags", "default": None})
        self.assertEqual(schema["properties"]["extra"]["anyOf"][0], {"additionalProperties": True, "type": "object"})
        self.assertNotIn("ctx", tools["slow_named"]["inputSchema"]["properties"])
        self.assertNotIn("required", tools["slow_named"]["inputSchema"])
        self.assertEqual(echo["outputSchema"]["properties"], {"result": {"title": "Result", "type": "string"}})

    def test_a_call_answers_text_and_structured_content_and_stray_output_goes_to_stderr(self):
        self.peer.initialize()
        self.peer.request(3, "tools/call", {"name": "echo", "arguments": {"text": "ab", "times": 2, "mode": "loud",
                                                                          "unknown_extra": 1}})
        result = self.peer.answer(3)[0]["result"]
        self.assertEqual(result, {"content": [{"type": "text", "text": "ABAB"}],
                                  "structuredContent": {"result": "ABAB"}, "isError": False})
        code, rest = self.peer.close()
        self.assertEqual(code, 0)
        self.assertIn("stray output that must not reach the protocol", rest)
        self.assertIn("child process output", rest)

    def test_unicode_goes_through_as_utf8(self):
        self.peer.initialize()
        self.peer.request(4, "tools/call", {"name": "echo", "arguments": {"text": "知网 é"}})
        self.assertEqual(self.peer.answer(4)[0]["result"]["content"][0]["text"], "知网 é")
        self.peer.request(5, "tools/call", {"name": "answer_dict", "arguments": {}})
        self.assertEqual(json.loads(self.peer.answer(5)[0]["result"]["content"][0]["text"]), {"ok": "中文"})

    def test_arguments_are_checked_against_the_signature(self):
        self.peer.initialize()
        cases = {
            6: {"times": 2},  # text missing
            7: {"text": "a", "times": "abc"},
            8: {"text": "a", "mode": "quiet"},
            9: {"text": "a", "tags": [1]},
            10: {"text": 5},
        }
        for request_id, arguments in cases.items():
            self.peer.request(request_id, "tools/call", {"name": "echo", "arguments": arguments})
            result = self.peer.answer(request_id)[0]["result"]
            self.assertTrue(result["isError"], arguments)
            self.assertTrue(result["content"][0]["text"].startswith("Error executing tool echo: "))
        # The lax forms the mcp package took: a whole number as a numeral or a float.
        self.peer.request(11, "tools/call", {"name": "echo", "arguments": {"text": "a", "times": "3"}})
        self.assertEqual(self.peer.answer(11)[0]["result"]["content"][0]["text"], "aaa")
        self.peer.request(12, "tools/call", {"name": "echo", "arguments": {"text": "a", "times": 2.0, "maybe": None}})
        self.assertEqual(self.peer.answer(12)[0]["result"]["content"][0]["text"], "aa")

    def test_an_unknown_tool_and_a_failing_tool_are_errors_in_the_result(self):
        self.peer.initialize()
        self.peer.request(13, "tools/call", {"name": "nope", "arguments": {}})
        self.assertEqual(self.peer.answer(13)[0]["result"],
                         {"content": [{"type": "text", "text": "Unknown tool: nope"}], "isError": True})
        self.peer.request(14, "tools/call", {"name": "fails", "arguments": {}})
        result = self.peer.answer(14)[0]["result"]
        self.assertTrue(result["isError"])
        self.assertEqual(result["content"][0]["text"], "Error executing tool fails: it broke")

    def test_progress_comes_with_the_callers_token_before_the_answer(self):
        self.peer.initialize()
        self.peer.request(15, "tools/call", {"name": "slow_named", "arguments": {"seconds": 0.3},
                                             "_meta": {"progressToken": "tok-15"}})
        answer, notes = self.peer.answer(15)
        self.assertEqual(answer["result"]["content"][0]["text"], "slow done")
        progress = [note["params"] for note in notes if note["method"] == "notifications/progress"]
        self.assertEqual([item["progress"] for item in progress], [1, 2, 3])
        self.assertTrue(all(item["progressToken"] == "tok-15" for item in progress))
        self.assertEqual(progress[0]["message"], "stage:1")

    def test_no_progress_without_a_token(self):
        self.peer.initialize()
        self.peer.request(16, "tools/call", {"name": "slow_named", "arguments": {"seconds": 0.1}})
        answer, notes = self.peer.answer(16)
        self.assertEqual(answer["result"]["content"][0]["text"], "slow done")
        self.assertEqual(notes, [])

    def test_calls_run_at_once_and_a_cancelled_one_is_never_answered(self):
        self.peer.initialize()
        self.peer.request(17, "tools/call", {"name": "blocking", "arguments": {"seconds": 1.5}})
        self.peer.request(18, "tools/call", {"name": "slow_named", "arguments": {"seconds": 3},
                                             "_meta": {"progressToken": 18}})
        time.sleep(0.3)
        self.peer.send({"jsonrpc": "2.0", "method": "notifications/cancelled", "params": {"requestId": 18,
                                                                                           "reason": "test"}})
        started = time.monotonic()
        self.peer.request(19, "ping")
        self.assertEqual(self.peer.answer(19)[0]["result"], {})
        self.assertLess(time.monotonic() - started, 1.0, "ping waited for the blocking call")
        answer, _ = self.peer.answer(17)
        self.assertEqual(answer["result"]["content"][0]["text"], "blocking done")
        self.peer.request(20, "ping")
        self.peer.answer(20)
        self.assertFalse(any(message.get("id") == 18 for message in self.peer.pending))

    def test_a_bad_line_and_an_unknown_method_get_errors_and_the_server_goes_on(self):
        self.peer.initialize()
        self.peer.proc.stdin.write(b"not json\n")
        self.peer.proc.stdin.flush()
        self.assertEqual(self.peer.read()["error"]["code"], -32700)
        self.peer.request(21, "no/such/method")
        self.assertEqual(self.peer.answer(21)[0]["error"]["code"], -32601)
        self.peer.request(22, "tools/list")
        self.assertIn("tools", self.peer.answer(22)[0]["result"])

    def test_end_of_input_ends_the_server_while_a_call_is_running(self):
        self.peer.initialize()
        self.peer.request(23, "tools/call", {"name": "slow_named", "arguments": {"seconds": 30}})
        time.sleep(0.2)
        started = time.monotonic()
        code, rest = self.peer.close()
        self.assertEqual(code, 0)
        self.assertLess(time.monotonic() - started, 10)
        self.assertIn("server stopped", rest)


class SchemaTests(unittest.TestCase):
    def test_the_backends_own_tools_keep_their_contract(self):
        from paper_search_school.entrypoints.server import tool_server

        tools = {tool.name: tool for tool in tool_server.tools.values()}
        download = tools["school_download"].input_schema
        self.assertEqual(download["required"], ["identifier"])
        self.assertEqual(download["properties"]["strategy"],
                         {"anyOf": [{"enum": ["legal_only", "institutional_only"], "type": "string"}, {"type": "null"}],
                          "default": None, "title": "Strategy"})
        self.assertEqual(download["properties"]["user_wait"]["anyOf"][0], {"const": "short", "type": "string"})
        self.assertNotIn("ctx", download["properties"])
        self.assertEqual(tools["school_close_window"].input_schema["required"], ["window"])


if __name__ == "__main__":
    unittest.main()
