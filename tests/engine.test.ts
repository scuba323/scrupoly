import assert from "node:assert/strict";
import test from "node:test";
import { GameStore } from "../src/db/store.ts";
import {
  BOARD_SIZE,
  BOARD_SPACES,
  CHANCE_CARDS,
  COMMUNITY_CHEST_CARDS,
  dollarsToGrains,
  getSpace,
} from "../src/game/board.ts";
import {
  acceptTrade,
  adminBankAdjust,
  adminForceEndTurn,
  buildColorSet,
  buildHouse,
  buildRoomSnapshot,
  buyPendingProperty,
  calculateRentGrains,
  cancelTrade,
  concedeOrBankrupt,
  confirmPlayerBuyIn,
  createRoom,
  endTurn,
  GameRuleError,
  joinRoom,
  leaveLobbyRoom,
  mortgageProperty,
  passAuction,
  passPendingProperty,
  payPendingDebt,
  placeAuctionBid,
  sellColorSet,
  syncTurnTimeoutStrikes,
  proposeTrade,
  rejectTrade,
  rollDice,
  startGame,
  updateHouseRules,
  useJailCard,
} from "../src/game/engine.ts";
import { FREE_PARKING_ACCOUNT, getAccountBalance, verifyLedgerConservation } from "../src/game/ledger.ts";

const ALICE = "1".repeat(64);
const BOB = "2".repeat(64);

function setupActiveTwoPlayerGame(store: GameStore) {
  const { room } = createRoom(store, {
    hostPubkey: ALICE,
    hostDisplayName: "Alice",
    buyInGrains: 1_500_000n,
    maxPlayers: 2,
  });
  joinRoom(store, { roomCode: room.code, pubkey: BOB, displayName: "Bob" });

  // Starting before buy-ins confirm must fail
  assert.throws(() => startGame(store, room.id, ALICE), GameRuleError);

  confirmPlayerBuyIn(store, {
    roomId: room.id,
    pubkey: ALICE,
    amountGrains: 1_500_000n,
    noteHash: "alice_note",
  });

  // Still cannot start with only one buy-in confirmed
  assert.throws(() => startGame(store, room.id, ALICE), GameRuleError);

  confirmPlayerBuyIn(store, {
    roomId: room.id,
    pubkey: BOB,
    amountGrains: 1_500_000n,
    noteHash: "bob_note",
  });

  startGame(store, room.id, ALICE);
  return room.id;
}

test("Board has exactly 40 unique spaces", () => {
  assert.equal(BOARD_SPACES.length, BOARD_SIZE);
  assert.equal(BOARD_SPACES[0].kind, "GO");
  assert.equal(BOARD_SPACES[10].kind, "JAIL");
  assert.equal(BOARD_SPACES[20].kind, "FREE_PARKING");
  assert.equal(BOARD_SPACES[30].kind, "GO_TO_JAIL");
  BOARD_SPACES.forEach((sp, i) => assert.equal(sp.index, i));
});

test("Property purchase, rent (base, monopoly, house, mortgage), and double-spend protection", () => {
  const store = new GameStore(":memory:");
  try {
    const roomId = setupActiveTwoPlayerGame(store);

    // Alice rolls 1 + 2 = 3 -> lands on Mempool Avenue (#3, BROWN, $60)
    rollDice(store, roomId, ALICE, [1, 2]);
    let room = store.getRoomById(roomId)!;
    assert.equal(room.turnPhase, "BUY_OR_PASS");
    assert.equal(room.pendingSpaceIndex, 3);

    buyPendingProperty(store, roomId, ALICE);
    assert.equal(getAccountBalance(store, roomId, ALICE), 1_440_000n);
    assert.equal(store.getProperty(roomId, 3)?.ownerPubkey, ALICE);

    // Trying to buy again must fail
    assert.throws(() => buyPendingProperty(store, roomId, ALICE), GameRuleError);
    endTurn(store, roomId, ALICE);

    // Bob rolls 1 + 2 = 3 -> pays base rent ($4 = 4,000 grains) to Alice
    rollDice(store, roomId, BOB, [1, 2]);
    assert.equal(getAccountBalance(store, roomId, BOB), 1_496_000n);
    assert.equal(getAccountBalance(store, roomId, ALICE), 1_444_000n);
    endTurn(store, roomId, BOB);

    // Test color monopoly rent doubling + house rent + mortgage 0 rent
    store.upsertProperty({ roomId, spaceIndex: 1, ownerPubkey: ALICE, houses: 0, mortgaged: false });
    room = store.getRoomById(roomId)!;
    const sp3 = getSpace(3);
    const prop3 = store.getProperty(roomId, 3)!;
    assert.equal(calculateRentGrains(store, room, sp3, prop3, 5), dollarsToGrains(8, room.grainsPerDollar));

    // Build 1 house on #1 and #3 (even building rule enforced)
    buildHouse(store, roomId, ALICE, 1);
    assert.throws(() => buildHouse(store, roomId, ALICE, 1), GameRuleError); // must build on #3 first
    buildHouse(store, roomId, ALICE, 3);
    const prop3H1 = store.getProperty(roomId, 3)!;
    assert.equal(calculateRentGrains(store, room, sp3, prop3H1, 5), dollarsToGrains(20, room.grainsPerDollar));

    // Railroad rent scaling: 2 railroads owned = $50
    store.upsertProperty({ roomId, spaceIndex: 5, ownerPubkey: ALICE, houses: 0, mortgaged: false });
    store.upsertProperty({ roomId, spaceIndex: 15, ownerPubkey: ALICE, houses: 0, mortgaged: false });
    assert.equal(
      calculateRentGrains(store, room, getSpace(5), store.getProperty(roomId, 5)!, 7),
      dollarsToGrains(50, room.grainsPerDollar),
    );

    // Mortgage railroad -> 0 rent
    mortgageProperty(store, roomId, ALICE, 5);
    assert.equal(
      calculateRentGrains(store, room, getSpace(5), store.getProperty(roomId, 5)!, 7),
      0n,
    );

    // Utility rent: 1 owned = 4x dice
    store.upsertProperty({ roomId, spaceIndex: 12, ownerPubkey: ALICE, houses: 0, mortgaged: false });
    assert.equal(
      calculateRentGrains(store, room, getSpace(12), store.getProperty(roomId, 12)!, 8),
      dollarsToGrains(32, room.grainsPerDollar),
    );

    // Conservation invariant still holds
    const check = verifyLedgerConservation(store, roomId);
    assert.equal(check.ok, true, check.errors.join("; "));
  } finally {
    store.close();
  }
});

test("Three consecutive doubles send player to Jail", () => {
  const store = new GameStore(":memory:");
  try {
    const roomId = setupActiveTwoPlayerGame(store);
    rollDice(store, roomId, ALICE, [2, 2]);
    // Space 4 is Network Fee Tax ($200) -> END_TURN
    endTurn(store, roomId, ALICE); // extra roll on doubles
    rollDice(store, roomId, ALICE, [3, 3]);
    endTurn(store, roomId, ALICE); // extra roll on doubles
    rollDice(store, roomId, ALICE, [1, 1]); // 3rd doubles -> Jail!

    const alice = store.getPlayer(roomId, ALICE)!;
    assert.equal(alice.inJail, true);
    assert.equal(alice.position, 10);
  } finally {
    store.close();
  }
});

test("Atomic player-to-player trading enforces ownership, houses, and conservation", () => {
  const store = new GameStore(":memory:");
  try {
    const roomId = setupActiveTwoPlayerGame(store);

    // Give Alice #1 (BROWN) and Bob #3 (BROWN) + #5 (Railroad)
    store.upsertProperty({ roomId, spaceIndex: 1, ownerPubkey: ALICE, houses: 0, mortgaged: false });
    store.upsertProperty({ roomId, spaceIndex: 3, ownerPubkey: BOB, houses: 0, mortgaged: false });
    store.upsertProperty({ roomId, spaceIndex: 5, ownerPubkey: BOB, houses: 0, mortgaged: true });

    // Empty trade rejected
    assert.throws(
      () => proposeTrade(store, roomId, ALICE, { toPubkey: BOB }),
      GameRuleError,
    );

    // Bob proposes trading #3 (BROWN) for Alice's #1? No, Alice wants #3 for 200,000 gr + #1 is kept so she gets monopoly!
    const trade = proposeTrade(store, roomId, ALICE, {
      toPubkey: BOB,
      offerCashGrains: 200_000n,
      offerProperties: [],
      requestProperties: [3],
      note: "Sell me Mempool Avenue!",
    });
    assert.equal(trade.status, "PENDING");

    // Overlapping second offer on #3 (should auto-cancel when first is accepted)
    const competing = proposeTrade(store, roomId, ALICE, {
      toPubkey: BOB,
      offerCashGrains: 100_000n,
      requestProperties: [3],
    });

    // Sender cannot accept their own trade
    assert.throws(() => acceptTrade(store, roomId, ALICE, trade.id), GameRuleError);

    // Bob accepts the trade
    acceptTrade(store, roomId, BOB, trade.id);

    assert.equal(store.getProperty(roomId, 3)?.ownerPubkey, ALICE);
    assert.equal(getAccountBalance(store, roomId, ALICE), 1_300_000n);
    assert.equal(getAccountBalance(store, roomId, BOB), 1_700_000n);
    assert.equal(store.getTradeById(trade.id)?.status, "ACCEPTED");
    assert.equal(store.getTradeById(competing.id)?.status, "CANCELLED");

    // Now Alice owns the BROWN monopoly and builds a house on #1
    buildHouse(store, roomId, ALICE, 1);

    // Cannot trade #3 while #1 in the same color group has a house
    assert.throws(
      () => proposeTrade(store, roomId, ALICE, { toPubkey: BOB, offerProperties: [3] }),
      GameRuleError,
    );

    // Mortgaged property (#5) can still be traded and keeps mortgaged status
    const railTrade = proposeTrade(store, roomId, BOB, {
      toPubkey: ALICE,
      offerProperties: [5],
      requestCashGrains: 50_000n,
    });
    rejectTrade(store, roomId, ALICE, railTrade.id);
    assert.equal(store.getTradeById(railTrade.id)?.status, "REJECTED");

    const cancelable = proposeTrade(store, roomId, BOB, {
      toPubkey: ALICE,
      offerProperties: [5],
      requestCashGrains: 50_000n,
    });
    cancelTrade(store, roomId, BOB, cancelable.id);
    assert.equal(store.getTradeById(cancelable.id)?.status, "CANCELLED");

    // Ledger conservation strictly preserved!
    const check = verifyLedgerConservation(store, roomId);
    assert.equal(check.ok, true, check.errors.join("; "));
  } finally {
    store.close();
  }
});

test("Chance 'Go back 3 spaces' from #36 triggers Community Chest #33", () => {
  const store = new GameStore(":memory:");
  try {
    const roomId = setupActiveTwoPlayerGame(store);
    const room = store.getRoomById(roomId)!;

    // Force top Chance card = "Go back 3 spaces." and top Community Chest = "Bank error in your favor. Collect 𝕄200."
    const goBackIdx = CHANCE_CARDS.findIndex((c) => c.effect.kind === "MOVE_BACK");
    const bankErrIdx = COMMUNITY_CHEST_CARDS.findIndex(
      (c) => c.effect.kind === "CREDIT" && c.effect.amountDollars === 200,
    );
    assert.ok(goBackIdx >= 0);
    assert.ok(bankErrIdx >= 0);

    room.chanceDeckOrder[0] = goBackIdx;
    room.chanceDeckPos = 0;
    room.chestDeckOrder[0] = bankErrIdx;
    room.chestDeckPos = 0;
    store.updateRoom(room);

    // Place Alice on #32 and roll 2 + 2 = 4 -> #36 (Chance) -> back 3 -> #33 (Community Chest)
    const alice = store.getPlayer(roomId, ALICE)!;
    alice.position = 32;
    store.updatePlayer(alice);

    const beforeBal = getAccountBalance(store, roomId, ALICE);
    rollDice(store, roomId, ALICE, [2, 2]);

    const afterAlice = store.getPlayer(roomId, ALICE)!;
    const afterRoom = store.getRoomById(roomId)!;
    assert.equal(afterAlice.position, 33);
    assert.equal(getAccountBalance(store, roomId, ALICE), beforeBal + 200_000n);
    assert.match(afterRoom.lastCardText ?? "", /Chance:/);
    assert.match(afterRoom.lastCardText ?? "", /Community Chest:/);

    const cardEvents = afterRoom.lastEvents.filter((e) => e.kind === "CARD");
    assert.equal(cardEvents.length, 2);
    assert.equal(cardEvents[0].deckType, "CHANCE");
    assert.equal(cardEvents[1].deckType, "COMMUNITY_CHEST");

    const check = verifyLedgerConservation(store, roomId);
    assert.equal(check.ok, true, check.errors.join("; "));
  } finally {
    store.close();
  }
});

test("House rules: Free Parking pot, Double on GO, noRentInJail, doublesExtraRoll, evenBuildRequired", () => {
  const store = new GameStore(":memory:");
  try {
    const { room } = createRoom(store, {
      hostPubkey: ALICE,
      hostDisplayName: "Alice",
      buyInGrains: 1_500_000n,
      maxPlayers: 2,
      houseRules: {
        freeParkingPot: true,
        doubleOnGo: true,
        doublesExtraRoll: false,
        noRentInJail: true,
        evenBuildRequired: false,
        autoOpenDeed: false,
      },
    });
    joinRoom(store, { roomCode: room.code, pubkey: BOB, displayName: "Bob" });

    // Non-host cannot modify house rules
    assert.throws(() => updateHouseRules(store, room.id, BOB, { doubleOnGo: false }), GameRuleError);

    // Host can modify house rules in LOBBY
    updateHouseRules(store, room.id, ALICE, { autoOpenDeed: true });
    assert.equal(store.getRoomById(room.id)!.houseRules.autoOpenDeed, true);

    confirmPlayerBuyIn(store, { roomId: room.id, pubkey: ALICE, amountGrains: 1_500_000n, noteHash: "a1" });
    confirmPlayerBuyIn(store, { roomId: room.id, pubkey: BOB, amountGrains: 1_500_000n, noteHash: "b1" });
    startGame(store, room.id, ALICE);

    // Cannot edit rules after game starts
    assert.throws(() => updateHouseRules(store, room.id, ALICE, { doubleOnGo: false }), GameRuleError);

    // Alice rolls doubles 2 + 2 = 4 -> Network Fee Tax (𝕄200) goes into Free Parking pot
    rollDice(store, room.id, ALICE, [2, 2]);
    assert.equal(getAccountBalance(store, room.id, FREE_PARKING_ACCOUNT), 200_000n);
    assert.equal(getAccountBalance(store, room.id, ALICE), 1_300_000n);

    // doublesExtraRoll: false -> ending turn passes to Bob even though Alice rolled doubles
    endTurn(store, room.id, ALICE);
    assert.equal(store.getRoomById(room.id)!.currentTurnIndex, 1);

    // Bob lands on Free Parking (#20) -> collects 𝕄200 pot
    const bob = store.getPlayer(room.id, BOB)!;
    bob.position = 16;
    store.updatePlayer(bob);
    rollDice(store, room.id, BOB, [1, 3]);
    assert.equal(getAccountBalance(store, room.id, FREE_PARKING_ACCOUNT), 0n);
    assert.equal(getAccountBalance(store, room.id, BOB), 1_700_000n);
    endTurn(store, room.id, BOB);

    // Alice lands EXACTLY on GO (#0) -> collects 𝕄400 (doubleOnGo)
    const alice = store.getPlayer(room.id, ALICE)!;
    alice.position = 36;
    store.updatePlayer(alice);
    rollDice(store, room.id, ALICE, [2, 2]);
    assert.equal(alice.position, 36); // just sanity check on local copy
    assert.equal(store.getPlayer(room.id, ALICE)!.position, 0);
    assert.equal(getAccountBalance(store, room.id, ALICE), 1_700_000n);

    // evenBuildRequired: false -> Alice can build 2 houses on #1 without building on #3
    store.upsertProperty({ roomId: room.id, spaceIndex: 1, ownerPubkey: ALICE, houses: 0, mortgaged: false });
    store.upsertProperty({ roomId: room.id, spaceIndex: 3, ownerPubkey: ALICE, houses: 0, mortgaged: false });
    buildHouse(store, room.id, ALICE, 1);
    buildHouse(store, room.id, ALICE, 1);
    assert.equal(store.getProperty(room.id, 1)?.houses, 2);

    // noRentInJail: true -> Alice is in Jail, Bob lands on #3 (Mempool Avenue) -> pays 0 rent
    const freshAlice = store.getPlayer(room.id, ALICE)!;
    freshAlice.inJail = true;
    freshAlice.position = 10;
    store.updatePlayer(freshAlice);
    endTurn(store, room.id, ALICE);
    const bob2 = store.getPlayer(room.id, BOB)!;
    bob2.position = 0;
    store.updatePlayer(bob2);
    const bobBefore = getAccountBalance(store, room.id, BOB);
    rollDice(store, room.id, BOB, [1, 2]);
    assert.equal(store.getPlayer(room.id, BOB)!.position, 3);
    assert.equal(getAccountBalance(store, room.id, BOB), bobBefore);

    const check = verifyLedgerConservation(store, room.id);
    assert.equal(check.ok, true, check.errors.join("; "));
  } finally {
    store.close();
  }
});

test("Admin bank adjustment and force end turn preserve ledger conservation", () => {
  const store = new GameStore(":memory:");
  try {
    const roomId = setupActiveTwoPlayerGame(store);
    const ADMIN = "9".repeat(64);

    // Requires non-empty memo
    assert.throws(
      () =>
        adminBankAdjust(store, {
          roomId,
          adminPubkey: ADMIN,
          fromAccount: "BANK",
          toAccount: ALICE,
          amountGrains: 100_000n,
          memo: "   ",
        }),
      GameRuleError,
    );

    adminBankAdjust(store, {
      roomId,
      adminPubkey: ADMIN,
      fromAccount: "BANK",
      toAccount: ALICE,
      amountGrains: 100_000n,
      memo: "Test bonus credit",
    });
    assert.equal(getAccountBalance(store, roomId, ALICE), 1_600_000n);

    // Force end turn advances from seat 0 (Alice) to seat 1 (Bob)
    adminForceEndTurn(store, roomId, ADMIN);
    assert.equal(store.getRoomById(roomId)!.currentTurnIndex, 1);

    const check = verifyLedgerConservation(store, roomId);
    assert.equal(check.ok, true, check.errors.join("; "));
  } finally {
    store.close();
  }
});

test("Auctions on passed deeds: bidding, folding, unsold, and atomic purchase", () => {
  const store = new GameStore(":memory:");
  try {
    const { room } = createRoom(store, {
      hostPubkey: ALICE,
      hostDisplayName: "Alice",
      buyInGrains: 1_500_000n,
      maxPlayers: 2,
      houseRules: { auctionsOnPass: true },
    });
    joinRoom(store, { roomCode: room.code, pubkey: BOB, displayName: "Bob" });
    confirmPlayerBuyIn(store, { roomId: room.id, pubkey: ALICE, amountGrains: 1_500_000n, noteHash: "aa1" });
    confirmPlayerBuyIn(store, { roomId: room.id, pubkey: BOB, amountGrains: 1_500_000n, noteHash: "bb1" });
    startGame(store, room.id, ALICE);

    // Alice rolls 1 + 2 = 3 -> Mempool Avenue (#3, 𝕄60) and passes -> opens auction!
    rollDice(store, room.id, ALICE, [1, 2]);
    passPendingProperty(store, room.id, ALICE);
    let r = store.getRoomById(room.id)!;
    assert.equal(r.turnPhase, "AUCTION");
    assert.equal(r.auction?.spaceIndex, 3);

    // Bob bids 𝕄10 (10,000 gr), cannot fold while high bidder
    placeAuctionBid(store, room.id, BOB, 10_000n);
    assert.throws(() => placeAuctionBid(store, room.id, ALICE, 10_000n), GameRuleError);
    assert.throws(() => passAuction(store, room.id, BOB), GameRuleError);

    // Alice outbids with 𝕄25 (25,000 gr), cannot fold while high bidder
    placeAuctionBid(store, room.id, ALICE, 25_000n);
    assert.throws(() => passAuction(store, room.id, ALICE), GameRuleError);

    // Bob folds -> Alice wins Mempool Avenue for 25,000 gr!
    passAuction(store, room.id, BOB);
    r = store.getRoomById(room.id)!;
    assert.equal(r.turnPhase, "END_TURN");
    assert.equal(r.auction, null);
    assert.equal(store.getProperty(room.id, 3)?.ownerPubkey, ALICE);
    assert.equal(getAccountBalance(store, room.id, ALICE), 1_475_000n);

    // Next turn: Bob lands on #5 (North Relay Rail), passes, both fold -> stays unowned
    endTurn(store, room.id, ALICE);
    rollDice(store, room.id, BOB, [2, 3]);
    passPendingProperty(store, room.id, BOB);
    passAuction(store, room.id, BOB);
    passAuction(store, room.id, ALICE);
    r = store.getRoomById(room.id)!;
    assert.equal(r.turnPhase, "END_TURN");
    assert.equal(store.getProperty(room.id, 5), null);

    const check = verifyLedgerConservation(store, room.id);
    assert.equal(check.ok, true, check.errors.join("; "));
  } finally {
    store.close();
  }
});

test("Returned deed after concession can be bought again, off-turn mortgage works in auction, and high-bid cash is locked", () => {
  const store = new GameStore(":memory:");
  const CAROL = "3".repeat(64);
  try {
    const { room } = createRoom(store, {
      hostPubkey: ALICE,
      hostDisplayName: "Alice",
      buyInGrains: 1_500_000n,
      maxPlayers: 3,
      houseRules: { auctionsOnPass: true },
    });
    joinRoom(store, { roomCode: room.code, pubkey: BOB, displayName: "Bob" });
    joinRoom(store, { roomCode: room.code, pubkey: CAROL, displayName: "Carol" });
    confirmPlayerBuyIn(store, { roomId: room.id, pubkey: ALICE, amountGrains: 1_500_000n, noteHash: "a1" });
    confirmPlayerBuyIn(store, { roomId: room.id, pubkey: BOB, amountGrains: 1_500_000n, noteHash: "b1" });
    confirmPlayerBuyIn(store, { roomId: room.id, pubkey: CAROL, amountGrains: 1_500_000n, noteHash: "c1" });
    startGame(store, room.id, ALICE);

    // Alice buys Mempool Avenue (#3), then concedes -> property returns to bank
    rollDice(store, room.id, ALICE, [1, 2]);
    buyPendingProperty(store, room.id, ALICE);
    assert.equal(store.getProperty(room.id, 3)?.ownerPubkey, ALICE);
    concedeOrBankrupt(store, room.id, ALICE, "CONCEDE");
    assert.equal(store.getProperty(room.id, 3), null);

    // Bob now rolls 1 + 2 = 3 -> lands on Mempool Avenue (#3) and buys it cleanly without idempotency collision
    rollDice(store, room.id, BOB, [1, 2]);
    buyPendingProperty(store, room.id, BOB);
    assert.equal(store.getProperty(room.id, 3)?.ownerPubkey, BOB);
    endTurn(store, room.id, BOB);

    // Carol lands on North Relay Rail (#5) and passes -> opens auction
    rollDice(store, room.id, CAROL, [2, 3]);
    passPendingProperty(store, room.id, CAROL);

    // Off-turn Bob can mortgage #3 during the auction to raise cash
    const bobBeforeMort = getAccountBalance(store, room.id, BOB);
    mortgageProperty(store, room.id, BOB, 3);
    assert.equal(getAccountBalance(store, room.id, BOB), bobBeforeMort + 30_000n);

    // Bob bids 1,450,000 gr (out of 1,470,000 gr); proposing a 100,000 gr trade must be blocked by locked bid
    placeAuctionBid(store, room.id, BOB, 1_450_000n);
    assert.throws(
      () =>
        proposeTrade(store, room.id, BOB, {
          toPubkey: CAROL,
          offerCashGrains: 100_000n,
          requestProperties: [],
        }),
      GameRuleError,
    );

    passAuction(store, room.id, CAROL);
    assert.equal(store.getProperty(room.id, 5)?.ownerPubkey, BOB);
    assert.equal(verifyLedgerConservation(store, room.id).ok, true);
  } finally {
    store.close();
  }
});

test("3rd-turn Jail fine debt unjails and completes movement on payPendingDebt, and useJailCard requires ROLL phase", () => {
  const store = new GameStore(":memory:");
  try {
    const roomId = setupActiveTwoPlayerGame(store);
    // Give Alice #1 (Grain Alley, 𝕄60 -> mortgage 𝕄30 = 30,000 gr) and drain her cash to 25,000 gr (< 𝕄50 fine)
    store.upsertProperty({ roomId, spaceIndex: 1, ownerPubkey: ALICE, houses: 0, mortgaged: false });
    adminBankAdjust(store, {
      roomId,
      adminPubkey: "9".repeat(64),
      fromAccount: ALICE,
      toAccount: "BANK",
      amountGrains: 1_475_000n,
      memo: "Drain cash for 3rd-turn jail test",
    });

    const alice = store.getPlayer(roomId, ALICE)!;
    alice.inJail = true;
    alice.position = 10;
    alice.jailTurns = 2;
    alice.getOutOfJailCards = 1;
    store.updatePlayer(alice);

    // 1st check: if turnPhase is END_TURN (e.g. already rolled), useJailCard is rejected
    const r0 = store.getRoomById(roomId)!;
    r0.turnPhase = "END_TURN";
    store.updateRoom(r0);
    assert.throws(() => useJailCard(store, roomId, ALICE), GameRuleError);
    r0.turnPhase = "ROLL";
    store.updateRoom(r0);

    // Remove jail card and roll non-doubles [2, 3] on 3rd turn -> enters DEBT_RESOLUTION for 50,000 gr
    const alice2 = store.getPlayer(roomId, ALICE)!;
    alice2.getOutOfJailCards = 0;
    store.updatePlayer(alice2);
    rollDice(store, roomId, ALICE, [2, 3]);

    let r = store.getRoomById(roomId)!;
    assert.equal(r.turnPhase, "DEBT_RESOLUTION");
    assert.equal(r.pendingDebtGrains, 50_000n);
    assert.equal(store.getPlayer(roomId, ALICE)!.inJail, true);
    assert.equal(store.getPlayer(roomId, ALICE)!.position, 10);

    // Alice mortgages #1 (+30,000 gr -> 55,000 gr) and pays debt -> unjailed AND moved 5 spaces to #15 (East Relay Rail)!
    mortgageProperty(store, roomId, ALICE, 1);
    payPendingDebt(store, roomId, ALICE);

    const afterAlice = store.getPlayer(roomId, ALICE)!;
    r = store.getRoomById(roomId)!;
    assert.equal(afterAlice.inJail, false);
    assert.equal(afterAlice.position, 15);
    assert.equal(r.turnPhase, "BUY_OR_PASS");
    assert.equal(r.pendingSpaceIndex, 15);
    assert.equal(verifyLedgerConservation(store, roomId).ok, true);
  } finally {
    store.close();
  }
});

test("PAY_EACH_PLAYER debt distributes payout to active opponents when settled", () => {
  const store = new GameStore(":memory:");
  const CAROL = "3".repeat(64);
  try {
    const { room } = createRoom(store, {
      hostPubkey: ALICE,
      hostDisplayName: "Alice",
      buyInGrains: 1_500_000n,
      maxPlayers: 3,
    });
    joinRoom(store, { roomCode: room.code, pubkey: BOB, displayName: "Bob" });
    joinRoom(store, { roomCode: room.code, pubkey: CAROL, displayName: "Carol" });
    confirmPlayerBuyIn(store, { roomId: room.id, pubkey: ALICE, amountGrains: 1_500_000n, noteHash: "a1" });
    confirmPlayerBuyIn(store, { roomId: room.id, pubkey: BOB, amountGrains: 1_500_000n, noteHash: "b1" });
    confirmPlayerBuyIn(store, { roomId: room.id, pubkey: CAROL, amountGrains: 1_500_000n, noteHash: "c1" });
    startGame(store, room.id, ALICE);

    // Give Alice #39 (Sovereign Citadel, 𝕄400 -> mortgage 𝕄200 = 200,000 gr) and drain cash to 20,000 gr
    store.upsertProperty({ roomId: room.id, spaceIndex: 39, ownerPubkey: ALICE, houses: 0, mortgaged: false });
    adminBankAdjust(store, {
      roomId: room.id,
      adminPubkey: "9".repeat(64),
      fromAccount: ALICE,
      toAccount: "BANK",
      amountGrains: 1_480_000n,
      memo: "Drain cash for board-chair debt test",
    });

    const chairIdx = CHANCE_CARDS.findIndex((c) => c.effect.kind === "PAY_EACH_PLAYER");
    assert.ok(chairIdx >= 0);
    const live = store.getRoomById(room.id)!;
    live.chanceDeckOrder[0] = chairIdx;
    live.chanceDeckPos = 0;
    store.updateRoom(live);

    // Alice rolls 3 + 4 = 7 -> Chance (#7) -> owes 𝕄50 each to Bob & Carol (100,000 gr total)
    rollDice(store, room.id, ALICE, [3, 4]);
    assert.equal(store.getRoomById(room.id)!.turnPhase, "DEBT_RESOLUTION");
    assert.equal(store.getRoomById(room.id)!.pendingDebtGrains, 100_000n);

    const bobBefore = getAccountBalance(store, room.id, BOB);
    const carolBefore = getAccountBalance(store, room.id, CAROL);

    mortgageProperty(store, room.id, ALICE, 39);
    payPendingDebt(store, room.id, ALICE);

    assert.equal(getAccountBalance(store, room.id, BOB), bobBefore + 50_000n);
    assert.equal(getAccountBalance(store, room.id, CAROL), carolBefore + 50_000n);
    assert.equal(verifyLedgerConservation(store, room.id).ok, true);
  } finally {
    store.close();
  }
});

test("Round timeout strikes accumulate up to 3x and reset timer on player action", () => {
  const store = new GameStore(":memory:");
  const roomId = setupActiveTwoPlayerGame(store);
  try {
    const now = Math.floor(Date.now() / 1000);
    // Simulate 1 timeout period elapsed -> Strike 1/3 for Alice
    store.setRoomUpdatedAt(roomId, now - 95);
    assert.equal(syncTurnTimeoutStrikes(store, roomId, 90, 3), true);
    assert.equal(store.getPlayer(roomId, ALICE)!.timeoutStrikes, 1);

    // An action (e.g. rolling dice) resets updatedAt so no strike is added
    rollDice(store, roomId, ALICE, [1, 2]);
    assert.equal(syncTurnTimeoutStrikes(store, roomId, 90, 3), false);
    assert.equal(store.getPlayer(roomId, ALICE)!.timeoutStrikes, 1);

    // 2 more timeout periods elapsed -> capped at 3/3 strikes
    store.setRoomUpdatedAt(roomId, now - 200);
    assert.equal(syncTurnTimeoutStrikes(store, roomId, 90, 3), true);
    assert.equal(store.getPlayer(roomId, ALICE)!.timeoutStrikes, 3);
  } finally {
    store.close();
  }
});

test("3rd-turn Jail fine payPendingDebt landing on own property transitions to END_TURN", () => {
  const store = new GameStore(":memory:");
  const roomId = setupActiveTwoPlayerGame(store);
  try {
    // Give Alice ownership of #19 (Nostr Avenue), 9 spaces from Jail (#10)
    store.upsertProperty({
      roomId,
      spaceIndex: 19,
      ownerPubkey: ALICE,
      houses: 0,
      mortgaged: false,
    });
    const alice = store.getPlayer(roomId, ALICE)!;
    alice.inJail = true;
    alice.jailTurns = 2;
    alice.position = 10;
    store.updatePlayer(alice);

    // Drain Alice's cash below 𝕄50 (50,000 gr) so 3rd-turn Jail fine triggers DEBT_RESOLUTION
    const bal = getAccountBalance(store, roomId, ALICE);
    adminBankAdjust(store, {
      roomId,
      adminPubkey: ALICE,
      fromAccount: ALICE,
      toAccount: "BANK",
      amountGrains: bal - 10_000n,
      memo: "Drain cash for 3rd-turn jail own-property test",
    });

    // Alice rolls 5 + 4 = 9 on 3rd turn -> enters DEBT_RESOLUTION for 50,000 gr
    rollDice(store, roomId, ALICE, [5, 4]);
    assert.equal(store.getRoomById(roomId)!.turnPhase, "DEBT_RESOLUTION");

    // Mortgage #19 to raise funds and settle debt -> lands on own #19 and must reach END_TURN
    mortgageProperty(store, roomId, ALICE, 19);
    payPendingDebt(store, roomId, ALICE);

    const updatedRoom = store.getRoomById(roomId)!;
    assert.equal(store.getPlayer(roomId, ALICE)!.position, 19);
    assert.equal(updatedRoom.pendingDebtGrains, 0n);
    assert.equal(updatedRoom.turnPhase, "END_TURN");
  } finally {
    store.close();
  }
});

test("Bulk buildColorSet and sellColorSet develop and liquidate a color set atomically", () => {
  const store = new GameStore(":memory:");
  const roomId = setupActiveTwoPlayerGame(store);
  try {
    // Give Alice the full LIGHT_BLUE set (#6, #8, #9; house cost 𝕄50 = 50,000 gr)
    for (const idx of [6, 8, 9]) {
      store.upsertProperty({ roomId, spaceIndex: idx, ownerPubkey: ALICE, houses: 0, mortgaged: false });
    }
    const bal0 = getAccountBalance(store, roomId, ALICE);
    buildColorSet(store, roomId, ALICE, 6);
    assert.equal(getAccountBalance(store, roomId, ALICE), bal0 - 150_000n);
    for (const idx of [6, 8, 9]) {
      assert.equal(store.getProperty(roomId, idx)!.houses, 1);
    }

    // Build #6 alone to 2 houses, then bulk build should bring only #8 and #9 up to 2 houses (100,000 gr)
    buildHouse(store, roomId, ALICE, 6);
    buildColorSet(store, roomId, ALICE, 8);
    assert.equal(getAccountBalance(store, roomId, ALICE), bal0 - 300_000n);
    for (const idx of [6, 8, 9]) {
      assert.equal(store.getProperty(roomId, idx)!.houses, 2);
    }

    // Bulk sell lowers all 3 from 2 -> 1 (+75,000 gr)
    sellColorSet(store, roomId, ALICE, 9);
    assert.equal(getAccountBalance(store, roomId, ALICE), bal0 - 225_000n);
    for (const idx of [6, 8, 9]) {
      assert.equal(store.getProperty(roomId, idx)!.houses, 1);
    }
  } finally {
    store.close();
  }
});

test("leaveLobbyRoom removes unconfirmed player, transfers host, and refunds confirmed leaver", () => {
  const store = new GameStore(":memory:");
  try {
    const { room } = createRoom(store, {
      hostPubkey: ALICE,
      hostDisplayName: "Alice",
      buyInGrains: 1_500_000n,
      maxPlayers: 2,
    });
    joinRoom(store, { roomCode: room.code, pubkey: BOB, displayName: "Bob" });
    confirmPlayerBuyIn(store, {
      roomId: room.id,
      pubkey: ALICE,
      amountGrains: 1_500_000n,
      noteHash: "alice_leave_test",
    });

    // Host Alice leaves with confirmed buy-in -> Bob becomes host, Alice gets REFUND settlement
    const res = leaveLobbyRoom(store, room.id, ALICE);
    assert.equal(res.refunded, true);
    assert.equal(store.getRoomById(room.id)!.hostPubkey, BOB);
    assert.equal(store.getPlayers(room.id).length, 1);
    assert.equal(store.getSettlements(room.id).length, 1);
    assert.equal(store.getSettlements(room.id)[0].payoutType, "REFUND");

    // Bob leaves as last unconfirmed player -> lobby closes as CANCELLED
    const res2 = leaveLobbyRoom(store, room.id, BOB);
    assert.equal(res2.refunded, false);
    assert.equal(store.getRoomById(room.id)!.status, "CANCELLED");
  } finally {
    store.close();
  }
});

test("createRoom stores optional roomName (collapsed and capped at 32 chars) and defaults to empty", () => {
  const store = new GameStore(":memory:");
  try {
    const named = createRoom(store, {
      hostPubkey: ALICE,
      buyInGrains: 1_500_000n,
      roomName: "  TS   Monopoly   Room   Extra   Long   Title  ",
    });
    assert.equal(named.room.name, "TS Monopoly Room Extra Long Titl");
    assert.equal(store.getRoomById(named.room.id)!.name, "TS Monopoly Room Extra Long Titl");
    assert.equal(buildRoomSnapshot(store, named.room.id).room.name, "TS Monopoly Room Extra Long Titl");

    const unnamed = createRoom(store, {
      hostPubkey: BOB,
      buyInGrains: 1_500_000n,
    });
    assert.equal(unnamed.room.name, "");
    assert.equal(store.getRoomById(unnamed.room.id)!.name, "");
  } finally {
    store.close();
  }
});
