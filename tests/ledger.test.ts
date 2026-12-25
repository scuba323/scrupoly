import assert from "node:assert/strict";
import test from "node:test";
import { GameStore } from "../src/db/store.ts";
import { createRoom, joinRoom, confirmPlayerBuyIn } from "../src/game/engine.ts";
import {
  appendLedgerEntry,
  BANK_ACCOUNT,
  getAccountBalance,
  LedgerError,
  verifyLedgerConservation,
} from "../src/game/ledger.ts";

const ALICE = "a".repeat(64);
const BOB = "b".repeat(64);

test("Ledger preserves conservation invariant across buy-ins, rents, and bank credits", () => {
  const store = new GameStore(":memory:");
  try {
    const { room } = createRoom(store, {
      hostPubkey: ALICE,
      buyInGrains: 1_500_000n,
      maxPlayers: 2,
    });
    joinRoom(store, { roomCode: room.code, pubkey: BOB });
    confirmPlayerBuyIn(store, {
      roomId: room.id,
      pubkey: ALICE,
      amountGrains: 1_500_000n,
      noteHash: "hash1",
    });
    confirmPlayerBuyIn(store, {
      roomId: room.id,
      pubkey: BOB,
      amountGrains: 1_500_000n,
      noteHash: "hash2",
    });

    // Pass GO credit from bank
    appendLedgerEntry(store, {
      roomId: room.id,
      entryType: "PASS_GO",
      fromAccount: BANK_ACCOUNT,
      toAccount: ALICE,
      amountGrains: 200_000n,
      memo: "Pass GO",
    });

    // Rent payment from Bob to Alice
    appendLedgerEntry(store, {
      roomId: room.id,
      entryType: "RENT",
      fromAccount: BOB,
      toAccount: ALICE,
      amountGrains: 150_000n,
      memo: "Rent",
    });

    assert.equal(getAccountBalance(store, room.id, ALICE), 1_850_000n);
    assert.equal(getAccountBalance(store, room.id, BOB), 1_350_000n);
    assert.equal(getAccountBalance(store, room.id, BANK_ACCOUNT), -200_000n);

    const check = verifyLedgerConservation(store, room.id);
    assert.equal(check.ok, true, check.errors.join("; "));
    assert.equal(check.totalBuyIns, 3_000_000n);
    assert.equal(check.totalAccounted, 3_000_000n);
  } finally {
    store.close();
  }
});

test("Ledger rejects negative player balance and non-positive or self transfers", () => {
  const store = new GameStore(":memory:");
  try {
    const { room } = createRoom(store, {
      hostPubkey: ALICE,
      buyInGrains: 100_000n,
    });
    confirmPlayerBuyIn(store, {
      roomId: room.id,
      pubkey: ALICE,
      amountGrains: 100_000n,
      noteHash: "h1",
    });

    assert.throws(
      () =>
        appendLedgerEntry(store, {
          roomId: room.id,
          entryType: "TAX",
          fromAccount: ALICE,
          toAccount: BANK_ACCOUNT,
          amountGrains: 100_001n,
          memo: "Overdraft attempt",
        }),
      LedgerError,
    );

    assert.throws(
      () =>
        appendLedgerEntry(store, {
          roomId: room.id,
          entryType: "TAX",
          fromAccount: ALICE,
          toAccount: BANK_ACCOUNT,
          amountGrains: 0n,
          memo: "Zero amount",
        }),
      LedgerError,
    );

    assert.throws(
      () =>
        appendLedgerEntry(store, {
          roomId: room.id,
          entryType: "TRADE",
          fromAccount: ALICE,
          toAccount: ALICE,
          amountGrains: 1_000n,
          memo: "Self transfer",
        }),
      LedgerError,
    );
  } finally {
    store.close();
  }
});
