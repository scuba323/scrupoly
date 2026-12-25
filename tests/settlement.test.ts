import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { loadConfig } from "../src/config.ts";
import { AUTH_EVENT_KIND, signNostrEvent } from "../src/crypto/nostr.ts";
import { GameStore } from "../src/db/store.ts";
import {
  cancelLobbyRoom,
  concedeOrBankrupt,
  confirmPlayerBuyIn,
  createRoom,
  joinRoom,
  leaveLobbyRoom,
  proposeTrade,
  startGame,
} from "../src/game/engine.ts";
import {
  claimSettlementPayout,
  computeProportionalPayouts,
  generateRoomSettlements,
} from "../src/game/settlement.ts";
import { MockMintClient } from "../src/mint/client.ts";
import { createAppServer } from "../src/server/http.ts";

test("Proportional settlement conserves exact buy-in pool with zero float", () => {
  const payouts = computeProportionalPayouts(
    [
      { pubkey: "a".repeat(64), balanceGrains: 1_900_000n },
      { pubkey: "b".repeat(64), balanceGrains: 1_400_000n },
      { pubkey: "c".repeat(64), balanceGrains: 300_000n },
    ],
    3_000_000n,
  );
  const sum = payouts.reduce((acc, p) => acc + p.payoutGrains, 0n);
  assert.equal(sum, 3_000_000n);
  assert.ok(payouts[0].payoutGrains > payouts[1].payoutGrains);
  assert.ok(payouts[1].payoutGrains > payouts[2].payoutGrains);

  // Odd remainder case: 1,000,000 split across 3 equal players
  const oddSplit = computeProportionalPayouts(
    [
      { pubkey: "1".repeat(64), balanceGrains: 100n },
      { pubkey: "2".repeat(64), balanceGrains: 100n },
      { pubkey: "3".repeat(64), balanceGrains: 100n },
    ],
    1_000_000n,
  );
  assert.equal(oddSplit.reduce((acc, p) => acc + p.payoutGrains, 0n), 1_000_000n);
});

test("Cancelled lobby room issues full buy-in refunds", () => {
  const store = new GameStore(":memory:");
  try {
    const alice = "a".repeat(64);
    const bob = "b".repeat(64);
    const { room } = createRoom(store, { hostPubkey: alice, buyInGrains: 500_000n });
    joinRoom(store, { roomCode: room.code, pubkey: bob });
    confirmPlayerBuyIn(store, { roomId: room.id, pubkey: alice, amountGrains: 500_000n, noteHash: "h1" });
    confirmPlayerBuyIn(store, { roomId: room.id, pubkey: bob, amountGrains: 500_000n, noteHash: "h2" });

    cancelLobbyRoom(store, room.id, alice);
    const updated = store.getRoomById(room.id)!;
    assert.equal(updated.status, "CANCELLED");

    const settlements = store.getSettlements(room.id);
    assert.equal(settlements.length, 2);
    assert.ok(settlements.every((s) => s.payoutType === "REFUND" && s.amountGrains === 500_000n));
  } finally {
    store.close();
  }
});

test("Mint swap-on-receipt rejects malformed notes and double-spends", async () => {
  const mint = new MockMintClient("devnet");
  const bad = await mint.swapOnReceipt("not-a-valid-note");
  assert.equal(bad.valid, false);

  const quote = await mint.createMintQuote(1_500_000n);
  await mint.simulatePayQuote(quote.quoteId);
  const minted = await mint.mintFromQuote(quote.quoteId);

  const firstSwap = await mint.swapOnReceipt(minted.bearerNote, 1_500_000n);
  assert.equal(firstSwap.valid, true);
  assert.equal(firstSwap.amountGrains, 1_500_000n);
  assert.notEqual(firstSwap.freshBearerNote, minted.bearerNote);

  // Replaying the original note must be rejected (double-spend)
  const replay = await mint.swapOnReceipt(minted.bearerNote, 1_500_000n);
  assert.equal(replay.valid, false);
});

test("End-to-end HTTP API: NIP-07 login, buy-in deposit, concede, and payout claim", async () => {
  const config = loadConfig();
  config.mintMode = "mock";
  config.network = "devnet";
  const store = new GameStore(":memory:");
  const mint = new MockMintClient("devnet");
  const server = createAppServer({ config, store, mint });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;

  async function login(skHex: string) {
    const chRes = await fetch(`${base}/api/auth/challenge`, { method: "POST" });
    const { challenge, kind, message } = (await chRes.json()) as {
      challenge: string;
      kind: number;
      message: string;
    };
    assert.equal(kind, AUTH_EVENT_KIND);
    const event = signNostrEvent({ kind, tags: [["challenge", challenge]], content: message }, skHex);
    const vRes = await fetch(`${base}/api/auth/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event }),
    });
    assert.equal(vRes.status, 200);
    return (await vRes.json()) as { pubkey: string; token: string };
  }

  try {
    const alice = await login(randomBytes(32).toString("hex"));
    const bob = await login(randomBytes(32).toString("hex"));

    // Create room
    const createRes = await fetch(`${base}/api/rooms`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${alice.token}` },
      body: JSON.stringify({ displayName: "Alice", buyInGrains: "1500000", maxPlayers: 2 }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as { room: { code: string } };
    const code = created.room.code;

    // Bob joins
    const joinRes = await fetch(`${base}/api/rooms/join`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${bob.token}` },
      body: JSON.stringify({ code, displayName: "Bob" }),
    });
    assert.equal(joinRes.status, 200);

    // Both players request quote & confirm deposit (mock pay + mint + mandatory swap)
    for (const user of [alice, bob]) {
      const qRes = await fetch(`${base}/api/rooms/${code}/deposit/quote`, {
        method: "POST",
        headers: { Authorization: `Bearer ${user.token}` },
      });
      assert.equal(qRes.status, 200);
      const cRes = await fetch(`${base}/api/rooms/${code}/deposit/confirm-quote`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${user.token}` },
        body: JSON.stringify({ simulatePay: true }),
      });
      assert.equal(cRes.status, 200);
    }

    // Start match
    const startRes = await fetch(`${base}/api/rooms/${code}/start`, {
      method: "POST",
      headers: { Authorization: `Bearer ${alice.token}` },
    });
    assert.equal(startRes.status, 200);

    // Bob concedes -> finishes game & creates conserved settlements
    const concedeRes = await fetch(`${base}/api/rooms/${code}/action`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${bob.token}` },
      body: JSON.stringify({ type: "CONCEDE" }),
    });
    assert.equal(concedeRes.status, 200);
    const finished = (await concedeRes.json()) as {
      room: { status: string; conservationOk: boolean; poolGrains: string };
      settlements: Array<{ amountGrains: string }>;
    };
    assert.equal(finished.room.status, "FINISHED");
    assert.equal(finished.room.conservationOk, true);
    const totalSettled = finished.settlements.reduce((acc, s) => acc + BigInt(s.amountGrains), 0n);
    assert.equal(totalSettled, 3_000_000n);

    // Alice claims her payout as a fresh scashA... bearer note
    const claimRes = await fetch(`${base}/api/rooms/${code}/settlement/claim`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${alice.token}` },
      body: JSON.stringify({ method: "ECASH_NOTE" }),
    });
    assert.equal(claimRes.status, 200);
    const claimed = (await claimRes.json()) as { settlement: { status: string; bearerNote: string } };
    assert.equal(claimed.settlement.status, "CLAIMED");
    assert.ok(claimed.settlement.bearerNote.startsWith("scashA"));
  } finally {
    server.close();
    store.close();
  }
});

test("L1_MELT deducts mint fee reserve, saves quote/txid, and auto-confirms on status refresh", async () => {
  const store = new GameStore(":memory:");
  try {
    const alice = "a".repeat(64);
    const { room } = createRoom(store, { hostPubkey: alice, buyInGrains: 1_500_000n });
    confirmPlayerBuyIn(store, { roomId: room.id, pubkey: alice, amountGrains: 1_500_000n, noteHash: "h1" });
    cancelLobbyRoom(store, room.id, alice);

    let lastMeltAmount = 0n;
    const baseMint = new MockMintClient("devnet");
    const feeMint = Object.assign(baseMint, {
      async getFees() {
        return { swapFeeGrains: 1n, meltFeeReserveGrains: 5_000n };
      },
      async meltToAddress(amountGrains: bigint, destinationAddress: string, speed?: "batched" | "instant") {
        lastMeltAmount = amountGrains;
        return MockMintClient.prototype.meltToAddress.call(baseMint, amountGrains, destinationAddress, speed);
      },
    });

    const settled = await claimSettlementPayout({
      store,
      mint: feeMint,
      network: "devnet",
      roomId: room.id,
      pubkey: alice,
      method: "L1_MELT",
      destinationAddress: "dxsl1p9km5r6ewx75huhd5rdphkwdazxrpevlt32xwx78mgfrpfvexn9jq5zc58h",
    });

    assert.equal(lastMeltAmount, 1_495_000n);
    assert.equal(settled.status, "MELT_PENDING");
    assert.ok(settled.mintQuoteId && settled.mintQuoteId.startsWith("mlt_"));
    assert.ok(settled.txid && settled.txid.length === 64);

    // Ledger still records the full 1,500,000 gr exiting the room pool
    const exitEntry = store.getLedgerEntries(room.id).find((e) => e.entryType === "REFUND");
    assert.ok(exitEntry);
    assert.equal(exitEntry.amountGrains, 1_500_000n);
    assert.ok(exitEntry.memo.includes("5000 gr melt fee reserve"));
  } finally {
    store.close();
  }
});

test("ECASH_NOTE payout includes mint swapFeeGrains so winner receives exact full amount", async () => {
  const store = new GameStore(":memory:");
  try {
    const alice = "a".repeat(64);
    const { room } = createRoom(store, { hostPubkey: alice, buyInGrains: 1_500_000n });
    confirmPlayerBuyIn(store, { roomId: room.id, pubkey: alice, amountGrains: 1_500_000n, noteHash: "h_swap" });
    cancelLobbyRoom(store, room.id, alice);

    let issuedAmount = 0n;
    const baseMint = new MockMintClient("devnet");
    const feeMint = Object.assign(baseMint, {
      async getFees() {
        return { swapFeeGrains: 1n, meltFeeReserveGrains: 5_000n };
      },
      async issuePayoutNote(amountGrains: bigint, memo: string) {
        issuedAmount = amountGrains;
        return MockMintClient.prototype.issuePayoutNote.call(baseMint, amountGrains, memo);
      },
    });

    const settled = await claimSettlementPayout({
      store,
      mint: feeMint,
      network: "devnet",
      roomId: room.id,
      pubkey: alice,
      method: "ECASH_NOTE",
    });

    assert.equal(issuedAmount, 1_500_001n);
    assert.equal(settled.status, "CLAIMED");
    assert.ok(settled.bearerNote?.startsWith("scashA"));
  } finally {
    store.close();
  }
});

test("Concurrent L1_MELT claims only melt once (no TOCTOU double-spend)", async () => {
  const store = new GameStore(":memory:");
  try {
    const alice = "a".repeat(64);
    const { room } = createRoom(store, { hostPubkey: alice, buyInGrains: 1_500_000n });
    confirmPlayerBuyIn(store, { roomId: room.id, pubkey: alice, amountGrains: 1_500_000n, noteHash: "h_race" });
    cancelLobbyRoom(store, room.id, alice);

    let meltCalls = 0;
    const baseMint = new MockMintClient("devnet");
    const slowFeeMint = Object.assign(baseMint, {
      async getFees() {
        await new Promise((r) => setTimeout(r, 25));
        return { swapFeeGrains: 0n, meltFeeReserveGrains: 0n };
      },
      async meltToAddress(amountGrains: bigint, destinationAddress: string, speed?: "batched" | "instant") {
        meltCalls += 1;
        return MockMintClient.prototype.meltToAddress.call(baseMint, amountGrains, destinationAddress, speed);
      },
    });

    const dest = "dxsl1p9km5r6ewx75huhd5rdphkwdazxrpevlt32xwx78mgfrpfvexn9jq5zc58h";
    const results = await Promise.allSettled([
      claimSettlementPayout({ store, mint: slowFeeMint, network: "devnet", roomId: room.id, pubkey: alice, method: "L1_MELT", destinationAddress: dest }),
      claimSettlementPayout({ store, mint: slowFeeMint, network: "devnet", roomId: room.id, pubkey: alice, method: "L1_MELT", destinationAddress: dest }),
    ]);
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    assert.equal(meltCalls, 1);
    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);
  } finally {
    store.close();
  }
});

test("FAILED settlement cannot be retried by player without admin reset", async () => {
  const store = new GameStore(":memory:");
  try {
    const alice = "a".repeat(64);
    const { room } = createRoom(store, { hostPubkey: alice, buyInGrains: 1_500_000n });
    confirmPlayerBuyIn(store, { roomId: room.id, pubkey: alice, amountGrains: 1_500_000n, noteHash: "h_fail" });
    cancelLobbyRoom(store, room.id, alice);

    const baseMint = new MockMintClient("devnet");
    let attempts = 0;
    const flakyMint = Object.assign(baseMint, {
      async issuePayoutNote() {
        attempts += 1;
        throw new Error("ambiguous timeout");
      },
    });

    await assert.rejects(() =>
      claimSettlementPayout({ store, mint: flakyMint, network: "devnet", roomId: room.id, pubkey: alice, method: "ECASH_NOTE" }),
    );
    await assert.rejects(
      () => claimSettlementPayout({ store, mint: baseMint, network: "devnet", roomId: room.id, pubkey: alice, method: "ECASH_NOTE" }),
      /operator review/i,
    );
    assert.equal(attempts, 1);
  } finally {
    store.close();
  }
});

test("leaveLobbyRoom refund does not block match settlements, and leaver can rejoin and re-deposit", () => {
  const store = new GameStore(":memory:");
  try {
    const alice = "a".repeat(64);
    const bob = "b".repeat(64);
    const carol = "c".repeat(64);
    const { room } = createRoom(store, { hostPubkey: alice, buyInGrains: 1_500_000n });
    confirmPlayerBuyIn(store, { roomId: room.id, pubkey: alice, amountGrains: 1_500_000n, noteHash: "alice_1" });
    joinRoom(store, { roomCode: room.code, pubkey: bob });
    leaveLobbyRoom(store, room.id, alice);

    // Alice can rejoin and confirm a new buy-in without idempotency key collision
    joinRoom(store, { roomCode: room.code, pubkey: alice });
    confirmPlayerBuyIn(store, { roomId: room.id, pubkey: alice, amountGrains: 1_500_000n, noteHash: "alice_2" });
    confirmPlayerBuyIn(store, { roomId: room.id, pubkey: bob, amountGrains: 1_500_000n, noteHash: "bob_1" });
    joinRoom(store, { roomCode: room.code, pubkey: carol });
    confirmPlayerBuyIn(store, { roomId: room.id, pubkey: carol, amountGrains: 1_500_000n, noteHash: "carol_1" });

    startGame(store, room.id, bob);
    concedeOrBankrupt(store, room.id, alice, "CONCEDE");
    concedeOrBankrupt(store, room.id, carol, "CONCEDE");

    const res = generateRoomSettlements(store, room.id);
    const matchSettlements = res.settlements.filter((s) => s.payoutType === "SETTLEMENT");
    assert.equal(matchSettlements.length, 3);
    const bobStl = matchSettlements.find((s) => s.pubkey === bob);
    assert.equal(bobStl?.amountGrains, 4_500_000n);
  } finally {
    store.close();
  }
});

test("proposeTrade rejects NaN/negative/fractional jail card counts", () => {
  const store = new GameStore(":memory:");
  try {
    const alice = "a".repeat(64);
    const bob = "b".repeat(64);
    const { room } = createRoom(store, { hostPubkey: alice, buyInGrains: 1_500_000n });
    joinRoom(store, { roomCode: room.code, pubkey: bob });
    confirmPlayerBuyIn(store, { roomId: room.id, pubkey: alice, amountGrains: 1_500_000n, noteHash: "ta" });
    confirmPlayerBuyIn(store, { roomId: room.id, pubkey: bob, amountGrains: 1_500_000n, noteHash: "tb" });
    startGame(store, room.id, alice);

    assert.throws(() =>
      proposeTrade(store, room.id, alice, { toPubkey: bob, offerJailCards: Number.NaN }),
    );
    assert.throws(() =>
      proposeTrade(store, room.id, alice, { toPubkey: bob, requestJailCards: 1.5 }),
    );
    assert.throws(() =>
      proposeTrade(store, room.id, alice, { toPubkey: bob, offerJailCards: -1 }),
    );
  } finally {
    store.close();
  }
});
