import { randomBytes } from "node:crypto";

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

let lastTime = 0;
let lastRandom: Uint8Array = new Uint8Array(10);

function encodeTime(now: number): string {
  let remaining = now;
  let out = "";
  for (let i = 0; i < 10; i += 1) {
    out = CROCKFORD[remaining % 32] + out;
    remaining = Math.floor(remaining / 32);
  }
  return out;
}

function encodeRandom(bytes: Uint8Array): string {
  let out = "";
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    buffer = (buffer << 8) | (bytes[i] ?? 0);
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += CROCKFORD[(buffer >>> bits) & 31];
    }
  }
  return out.slice(0, 16);
}

function incrementBytes(bytes: Uint8Array): Uint8Array {
  const next = new Uint8Array(bytes);
  for (let i = next.length - 1; i >= 0; i -= 1) {
    const val = (next[i] ?? 0) + 1;
    if (val <= 255) {
      next[i] = val;
      return next;
    }
    next[i] = 0;
  }
  return next;
}

export function createUlid(nowMs = Date.now()): string {
  if (nowMs > lastTime) {
    lastTime = nowMs;
    lastRandom = new Uint8Array(randomBytes(10));
  } else {
    lastRandom = incrementBytes(lastRandom);
  }
  return `${encodeTime(lastTime)}${encodeRandom(lastRandom)}`;
}

export function isUlid(value: string): boolean {
  return /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(value);
}

export function createHlc(deviceId: string, nowMs = Date.now()): string {
  return `${String(nowMs).padStart(15, "0")}-${createUlid(nowMs).slice(-6)}-${deviceId}`;
}
