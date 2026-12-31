"""JSON-RPC 2.0 over newline-delimited JSON.

One message per line, UTF-8, max 4 MiB per line. The same framing is used over
the Unix domain socket, over stdio, and over the WebSocket bridge the web UI
talks to, so a frame the CLI renders is byte-identical to one the browser gets.
"""

from __future__ import annotations

import json
import socket
import sys
import threading
from dataclasses import dataclass
from typing import Any, Callable, IO

MAX_LINE_BYTES = 4 * 1024 * 1024

PARSE_ERROR = -32700
INVALID_REQUEST = -32600
METHOD_NOT_FOUND = -32601
INVALID_PARAMS = -32602
INTERNAL_ERROR = -32603


class RpcError(Exception):
    def __init__(self, code: int, message: str, data: Any = None) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.data = data


def encode_message(message: dict) -> bytes:
    payload = json.dumps(message, ensure_ascii=False, separators=(",", ":")).encode(
        "utf-8"
    )
    if len(payload) > MAX_LINE_BYTES:
        raise RpcError(INTERNAL_ERROR, "frame exceeds 4 MiB")
    return payload + b"\n"


def decode_line(line: bytes) -> dict:
    if len(line) > MAX_LINE_BYTES:
        raise RpcError(INVALID_REQUEST, "frame exceeds 4 MiB")
    try:
        message = json.loads(line.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise RpcError(PARSE_ERROR, f"invalid JSON: {error}") from error
    if not isinstance(message, dict):
        raise RpcError(INVALID_REQUEST, "frame must be a JSON object")
    return message


class Channel:
    """Line-oriented, thread-safe writer plus a blocking reader."""

    def __init__(self, reader: IO[bytes], writer: IO[bytes]) -> None:
        self._reader = reader
        self._writer = writer
        self._write_lock = threading.Lock()
        # Set by the server so notifications that arrive while a tool request is
        # in flight are delivered instead of dropped.
        self.on_notification: Callable[[dict], None] | None = None

    def send(self, message: dict) -> None:
        with self._write_lock:
            self._writer.write(encode_message(message))
            self._writer.flush()

    def read(self) -> dict | None:
        line = self._reader.readline()
        if not line:
            return None
        return decode_line(line)

    def notify(self, method: str, params: dict) -> None:
        self.send({"jsonrpc": "2.0", "method": method, "params": params})

    def respond(self, request_id: Any, result: Any) -> None:
        self.send({"jsonrpc": "2.0", "id": request_id, "result": result})

    def respond_error(self, request_id: Any, code: int, message: str) -> None:
        self.send(
            {"jsonrpc": "2.0", "id": request_id, "error": {"code": code, "message": message}}
        )

    def request(self, method: str, params: dict, request_id: int) -> dict:
        """Send a request and wait for the matching response.

        Tool calls are synchronous by design: the brain cannot proceed without
        the observation, and a single in-flight call keeps the transcript order
        readable.
        """
        self.send(
            {"jsonrpc": "2.0", "id": request_id, "method": method, "params": params}
        )
        while True:
            message = self.read()
            if message is None:
                raise RpcError(INTERNAL_ERROR, "peer closed the channel")
            if message.get("id") == request_id and (
                "result" in message or "error" in message
            ):
                if "error" in message:
                    error = message["error"]
                    raise RpcError(
                        int(error.get("code", INTERNAL_ERROR)),
                        str(error.get("message", "tool failed")),
                    )
                return message.get("result", {})
            self._deliver(message)

    def _deliver(self, message: dict) -> None:
        if self.on_notification is not None:
            self.on_notification(message)


@dataclass
class ToolResult:
    ok: bool
    output: str
    duration_ms: int = 0
    error: str | None = None


class SocketChannel(Channel):
    """Channel over a connected socket (Unix domain socket or a TCP pair)."""

    def __init__(self, sock: socket.socket) -> None:
        self._socket = sock
        self._buffer = b""
        self._write_lock = threading.Lock()
        self.on_notification: Callable[[dict], None] | None = None

    def send(self, message: dict) -> None:
        with self._write_lock:
            self._socket.sendall(encode_message(message))

    def read(self) -> dict | None:
        while b"\n" not in self._buffer:
            chunk = self._socket.recv(65536)
            if not chunk:
                return None
            self._buffer += chunk
        line, self._buffer = self._buffer.split(b"\n", 1)
        return decode_line(line)

    def _deliver(self, message: dict) -> None:
        if self.on_notification is not None:
            self.on_notification(message)

    def close(self) -> None:
        try:
            self._socket.close()
        except OSError:
            pass


def stdio_channel() -> Channel:
    return Channel(sys.stdin.buffer, sys.stdout.buffer)


Handler = Callable[[dict], Any]


class RpcServer:
    """Dispatches requests to handlers until the peer closes the channel."""

    def __init__(self, channel: Channel) -> None:
        self.channel = channel
        self.handlers: dict[str, Handler] = {}
        self.on_notification: Callable[[dict], None] | None = None

    def register(self, method: str, handler: Handler) -> None:
        self.handlers[method] = handler

    def serve_forever(self) -> None:
        while True:
            message = self.channel.read()
            if message is None:
                return
            self.handle(message)

    def handle(self, message: dict) -> None:
        if "id" not in message:
            if self.on_notification is not None:
                self.on_notification(message)
            return
        request_id = message["id"]
        method = message.get("method")
        if not isinstance(method, str):
            self.channel.respond_error(request_id, INVALID_REQUEST, "missing method")
            return
        handler = self.handlers.get(method)
        if handler is None:
            self.channel.respond_error(
                request_id, METHOD_NOT_FOUND, f"unknown method {method}"
            )
            return
        try:
            result = handler(message.get("params") or {})
        except RpcError as error:
            self.channel.respond_error(request_id, error.code, error.message)
        except Exception as error:  # noqa: BLE001 - reported to the peer, not swallowed
            self.channel.respond_error(
                request_id, INTERNAL_ERROR, f"{type(error).__name__}: {error}"
            )
        else:
            self.channel.respond(request_id, result)
