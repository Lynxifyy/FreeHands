import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import OliScreen from "#/routes/oli";
import { OLI_MODE_STORAGE_KEY } from "#/constants/oli-local";
import { renderWithProviders } from "test-utils";

function renderOli() {
  return renderWithProviders(<OliScreen />, {
    navigation: { currentPath: "/oli" },
  });
}

describe("Oli screen", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    window.localStorage.clear();
  });

  it("starts on the scripted engine with an empty transcript", () => {
    renderOli();

    expect(screen.getByTestId("oli-header-robot")).toBeInTheDocument();
    expect(screen.getByTestId("oli-status-strip")).toHaveAttribute(
      "data-phase",
      "idle",
    );
    expect(screen.queryByTestId("oli-transcript")).not.toBeInTheDocument();
    expect(screen.getByRole("textbox")).toBeInTheDocument();
  });

  it("adds the prompt to the transcript when the reader sends it", async () => {
    // Arrange
    const user = userEvent.setup();
    renderOli();
    const input = screen.getByRole("textbox");

    // Act
    await user.type(input, "where is the oli route registered{Enter}");

    // Assert
    expect(screen.getByTestId("oli-user-message")).toHaveTextContent(
      "where is the oli route registered",
    );
  });

  it("completes a slash command from the suggestion list", async () => {
    const user = userEvent.setup();
    renderOli();
    const input = screen.getByRole("textbox");

    await user.type(input, "/st");

    const listbox = await screen.findByRole("listbox");
    expect(listbox).toHaveTextContent("/status");

    fireEvent.click(screen.getByRole("option", { name: /\/status/ }));

    await waitFor(() => {
      expect(input).toHaveValue("/status ");
    });
  });

  it("swaps the terminal for the backend panel when the engine changes", async () => {
    const user = userEvent.setup();
    renderOli();

    await user.click(screen.getByRole("button", { name: "BACKEND" }));

    expect(window.localStorage.getItem(OLI_MODE_STORAGE_KEY)).toBe("backend");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.getByRole("link")).toHaveAttribute(
      "href",
      "/settings/agents",
    );
  });

  it("opens the context drawer with the skills section", async () => {
    const user = userEvent.setup();
    renderOli();

    await user.click(screen.getByRole("button", { name: /context/i }));

    expect(screen.getByTestId("oli-context-drawer")).toBeInTheDocument();
  });
});
