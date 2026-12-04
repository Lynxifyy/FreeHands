import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MonoComponent } from "#/components/features/chat/mono-component";

const getMonoElement = (container: HTMLElement): HTMLElement => {
  const element = container.querySelector("strong");
  if (!(element instanceof HTMLElement)) {
    throw new Error("Expected MonoComponent to render a strong element");
  }
  return element;
};

describe("MonoComponent", () => {
  it("decodes HTML entities as inert monospace text", () => {
    const { container } = render(
      <MonoComponent>
        Run &amp;amp; &#38;#60;script&#38;#62;alert(1)&#38;#60;/script&#38;#62;
      </MonoComponent>,
    );

    const mono = getMonoElement(container);
    expect(mono).toHaveClass("font-mono");
    expect(mono.textContent).toBe("Run & <script>alert(1)</script>");
    expect(container.querySelector("script")).not.toBeInTheDocument();
  });

  it("decodes string entries in mixed children while preserving other nodes", () => {
    const children = ["A&amp;B", " / ", <em key="nested">nested</em>, 7];
    const { container } = render(<MonoComponent>{children}</MonoComponent>);

    const mono = getMonoElement(container);
    expect(mono).toHaveClass("font-mono");
    expect(mono.textContent).toBe("A&B / nested7");
    expect(mono.querySelector("em")).toHaveTextContent("nested");
  });

  it("preserves a non-string child inside the monospace wrapper", () => {
    const { container, getByTestId } = render(
      <MonoComponent>
        <span data-testid="nested-child">unchanged</span>
      </MonoComponent>,
    );

    const mono = getMonoElement(container);
    const child = getByTestId("nested-child");
    expect(mono).toHaveClass("font-mono");
    expect(mono).toContainElement(child);
    expect(child).toHaveTextContent("unchanged");
  });

  it("leaves unknown entities intact", () => {
    const { container } = render(<MonoComponent>{"&bogus;"}</MonoComponent>);

    const mono = getMonoElement(container);
    expect(mono.textContent).toBe("&bogus;");
  });
});
