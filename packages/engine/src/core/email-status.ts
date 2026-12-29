// spec/engine/index.md, "Story: Run free-first enrichment within budget"
import { readNonEmptyString, readObject, readStringArray } from "./json.ts";
import type { JsonObject } from "./json.ts";

export type EmailFields = { email: string | null; inferred_email: string | null; email_status: string | null };

export const NO_SOURCE = "unknown";
export const NAME_THE_SOURCE =
  "Save it with gtm_crm contact.upsert and email_status published (it stands on a public page or in a mail from them) or vendor_verified (a provider checked it)";
const ADDRESS_HOLDS: readonly string[] = ["find_email", "verify_email"];
const EMAIL_ONLY_HOLDS: readonly string[] = [...ADDRESS_HOLDS, "validate_catch_all"];

export function isVerifiedEmail(emailStatus: string | undefined): boolean {
  return emailStatus === "published" || emailStatus === "vendor_verified";
}

export function isSameAddress(one: string | undefined, other: string | undefined): boolean {
  return one?.toLowerCase() === other?.toLowerCase();
}

export function placeEmail(earlier: JsonObject, given: { email?: string | undefined; status?: string | undefined }): EmailFields {
  const main = readNonEmptyString(earlier, "email");
  const guess = readNonEmptyString(earlier, "inferred_email");
  const address = given.email ?? main ?? guess;
  if (!address) return { email: null, inferred_email: null, email_status: null };
  const knownStatus = readNonEmptyString(earlier, "email_status");
  const isKnown = isSameAddress(address, main ?? guess);
  const status = given.status ?? (isKnown ? knownStatus : NO_SOURCE);
  if (status && isVerifiedEmail(status)) return { email: address, inferred_email: isSameAddress(address, guess) ? null : (guess ?? null), email_status: status };
  if (main && !isKnown) return { email: main, inferred_email: address, email_status: knownStatus ?? null };
  if (main && !status) return { email: main, inferred_email: guess ?? null, email_status: null };
  return { email: null, inferred_email: address, email_status: status ?? NO_SOURCE };
}

export function readHomouEmail(contact: JsonObject, known: JsonObject = {}): EmailFields & { holds: string[] } {
  const custom = readObject(contact, "custom");
  const holds = readStringArray(custom, "gtm_holds");
  const main = readNonEmptyString(contact, "email");
  const guess = readNonEmptyString(custom, "gtm_inferred_email");
  const saved = readNonEmptyString(custom, "gtm_email_status");
  const status = isVerifiedEmail(saved) ? undefined : saved;
  if (main && saved && !status) return { email: main, inferred_email: isSameAddress(main, guess) ? null : (guess ?? null), email_status: saved, holds };
  const isAboutMain = Object.keys(known).length === 0 || ["email", "inferred_email"].some((field) => isSameAddress(readNonEmptyString(known, field), main));
  const isTyped = main && !isSameAddress(main, guess) && (!status || guess !== undefined || !isAboutMain);
  if (isTyped) return { email: main, inferred_email: guess ?? null, email_status: null, holds };
  const address = main ?? guess;
  return { email: null, inferred_email: address ?? null, email_status: address ? (status ?? NO_SOURCE) : null, holds };
}

export function isGuessedEmail(contact: JsonObject, address: string): boolean {
  const status = readNonEmptyString(contact, "email_status");
  const isMain = isSameAddress(readNonEmptyString(contact, "email"), address);
  return isMain ? status !== undefined && !isVerifiedEmail(status) : isSameAddress(readNonEmptyString(contact, "inferred_email"), address);
}

export function openHolds(earlier: JsonObject, now: EmailFields): string[] | undefined {
  if (!("holds" in earlier)) return undefined;
  const isNew = now.email !== null && !isSameAddress(readNonEmptyString(earlier, "email"), now.email);
  const isNewlyVerified = isVerifiedEmail(now.email_status ?? undefined) && !isVerifiedEmail(readNonEmptyString(earlier, "email_status"));
  return readStringArray(earlier, "holds").filter((hold) => !(ADDRESS_HOLDS.includes(hold) && (isNew || isNewlyVerified)));
}

function listHolds(known: JsonObject, inHomou: readonly string[]): string[] {
  return [...new Set([...readStringArray(known, "holds"), ...inHomou])];
}

export function holdsAgainstCard(known: JsonObject, inHomou: readonly string[] = []): string[] {
  return listHolds(known, inHomou).filter((hold) => !EMAIL_ONLY_HOLDS.includes(hold));
}

export function holdsAgainstEmail(known: JsonObject, inHomou: readonly string[] = []): string[] {
  const holds = listHolds(known, inHomou);
  const isTypedInHomou = !readNonEmptyString(known, "email");
  return isTypedInHomou ? holds.filter((hold) => !ADDRESS_HOLDS.includes(hold)) : holds;
}
