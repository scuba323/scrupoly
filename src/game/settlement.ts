/**
 * End-game settlement and unstarted-room refund computation.
 *
 * Core money-flow invariant (from idea.md):
 *   - Each match's payout pool equals the exact sum of confirmed player buy-ins.
 *   - The house bank is never pre-funded and the platform takes zero float.
 *   - During gameplay, internal Pass-GO / Chance credits or Tax / Purchase debits
 *     may move BANK above or below zero, so at game end we redistribute the exact
 *     buy-in pool proportionally across players' positive final balances using
 *     exact integer math + largest-remainder allocation.
 *   - `sum(payouts) === totalBuyIns` ALWAYS holds to the exact grain!
 */

import { randomBytes } from "node:crypto";
import type { GameStore } from "../db/store.ts";
import type { MintClient } from "../mint/client.ts";
import { SCRUPLE_CONSTANTS, isValidScrupleAddress, type ScrupleNetwork } from "../config.ts";
import type { SettlementRecord } from "../types.ts";
import {
  appendLedgerEntry,
  BANK_ACCOUNT,
  getRoomBalances,
  POOL_EXTERNAL_ACCOUNT,
  verifyLedgerConservation,
} from "./ledger.ts";
import { dollarsToGrains, getSpace } from "./board.ts";

export interface ComputedPayout {
  pubkey: string;
  rawBalanceGrains: bigint;
  payoutGrains: bigint;
}

/**
 * Pure exact-integer largest-remainder redistribution.
 * Guarantees sum(result.payoutGrains) === poolGrains whenever sum(rawBalances) > 0.
 * If every player ended with 0 balance (e.g. edge case), splits poolGrains equally
 * among all participating pubkeys.
 */
export function computeProportionalPayouts(
  playerBalances: ReadonlyArray<{ pubkey: string; balanceGrains: bigint }>,
  poolGrains: bigint,
): ComputedPayout[] {
  if (playerBalances.length === 0) return [];
  if (poolGrains === 0n) {
    return playerBalances.map((p) => ({
      pubkey: p.pubkey,
      rawBalanceGrains: p.balanceGrains < 0n ? 0n : p.balanceGrains,
      payoutGrains: 0n,
    }));
  }

  const sanitized = playerBalances.map((p) => ({
    pubkey: p.pubkey,
    raw: p.balanceGrains > 0n ? p.balanceGrains : 0n,
  }));
  const totalPositive = sanitized.reduce((acc, p) => acc + p.raw, 0n);

  if (totalPositive === 0n) {
    const share = poolGrains / BigInt(sanitized.length);
    let rem = poolGrains % BigInt(sanitized.length);
    return sanitized.map((p) => {
      const extra = rem > 0n ? 1n : 0n;
      if (rem > 0n) rem -= 1n;
      return { pubkey: p.pubkey, rawBalanceGrains: 0n, payoutGrains: share + extra };
    });
  }

  const withRemainders = sanitized.map((p, idx) => {
    const numerator = p.raw * poolGrains;
    const quotient = numerator / totalPositive;
    const remainder = numerator % totalPositive;
    return { idx, pubkey: p.pubkey, raw: p.raw, payout: quotient, remainder };
  });

  const allocated = withRemainders.reduce((acc, r) => acc + r.payout, 0n);
  let leftover = poolGrains - allocated;

  // Distribute leftover grains to the highest remainders (deterministic tie-break by pubkey)
  const ranked = [...withRemainders].sort((a, b) => {
    if (a.remainder !== b.remainder) return b.remainder > a.remainder ? 1 : -1;
    return a.pubkey.localeCompare(b.pubkey);
  });

  for (let i = 0; leftover > 0n && i < ranked.length; i++) {
    ranked[i].payout += 1n;
    leftover -= 1n;
  }

  // Restore original order
  withRemainders.sort((a, b) => a.idx - b.idx);
  return withRemainders.map((r) => ({
    pubkey: r.pubkey,
    rawBalanceGrains: r.raw,
    payoutGrains: r.payout,
  }));
}

/**
 * Finalize settlements for a FINISHED room.
 * Verifies ledger conservation before creating settlement rows.
 * Idempotent: returns existing settlements if already generated.
 */
export function generateRoomSettlements(store: GameStore, roomId: string): {
  conservationOk: boolean;
  totalPoolGrains: bigint;
  totalPayoutsGrains: bigint;
  settlements: SettlementRecord[];
} {
  const allExisting = store.getSettlements(roomId);
  const existingSettlements = allExisting.filter((s) => s.payoutType === "SETTLEMENT");
  if (existingSettlements.length > 0) {
    const sum = existingSettlements.reduce((acc, s) => acc + s.amountGrains, 0n);
    return {
      conservationOk: true,
      totalPoolGrains: sum,
      totalPayoutsGrains: sum,
      settlements: allExisting,
    };
  }

  const check = verifyLedgerConservation(store, roomId);
  if (!check.ok) {
    throw new Error(`Ledger conservation check failed before settlement: ${check.errors.join("; ")}`);
  }

  // Exclude any unclaimed lobby REFUND rows so a leaver's refund is never
  // double-distributed to the remaining match players.
  const ledgerKeys = new Set(
    store
      .getLedgerEntries(roomId)
      .map((e) => e.idempotencyKey)
      .filter((k): k is string => Boolean(k)),
  );
  const unclaimedRefundsGrains = allExisting
    .filter((s) => s.payoutType === "REFUND" && !ledgerKeys.has(`payout:${s.id}`))
    .reduce((acc, s) => acc + s.amountGrains, 0n);

  const room = store.getRoomById(roomId);
  const properties = store.getProperties(roomId);
  const players = store.getPlayers(roomId).filter((p) => p.buyInStatus === "CONFIRMED");
  const balances = getRoomBalances(store, roomId);
  const rawList = players.map((p) => {
    if (p.bankrupt || p.conceded) {
      return { pubkey: p.pubkey, balanceGrains: 0n };
    }
    const cash = balances.get(p.pubkey) ?? 0n;
    let propValue = 0n;
    if (room) {
      for (const prop of properties) {
        if (prop.ownerPubkey !== p.pubkey) continue;
        const sp = getSpace(prop.spaceIndex);
        if (sp.priceDollars) {
          propValue += dollarsToGrains(
            prop.mortgaged ? Math.floor(sp.priceDollars / 2) : sp.priceDollars,
            room.grainsPerDollar,
          );
        }
        if (sp.houseCostDollars && prop.houses > 0) {
          propValue += dollarsToGrains(prop.houses * Math.floor(sp.houseCostDollars / 2), room.grainsPerDollar);
        }
      }
    }
    return { pubkey: p.pubkey, balanceGrains: cash + propValue };
  });

  const poolGrains =
    check.expectedPool > unclaimedRefundsGrains ? check.expectedPool - unclaimedRefundsGrains : 0n;
  const payouts = computeProportionalPayouts(rawList, poolGrains);
  const totalPayoutsGrains = payouts.reduce((acc, p) => acc + p.payoutGrains, 0n);

  if (totalPayoutsGrains !== poolGrains) {
    throw new Error(
      `Settlement conservation error: payouts (${totalPayoutsGrains}) != buy-in pool (${poolGrains})`,
    );
  }

  const now = Math.floor(Date.now() / 1000);
  const created: SettlementRecord[] = [];

  for (const payout of payouts) {
    const record: SettlementRecord = {
      id: `stl_${randomBytes(10).toString("hex")}`,
      roomId,
      pubkey: payout.pubkey,
      amountGrains: payout.payoutGrains,
      payoutType: "SETTLEMENT",
      status: payout.payoutGrains === 0n ? "CONFIRMED" : "PENDING",
      method: null,
      destinationAddress: null,
      mintQuoteId: null,
      bearerNote: null,
      txid: null,
      errorMessage: null,
      createdAt: now,
      updatedAt: now,
    };
    store.insertSettlement(record);
    created.push(record);
  }

  store.addLog(
    roomId,
    null,
    `Settlement finalized: ${payouts.length} player record(s), pool conserved at ${poolGrains} grains.`,
  );

  return {
    conservationOk: true,
    totalPoolGrains: poolGrains,
    totalPayoutsGrains,
    settlements: store.getSettlements(roomId),
  };
}

/**
 * Generate full buy-in refunds when a room is cancelled before starting.
 */
export function generateLobbyRefunds(store: GameStore, roomId: string): SettlementRecord[] {
  const players = store.getPlayers(roomId).filter((p) => p.buyInStatus === "CONFIRMED");
  const now = Math.floor(Date.now() / 1000);

  for (const p of players) {
    const record: SettlementRecord = {
      id: `rfd_${randomBytes(10).toString("hex")}`,
      roomId,
      pubkey: p.pubkey,
      amountGrains: p.buyInGrains,
      payoutType: "REFUND",
      status: "PENDING",
      method: null,
      destinationAddress: null,
      mintQuoteId: null,
      bearerNote: null,
      txid: null,
      errorMessage: null,
      createdAt: now,
      updatedAt: now,
    };
    store.insertSettlement(record);
    p.buyInStatus = "REFUNDED";
    store.updatePlayer(p);
  }

  store.addLog(roomId, null, `Room cancelled before start. Issued ${players.length} full buy-in refund(s).`);
  return store.getSettlements(roomId);
}

/**
 * Execute a player's payout claim (either as a fresh `scashA...` bearer note
 * or as a confirmation-gated L1 melt to a Scruple Bech32m address).
 */
export async function claimSettlementPayout(params: {
  store: GameStore;
  mint: MintClient;
  network: ScrupleNetwork;
  roomId: string;
  pubkey: string;
  method: "ECASH_NOTE" | "L1_MELT";
  destinationAddress?: string;
}): Promise<SettlementRecord> {
  const { store, mint, network, roomId, pubkey, method, destinationAddress } = params;
  const settlements = store.getSettlements(roomId).filter((s) => s.pubkey === pubkey);
  if (settlements.length === 0) {
    throw new Error("No settlement or refund record found for your pubkey in this room");
  }
  const settlement = settlements[0];
  if (settlement.amountGrains === 0n) {
    throw new Error("Nothing to claim: final payout is 0 grains");
  }
  if (settlement.status === "CLAIMED" || settlement.status === "CONFIRMED" || settlement.status === "MELT_PENDING") {
    return settlement;
  }
  if (settlement.status === "PROCESSING") {
    throw new Error("Payout claim is already in progress. Please wait and refresh.");
  }
  if (settlement.status === "FAILED") {
    throw new Error(
      "Previous payout attempt failed and requires operator review before retrying.",
    );
  }

  if (method === "L1_MELT") {
    if (!destinationAddress || !isValidScrupleAddress(destinationAddress, network)) {
      throw new Error(`A valid Scruple ${network} address is required for L1 melt payout`);
    }
  }

  const trimmedDestination = destinationAddress?.trim() ?? null;
  if (!store.claimSettlementTransition(settlement.id, method, trimmedDestination)) {
    const latest = store.getSettlementById(settlement.id);
    if (
      latest &&
      (latest.status === "CLAIMED" || latest.status === "CONFIRMED" || latest.status === "MELT_PENDING")
    ) {
      return latest;
    }
    throw new Error("Payout claim is already in progress or unavailable.");
  }
  settlement.status = "PROCESSING";
  settlement.method = method;
  settlement.destinationAddress = trimmedDestination;
  settlement.errorMessage = null;

  let meltFeeReserveGrains = 0n;
  let netMeltGrains = settlement.amountGrains;
  if (method === "L1_MELT") {
    if (mint.getFees) {
      try {
        const fees = await mint.getFees();
        meltFeeReserveGrains = fees.meltFeeReserveGrains > 0n ? fees.meltFeeReserveGrains : 0n;
      } catch {
        meltFeeReserveGrains = 0n;
      }
    }
    netMeltGrains = settlement.amountGrains - meltFeeReserveGrains;
    if (netMeltGrains < SCRUPLE_CONSTANTS.DUST_FLOOR_GRAINS) {
      // No mint/wallet side effect has occurred yet, so safely revert to PENDING
      store.revertSettlementToPending(settlement.id);
      const feeNote =
        meltFeeReserveGrains > 0n ? ` after the ${meltFeeReserveGrains} grain network fee reserve` : "";
      throw new Error(
        `Payout (${settlement.amountGrains} grains${feeNote}) is below the L1 dust floor (${SCRUPLE_CONSTANTS.DUST_FLOOR_GRAINS} grains). Claim as an eCash note instead.`,
      );
    }
  }

  try {
    if (method === "ECASH_NOTE") {
      // Top up outgoing bearer note by the mint's swap fee (covered by the server wallet float)
      // so the recipient receives the exact full settlement amount after swapping on receipt.
      let swapFeeGrains = 0n;
      if (mint.getFees) {
        try {
          const fees = await mint.getFees();
          swapFeeGrains = fees.swapFeeGrains > 0n ? fees.swapFeeGrains : 0n;
        } catch {
          swapFeeGrains = 0n;
        }
      }
      const issued = await mint.issuePayoutNote(
        settlement.amountGrains + swapFeeGrains,
        `${settlement.payoutType}:${roomId}:${pubkey.slice(0, 12)}`,
      );
      settlement.bearerNote = issued.bearerNote;
      settlement.status = "CLAIMED";
      store.updateSettlement(settlement);
    } else {
      const melt = await mint.meltToAddress(
        netMeltGrains,
        destinationAddress!.trim(),
        "batched",
      );
      settlement.mintQuoteId = melt.quoteId || null;
      settlement.txid = melt.txid;
      settlement.status = melt.status === "CONFIRMED" ? "CONFIRMED" : "MELT_PENDING";
      store.updateSettlement(settlement);
    }

    // Record payout exit in the append-only ledger so pool accounts stay reconciled.
    const balances = getRoomBalances(store, roomId);
    const fromAccount =
      (balances.get(pubkey) ?? 0n) >= settlement.amountGrains ? pubkey : BANK_ACCOUNT;
    const feeMemo =
      method === "L1_MELT" && meltFeeReserveGrains > 0n
        ? ` [net ${netMeltGrains} gr + ${meltFeeReserveGrains} gr melt fee reserve]`
        : "";
    appendLedgerEntry(store, {
      roomId,
      entryType: settlement.payoutType === "REFUND" ? "REFUND" : "SETTLEMENT_OUT",
      fromAccount,
      toAccount: POOL_EXTERNAL_ACCOUNT,
      amountGrains: settlement.amountGrains,
      memo: `${settlement.payoutType} claimed via ${method} (${settlement.id})${feeMemo}`,
      idempotencyKey: `payout:${settlement.id}`,
    });

    const logAmt =
      method === "L1_MELT" && meltFeeReserveGrains > 0n
        ? `${netMeltGrains} grains net + ${meltFeeReserveGrains} grains fee reserve`
        : `${settlement.amountGrains} grains`;
    store.addLog(
      roomId,
      pubkey,
      `Player ${pubkey.slice(0, 8)}… claimed ${settlement.payoutType.toLowerCase()} (${logAmt}) via ${method}.`,
    );
    return settlement;
  } catch (err) {
    settlement.status = "FAILED";
    settlement.errorMessage = err instanceof Error ? err.message : "Payout failed";
    store.updateSettlement(settlement);
    throw err;
  }
}
