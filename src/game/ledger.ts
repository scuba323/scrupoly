/**
 * Authoritative server-side append-only ledger.
 *
 * Every transaction (buy-in, purchase, rent, tax, pass-go, card, houses,
 * mortgage, trade, bankruptcy, refund, settlement) is recorded as an immutable
 * directed transfer `(fromAccount -> toAccount, amountGrains)`.
 *
 * Conservation Invariant:
 *   Sum of all account balances (including BANK) === Sum of all BUY_IN entries
 *   minus REFUND/SETTLEMENT_OUT entries (i.e. always equals 0 if POOL_EXTERNAL
 *   is included!).
 *
 * Player balances are ALWAYS derived from ledger entries and NEVER allowed
 * to go negative. BANK is allowed to go negative during gameplay (e.g. from
 * Pass-GO salaries and Chance credits) and is reconciled proportionally during
 * end-game settlement so the payout pool always equals total player buy-ins
 * with zero platform float required.
 */

import type { GameStore } from "../db/store.ts";
import type { LedgerEntry, LedgerEntryType } from "../types.ts";

export const BANK_ACCOUNT = "BANK";
export const FREE_PARKING_ACCOUNT = "FREE_PARKING";
export const POOL_EXTERNAL_ACCOUNT = "POOL_EXTERNAL";

export class LedgerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LedgerError";
  }
}

export function isSystemAccount(account: string): boolean {
  return account === BANK_ACCOUNT || account === FREE_PARKING_ACCOUNT || account === POOL_EXTERNAL_ACCOUNT;
}

export function computeBalancesFromEntries(entries: readonly LedgerEntry[]): Map<string, bigint> {
  const balances = new Map<string, bigint>();
  for (const e of entries) {
    balances.set(e.fromAccount, (balances.get(e.fromAccount) ?? 0n) - e.amountGrains);
    balances.set(e.toAccount, (balances.get(e.toAccount) ?? 0n) + e.amountGrains);
  }
  return balances;
}

export function getRoomBalances(store: GameStore, roomId: string): Map<string, bigint> {
  return computeBalancesFromEntries(store.getLedgerEntries(roomId));
}

export function getAccountBalance(store: GameStore, roomId: string, account: string): bigint {
  return getRoomBalances(store, roomId).get(account) ?? 0n;
}

/**
 * Verify conservation invariant across a room's append-only ledger:
 *   - Every entry has amountGrains > 0 and distinct from/to accounts
 *   - Sum of all accounts including BANK and POOL_EXTERNAL === 0n
 *   - Sum of all non-external accounts (players + BANK) === totalBuyIns - totalOutflows
 *   - No player account has a negative balance
 */
export function verifyLedgerConservation(store: GameStore, roomId: string): {
  ok: boolean;
  totalBuyIns: bigint;
  totalOutflows: bigint;
  bankBalance: bigint;
  freeParkingBalance: bigint;
  playerBalancesSum: bigint;
  totalAccounted: bigint;
  expectedPool: bigint;
  errors: string[];
} {
  const entries = store.getLedgerEntries(roomId);
  const errors: string[] = [];
  let totalBuyIns = 0n;
  let totalOutflows = 0n;

  for (const e of entries) {
    if (e.amountGrains <= 0n) {
      errors.push(`Entry #${e.seq} has non-positive amount: ${e.amountGrains}`);
    }
    if (e.fromAccount === e.toAccount) {
      errors.push(`Entry #${e.seq} is a self-transfer on ${e.fromAccount}`);
    }
    if (e.entryType === "BUY_IN" && e.fromAccount === POOL_EXTERNAL_ACCOUNT) {
      totalBuyIns += e.amountGrains;
    }
    if (
      (e.entryType === "REFUND" || e.entryType === "SETTLEMENT_OUT") &&
      e.toAccount === POOL_EXTERNAL_ACCOUNT
    ) {
      totalOutflows += e.amountGrains;
    }
  }

  const balances = computeBalancesFromEntries(entries);
  let zeroSumCheck = 0n;
  let playerBalancesSum = 0n;
  const bankBalance = balances.get(BANK_ACCOUNT) ?? 0n;
  const freeParkingBalance = balances.get(FREE_PARKING_ACCOUNT) ?? 0n;

  for (const [account, bal] of balances.entries()) {
    zeroSumCheck += bal;
    if (isSystemAccount(account)) continue;
    if (bal < 0n) {
      errors.push(`Player account ${account} has negative balance: ${bal}`);
    }
    playerBalancesSum += bal;
  }

  if (zeroSumCheck !== 0n) {
    errors.push(`Double-entry sum is non-zero: ${zeroSumCheck}`);
  }

  const totalAccounted = playerBalancesSum + bankBalance + freeParkingBalance;
  const expectedPool = totalBuyIns - totalOutflows;
  if (totalAccounted !== expectedPool) {
    errors.push(`Conservation mismatch: players+bank+pot (${totalAccounted}) != pool (${expectedPool})`);
  }

  return {
    ok: errors.length === 0,
    totalBuyIns,
    totalOutflows,
    bankBalance,
    freeParkingBalance,
    playerBalancesSum,
    totalAccounted,
    expectedPool,
    errors,
  };
}

/**
 * Append a validated transfer entry to the room's ledger.
 * Rejects non-positive amounts, self-transfers, and any transfer that would
 * drive a non-system player account balance below zero.
 */
export function appendLedgerEntry(
  store: GameStore,
  params: {
    roomId: string;
    entryType: LedgerEntryType;
    fromAccount: string;
    toAccount: string;
    amountGrains: bigint;
    memo: string;
    idempotencyKey?: string | null;
  },
): LedgerEntry {
  if (params.amountGrains <= 0n) {
    throw new LedgerError(`Ledger amount must be positive, got ${params.amountGrains}`);
  }
  if (params.fromAccount === params.toAccount) {
    throw new LedgerError(`Cannot transfer from ${params.fromAccount} to itself`);
  }

  // Validate non-negative balance invariant for player accounts
  if (!isSystemAccount(params.fromAccount)) {
    const current = getAccountBalance(store, params.roomId, params.fromAccount);
    if (current < params.amountGrains) {
      throw new LedgerError(
        `Insufficient balance for ${params.fromAccount}: have ${current}, need ${params.amountGrains}`,
      );
    }
  }

  const seq = store.getNextLedgerSeq(params.roomId);
  return store.insertLedgerEntry({
    roomId: params.roomId,
    seq,
    entryType: params.entryType,
    fromAccount: params.fromAccount,
    toAccount: params.toAccount,
    amountGrains: params.amountGrains,
    memo: params.memo,
    idempotencyKey: params.idempotencyKey ?? null,
    createdAt: Math.floor(Date.now() / 1000),
  });
}
