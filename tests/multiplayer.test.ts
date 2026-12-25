import assert from "node:assert/strict";
import test from "node:test";
import { GameStore } from "../src/db/store.ts";
import {
  buildHouse,
  buyPendingProperty,
  concedeOrBankrupt,
  confirmPlayerBuyIn,
  createRoom,
  endTurn,
  joinRoom,
  passAuction,
  passPendingProperty,
  payJailFine,
  payPendingDebt,
  placeAuctionBid,
  resolveAbandonedRoom,
  rollDice,
  startGame,
  useJailCard,
} from "../src/game/engine.ts";
import { getAccountBalance, verifyLedgerConservation } from "../src/game/ledger.ts";

const P1 = "1".repeat(64);
const P2 = "2".repeat(64);
const P3 = "3".repeat(64);
const P4 = "4".repeat(64);
const NAMES = [
  [P1, "Alice"],
  [P2, "Bob"],
  [P3, "Carol"],
  [P4, "Dave"],
] as const;

function setupFourPlayerGame(store: GameStore, buyIn = 1_500_000n) {
  const { room } = createRoom(store, {
    hostPubkey: P1,
    hostDisplayName: "Alice",
    buyInGrains: buyIn,
    maxPlayers: 4,
    houseRules: {
      freeParkingPot: true,
      doubleOnGo: true,
      auctionsOnPass: true,
      doublesExtraRoll: true,
      evenBuildRequired: true,
      autoOpenDeed: true,
      noRentInJail: false,
    },
  });
  for (const [pk, name] of NAMES.slice(1)) {
    joinRoom(store, { roomCode: room.code, pubkey: pk, displayName: name });
  }
  for (const [pk] of NAMES) {
    confirmPlayerBuyIn(store, {
      roomId: room.id,
      pubkey: pk,
      amountGrains: buyIn,
      noteHash: `note_${pk.slice(0, 6)}`,
    });
  }
  startGame(store, room.id, P1);
  return room.id;
}

test("4-player game with auctions, Free Parking pot, rage-quit concede, and exact pool settlement", () => {
  const store = new GameStore(":memory:");
  try {
    const buyIn = 1_500_000n;
    const roomId = setupFourPlayerGame(store, buyIn);

    for (let step = 0; step < 80; step++) {
      const room = store.getRoomById(roomId)!;
      if (room.status !== "ACTIVE") break;

      const players = store.getPlayers(roomId);
      const current = players[room.currentTurnIndex];

      // Simulate Carol rage-quitting mid-game on step 25
      if (step === 25 && !current.conceded && !current.bankrupt) {
        concedeOrBankrupt(store, roomId, P3, "CONCEDE");
        const checkMid = verifyLedgerConservation(store, roomId);
        assert.equal(checkMid.ok, true, checkMid.errors.join("; "));
        continue;
      }

      if (room.turnPhase === "ROLL") {
        if (current.inJail && current.getOutOfJailCards > 0) {
          useJailCard(store, roomId, current.pubkey);
        } else if (current.inJail && getAccountBalance(store, roomId, current.pubkey) >= 50_000n && step % 3 === 0) {
          payJailFine(store, roomId, current.pubkey);
        }
        rollDice(store, roomId, current.pubkey);
      } else if (room.turnPhase === "BUY_OR_PASS") {
        const bal = getAccountBalance(store, roomId, current.pubkey);
        if (bal >= 400_000n && step % 2 === 0) {
          buyPendingProperty(store, roomId, current.pubkey);
        } else {
          passPendingProperty(store, roomId, current.pubkey);
        }
      } else if (room.turnPhase === "AUCTION" && room.auction) {
        const active = players.filter((p) => !p.bankrupt && !p.conceded && !room.auction!.passedPubkeys.includes(p.pubkey));
        const bidder = active.find((p) => p.pubkey !== room.auction!.highestBidderPubkey);
        if (bidder) {
          const nextBid = BigInt(room.auction.highestBidGrains) + 10_000n;
          const bal = getAccountBalance(store, roomId, bidder.pubkey);
          if (bal >= nextBid && nextBid <= 120_000n) {
            placeAuctionBid(store, roomId, bidder.pubkey, nextBid);
          } else {
            passAuction(store, roomId, bidder.pubkey);
          }
        }
      } else if (room.turnPhase === "DEBT_RESOLUTION") {
        const bal = getAccountBalance(store, roomId, current.pubkey);
        if (bal >= room.pendingDebtGrains) {
          payPendingDebt(store, roomId, current.pubkey);
        } else {
          concedeOrBankrupt(store, roomId, current.pubkey, "BANKRUPT");
        }
      } else if (room.turnPhase === "END_TURN") {
        // Attempt building if player happens to own a full set
        const props = store.getProperties(roomId).filter((p) => p.ownerPubkey === current.pubkey && !p.mortgaged && p.houses < 5);
        for (const pr of props) {
          try {
            buildHouse(store, roomId, current.pubkey, pr.spaceIndex);
            break;
          } catch {
            // not a full set or insufficient cash / even build
          }
        }
        endTurn(store, roomId, current.pubkey);
      }

      const check = verifyLedgerConservation(store, roomId);
      assert.equal(check.ok, true, `Conservation failed on step ${step}: ${check.errors.join("; ")}`);
    }

    // If still active after 80 steps, simulate inactivity timeout abandonment resolution
    if (store.getRoomById(roomId)!.status === "ACTIVE") {
      resolveAbandonedRoom(store, roomId);
    }

    const finalRoom = store.getRoomById(roomId)!;
    assert.equal(finalRoom.status, "FINISHED");

    const settlements = store.getSettlements(roomId);
    assert.equal(settlements.length, 4);
    const totalPayout = settlements.reduce((acc, s) => acc + s.amountGrains, 0n);
    assert.equal(totalPayout, buyIn * 4n, "Sum of 4-player payouts must equal exact buy-in pool!");

    const finalCheck = verifyLedgerConservation(store, roomId);
    assert.equal(finalCheck.ok, true, finalCheck.errors.join("; "));
  } finally {
    store.close();
  }
});
