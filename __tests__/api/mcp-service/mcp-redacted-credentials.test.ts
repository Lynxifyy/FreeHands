import { describe, expect, it, vi } from "vitest";

import SettingsService from "#/api/settings-service/settings-service.api";
import { substituteRedactedMcpCredentials } from "#/api/mcp-service/mcp-redacted-credentials";
import type { MCPServerConfig } from "#/types/mcp-server";
import { REDACTED_MCP_SECRET_VALUE } from "#/utils/mcp-config";

vi.mock("#/api/settings-service/settings-service.api", () => ({
  default: { fetchSettingsFromApi: vi.fn() },
}));

describe("substituteRedactedMcpCredentials", () => {
  it("matches stored headers case-insensitively", async () => {
    // Arrange
    vi.mocked(SettingsService.fetchSettingsFromApi).mockResolvedValue({
      agent_settings: {
        mcp_config: {
          docs: { headers: { authorization: "Bearer stored-token" } },
        },
      },
      conversation_settings: {},
      llm_api_key_is_set: false,
    });
    const server = {
      id: "docs",
      name: "docs",
      type: "sse",
      url: "https://example.com/sse",
      headers: { Authorization: REDACTED_MCP_SECRET_VALUE },
    } satisfies MCPServerConfig;

    // Act
    const resolved = await substituteRedactedMcpCredentials(server);

    // Assert
    expect(resolved.headers).toEqual({ Authorization: "Bearer stored-token" });
  });
});
