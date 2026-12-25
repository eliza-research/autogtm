export type JsonObject = Record<string, unknown>;

export function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseJsonObject(raw: string | null | undefined): JsonObject {
  if (!raw) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return isJsonObject(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function parseJsonArray<T>(raw: string | null | undefined, guard: (item: unknown) => item is T): T[] {
  if (!raw) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter(guard);
  } catch {
    return [];
  }
}

export function parseStringArray(raw: string | null | undefined): string[] {
  return parseJsonArray(raw, (item): item is string => typeof item === "string");
}

export function readString(obj: JsonObject, key: string): string | undefined {
  const val = obj[key];
  return typeof val === "string" ? val : undefined;
}

export function readNonEmptyString(obj: JsonObject, key: string): string | undefined {
  const val = obj[key];
  return typeof val === "string" && val.trim().length > 0 ? val.trim() : undefined;
}

export function readNumber(obj: JsonObject, key: string): number | undefined {
  const val = obj[key];
  return typeof val === "number" && Number.isFinite(val) ? val : undefined;
}

export function readBoolean(obj: JsonObject, key: string): boolean | undefined {
  const val = obj[key];
  return typeof val === "boolean" ? val : undefined;
}

export function readStringArray(obj: JsonObject, key: string): string[] {
  const val = obj[key];
  if (!Array.isArray(val)) {
    return [];
  }
  return val.filter((item): item is string => typeof item === "string");
}

export function readObject(obj: JsonObject, key: string): JsonObject {
  const val = obj[key];
  return isJsonObject(val) ? val : {};
}

export function slugify(input: string): string {
  const cleaned = input
    .toLowerCase()
    .trim()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-+|-+$/g, "");
  return cleaned.length > 0 ? cleaned : "workspace";
}

export function normalizeDomain(raw: string | null | undefined): string | null {
  if (!raw) {
    return null;
  }
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) {
    return null;
  }
  const withoutScheme = trimmed.replace(/^https?:\/\//, "").replace(/^www\./, "");
  const host = withoutScheme.split(/[/?#]/)[0] ?? "";
  return host.length > 0 ? host : null;
}
