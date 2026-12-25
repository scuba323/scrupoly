import assert from "node:assert/strict";
import test from "node:test";
import { GameStore } from "../src/db/store.ts";
import {
  buildRoomSnapshot,
  concedeOrBankrupt,
  confirmPlayerBuyIn,
  createRoom,
  joinRoom,
  rollDice,
  startGame,
} from "../src/game/engine.ts";
import {
  deriveFairDiceRoll,
  deriveFairShuffle,
  sha256Hex,
} from "../src/game/fairness.ts";

const ALICE = "1".repeat(64);
const BOB = "2".repeat(64);

test("Provably-fair commit-reveal hides seed during match and verifies every roll after finish", () => {
  const store = new GameStore(":memory:");
  try {
    const { room } = createRoom(store, {
      hostPubkey: ALICE,
      hostDisplayName: "Alice",
      buyInGrains: 1_500_000n,
      maxPlayers: 2,
    });
    joinRoom(store, { roomCode: room.code, pubkey: BOB, displayName: "Bob" });
    confirmPlayerBuyIn(store, { roomId: room.id, pubkey: ALICE, amountGrains: 1_500_000n, noteHash: "f1" });
    confirmPlayerBuyIn(store, { roomId: room.id, pubkey: BOB, amountGrains: 1_500_000n, noteHash: "f2" });

    // Commitment visible in LOBBY, secret seed hidden!
    let snap = buildRoomSnapshot(store, room.id);
    assert.ok(snap.room.fairness?.serverSeedHash);
    assert.equal(snap.room.fairness?.serverSeed, null);
    assert.equal(snap.room.fairness?.revealed, false);

    startGame(store, room.id, ALICE);

    // Roll 3 real fair rolls (no override)
    rollDice(store, room.id, ALICE);
    snap = buildRoomSnapshot(store, room.id);
    assert.equal(snap.room.fairness?.revealed, false);
    assert.equal(snap.room.fairness?.serverSeed, null);
    assert.equal(snap.room.fairness?.rolls.length, 1);

    // End match -> secret serverSeed is revealed!
    concedeOrBankrupt(store, room.id, BOB, "CONCEDE");
    snap = buildRoomSnapshot(store, room.id);
    assert.equal(snap.room.fairness?.revealed, true);
    const revealedSeed = snap.room.fairness!.serverSeed!;
    assert.ok(revealedSeed);
    assert.equal(sha256Hex(revealedSeed), snap.room.fairness!.serverSeedHash);

    // Recompute roll #0 independently and verify exact match
    const clientSeed = snap.room.fairness!.clientSeed!;
    const r0 = snap.room.fairness!.rolls[0];
    const [d1, d2] = deriveFairDiceRoll(revealedSeed, clientSeed, r0.nonce);
    assert.equal(d1, r0.d1);
    assert.equal(d2, r0.d2);

    // Recompute deck shuffle deterministically and verify it matches stored order
    const rawRoom = store.getRoomById(room.id)!;
    const expectedChance = deriveFairShuffle(revealedSeed, clientSeed, "chance", rawRoom.chanceDeckOrder.length);
    const expectedChest = deriveFairShuffle(revealedSeed, clientSeed, "chest", rawRoom.chestDeckOrder.length);
    assert.deepEqual(rawRoom.chanceDeckOrder, expectedChance);
    assert.deepEqual(rawRoom.chestDeckOrder, expectedChest);
  } finally {
    store.close();
  }
});
