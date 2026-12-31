/**
 * What the setup form derives from what the user typed: a draft name, the
 * starter `main.py` body, the tarball's display name, and the event test
 * payload the automation is dispatched with.
 */

import { DEFAULT_EVENT_KEY } from "./automation-schedule";

export const DEFAULT_EVENT_SOURCE = "github";
export const MAIN_PY_FILENAME = "main.py";

export function titleCase(value: string): string {
  return value
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 4)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(" ");
}

export function deriveName(prompt: string): string {
  const withoutLead = prompt
    .replace(/^create\s+(an?\s+)?automation\s+(that|to)?\s*/i, "")
    .replace(/[.!?].*$/, "")
    .trim();
  const name = titleCase(withoutLead || prompt);
  return name || "New Automation";
}

export function buildStarterPython(prompt: string): string {
  return `import json\nimport os\nimport urllib.request\n\n\ndef fire_callback(status="COMPLETED", error=None):\n    url = os.environ.get("AUTOMATION_CALLBACK_URL", "")\n    if not url:\n        return\n    body = {"status": status, "run_id": os.environ.get("AUTOMATION_RUN_ID", "")}\n    if error:\n        body["error"] = error\n    request = urllib.request.Request(\n        url,\n        data=json.dumps(body).encode(),\n        headers={\n            "Content-Type": "application/json",\n            "Authorization": f"Bearer {os.environ.get('AUTOMATION_CALLBACK_API_KEY', '')}",\n        },\n    )\n    urllib.request.urlopen(request, timeout=10)\n\n\ndef main():\n    prompt = ${JSON.stringify(prompt)}\n    print(f"Automation prompt: {prompt}")\n\n\nif __name__ == "__main__":\n    try:\n        main()\n        fire_callback("COMPLETED")\n    except Exception as exc:\n        fire_callback("FAILED", str(exc))\n        raise\n`;
}

export function existingTarballDisplayName(path: string): string {
  const trimmed = path.trim();
  if (!trimmed) return "";
  const name = trimmed.split("/").filter(Boolean).pop() ?? trimmed;
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

export function buildDefaultEventTestPayload(
  eventSource: string = DEFAULT_EVENT_SOURCE,
  eventKey: string = DEFAULT_EVENT_KEY,
): string {
  return `${JSON.stringify(
    {
      source: eventSource || DEFAULT_EVENT_SOURCE,
      event: eventKey || DEFAULT_EVENT_KEY,
      action: "test",
    },
    null,
    2,
  )}\n`;
}

export function parseEventTestPayload(
  value: string,
): Record<string, unknown> | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}
