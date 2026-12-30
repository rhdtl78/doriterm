import schemaJson from "../telemetry-schema.json" with { type: "json" };

export type AttributeType = "boolean" | "number" | "string";

export interface AttributeSpec {
  readonly type: AttributeType;
  readonly required: boolean;
  readonly values?: readonly string[];
  readonly pattern?: string;
  readonly integer?: boolean;
  readonly min?: number;
  readonly max?: number;
  readonly posthog_name?: string;
}

export type AttributeMap = Readonly<Record<string, AttributeSpec>>;

export interface ValueTableRow {
  readonly id: string;
  readonly wire: string;
}

export interface ValueTable {
  readonly source?: string;
  readonly source_key?: string;
  readonly note?: string;
  readonly rows: readonly ValueTableRow[];
}

export interface TelemetrySchemaArtifact {
  readonly artifact_format: 1;
  readonly product: "doriterm";
  readonly schema_version: number;
  readonly proto_tag: string;
  readonly identity: "install";
  readonly relay: boolean;
  readonly semconv_map_sha256: string;
  readonly resource: AttributeMap;
  readonly scope: {
    readonly name: readonly string[];
    readonly version: string;
  };
  readonly events: Readonly<Record<string, AttributeMap>>;
  readonly spans: Readonly<Record<string, AttributeMap>>;
  readonly values: Readonly<Record<string, ValueTable>>;
  readonly sha256: string;
}

export const TELEMETRY_SCHEMA: TelemetrySchemaArtifact = schemaJson as TelemetrySchemaArtifact;

export const DORITERM_PRODUCT = TELEMETRY_SCHEMA.product;
export const DORITERM_SCHEMA_VERSION = TELEMETRY_SCHEMA.schema_version;

export const DORITERM_SURFACES = ["desktop", "web", "mobile", "host"] as const;
export type DoritermSurface = (typeof DORITERM_SURFACES)[number];

export const DORITERM_TRAFFIC_CLASSES = ["product", "internal", "test"] as const;
export type DoritermTrafficClass = (typeof DORITERM_TRAFFIC_CLASSES)[number];

export type ValidationResult = { readonly ok: true } | { readonly ok: false; readonly errors: readonly string[] };

function validateAttributeMap(
  owner: string,
  allowlist: AttributeMap,
  attributes: Readonly<Record<string, unknown>>,
): ValidationResult {
  const errors: string[] = [];
  for (const [key, spec] of Object.entries(allowlist)) {
    if (spec.required && attributes[key] === undefined) {
      errors.push(`${owner}: missing required attribute ${key}`);
    }
  }
  for (const [key, value] of Object.entries(attributes)) {
    if (value === undefined) continue;
    const spec = allowlist[key];
    if (spec === undefined) {
      errors.push(`${owner}: unknown attribute ${key}`);
      continue;
    }
    if (spec.type === "boolean") {
      if (typeof value !== "boolean") errors.push(`${owner}.${key}: expected boolean`);
      continue;
    }
    if (spec.type === "number") {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        errors.push(`${owner}.${key}: expected finite number`);
        continue;
      }
      if (spec.integer === true && !Number.isInteger(value)) {
        errors.push(`${owner}.${key}: expected integer`);
      }
      if (spec.min !== undefined && value < spec.min) {
        errors.push(`${owner}.${key}: below min ${spec.min}`);
      }
      if (spec.max !== undefined && value > spec.max) {
        errors.push(`${owner}.${key}: above max ${spec.max}`);
      }
      continue;
    }
    if (typeof value !== "string") {
      errors.push(`${owner}.${key}: expected string`);
      continue;
    }
    if (spec.values !== undefined) {
      if (!spec.values.includes(value)) {
        errors.push(`${owner}.${key}: value outside closed enum`);
      }
    } else if (spec.pattern !== undefined) {
      if (!new RegExp(spec.pattern, "u").test(value)) {
        errors.push(`${owner}.${key}: value fails pattern`);
      }
    } else {
      errors.push(`${owner}.${key}: unclosed string spec`);
    }
  }
  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}

export function validateResource(attributes: Readonly<Record<string, unknown>>): ValidationResult {
  return validateAttributeMap("resource", TELEMETRY_SCHEMA.resource, attributes);
}

export function validateEvent(eventName: string, attributes: Readonly<Record<string, unknown>>): ValidationResult {
  const allowlist = TELEMETRY_SCHEMA.events[eventName];
  if (allowlist === undefined) {
    return { ok: false, errors: [`unknown event ${eventName}`] };
  }
  return validateAttributeMap(eventName, allowlist, attributes);
}
