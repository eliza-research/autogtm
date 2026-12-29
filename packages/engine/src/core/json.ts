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

function parseJsonArray(raw: string): unknown[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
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
  const parsed = typeof val === "string" && /^-?\d+(?:\.\d+)?$/.test(val.trim()) ? Number(val) : val;
  return typeof parsed === "number" && Number.isFinite(parsed) ? parsed : undefined;
}

export function readBoolean(obj: JsonObject, key: string): boolean | undefined {
  const val = obj[key];
  if (val === "true") return true;
  if (val === "false") return false;
  return typeof val === "boolean" ? val : undefined;
}

export function readArray(obj: JsonObject, key: string): unknown[] {
  const val = obj[key];
  return typeof val === "string" ? parseJsonArray(val) : Array.isArray(val) ? val : [];
}

const YEAR_2001 = 978_307_200_000;

export function whyUnreadable(obj: JsonObject, key: string): string | undefined {
  const value = obj[key];
  if (value === undefined || value === null || value === "") return undefined;
  const number = readNumber(obj, key);
  if (number === undefined) return `${key} must be a number, not ${JSON.stringify(value)}. A time is in milliseconds since 1970`;
  const isInSeconds = /_(?:at|for)$/.test(key) && number > 0 && number < YEAR_2001;
  return isInSeconds ? `${key} ${number} lies before 2001. A time is in milliseconds since 1970, not in seconds` : undefined;
}

export function readStringArray(obj: JsonObject, key: string): string[] {
  return readArray(obj, key).filter((item): item is string => typeof item === "string");
}

export function readObject(obj: JsonObject, key: string): JsonObject {
  const val = obj[key];
  if (typeof val === "string") return parseJsonObject(val);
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
