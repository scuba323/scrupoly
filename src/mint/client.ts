/**
 * Isolated scruple-mint integration boundary (SIP-0002 v1.1, mint.md).
 *
 * ALL HTTP calls to scruple-mint live strictly inside this module so the
 * live federated mint can be swapped, mocked, or upgraded independently of
 * game logic.
 *
 * === EXPERIMENTAL / UNAUDITED NOTICE ===
 * scruple-mint is experimental, unaudited software with real risk of loss of
 * funds. Configure conservative soft caps (MAX_BUY_IN_GRAINS) and never hold
 * funds beyond what the active match pool can settle.
 *
 * === OPERATOR CONFIGURATION POINT ===
 * Set MINT_MODE=live and SCRUPLE_MINT_URL=<https://your-guardian-url> (or
 * http://127.0.0.1:3338 for local devnet) in your environment.
 */

import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { promisify } from "node:util";
import {
  addressPrefixForNetwork,
  isValidScrupleAddress,
  SCRUPLE_CONSTANTS,
  type AppConfig,
  type ScrupleNetwork,
} from "../config.ts";
import { extractScashNullifiers, inspectScashToken } from "./scash.ts";

const execFileAsync = promisify(execFile);

export interface MintInfo {
  network: ScrupleNetwork;
  federationId: string;
  mode: "mock" | "live";
  url: string;
  experimentalWarning: string;
}

export interface MintQuoteResult {
  quoteId: string;
  depositAddress: string;
  amountGrains: bigint;
  expiresAt: number;
  status: "UNPAID" | "PAID" | "MINTED";
}

export interface MintNotesResult {
  quoteId: string;
  bearerNote: string;
  amountGrains: bigint;
  noteHash: string;
  /** True when the note was minted directly into the server's SIP-0002 wallet (no extra swap needed). */
  alreadyInWallet?: boolean;
}

export interface SwapNoteResult {
  valid: boolean;
  amountGrains: bigint;
  freshBearerNote: string;
  noteHash: string;
  reason?: string;
  refundBearerNote?: string;
  refundAmountGrains?: bigint;
}

export interface MeltResult {
  quoteId: string;
  status: "PENDING" | "BROADCAST" | "CONFIRMED" | "REFUNDED" | "FAILED";
  txid: string | null;
  confirmations: number;
  message: string;
}

export interface MintClient {
  getInfo(): Promise<MintInfo>;
  createMintQuote(amountGrains: bigint): Promise<MintQuoteResult>;
  /** For dev/mock mode only: simulate L1 deposit confirmation on a quote. */
  simulatePayQuote?(quoteId: string): Promise<void>;
  /** Execute quote-and-mint flow after L1 payment is confirmed on the mint. */
  mintFromQuote(quoteId: string): Promise<MintNotesResult>;
  /**
   * Mandatory swap-on-receipt (mint.md §Architecture):
   * Verifies the incoming `scashA...` bearer note and immediately swaps it at
   * the mint into a fresh note controlled by the game server before any balance
   * is credited. Rejects malformed, double-spent, or unverified notes.
   */
  swapOnReceipt(bearerNote: string, expectedAmountGrains?: bigint): Promise<SwapNoteResult>;
  /**
   * Issue a fresh bearer note for payout claiming (from the server's settled pool).
   */
  issuePayoutNote(amountGrains: bigint, memo: string): Promise<{ bearerNote: string; noteHash: string }>;
  /**
   * Melt eCash back to a Scruple L1 Bech32m address (>= DUST_FLOOR = 5,000 grains).
   * Enforces confirmation-gated melt tracking (6 confirmations on L1 per mint.md).
   */
  meltToAddress(amountGrains: bigint, destinationAddress: string, speed?: "batched" | "instant"): Promise<MeltResult>;
  getMeltStatus(quoteId: string): Promise<MeltResult>;
  /** Optional read-only mint fee schedule (swap fee & L1 melt fee reserve). */
  getFees?(): Promise<{ swapFeeGrains: bigint; meltFeeReserveGrains: bigint }>;
  /** Optional read-only balance check for the operator/bank admin console. */
  getWalletBalance?(): Promise<{ balanceGrains: bigint; source: string }>;
  /** Optional mint /v1/checkstate check to verify if an issued scashA... note has been spent. */
  checkTokenSpent?(bearerNote: string): Promise<boolean>;
}

async function checkScashTokenSpentOnMint(mintUrl: string, bearerNote: string): Promise<boolean> {
  const nfs = extractScashNullifiers(bearerNote);
  if (nfs.length === 0) return false;
  const byTree = new Map<number, string[]>();
  for (const n of nfs) {
    const arr = byTree.get(n.treeId) ?? [];
    arr.push(n.nullifierHex);
    byTree.set(n.treeId, arr);
  }
  for (const [treeId, nullifiers] of byTree.entries()) {
    const res = await fetch(`${mintUrl}/v1/checkstate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tree_id: treeId, nullifiers }),
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { states?: string[] };
    const states = data.states ?? [];
    if (states.length !== nullifiers.length) return false;
    if (!states.every((s) => String(s).toUpperCase() === "SPENT")) return false;
  }
  return true;
}

/**
 * Basic client-side syntactic validation of `scashA...` bearer notes.
 * Full cryptographic verification (BLAKE3 checksum + STARK proof + nullifier
 * freshness) is performed by the mint during `/v1/swap`.
 */
export function hashNote(bearerNote: string): string {
  return createHash("sha256").update(bearerNote.trim(), "utf8").digest("hex");
}

export function looksLikeScashNote(note: string): boolean {
  const trimmed = note.trim();
  if (!trimmed.startsWith("scashA")) return false;
  if (trimmed.length < 32 || trimmed.length > 8192) return false;
  return /^scashA[A-Za-z0-9+/=_-]+$/.test(trimmed);
}

/**
 * Live HTTP client targeting scruple-mint's actual `/v1/*` guardian API
 * (SIP-0002 v1.1, verified against crates/scruple-mint-api/src/router.rs):
 *   - GET  /v1/info
 *   - POST /v1/mint/quote/xsl            (requires amount_grains + SQIsign L1 claim_pubkey)
 *   - GET  /v1/mint/quote/xsl/{quote_id}
 *   - POST /v1/mint/xsl                  (requires quote_id, tree_id, outputs, claim_sig)
 *   - POST /v1/swap                      (requires Winterfell FRI STARK proof)
 *   - POST /v1/melt/quote/xsl
 *   - GET  /v1/melt/quote/xsl/{quote_id}
 *   - POST /v1/melt/xsl                  (requires Winterfell FRI STARK proof)
 *
 * NOTE: Because SIP-0002 uses post-quantum SQIsign L1 signatures and Winterfell
 * FRI STARK proofs, full end-to-end live mint/swap/melt from Node requires either
 * delegating proving/signing to the `scruple-cash` Rust CLI/sidecar or passing
 * client-produced `claim_pubkey` / STARK payloads.
 */
export class LiveScrupleMintClient implements MintClient {
  private readonly baseUrl: string;
  private readonly network: ScrupleNetwork;
  private readonly federationId: string;
  private readonly timeoutMs: number;

  constructor(options: {
    baseUrl: string;
    network: ScrupleNetwork;
    federationId?: string;
    timeoutMs?: number;
  }) {
    // === OPERATOR CONFIGURATION POINT ===
    // Ensure `baseUrl` points to a reachable scruple-mint HTTPS proxy (or local devnet HTTP).
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.network = options.network;
    this.federationId = options.federationId ?? "";
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  private async requestJson<T>(path: string, method: "GET" | "POST", body?: unknown): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      const text = await res.text();
      if (!res.ok) {
        throw new Error(`Mint HTTP ${res.status} on ${path}: ${text.slice(0, 300)}`);
      }
      return JSON.parse(text) as T;
    } finally {
      clearTimeout(timer);
    }
  }

  async getInfo(): Promise<MintInfo> {
    const data = await this.requestJson<{ network?: string; federation_id?: string }>("/v1/info", "GET");
    return {
      network: (data.network as ScrupleNetwork | undefined) ?? this.network,
      federationId: data.federation_id ?? this.federationId,
      mode: "live",
      url: this.baseUrl,
      experimentalWarning:
        "scruple-mint is experimental and unaudited. Real loss-of-funds risk applies on mainnet.",
    };
  }

  async createMintQuote(amountGrains: bigint): Promise<MintQuoteResult> {
    if (amountGrains < SCRUPLE_CONSTANTS.DUST_FLOOR_GRAINS) {
      throw new Error(
        `Deposit amount ${amountGrains} grains is below scruple-mint minimum (${SCRUPLE_CONSTANTS.DUST_FLOOR_GRAINS} grains)`,
      );
    }
    const data = await this.requestJson<{
      quote_id: string;
      address: string;
      amount_grains: number | string;
      expiry_unix?: number;
      state?: string;
    }>("/v1/mint/quote/xsl", "POST", {
      amount_grains: Number(amountGrains),
      // Note: scruple-mint v1.1 requires a 166-hex SQIsign Round-3 Level-1 `claim_pubkey`
      // derived by a SIP-0002 wallet (`scruple-cash`) before issuing a deposit quote.
    });
    return {
      quoteId: data.quote_id,
      depositAddress: data.address,
      amountGrains: BigInt(data.amount_grains),
      expiresAt: data.expiry_unix ?? Math.floor(Date.now() / 1000) + 1800,
      status: data.state === "PAID" ? "PAID" : data.state === "ISSUED" ? "MINTED" : "UNPAID",
    };
  }

  async mintFromQuote(quoteId: string): Promise<MintNotesResult> {
    const data = await this.requestJson<{
      quote_id: string;
      note: string;
      amount_grains?: number | string;
      amount?: number | string;
    }>("/v1/mint/xsl", "POST", { quote_id: quoteId });
    if (!looksLikeScashNote(data.note)) {
      throw new Error("Mint returned malformed scashA bearer note");
    }
    return {
      quoteId: data.quote_id,
      bearerNote: data.note,
      amountGrains: BigInt(data.amount_grains ?? data.amount ?? 0),
      noteHash: hashNote(data.note),
    };
  }

  async swapOnReceipt(bearerNote: string, expectedAmountGrains?: bigint): Promise<SwapNoteResult> {
    const trimmed = bearerNote.trim();
    if (!looksLikeScashNote(trimmed)) {
      return {
        valid: false,
        amountGrains: 0n,
        freshBearerNote: "",
        noteHash: "",
        reason: "Malformed bearer note: expected scashA... format",
      };
    }
    try {
      const data = await this.requestJson<{
        valid?: boolean;
        amount: number | string;
        out_note: string;
        error?: string;
      }>("/v1/swap", "POST", {
        in_note: trimmed,
        federation_id: this.federationId || undefined,
      });
      if (!data.out_note || !looksLikeScashNote(data.out_note)) {
        return {
          valid: false,
          amountGrains: 0n,
          freshBearerNote: "",
          noteHash: "",
          reason: data.error ?? "Mint swap failed to return a fresh note",
        };
      }
      const amount = BigInt(data.amount);
      if (expectedAmountGrains !== undefined && amount !== expectedAmountGrains) {
        return {
          valid: false,
          amountGrains: amount,
          freshBearerNote: "",
          noteHash: "",
          reason: `Swapped amount (${amount}) does not match expected buy-in (${expectedAmountGrains})`,
        };
      }
      return {
        valid: true,
        amountGrains: amount,
        freshBearerNote: data.out_note,
        noteHash: hashNote(data.out_note),
      };
    } catch (err) {
      return {
        valid: false,
        amountGrains: 0n,
        freshBearerNote: "",
        noteHash: "",
        reason: err instanceof Error ? err.message : "Mint swap verification rejected note",
      };
    }
  }

  async issuePayoutNote(amountGrains: bigint, memo: string): Promise<{ bearerNote: string; noteHash: string }> {
    if (amountGrains < SCRUPLE_CONSTANTS.CONSENSUS_MIN_OUTPUT_GRAINS) {
      throw new Error("Payout note must be at least 1 grain");
    }
    // Against a live mint, the server swaps from its custodial pool note(s) to an exact-amount bearer note.
    const data = await this.requestJson<{ out_note: string }>("/v1/swap", "POST", {
      amount: amountGrains.toString(),
      memo,
      federation_id: this.federationId || undefined,
    });
    if (!looksLikeScashNote(data.out_note)) {
      throw new Error("Mint failed to issue payout bearer note");
    }
    return { bearerNote: data.out_note, noteHash: hashNote(data.out_note) };
  }

  async meltToAddress(
    amountGrains: bigint,
    destinationAddress: string,
    speed: "batched" | "instant" = "batched",
  ): Promise<MeltResult> {
    if (amountGrains < SCRUPLE_CONSTANTS.DUST_FLOOR_GRAINS) {
      throw new Error(
        `Melt amount ${amountGrains} grains is below Scruple dust floor (${SCRUPLE_CONSTANTS.DUST_FLOOR_GRAINS} grains)`,
      );
    }
    if (!isValidScrupleAddress(destinationAddress, this.network)) {
      throw new Error(`Invalid Scruple ${this.network} destination address`);
    }
    const quote = await this.requestJson<{
      quote_id: string;
      state?: string;
      amount_grains?: number | string;
    }>("/v1/melt/quote/xsl", "POST", {
      amount_grains: Number(amountGrains),
      address: destinationAddress.trim(),
      speed,
    });
    return {
      quoteId: quote.quote_id,
      status: "PENDING",
      txid: null,
      confirmations: 0,
      message: `Melt quote ${quote.quote_id} created; execute via /v1/melt/xsl with a STARK proof (${SCRUPLE_CONSTANTS.STANDARD_MELT_CONFIRMATIONS} confs for finality).`,
    };
  }

  async getMeltStatus(quoteId: string): Promise<MeltResult> {
    const data = await this.requestJson<{
      quote_id: string;
      state?: string;
      l1_txid?: string | null;
      confirmations?: number;
      detail?: string;
    }>(`/v1/melt/quote/xsl/${encodeURIComponent(quoteId)}`, "GET");
    const statusMap: Record<string, MeltResult["status"]> = {
      UNPAID: "PENDING",
      PENDING: "PENDING",
      AWAITING_REFILL: "PENDING",
      BROADCAST: "BROADCAST",
      CONFIRMED: "CONFIRMED",
      REFUNDED: "REFUNDED",
      FAILED: "FAILED",
    };
    return {
      quoteId: data.quote_id,
      status: statusMap[data.state ?? "PENDING"] ?? "PENDING",
      txid: data.l1_txid ?? null,
      confirmations: data.confirmations ?? 0,
      message: data.detail ?? "",
    };
  }

  async getFees(): Promise<{ swapFeeGrains: bigint; meltFeeReserveGrains: bigint }> {
    const data = await this.requestJson<{
      fees?: { swap_fee_grains?: number | string; min_melt_fee_reserve_grains?: number | string };
    }>("/v1/info", "GET");
    return {
      swapFeeGrains: BigInt(data.fees?.swap_fee_grains ?? 0),
      meltFeeReserveGrains: BigInt(data.fees?.min_melt_fee_reserve_grains ?? 0),
    };
  }
}

interface MockQuoteInternal extends MintQuoteResult {
  issuedNote?: string;
}

/**
 * Deterministic in-process mock mint for local dev & automated tests.
 * Mimics quote-and-mint, mandatory swap-on-receipt, double-spend rejection,
 * dust-floor enforcement, and confirmation-gated melt status.
 */
export class MockMintClient implements MintClient {
  private readonly network: ScrupleNetwork;
  private readonly federationId: string;
  private readonly quotes = new Map<string, MockQuoteInternal>();
  private readonly issuedNotes = new Map<string, { amountGrains: bigint; spent: boolean }>();
  private readonly melts = new Map<string, MeltResult>();

  constructor(network: ScrupleNetwork = "devnet", federationId?: string) {
    this.network = network;
    this.federationId =
      federationId && federationId.length > 0
        ? federationId
        : createHash("sha256").update(`mock-scruple-fed-${network}`).digest("hex");
  }

  private encodeMockNote(amountGrains: bigint, memo = ""): string {
    const nonce = randomBytes(16).toString("hex");
    const payload = Buffer.from(JSON.stringify({ v: 1, fed: this.federationId.slice(0, 12), a: amountGrains.toString(), n: nonce, m: memo }), "utf8")
      .toString("base64url");
    const checksum = createHash("sha256").update(payload, "utf8").digest("hex").slice(0, 8);
    return `scashA${payload}.${checksum}`.replace(/\./g, "_");
  }

  async getInfo(): Promise<MintInfo> {
    return {
      network: this.network,
      federationId: this.federationId,
      mode: "mock",
      url: "mock://local",
      experimentalWarning:
        "MOCK MODE (no real funds). Live scruple-mint is experimental and unaudited with real loss-of-funds risk.",
    };
  }

  async createMintQuote(amountGrains: bigint): Promise<MintQuoteResult> {
    if (amountGrains < SCRUPLE_CONSTANTS.CONSENSUS_MIN_OUTPUT_GRAINS) {
      throw new Error("Deposit amount must be at least 1 grain");
    }
    const quoteId = `mq_${randomBytes(12).toString("hex")}`;
    const prefix = addressPrefixForNetwork(this.network);
    const addrSuffix = randomBytes(20).toString("hex").slice(0, 32);
    const depositAddress = `${prefix}z${addrSuffix}`;
    const quote: MockQuoteInternal = {
      quoteId,
      depositAddress,
      amountGrains,
      expiresAt: Math.floor(Date.now() / 1000) + 1800,
      status: "UNPAID",
    };
    this.quotes.set(quoteId, quote);
    return { ...quote };
  }

  async simulatePayQuote(quoteId: string): Promise<void> {
    const q = this.quotes.get(quoteId);
    if (!q) throw new Error("Unknown mint quote");
    if (q.status === "UNPAID") q.status = "PAID";
  }

  async mintFromQuote(quoteId: string): Promise<MintNotesResult> {
    const q = this.quotes.get(quoteId);
    if (!q) throw new Error("Unknown mint quote");
    if (q.status === "UNPAID") {
      throw new Error("Deposit quote is still UNPAID; awaiting L1 confirmation");
    }
    if (q.status === "MINTED" && q.issuedNote) {
      return {
        quoteId,
        bearerNote: q.issuedNote,
        amountGrains: q.amountGrains,
        noteHash: hashNote(q.issuedNote),
      };
    }
    const bearerNote = this.encodeMockNote(q.amountGrains, quoteId);
    const noteHash = hashNote(bearerNote);
    this.issuedNotes.set(noteHash, { amountGrains: q.amountGrains, spent: false });
    q.status = "MINTED";
    q.issuedNote = bearerNote;
    return { quoteId, bearerNote, amountGrains: q.amountGrains, noteHash };
  }

  async swapOnReceipt(bearerNote: string, expectedAmountGrains?: bigint): Promise<SwapNoteResult> {
    const trimmed = bearerNote.trim();
    if (!looksLikeScashNote(trimmed)) {
      return {
        valid: false,
        amountGrains: 0n,
        freshBearerNote: "",
        noteHash: "",
        reason: "Malformed bearer note: expected scashA... format",
      };
    }
    const incomingHash = hashNote(trimmed);
    const record = this.issuedNotes.get(incomingHash);
    if (!record) {
      return {
        valid: false,
        amountGrains: 0n,
        freshBearerNote: "",
        noteHash: "",
        reason: "Note rejected by mint: unknown or tampered bearer note",
      };
    }
    if (record.spent) {
      return {
        valid: false,
        amountGrains: 0n,
        freshBearerNote: "",
        noteHash: "",
        reason: "Note rejected by mint: nullifier already spent (double-spend attempt)",
      };
    }
    if (expectedAmountGrains !== undefined && record.amountGrains !== expectedAmountGrains) {
      return {
        valid: false,
        amountGrains: record.amountGrains,
        freshBearerNote: "",
        noteHash: "",
        reason: `Note amount (${record.amountGrains}) does not match expected buy-in (${expectedAmountGrains})`,
      };
    }
    // Atomically mark old note spent and issue a fresh note (mandatory swap-on-receipt)
    record.spent = true;
    const freshBearerNote = this.encodeMockNote(record.amountGrains, "swapped");
    const freshHash = hashNote(freshBearerNote);
    this.issuedNotes.set(freshHash, { amountGrains: record.amountGrains, spent: false });
    return {
      valid: true,
      amountGrains: record.amountGrains,
      freshBearerNote,
      noteHash: freshHash,
    };
  }

  async issuePayoutNote(amountGrains: bigint, memo: string): Promise<{ bearerNote: string; noteHash: string }> {
    if (amountGrains < SCRUPLE_CONSTANTS.CONSENSUS_MIN_OUTPUT_GRAINS) {
      throw new Error("Payout note must be at least 1 grain");
    }
    const bearerNote = this.encodeMockNote(amountGrains, memo);
    const noteHash = hashNote(bearerNote);
    this.issuedNotes.set(noteHash, { amountGrains, spent: false });
    return { bearerNote, noteHash };
  }

  async meltToAddress(
    amountGrains: bigint,
    destinationAddress: string,
    speed: "batched" | "instant" = "batched",
  ): Promise<MeltResult> {
    if (amountGrains < SCRUPLE_CONSTANTS.DUST_FLOOR_GRAINS) {
      throw new Error(
        `Melt amount ${amountGrains} grains is below Scruple dust floor (${SCRUPLE_CONSTANTS.DUST_FLOOR_GRAINS} grains)`,
      );
    }
    if (!isValidScrupleAddress(destinationAddress, this.network)) {
      throw new Error(`Invalid Scruple ${this.network} destination address`);
    }
    const quoteId = `mlt_${randomBytes(12).toString("hex")}`;
    const txid = createHash("sha256").update(`${quoteId}:${destinationAddress}:${amountGrains}`).digest("hex");
    const result: MeltResult = {
      quoteId,
      status: "BROADCAST",
      txid,
      confirmations: speed === "instant" ? 1 : 0,
      message: `Mock melt broadcast to ${destinationAddress}; L1 finality requires ${SCRUPLE_CONSTANTS.STANDARD_MELT_CONFIRMATIONS} confirmations.`,
    };
    this.melts.set(quoteId, result);
    return { ...result };
  }

  async getMeltStatus(quoteId: string): Promise<MeltResult> {
    const existing = this.melts.get(quoteId);
    if (!existing) throw new Error("Unknown melt quote");
    // Advance confirmations on mock polling until standard 6 confirmations.
    if (existing.confirmations < SCRUPLE_CONSTANTS.STANDARD_MELT_CONFIRMATIONS) {
      existing.confirmations = Math.min(
        SCRUPLE_CONSTANTS.STANDARD_MELT_CONFIRMATIONS,
        existing.confirmations + 2,
      );
      if (existing.confirmations >= SCRUPLE_CONSTANTS.STANDARD_MELT_CONFIRMATIONS) {
        existing.status = "CONFIRMED";
        existing.message = "Confirmed on Scruple L1 (>= 6 confirmations).";
      }
    }
    return { ...existing };
  }

  async getFees(): Promise<{ swapFeeGrains: bigint; meltFeeReserveGrains: bigint }> {
    return { swapFeeGrains: 0n, meltFeeReserveGrains: 0n };
  }
}

/**
 * Full post-quantum live client backed by the `scruple-cash` Rust CLI binary.
 * Handles SQIsign Round-3 Level-1 `claim_pubkey`/`claim_sig`, ML-DSA-65 guardian
 * attestation verification, and Winterfell FRI STARK proofs for swap/melt.
 */
export class ScrupleCashCliClient implements MintClient {
  private readonly binPath: string;
  private readonly walletDir: string;
  private readonly network: ScrupleNetwork;
  private readonly mintUrl: string;
  private federationId: string;
  private ready = false;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(options: {
    binPath: string;
    walletDir: string;
    network: ScrupleNetwork;
    mintUrl: string;
    federationId?: string;
  }) {
    this.binPath = options.binPath;
    this.walletDir = options.walletDir;
    this.network = options.network;
    this.mintUrl = options.mintUrl.replace(/\/+$/, "");
    this.federationId = (options.federationId ?? "").trim();
  }

  private runSerialized<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn);
    this.queue = next.catch(() => {});
    return next;
  }

  private async execJson<T>(args: string[], timeoutMs = 120_000): Promise<T> {
    const fullArgs = ["--network", this.network, "--wallet-dir", this.walletDir, ...args];
    const { stdout, stderr } = await execFileAsync(this.binPath, fullArgs, {
      timeout: timeoutMs,
      maxBuffer: 4 * 1024 * 1024,
    });
    const text = stdout.trim();
    if (!text) {
      throw new Error(`scruple-cash returned empty output (${stderr.trim()})`);
    }
    return JSON.parse(text) as T;
  }

  private async ensureReady(): Promise<void> {
    if (this.ready && this.federationId) return;
    if (!existsSync(`${this.walletDir}/wallet.json`)) {
      await this.execJson(["init"]);
    }
    const joined = await this.execJson<{ federation_id: string }>(["join", this.mintUrl]);
    if (!this.federationId && joined.federation_id) {
      this.federationId = joined.federation_id;
    }
    this.ready = true;
  }

  async getInfo(): Promise<MintInfo> {
    const res = await fetch(`${this.mintUrl}/v1/info`);
    const data = (await res.json()) as { network?: string; federation_id?: string };
    if (!this.federationId && data.federation_id) this.federationId = data.federation_id;
    return {
      network: (data.network as ScrupleNetwork | undefined) ?? this.network,
      federationId: data.federation_id ?? this.federationId,
      mode: "live",
      url: this.mintUrl,
      experimentalWarning:
        "scruple-mint is experimental and unaudited (live via scruple-cash PQ wallet). Real loss-of-funds risk applies.",
    };
  }

  async createMintQuote(amountGrains: bigint): Promise<MintQuoteResult> {
    if (amountGrains < SCRUPLE_CONSTANTS.DUST_FLOOR_GRAINS) {
      throw new Error(
        `Deposit amount ${amountGrains} grains is below scruple-mint minimum (${SCRUPLE_CONSTANTS.DUST_FLOOR_GRAINS} grains)`,
      );
    }
    return this.runSerialized(async () => {
      await this.ensureReady();
      const q = await this.execJson<{
        quote_id: string;
        address: string;
        amount_grains: number | string;
        expiry_unix?: number;
        state?: string;
      }>(["mint-quote", "--fed-id", this.federationId, "--amount", amountGrains.toString()]);
      return {
        quoteId: q.quote_id,
        depositAddress: q.address,
        amountGrains: BigInt(q.amount_grains),
        expiresAt: q.expiry_unix ?? Math.floor(Date.now() / 1000) + 900,
        status: q.state === "PAID" ? "PAID" : q.state === "ISSUED" ? "MINTED" : "UNPAID",
      };
    });
  }

  async mintFromQuote(quoteId: string): Promise<MintNotesResult> {
    return this.runSerialized(async () => {
      await this.ensureReady();
      const res = await this.execJson<{
        note_id: string;
        amount_grains: number | string;
      }>(["mint", "--fed-id", this.federationId, "--quote-id", quoteId]);
      return {
        quoteId,
        bearerNote: "",
        amountGrains: BigInt(res.amount_grains),
        noteHash: res.note_id,
        alreadyInWallet: true,
      };
    });
  }

  async swapOnReceipt(bearerNote: string, expectedAmountGrains?: bigint): Promise<SwapNoteResult> {
    const trimmed = bearerNote.trim();
    if (!looksLikeScashNote(trimmed)) {
      return {
        valid: false,
        amountGrains: 0n,
        freshBearerNote: "",
        noteHash: "",
        reason: "Malformed bearer note: expected scashA... format",
      };
    }

    // Pre-validate decoded token locally BEFORE calling `scruple-cash receive`
    // so mismatched or wrong-federation notes stay unspent in the player's wallet.
    let inspected: ReturnType<typeof inspectScashToken>;
    try {
      inspected = inspectScashToken(trimmed);
    } catch (err) {
      return {
        valid: false,
        amountGrains: 0n,
        freshBearerNote: "",
        noteHash: "",
        reason: `Could not decode bearer note: ${err instanceof Error ? err.message : "invalid format"}. Your token was NOT spent.`,
      };
    }

    return this.runSerialized(async () => {
      await this.ensureReady();

      if (this.federationId && inspected.federationIdHex !== this.federationId.toLowerCase()) {
        return {
          valid: false,
          amountGrains: inspected.totalAmountGrains,
          freshBearerNote: "",
          noteHash: "",
          reason: `Wrong federation ID on token. Your token was NOT spent.`,
        };
      }

      let swapFeeGrains: bigint | null = null;
      try {
        const fees = await this.getFees();
        swapFeeGrains = fees.swapFeeGrains;
      } catch {
        // Proceed with post-receive verification + auto-refund fallback if /v1/info is unreachable.
      }

      if (expectedAmountGrains !== undefined && swapFeeGrains !== null) {
        const requiredInput = expectedAmountGrains + swapFeeGrains;
        if (inspected.totalAmountGrains !== requiredInput) {
          return {
            valid: false,
            amountGrains: inspected.totalAmountGrains,
            freshBearerNote: "",
            noteHash: "",
            reason:
              `Token amount (${inspected.totalAmountGrains} grains) does not match the exact required buy-in ` +
              `(${requiredInput} grains = ${expectedAmountGrains} buy-in + ${swapFeeGrains} mint swap fee). ` +
              `Your token was NOT spent.`,
          };
        }
      }

      try {
        const res = await this.execJson<{
          received_note_id: string;
          amount_grains: number | string;
        }>(["receive", trimmed]);
        const amount = BigInt(res.amount_grains);
        if (expectedAmountGrains !== undefined && amount !== expectedAmountGrains) {
          // Defense in depth: the note was already swapped into our wallet (e.g. fee changed mid-flight
          // or /v1/info was unreachable). Immediately try to issue a refund token back to the player.
          const feeForRefund = swapFeeGrains ?? 0n;
          const refundAmount = amount > feeForRefund ? amount - feeForRefund : 0n;
          let refundBearerNote: string | undefined;
          let refundAmountGrains: bigint | undefined;
          if (refundAmount >= SCRUPLE_CONSTANTS.CONSENSUS_MIN_OUTPUT_GRAINS) {
            try {
              const refundRes = await this.execJson<{ token?: string; bearer_note?: string }>([
                "send",
                "--fed-id",
                this.federationId,
                "--amount",
                refundAmount.toString(),
                "--memo",
                "refund-mismatch",
              ]);
              const token = refundRes.token ?? refundRes.bearer_note ?? "";
              if (looksLikeScashNote(token)) {
                refundBearerNote = token;
                refundAmountGrains = refundAmount;
              }
            } catch {
              // Operator can refund manually using the logged noteHash and amount.
            }
          }

          const hint =
            amount < expectedAmountGrains
              ? ` Include the mint's ${expectedAmountGrains - amount}-grain swap fee (send ${expectedAmountGrains + (expectedAmountGrains - amount)} grains).`
              : "";
          const refundNote = refundBearerNote
            ? ` A refund note for ${refundAmountGrains} grains was issued automatically — copy and save it now.`
            : ` Contact the operator with note ID ${res.received_note_id} (${amount} grains received) for a refund.`;
          return {
            valid: false,
            amountGrains: amount,
            freshBearerNote: "",
            noteHash: res.received_note_id,
            refundBearerNote,
            refundAmountGrains,
            reason: `Swapped amount (${amount}) does not match expected buy-in (${expectedAmountGrains}).${hint}${refundNote}`,
          };
        }
        return {
          valid: true,
          amountGrains: amount,
          freshBearerNote: "",
          noteHash: res.received_note_id,
        };
      } catch (err) {
        return {
          valid: false,
          amountGrains: 0n,
          freshBearerNote: "",
          noteHash: "",
          reason: err instanceof Error ? err.message : "scruple-cash receive failed",
        };
      }
    });
  }

  async issuePayoutNote(amountGrains: bigint, memo: string): Promise<{ bearerNote: string; noteHash: string }> {
    if (amountGrains < SCRUPLE_CONSTANTS.CONSENSUS_MIN_OUTPUT_GRAINS) {
      throw new Error("Payout note must be at least 1 grain");
    }
    return this.runSerialized(async () => {
      await this.ensureReady();
      const res = await this.execJson<{ token?: string; bearer_note?: string }>([
        "send",
        "--fed-id",
        this.federationId,
        "--amount",
        amountGrains.toString(),
        "--memo",
        memo.slice(0, 64),
      ]);
      const token = res.token ?? res.bearer_note ?? "";
      if (!looksLikeScashNote(token)) {
        throw new Error("scruple-cash send did not return a valid scashA... token");
      }
      return { bearerNote: token, noteHash: hashNote(token) };
    });
  }

  async meltToAddress(
    amountGrains: bigint,
    destinationAddress: string,
    speed: "batched" | "instant" = "batched",
  ): Promise<MeltResult> {
    if (amountGrains < SCRUPLE_CONSTANTS.DUST_FLOOR_GRAINS) {
      throw new Error(
        `Melt amount ${amountGrains} grains is below Scruple dust floor (${SCRUPLE_CONSTANTS.DUST_FLOOR_GRAINS} grains)`,
      );
    }
    if (!isValidScrupleAddress(destinationAddress, this.network)) {
      throw new Error(`Invalid Scruple ${this.network} destination address`);
    }
    return this.runSerialized(async () => {
      await this.ensureReady();
      const cliSpeed = speed === "instant" ? "immediate" : "batched";
      const res = await this.execJson<{
        quote?: {
          quote_id?: string;
          state?: string;
          l1_txid?: string | null;
          confirmations?: number;
        };
        response?: {
          l1_txid?: string | null;
          state?: string;
        };
        quote_id?: string;
        state?: string;
        l1_txid?: string | null;
        confirmations?: number;
      }>([
        "melt",
        "--fed-id",
        this.federationId,
        "--address",
        destinationAddress.trim(),
        "--amount",
        amountGrains.toString(),
        "--speed",
        cliSpeed,
      ]);
      const q = res.quote ?? res;
      const quoteId = q.quote_id ?? res.quote_id ?? "";
      const rawState = q.state ?? res.response?.state ?? res.state ?? "PENDING";
      const txid = q.l1_txid ?? res.response?.l1_txid ?? res.l1_txid ?? null;
      const confirmations = q.confirmations ?? res.confirmations ?? 0;
      const status: MeltResult["status"] =
        rawState === "CONFIRMED"
          ? "CONFIRMED"
          : rawState === "BROADCAST"
            ? "BROADCAST"
            : rawState === "REFUNDED"
              ? "REFUNDED"
              : rawState === "FAILED"
                ? "FAILED"
                : "PENDING";
      return {
        quoteId,
        status,
        txid,
        confirmations,
        message: `Melt ${quoteId || "(pending)"} submitted via scruple-cash; requires ${SCRUPLE_CONSTANTS.STANDARD_MELT_CONFIRMATIONS} confirmations.`,
      };
    });
  }

  async getFees(): Promise<{ swapFeeGrains: bigint; meltFeeReserveGrains: bigint }> {
    const res = await fetch(`${this.mintUrl}/v1/info`);
    const data = (await res.json()) as {
      fees?: { swap_fee_grains?: number | string; min_melt_fee_reserve_grains?: number | string };
    };
    return {
      swapFeeGrains: BigInt(data.fees?.swap_fee_grains ?? 0),
      meltFeeReserveGrains: BigInt(data.fees?.min_melt_fee_reserve_grains ?? 0),
    };
  }

  async getMeltStatus(quoteId: string): Promise<MeltResult> {
    return this.runSerialized(async () => {
      await this.ensureReady();
      const res = await this.execJson<{
        quote_id: string;
        state?: string;
        l1_txid?: string | null;
        confirmations?: number;
      }>(["melt-status", "--fed-id", this.federationId, "--quote-id", quoteId]);
      const mapped: MeltResult["status"] =
        res.state === "CONFIRMED"
          ? "CONFIRMED"
          : res.state === "BROADCAST"
            ? "BROADCAST"
            : res.state === "REFUNDED"
              ? "REFUNDED"
              : res.state === "FAILED"
                ? "FAILED"
                : "PENDING";
      return {
        quoteId: res.quote_id,
        status: mapped,
        txid: res.l1_txid ?? null,
        confirmations: res.confirmations ?? 0,
        message: "",
      };
    });
  }

  async getWalletBalance(): Promise<{ balanceGrains: bigint; source: string }> {
    return this.runSerialized(async () => {
      await this.ensureReady();
      const args = this.federationId ? ["balance", "--fed-id", this.federationId] : ["balance"];
      const res = await this.execJson<
        | Array<{ federation_id?: string; unspent_grains?: number | string }>
        | {
            unspent_grains?: number | string;
            total_grains?: number | string;
            balance_grains?: number | string;
            spendable_grains?: number | string;
            amount_grains?: number | string;
          }
      >(args);
      if (Array.isArray(res)) {
        const total = res.reduce((acc, row) => acc + BigInt(row.unspent_grains ?? 0), 0n);
        return { balanceGrains: total, source: "scruple-cash" };
      }
      const raw =
        res.unspent_grains ??
        res.spendable_grains ??
        res.total_grains ??
        res.balance_grains ??
        res.amount_grains ??
        0;
      return { balanceGrains: BigInt(raw), source: "scruple-cash" };
    });
  }

  async checkTokenSpent(bearerNote: string): Promise<boolean> {
    return checkScashTokenSpentOnMint(this.mintUrl, bearerNote);
  }
}

export function createMintClient(config: AppConfig): MintClient {
  if (config.mintMode === "live") {
    if (config.scrupleCashBin && existsSync(config.scrupleCashBin)) {
      return new ScrupleCashCliClient({
        binPath: config.scrupleCashBin,
        walletDir: config.scrupleWalletDir,
        network: config.network,
        mintUrl: config.mintUrl,
        federationId: config.federationId,
      });
    }
    return new LiveScrupleMintClient({
      baseUrl: config.mintUrl,
      network: config.network,
      federationId: config.federationId,
    });
  }
  return new MockMintClient(config.network, config.federationId);
}
