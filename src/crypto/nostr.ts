/**
 * Pure TypeScript Nostr event hashing & BIP-340 Schnorr signing/verification
 * over secp256k1, using only Node's built-in `node:crypto` and BigInt.
 *
 * Used strictly for NIP-07 login challenge verification and server-side
 * identity binding. Never uses external elliptic-curve dependencies.
 */

import { createHash, randomBytes } from "node:crypto";
import type { NostrEvent } from "../types.ts";

// secp256k1 curve parameters
const P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const GX = 0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n;
const GY = 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n;

type Point = { x: bigint; y: bigint } | null;

function mod(a: bigint, m: bigint): bigint {
  const r = a % m;
  return r >= 0n ? r : r + m;
}

function modPow(base: bigint, exp: bigint, m: bigint): bigint {
  let result = 1n;
  let b = mod(base, m);
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % m;
    b = (b * b) % m;
    e >>= 1n;
  }
  return result;
}

function modInv(a: bigint, m: bigint): bigint {
  if (a === 0n) throw new Error("Division by zero in modular inverse");
  return modPow(a, m - 2n, m);
}

function pointAdd(p1: Point, p2: Point): Point {
  if (p1 === null) return p2;
  if (p2 === null) return p1;
  if (p1.x === p2.x) {
    if (p1.y !== p2.y || p1.y === 0n) return null;
    const slope = mod(3n * p1.x * p1.x * modInv(2n * p1.y, P), P);
    const rx = mod(slope * slope - 2n * p1.x, P);
    const ry = mod(slope * (p1.x - rx) - p1.y, P);
    return { x: rx, y: ry };
  }
  const slope = mod((p2.y - p1.y) * modInv(p2.x - p1.x, P), P);
  const rx = mod(slope * slope - p1.x - p2.x, P);
  const ry = mod(slope * (p1.x - rx) - p1.y, P);
  return { x: rx, y: ry };
}

function pointMul(k: bigint, point: Point): Point {
  let n = mod(k, N);
  let result: Point = null;
  let addend: Point = point;
  while (n > 0n) {
    if (n & 1n) result = pointAdd(result, addend);
    addend = pointAdd(addend, addend);
    n >>= 1n;
  }
  return result;
}

function isEven(n: bigint): boolean {
  return (n & 1n) === 0n;
}

function bytesToBigInt(bytes: Uint8Array): bigint {
  let out = 0n;
  for (const b of bytes) {
    out = (out << 8n) | BigInt(b);
  }
  return out;
}

function bigIntToBytes32(n: bigint): Uint8Array {
  const hex = n.toString(16).padStart(64, "0");
  return Uint8Array.from(Buffer.from(hex, "hex"));
}

function hexToBytes(hex: string): Uint8Array {
  return Uint8Array.from(Buffer.from(hex, "hex"));
}

function bytesToHex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

function liftX(x: bigint): Point {
  if (x >= P) return null;
  const c = mod(x * x * x + 7n, P);
  const y = modPow(c, (P + 1n) / 4n, P);
  if (mod(y * y, P) !== c) return null;
  return { x, y: isEven(y) ? y : P - y };
}

function taggedHash(tag: string, data: Uint8Array): Uint8Array {
  const tagHash = createHash("sha256").update(tag, "utf8").digest();
  return Uint8Array.from(
    createHash("sha256").update(tagHash).update(tagHash).update(data).digest(),
  );
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((acc, a) => acc + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

export function isValidHex(value: unknown, byteLength: number): value is string {
  return typeof value === "string" && new RegExp(`^[0-9a-f]{${byteLength * 2}}$`).test(value);
}

/**
 * Derive x-only public key (64-char hex) from a 32-byte private key hex.
 */
export function getPublicKey(secretKeyHex: string): string {
  if (!isValidHex(secretKeyHex, 32)) throw new Error("Invalid secret key hex");
  const d = bytesToBigInt(hexToBytes(secretKeyHex));
  if (d === 0n || d >= N) throw new Error("Secret key out of range");
  const pt = pointMul(d, { x: GX, y: GY });
  if (!pt) throw new Error("Invalid public key");
  return bytesToHex(bigIntToBytes32(pt.x));
}

/**
 * Produce a BIP-340 Schnorr signature (64-byte hex) over a 32-byte message hash.
 * Primarily used in tests and CLI verification tooling; browsers use window.nostr.
 */
export function schnorrSign(msgHashHex: string, secretKeyHex: string, auxRand?: Uint8Array): string {
  if (!isValidHex(msgHashHex, 32)) throw new Error("Message hash must be 32-byte hex");
  if (!isValidHex(secretKeyHex, 32)) throw new Error("Secret key must be 32-byte hex");

  const d0 = bytesToBigInt(hexToBytes(secretKeyHex));
  if (d0 === 0n || d0 >= N) throw new Error("Secret key out of range");

  const Ppt = pointMul(d0, { x: GX, y: GY });
  if (!Ppt) throw new Error("Invalid point");
  const d = isEven(Ppt.y) ? d0 : N - d0;
  const px = bigIntToBytes32(Ppt.x);

  const a = auxRand ?? Uint8Array.from(randomBytes(32));
  const tHash = taggedHash("BIP0340/aux", a);
  const dBytes = bigIntToBytes32(d);
  const t = new Uint8Array(32);
  for (let i = 0; i < 32; i++) t[i] = dBytes[i] ^ tHash[i];

  const mBytes = hexToBytes(msgHashHex);
  const rand = taggedHash("BIP0340/nonce", concatBytes(t, px, mBytes));
  const k0 = mod(bytesToBigInt(rand), N);
  if (k0 === 0n) throw new Error("Nonce generation failed");

  const R = pointMul(k0, { x: GX, y: GY });
  if (!R) throw new Error("Invalid nonce point");
  const k = isEven(R.y) ? k0 : N - k0;
  const rx = bigIntToBytes32(R.x);

  const eHash = taggedHash("BIP0340/challenge", concatBytes(rx, px, mBytes));
  const e = mod(bytesToBigInt(eHash), N);
  const s = mod(k + e * d, N);

  return bytesToHex(concatBytes(rx, bigIntToBytes32(s)));
}

/**
 * Verify a BIP-340 Schnorr signature over a 32-byte message hash.
 */
export function schnorrVerify(msgHashHex: string, pubkeyHex: string, sigHex: string): boolean {
  if (!isValidHex(msgHashHex, 32) || !isValidHex(pubkeyHex, 32) || !isValidHex(sigHex, 64)) {
    return false;
  }
  const px = bytesToBigInt(hexToBytes(pubkeyHex));
  const Ppt = liftX(px);
  if (!Ppt) return false;

  const sigBytes = hexToBytes(sigHex);
  const r = bytesToBigInt(sigBytes.subarray(0, 32));
  const s = bytesToBigInt(sigBytes.subarray(32, 64));
  if (r >= P || s >= N) return false;

  const eHash = taggedHash(
    "BIP0340/challenge",
    concatBytes(sigBytes.subarray(0, 32), hexToBytes(pubkeyHex), hexToBytes(msgHashHex)),
  );
  const e = mod(bytesToBigInt(eHash), N);

  const sG = pointMul(s, { x: GX, y: GY });
  const minusEP = pointMul(N - e, Ppt);
  const R = pointAdd(sG, minusEP);
  if (!R || !isEven(R.y) || R.x !== r) return false;
  return true;
}

/**
 * Compute NIP-01 event ID: SHA256(JSON.stringify([0, pubkey, created_at, kind, tags, content])).
 */
export function computeEventId(event: Pick<NostrEvent, "pubkey" | "created_at" | "kind" | "tags" | "content">): string {
  const serialized = JSON.stringify([0, event.pubkey, event.created_at, event.kind, event.tags, event.content]);
  return createHash("sha256").update(serialized, "utf8").digest("hex");
}

/**
 * Fully validate a signed Nostr event (structure, ID hash, and BIP-340 Schnorr sig).
 */
export function verifyNostrEvent(event: unknown): event is NostrEvent {
  if (!event || typeof event !== "object") return false;
  const e = event as Record<string, unknown>;
  if (!isValidHex(e.id, 32) || !isValidHex(e.pubkey, 32) || !isValidHex(e.sig, 64)) return false;
  if (typeof e.created_at !== "number" || !Number.isInteger(e.created_at)) return false;
  if (typeof e.kind !== "number" || !Number.isInteger(e.kind)) return false;
  if (typeof e.content !== "string") return false;
  if (!Array.isArray(e.tags)) return false;
  for (const tag of e.tags) {
    if (!Array.isArray(tag) || !tag.every((item) => typeof item === "string")) return false;
  }

  const expectedId = computeEventId({
    pubkey: e.pubkey,
    created_at: e.created_at,
    kind: e.kind,
    tags: e.tags as string[][],
    content: e.content,
  });
  if (expectedId !== e.id) return false;

  return schnorrVerify(e.id, e.pubkey, e.sig);
}

/**
 * Sign a Nostr event locally (for tests and automated verification).
 */
export function signNostrEvent(
  draft: { kind: number; created_at?: number; tags: string[][]; content: string },
  secretKeyHex: string,
): NostrEvent {
  const pubkey = getPublicKey(secretKeyHex);
  const created_at = draft.created_at ?? Math.floor(Date.now() / 1000);
  const id = computeEventId({
    pubkey,
    created_at,
    kind: draft.kind,
    tags: draft.tags,
    content: draft.content,
  });
  const sig = schnorrSign(id, secretKeyHex);
  return { id, pubkey, created_at, kind: draft.kind, tags: draft.tags, content: draft.content, sig };
}

/**
 * Event kind used for NIP-07 login challenge authentication (NIP-42 style auth event).
 */
export const AUTH_EVENT_KIND = 27235;
