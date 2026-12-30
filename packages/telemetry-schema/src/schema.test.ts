import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  DORITERM_PRODUCT,
  DORITERM_SCHEMA_VERSION,
  DORITERM_SURFACES,
  DORITERM_TRAFFIC_CLASSES,
  TELEMETRY_SCHEMA,
  validateEvent,
  validateResource,
} from "./index.ts";

function compareCodePoints(left: string, right: string): number {
  const a = Array.from(left);
  const b = Array.from(right);
  for (let index = 0; index < Math.min(a.length, b.length); index++) {
    const delta = (a[index]?.codePointAt(0) ?? 0) - (b[index]?.codePointAt(0) ?? 0);
    if (delta !== 0) return delta;
  }
  return a.length - b.length;
}

/** Canonical JSON matching omo-telemetry's schema-registry (code-point sorted keys, no whitespace). */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .toSorted(([left], [right]) => compareCodePoints(left, right));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** SHA-256 hex digest of the canonical artifact body excluding the `sha256` field itself. */
async function artifactSha256(artifact: object): Promise<string> {
  const body = Object.fromEntries(Object.entries(artifact).filter(([k]) => k !== "sha256"));
  const bytes = new TextEncoder().encode(canonicalJson(body));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

const VALID_RESOURCE = {
  "service.name": "doriterm",
  "service.version": "0.1.38",
  "service.instance.id": "a".repeat(32),
  "omo.install.hash": "b".repeat(64),
  "omo.schema.version": 1,
  "omo.surface": "desktop",
  "omo.ci": false,
  "os.type": "darwin",
  "os.version": "15.4.1",
  "host.arch": "arm64",
  "telemetry.sdk.name": "opentelemetry",
  "telemetry.sdk.language": "nodejs",
  "telemetry.sdk.version": "2.0.0",
} as const;

const VALID_UID = "11111111-2222-4333-8444-555555555555";

describe("closed telemetry schema artifact", () => {
  test("artifact metadata, canonical sha256, and closed structure are intact", async () => {
    expect(DORITERM_PRODUCT).toBe("doriterm");
    expect(DORITERM_SCHEMA_VERSION).toBe(4);
    expect(TELEMETRY_SCHEMA.artifact_format).toBe(1);
    expect(TELEMETRY_SCHEMA.product).toBe("doriterm");
    expect(TELEMETRY_SCHEMA.schema_version).toBe(4);
    expect(TELEMETRY_SCHEMA.identity).toBe("install");
    expect(TELEMETRY_SCHEMA.relay).toBe(true);
    expect(TELEMETRY_SCHEMA.scope.name).toEqual(["doriterm"]);
    expect(TELEMETRY_SCHEMA.sha256).toBe(await artifactSha256(TELEMETRY_SCHEMA));
  });

  test("resource and every event declare ci, surface, and traffic separation fields", () => {
    expect(TELEMETRY_SCHEMA.resource["omo.ci"]?.required).toBe(true);
    expect(TELEMETRY_SCHEMA.resource["omo.surface"]?.required).toBe(true);
    expect(TELEMETRY_SCHEMA.resource["omo.surface"]?.values).toEqual([...DORITERM_SURFACES]);
    for (const spec of Object.values(TELEMETRY_SCHEMA.events)) {
      expect(spec["log.record.uid"]?.required).toBe(true);
      expect(spec["omo.traffic"]?.required).toBe(true);
      expect(spec["omo.traffic"]?.values).toEqual([...DORITERM_TRAFFIC_CLASSES]);
      expect(spec["omo.traffic"]?.posthog_name).toBe("traffic");
    }
  });

  test("no attribute anywhere is an unbounded free-text string or forbidden PII/content key", () => {
    const bannedTokens = ["email", "ip", "hostname", "host_name", "distinct_id"];
    const bannedSuffixes = ["reason", "stack", "message", "path", "text", "prompt", "stack_trace", "stacktrace"];
    const maps = [TELEMETRY_SCHEMA.resource, ...Object.values(TELEMETRY_SCHEMA.events)];
    for (const map of maps) {
      for (const [key, spec] of Object.entries(map)) {
        const parts = key.toLowerCase().split(/[._-]+/);
        for (const token of bannedTokens) expect(parts).not.toContain(token);
        const last = parts.at(-1) ?? "";
        for (const suffix of bannedSuffixes) expect(last).not.toBe(suffix);
        if (spec.type === "string") {
          const hasValues = Array.isArray(spec.values) && spec.values.length > 0;
          const hasPattern = typeof spec.pattern === "string" && spec.pattern.length > 0;
          expect(hasValues !== hasPattern).toBe(true);
        }
        if (spec.type === "number") {
          expect(typeof spec.min).toBe("number");
          expect(typeof spec.max).toBe("number");
          expect((spec.min ?? 1) <= (spec.max ?? 0)).toBe(true);
        }
      }
    }
  });

  test("resource validation accepts valid desktop/web/mobile/host resources and rejects invalid ones", () => {
    for (const surface of DORITERM_SURFACES) {
      expect(validateResource({ ...VALID_RESOURCE, "omo.surface": surface })).toEqual({ ok: true });
    }
    expect(validateResource({ ...VALID_RESOURCE, "omo.surface": "cli" }).ok).toBe(false);
    expect(validateResource({ ...VALID_RESOURCE, "omo.install.hash": "not-hex" }).ok).toBe(false);
    expect(validateResource({ ...VALID_RESOURCE, "os.type": "ios", "telemetry.sdk.language": "webjs" })).toEqual({
      ok: true,
    });
    expect(validateResource({ ...VALID_RESOURCE, "host.name": "my-laptop.local" }).ok).toBe(false);
  });

  test("event validation accepts valid closed events and rejects free strings, PII, and out-of-range numbers", () => {
    expect(
      validateEvent("omo.doriterm_pairing_attempted", {
        "log.record.uid": VALID_UID,
        "omo.traffic": "product",
        "omo.pairing_method": "qr",
        "omo.outcome": "success",
        "omo.error_code": "none",
        "omo.duration_ms": 1420,
      }),
    ).toEqual({ ok: true });

    // Free-text / terminal output / PII injection attempts must fail closed.
    expect(
      validateEvent("omo.doriterm_pairing_attempted", {
        "log.record.uid": VALID_UID,
        "omo.traffic": "product",
        "omo.pairing_method": "qr",
        "omo.outcome": "user@example.com failed in /Users/alice",
        "omo.error_code": "none",
      }).ok,
    ).toBe(false);

    // Out-of-range duration must fail.
    expect(
      validateEvent("omo.doriterm_pairing_attempted", {
        "log.record.uid": VALID_UID,
        "omo.traffic": "product",
        "omo.pairing_method": "qr",
        "omo.outcome": "timeout",
        "omo.error_code": "timeout",
        "omo.duration_ms": 9_999_999,
      }).ok,
    ).toBe(false);

    // Unknown property (e.g. terminal output) must fail.
    expect(
      validateEvent("omo.doriterm_app_started", {
        "log.record.uid": VALID_UID,
        "omo.traffic": "product",
        "omo.launch_kind": "cold",
        "omo.channel": "stable",
        "omo.terminal_output": "secret token",
      }).ok,
    ).toBe(false);

    // Unknown event name must fail.
    expect(
      validateEvent("omo.relay_daily_counts", {
        "log.record.uid": VALID_UID,
        "omo.traffic": "product",
      }).ok,
    ).toBe(false);
  });
});

describe("relay daily HLL vs client OTLP non-duplication invariants", () => {
  test("client events and install_hash identity are strictly disjoint from relay_daily_counts", () => {
    // The relay's one event, relay_daily_counts, and the fixed distinct_id it is sent under.
    for (const wireName of Object.keys(TELEMETRY_SCHEMA.events)) {
      expect(wireName).toStartWith("omo.doriterm_");
    }
    const hashPattern = TELEMETRY_SCHEMA.resource["omo.install.hash"]?.pattern;
    expect(hashPattern).toBeDefined();
    expect("doriterm-relay").not.toMatch(new RegExp(hashPattern ?? "", "u"));
  });

  test("deduplication documentation exists and names both surfaces explicitly", () => {
    const doc = readFileSync(new URL("../../../docs/telemetry-deduplication.md", import.meta.url), "utf8");
    expect(doc).toContain("relay_daily_counts");
    expect(doc).toContain("doriterm-relay");
    expect(doc).toContain("omo.doriterm_");
    expect(doc).toContain("traffic");
  });
});
