"""Entry point: `python -m oli_brain --stdio` or `--socket <path>`.

`oli-core` spawns this process and supervises it. Running it by hand with
`--stdio` is the fastest way to see the raw JSON-RPC traffic.
"""

from __future__ import annotations

import argparse
import socket
import sys
from pathlib import Path

from .rpc import SocketChannel, stdio_channel
from .server import BrainConfig, build_server, workspace_from_env


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="oli_brain")
    parser.add_argument("--stdio", action="store_true", help="serve over stdin/stdout")
    parser.add_argument("--socket", help="connect to a Unix domain socket")
    parser.add_argument("--workspace", default=None, help="repository to index")
    parser.add_argument(
        "--database", default=None, help="SQLite index path (default: <workspace>/.oli)"
    )
    parser.add_argument("--skills", default="", help="comma separated skill ids")
    args = parser.parse_args(argv)

    workspace = workspace_from_env(Path(args.workspace) if args.workspace else None)
    config = BrainConfig(
        workspace=workspace,
        database=Path(args.database) if args.database else None,
        skills=[skill for skill in args.skills.split(",") if skill],
    )

    if args.socket:
        sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        sock.connect(args.socket)
        channel = SocketChannel(sock)
    elif args.stdio:
        channel = stdio_channel()
    else:
        parser.error("choose --stdio or --socket")
        return 2

    server, _brain = build_server(channel, config)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        return 0
    return 0


if __name__ == "__main__":
    sys.exit(main())
