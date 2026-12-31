import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WsClient from "ws";
import OliScreen from "#/routes/oli";
import {
  OLI_ENDPOINT_STORAGE_KEY,
  OLI_MODE_STORAGE_KEY,
} from "#/constants/oli-local";
import { renderWithProviders } from "test-utils";

const BINARY = join(process.cwd(), "oli", "target", "debug", "oli");
const AVAILABLE = existsSync(BINARY);

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

async function waitForPort(port: number, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const open = await new Promise<boolean>((resolve) => {
      const socket = createServer();
      socket.on("error", () => resolve(true));
      socket.listen(port, "127.0.0.1", () => socket.close(() => resolve(false)));
    });
    if (open) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`oli bridge never listened on ${port}`);
}

/**
 * The page against the real engine: `oli --serve-ws` runs as a child process,
 * the browser-side transport opens a real WebSocket to it, and the transcript
 * must show the phase and trace frames the Rust core emitted.
 */
describe.skipIf(!AVAILABLE)("Oli page over the live oli-core bridge", () => {
  let bridge: ChildProcess | undefined;
  let workspace = "";

  beforeAll(async () => {
    // jsdom's bundled WebSocket cannot deliver frames from a real server in
    // this Node version, so the transport talks through `ws` instead.
    Object.defineProperty(globalThis, "WebSocket", {
      value: WsClient,
      writable: true,
      configurable: true,
    });
    workspace = mkdtempSync(join(tmpdir(), "oli-live-"));
    mkdirSync(join(workspace, "src", "components"), { recursive: true });
    writeFileSync(
      join(workspace, "src", "components", "sidebar-rail-body.tsx"),
      "export const SidebarRailBody = () => null;\n",
    );
    writeFileSync(join(workspace, "README.md"), "# live bridge fixture\n");

    const port = await freePort();
    bridge = spawn(
      BINARY,
      ["--serve-ws", `127.0.0.1:${port}`, "--workspace", workspace],
      { stdio: "ignore" },
    );
    await waitForPort(port);

    window.localStorage.setItem(OLI_MODE_STORAGE_KEY, "local");
    window.localStorage.setItem(
      OLI_ENDPOINT_STORAGE_KEY,
      `ws://127.0.0.1:${port}`,
    );
  }, 30_000);

  afterAll(() => {
    bridge?.kill("SIGTERM");
    window.localStorage.clear();
  });

  it("renders the phases and tool traces the core streams", async () => {
    // Arrange
    const user = userEvent.setup();
    renderWithProviders(<OliScreen />, { navigation: { currentPath: "/oli" } });
    const input = screen.getByRole("textbox");

    // Act
    await user.type(input, "where is the sidebar{Enter}");

    // Assert: the real engine answers, and its trace frames reach the DOM.
    await waitFor(
      () => {
        expect(screen.getByTestId("oli-assistant-message")).toBeInTheDocument();
      },
      { timeout: 60_000 },
    );
    const transcript = screen.getByTestId("oli-transcript").textContent ?? "";
    // eslint-disable-next-line no-console
    console.log("LIVE TRANSCRIPT:", transcript.replace(/\s+/g, " ").slice(0, 700));
    expect(transcript).toMatch(/search_text|find_files/);
    expect(transcript).toMatch(/sidebar-rail-body/);
    expect(screen.getByTestId("oli-status-strip")).toHaveAttribute(
      "data-phase",
      "idle",
    );
  }, 90_000);
});
