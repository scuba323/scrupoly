/**
 * Provably-fair commit-reveal randomness for Scrupoly.
 *
 * Uses HMAC-SHA256(serverSeed, `${clientSeed}:roll:${nonce}`) with rejection
 * sampling for uniform, unbiased dice rolls (1..6) and Fisher-Yates deck shuffles.
 *
 * Lifecycle:
 *   1. At room creation, server generates a 32-byte CSPRNG `serverSeed` and publishes
 *      `serverSeedHash = SHA-256(serverSeed)` immediately.
 *   2. At game start, `clientSeed = SHA-256(roomCode + ":" + sortedPubkeys.join(","))`
 *      locks the seed with player identities; both Chance and Community Chest decks
 *      are deterministically shuffled using the combined seeds.
 *   3. Every dice roll advances `nonce` (0, 1, 2, ...) and records `{ nonce, actorPubkey, d1, d2, turnNumber }`.
 *   4. Once the match ends (`FINISHED` or `CANCELLED`), `serverSeed` is revealed so
 *      anyone can independently verify the commitment, both decks, and every roll
 *      right in the browser using Web Crypto API.
 */

import { createHash, createHmac, randomBytes } from "node:crypto";

export interface RollProofEntry {
  nonce: number;
  turnNumber: number;
  actorPubkey: string;
  d1: number;
  d2: number;
}

export interface RoomFairnessRecord {
  serverSeed: string;
  serverSeedHash: string;
  clientSeed: string | null;
  nonce: number;
  rolls: RollProofEntry[];
}

export interface PublicRoomFairness {
  serverSeedHash: string;
  serverSeed: string | null; // Revealed ONLY when status is FINISHED or CANCELLED
  revealed: boolean;
  clientSeed: string | null;
  nonce: number;
  rolls: RollProofEntry[];
}

export function generateServerSeed(): { serverSeed: string; serverSeedHash: string } {
  const serverSeed = randomBytes(32).toString("hex");
  const serverSeedHash = sha256Hex(serverSeed);
  return { serverSeed, serverSeedHash };
}

export function sha256Hex(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

export function computeClientSeed(roomCode: string, playerPubkeys: readonly string[]): string {
  const sorted = [...playerPubkeys].map((p) => p.toLowerCase()).sort();
  return sha256Hex(`${roomCode.toUpperCase()}:${sorted.join(",")}`);
}

export function hmacSha256Bytes(keyHex: string, message: string): Buffer {
  return createHmac("sha256", keyHex).update(message, "utf8").digest();
}

/**
 * Unbiased die face (1..6) using rejection sampling (reject bytes >= 252,
 * since 252 = 42 * 6 is the largest multiple of 6 fitting in 0..255).
 */
export function deriveFairDie(serverSeed: string, clientSeed: string, nonce: number, dieIndex: number): number {
  for (let round = 0; round < 32; round++) {
    const buf = hmacSha256Bytes(serverSeed, `${clientSeed}:roll:${nonce}:${dieIndex}:${round}`);
    for (let i = 0; i < buf.length; i++) {
      const b = buf[i];
      if (b < 252) return (b % 6) + 1;
    }
  }
  // Statistically unreachable fallback (probability < 2^-512)
  const buf = hmacSha256Bytes(serverSeed, `${clientSeed}:roll:${nonce}:${dieIndex}:fallback`);
  return (buf[0] % 6) + 1;
}

export function deriveFairDiceRoll(serverSeed: string, clientSeed: string, nonce: number): [number, number] {
  return [
    deriveFairDie(serverSeed, clientSeed, nonce, 0),
    deriveFairDie(serverSeed, clientSeed, nonce, 1),
  ];
}

/**
 * Deterministic Fisher-Yates shuffle driven by HMAC-SHA256 with rejection sampling.
 */
export function deriveFairShuffle(
  serverSeed: string,
  clientSeed: string,
  deckLabel: "chance" | "chest",
  length: number,
): number[] {
  const arr = Array.from({ length }, (_, i) => i);
  for (let i = length - 1; i > 0; i--) {
    const range = i + 1;
    const limit = Math.floor(256 / range) * range;
    let pick = 0;
    let found = false;
    for (let round = 0; round < 32 && !found; round++) {
      const buf = hmacSha256Bytes(serverSeed, `${clientSeed}:shuffle:${deckLabel}:${i}:${round}`);
      for (let k = 0; k < buf.length; k++) {
        if (buf[k] < limit) {
          pick = buf[k] % range;
          found = true;
          break;
        }
      }
    }
    [arr[i], arr[pick]] = [arr[pick], arr[i]];
  }
  return arr;
}
