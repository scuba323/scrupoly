/**
 * Pure-TypeScript SIP-0002 v1.1 `scashA...` bearer note decoder & nullifier
 * computation for querying `scruple-mint` `POST /v1/checkstate`.
 */

const IV = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);

const MSG_PERM = [2, 6, 3, 10, 7, 0, 4, 13, 1, 11, 12, 5, 9, 14, 15, 8];
const CHUNK_START = 1 << 0;
const CHUNK_END = 1 << 1;
const ROOT = 1 << 3;

const DOMAIN_NOTE_ID = Buffer.from("scruple-ecash-noteid-v1", "utf8");
const DOMAIN_COMMITMENT = Buffer.from("scruple-ecash-cm-v1", "utf8");
const DOMAIN_NULLIFIER = Buffer.from("scruple-ecash-nf-v1", "utf8");

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

function g(
  state: Uint32Array,
  a: number,
  b: number,
  c: number,
  d: number,
  mx: number,
  my: number,
): void {
  state[a] = (state[a] + state[b] + mx) >>> 0;
  state[d] = rotr(state[d] ^ state[a], 16);
  state[c] = (state[c] + state[d]) >>> 0;
  state[b] = rotr(state[b] ^ state[c], 12);
  state[a] = (state[a] + state[b] + my) >>> 0;
  state[d] = rotr(state[d] ^ state[a], 8);
  state[c] = (state[c] + state[d]) >>> 0;
  state[b] = rotr(state[b] ^ state[c], 7);
}

function round(state: Uint32Array, m: Uint32Array): void {
  g(state, 0, 4, 8, 12, m[0], m[1]);
  g(state, 1, 5, 9, 13, m[2], m[3]);
  g(state, 2, 6, 10, 14, m[4], m[5]);
  g(state, 3, 7, 11, 15, m[6], m[7]);
  g(state, 0, 5, 10, 15, m[8], m[9]);
  g(state, 1, 6, 11, 12, m[10], m[11]);
  g(state, 2, 7, 8, 13, m[12], m[13]);
  g(state, 3, 4, 9, 14, m[14], m[15]);
}

function compress(
  cv: Uint32Array,
  blockBytes: Uint8Array,
  blockLen: number,
  counter: bigint,
  flags: number,
): Uint32Array {
  const m = new Uint32Array(16);
  const view = new DataView(blockBytes.buffer, blockBytes.byteOffset, blockBytes.byteLength);
  for (let i = 0; i < 16; i++) {
    m[i] = view.getUint32(i * 4, true);
  }

  const state = new Uint32Array([
    cv[0], cv[1], cv[2], cv[3],
    cv[4], cv[5], cv[6], cv[7],
    IV[0], IV[1], IV[2], IV[3],
    Number(counter & 0xffffffffn),
    Number((counter >> 32n) & 0xffffffffn),
    blockLen,
    flags,
  ]);

  let msg = m;
  for (let r = 0; r < 7; r++) {
    round(state, msg);
    if (r < 6) {
      const permuted = new Uint32Array(16);
      for (let i = 0; i < 16; i++) permuted[i] = msg[MSG_PERM[i]];
      msg = permuted;
    }
  }

  for (let i = 0; i < 8; i++) {
    state[i] = (state[i] ^ state[i + 8]) >>> 0;
    state[i + 8] = (state[i + 8] ^ cv[i]) >>> 0;
  }
  return state;
}

/**
 * Pure-TS BLAKE3-256 for single-chunk inputs (up to 1024 bytes).
 */
export function blake3Hash256(input: Uint8Array): Buffer {
  if (input.length > 1024) {
    throw new Error(`blake3Hash256 only supports <= 1024 byte inputs (got ${input.length})`);
  }
  const numBlocks = Math.max(1, Math.ceil(input.length / 64));
  let cv = new Uint32Array(IV);

  for (let b = 0; b < numBlocks; b++) {
    const start = b * 64;
    const end = Math.min(start + 64, input.length);
    const blockLen = end - start;
    const block = new Uint8Array(64);
    if (blockLen > 0) block.set(input.subarray(start, end));

    let flags = 0;
    if (b === 0) flags |= CHUNK_START;
    if (b === numBlocks - 1) flags |= CHUNK_END | ROOT;

    const out = compress(cv, block, blockLen, 0n, flags);
    if (b === numBlocks - 1) {
      const res = Buffer.allocUnsafe(32);
      for (let i = 0; i < 8; i++) res.writeUInt32LE(out[i], i * 4);
      return res;
    }
    cv = out.subarray(0, 8);
  }
  throw new Error("Unreachable");
}

function readVarint(buf: Uint8Array, pos: { i: number }): bigint {
  let val = 0n;
  let shift = 0n;
  while (pos.i < buf.length) {
    const byte = buf[pos.i++];
    val |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return val;
    shift += 7n;
    if (shift > 63n) throw new Error("Varint overflow");
  }
  throw new Error("Unexpected EOF reading varint");
}

function u32Le(n: number): Buffer {
  const b = Buffer.allocUnsafe(4);
  b.writeUInt32LE(n >>> 0, 0);
  return b;
}

function u64Le(n: bigint): Buffer {
  const b = Buffer.allocUnsafe(8);
  b.writeBigUInt64LE(n, 0);
  return b;
}

export interface ScashNoteNullifier {
  treeId: number;
  nullifierHex: string;
}

export interface ScashTokenInspection {
  version: number;
  federationIdHex: string;
  noteCount: number;
  totalAmountGrains: bigint;
}

function decodeScashPayload(bearerNote: string): {
  version: number;
  fedId: Uint8Array;
  payload: Uint8Array;
  pos: { i: number };
  noteCount: number;
} {
  const trimmed = bearerNote.trim();
  if (!trimmed.startsWith("scashA")) {
    throw new Error("Invalid scashA bearer note");
  }
  const raw = Buffer.from(trimmed.slice(6), "base64url");
  if (raw.length < 40) throw new Error("Truncated scashA bearer note");
  const payload = raw.subarray(0, raw.length - 4);
  const pos = { i: 0 };

  const version = payload[pos.i++];
  if (version !== 1) throw new Error(`Unsupported token version ${version}`);
  pos.i++; // suite_id

  const fedId = payload.subarray(pos.i, pos.i + 32);
  pos.i += 32;

  const urlLen = Number(readVarint(payload, pos));
  pos.i += urlLen;
  const memoLen = Number(readVarint(payload, pos));
  pos.i += memoLen;

  const noteCount = Number(readVarint(payload, pos));
  if (pos.i > payload.length) throw new Error("Truncated scashA bearer note header");
  return { version, fedId, payload, pos, noteCount };
}

/**
 * Decode a `scashA...` bearer token locally (without spending it) to inspect
 * its federation ID, note count, and total grain amount before calling receive.
 */
export function inspectScashToken(bearerNote: string): ScashTokenInspection {
  const { version, fedId, payload, pos, noteCount } = decodeScashPayload(bearerNote);
  let totalAmountGrains = 0n;

  for (let idx = 0; idx < noteCount; idx++) {
    readVarint(payload, pos); // tree_id
    readVarint(payload, pos); // leaf_index
    const amount = readVarint(payload, pos);
    const flags = payload[pos.i++];
    if (pos.i + 32 > payload.length) throw new Error("Truncated scashA note secret");
    pos.i += 32; // secret

    if ((flags & 1) !== 0) {
      const lockLen = Number(readVarint(payload, pos));
      if (pos.i + lockLen > payload.length) throw new Error("Truncated scashA note lock");
      pos.i += lockLen;
    }

    totalAmountGrains += amount;
  }

  return {
    version,
    federationIdHex: Buffer.from(fedId).toString("hex"),
    noteCount,
    totalAmountGrains,
  };
}

/**
 * Decode a `scashA...` bearer token and derive each note's spend nullifier
 * for `POST /v1/checkstate`.
 */
export function extractScashNullifiers(bearerNote: string): ScashNoteNullifier[] {
  const { fedId, payload, pos, noteCount } = decodeScashPayload(bearerNote);
  const out: ScashNoteNullifier[] = [];

  for (let idx = 0; idx < noteCount; idx++) {
    const treeId = Number(readVarint(payload, pos));
    readVarint(payload, pos); // leaf_index
    const amount = readVarint(payload, pos);
    const flags = payload[pos.i++];
    const secret = payload.subarray(pos.i, pos.i + 32);
    pos.i += 32;

    let lockHash: Buffer = Buffer.alloc(32, 0);
    if ((flags & 1) !== 0) {
      const lockLen = Number(readVarint(payload, pos));
      const lockDesc = payload.subarray(pos.i, pos.i + lockLen);
      pos.i += lockLen;
      if (lockDesc.length > 0) {
        lockHash = blake3Hash256(lockDesc);
      }
    }

    const noteId = blake3Hash256(Buffer.concat([DOMAIN_NOTE_ID, secret]));
    const cm = blake3Hash256(
      Buffer.concat([DOMAIN_COMMITMENT, fedId, u32Le(treeId), u64Le(amount), lockHash, noteId]),
    );
    const nf = blake3Hash256(
      Buffer.concat([DOMAIN_NULLIFIER, fedId, u32Le(treeId), cm, secret]),
    );

    out.push({ treeId, nullifierHex: nf.toString("hex") });
  }

  return out;
}
