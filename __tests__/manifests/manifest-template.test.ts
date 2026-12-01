import { describe, expect, it } from "vitest";
import { getByPath } from "#/manifests/manifest-template";

describe("getByPath", () => {
  it("reads a nested own property", () => {
    expect(getByPath({ form: { repo: "owner/name" } }, "form.repo")).toBe(
      "owner/name",
    );
  });

  it("refuses prototype-pollution path segments", () => {
    const source = { form: { name: "visible" } };

    expect(getByPath(source, "form.__proto__.polluted")).toBeUndefined();
    expect(getByPath(source, "__proto__")).toBeUndefined();
    expect(getByPath(source, "constructor.prototype")).toBeUndefined();
    expect(getByPath(source, "form.hasOwnProperty")).toBeUndefined();
  });
});
