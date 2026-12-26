/**
 * Authoritative Monopoly-style rules engine.
 *
 * All mutations run inside a SQLite transaction and operate strictly against
 * the server-side append-only ledger. Client-supplied player identities are
 * never trusted: callers pass the session-verified NIP-07 pubkey.
 *
 * Deliberate deviations from tournament tabletop Monopoly (documented):
 *   1. No unowned-property auction phase: passing on a property leaves it unowned
 *      to keep online turn timers crisp and avoid async bidding stalls.
 *   2. Even-building rule is enforced on houses/hotels; house/hotel bank supply is
 *      unbounded to avoid griefing lockouts in small online matches.
 *   3. Free Parking is a neutral resting space (no house-rule cash pot).
 *   4. On concession, a player's remaining properties return to the bank (unowned,
 *      houses removed) and cash stays in the match pool for remaining players, or
 *      settles cleanly if only one active player remains.
 *   5. At game end, final balances are redistributed proportionally across the
 *      exact buy-in pool (`settlement.ts`) so the platform holds zero float.
 */

import { randomBytes, randomInt } from "node:crypto";
import type { GameStore } from "../db/store.ts";
import { CLASSIC_STARTING_DOLLARS, DEFAULT_GRAINS_PER_DOLLAR } from "../config.ts";
import {
  DEFAULT_HOUSE_RULES,
  type ColorGroup,
  type HouseRules,
  type PlayerRecord,
  type PropertyState,
  type RoomRecord,
  type RoomSnapshot,
  type SpaceDefinition,
  type TradeOfferRecord,
  type TurnEventRecord,
} from "../types.ts";
import {
  BOARD_SIZE,
  CHANCE_CARDS,
  COLOR_GROUPS,
  COMMUNITY_CHEST_CARDS,
  dollarsToGrains,
  getSpace,
  GO_TO_JAIL_INDEX,
  isOwnableSpace,
  JAIL_FINE_DOLLARS,
  JAIL_SPACE_INDEX,
  PASS_GO_DOLLARS,
  RAILROAD_SPACES,
  shuffleIndices,
  UTILITY_SPACES,
} from "./board.ts";
import {
  appendLedgerEntry,
  BANK_ACCOUNT,
  FREE_PARKING_ACCOUNT,
  getAccountBalance,
  getRoomBalances,
  POOL_EXTERNAL_ACCOUNT,
  verifyLedgerConservation,
} from "./ledger.ts";
import { generateLobbyRefunds, generateRoomSettlements } from "./settlement.ts";
import {
  computeClientSeed,
  deriveFairDiceRoll,
  deriveFairShuffle,
  generateServerSeed,
} from "./fairness.ts";

export class GameRuleError extends Error {
  public readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = "GameRuleError";
    this.statusCode = statusCode;
  }
}

export function generateRoomCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  const bytes = randomBytes(6);
  for (let i = 0; i < 6; i++) {
    code += alphabet[bytes[i] % alphabet.length];
  }
  return code;
}

export function shortPubkey(pubkey: string): string {
  return `${pubkey.slice(0, 6)}…${pubkey.slice(-4)}`;
}

function defaultDiceRoller(): [number, number] {
  return [randomInt(1, 7), randomInt(1, 7)];
}

export function computeGrainsPerDollar(buyInGrains: bigint): bigint {
  // Exact floor when divisible; ensure at least 1 grain per game dollar.
  const scaled = buyInGrains / CLASSIC_STARTING_DOLLARS;
  return scaled > 0n ? scaled : DEFAULT_GRAINS_PER_DOLLAR;
}

export function normalizeHouseRules(raw: unknown, base: HouseRules = DEFAULT_HOUSE_RULES): HouseRules {
  if (!raw || typeof raw !== "object") return { ...base };
  const obj = raw as Record<string, unknown>;
  const pick = (key: keyof HouseRules): boolean =>
    typeof obj[key] === "boolean" ? (obj[key] as boolean) : base[key];
  return {
    freeParkingPot: pick("freeParkingPot"),
    doubleOnGo: pick("doubleOnGo"),
    doublesExtraRoll: pick("doublesExtraRoll"),
    noRentInJail: pick("noRentInJail"),
    evenBuildRequired: pick("evenBuildRequired"),
    autoOpenDeed: pick("autoOpenDeed"),
    auctionsOnPass: pick("auctionsOnPass"),
  };
}

let eventCounter = 0;
function makeTurnEvent(ev: Omit<TurnEventRecord, "id">): TurnEventRecord {
  eventCounter += 1;
  return { id: Date.now() * 1000 + (eventCounter % 1000), ...ev };
}

function pushEvent(room: RoomRecord, ev: Omit<TurnEventRecord, "id">): void {
  room.lastEvents.push(makeTurnEvent(ev));
}

function resetEvents(room: RoomRecord): void {
  room.lastEvents = [];
}

export function createRoom(
  store: GameStore,
  params: {
    hostPubkey: string;
    hostDisplayName?: string;
    roomName?: string;
    buyInGrains: bigint;
    maxPlayers?: number;
    houseRules?: Partial<HouseRules>;
  },
): { room: RoomRecord; player: PlayerRecord } {
  const maxPlayers = Math.min(Math.max(params.maxPlayers ?? 4, 2), 6);
  if (params.buyInGrains <= 0n) {
    throw new GameRuleError("Buy-in must be positive");
  }

  let code = generateRoomCode();
  while (store.getRoomByCode(code)) {
    code = generateRoomCode();
  }

  const now = Math.floor(Date.now() / 1000);
  const { serverSeed, serverSeedHash } = generateServerSeed();
  const roomName = (params.roomName ?? "").trim().replace(/\s+/g, " ").slice(0, 32);
  const room: RoomRecord = {
    id: `rm_${randomBytes(10).toString("hex")}`,
    code,
    name: roomName,
    hostPubkey: params.hostPubkey,
    status: "LOBBY",
    buyInGrains: params.buyInGrains,
    grainsPerDollar: computeGrainsPerDollar(params.buyInGrains),
    maxPlayers,
    houseRules: normalizeHouseRules(params.houseRules),
    currentTurnIndex: 0,
    turnPhase: "ROLL",
    doublesCount: 0,
    lastDice: null,
    pendingSpaceIndex: null,
    auction: null,
    pendingDebtGrains: 0n,
    pendingCreditorPubkey: null,
    chanceDeckOrder: shuffleIndices(CHANCE_CARDS.length),
    chanceDeckPos: 0,
    chestDeckOrder: shuffleIndices(COMMUNITY_CHEST_CARDS.length),
    chestDeckPos: 0,
    lastCardText: null,
    lastEvents: [],
    fairness: {
      serverSeed,
      serverSeedHash,
      clientSeed: null,
      nonce: 0,
      rolls: [],
    },
    winnerPubkey: null,
    poolGrains: 0n,
    turnNumber: 0,
    createdAt: now,
    updatedAt: now,
    startedAt: null,
    finishedAt: null,
  };

  const host: PlayerRecord = {
    roomId: room.id,
    pubkey: params.hostPubkey,
    seatIndex: 0,
    displayName: (params.hostDisplayName ?? "").trim().slice(0, 24) || shortPubkey(params.hostPubkey),
    position: 0,
    inJail: false,
    jailTurns: 0,
    getOutOfJailCards: 0,
    bankrupt: false,
    conceded: false,
    connected: true,
    timeoutStrikes: 0,
    buyInStatus: "PENDING_QUOTE",
    buyInGrains: params.buyInGrains,
    depositQuoteId: null,
    depositAddress: null,
    depositedNoteHash: null,
    joinedAt: now,
    lastSeenAt: now,
  };

  store.transaction(() => {
    store.insertRoom(room);
    store.insertPlayer(host);
    store.addLog(room.id, params.hostPubkey, `Room ${room.code} created by ${host.displayName}.`);
  });

  return { room, player: host };
}

export function joinRoom(
  store: GameStore,
  params: { roomCode: string; pubkey: string; displayName?: string },
): { room: RoomRecord; player: PlayerRecord } {
  const room = store.getRoomByCode(params.roomCode);
  if (!room) throw new GameRuleError("Room not found", 404);

  const existing = store.getPlayer(room.id, params.pubkey);
  if (existing) {
    existing.connected = true;
    existing.lastSeenAt = Math.floor(Date.now() / 1000);
    store.updatePlayer(existing);
    return { room, player: existing };
  }

  if (room.status !== "LOBBY") {
    throw new GameRuleError("Cannot join a room that has already started or ended", 409);
  }
  const players = store.getPlayers(room.id);
  if (players.length >= room.maxPlayers) {
    throw new GameRuleError("Room is full", 409);
  }

  const now = Math.floor(Date.now() / 1000);
  const player: PlayerRecord = {
    roomId: room.id,
    pubkey: params.pubkey,
    seatIndex: players.length,
    displayName: (params.displayName ?? "").trim().slice(0, 24) || shortPubkey(params.pubkey),
    position: 0,
    inJail: false,
    jailTurns: 0,
    getOutOfJailCards: 0,
    bankrupt: false,
    conceded: false,
    connected: true,
    timeoutStrikes: 0,
    buyInStatus: "PENDING_QUOTE",
    buyInGrains: room.buyInGrains,
    depositQuoteId: null,
    depositAddress: null,
    depositedNoteHash: null,
    joinedAt: now,
    lastSeenAt: now,
  };

  store.transaction(() => {
    store.insertPlayer(player);
    store.addLog(room.id, params.pubkey, `${player.displayName} joined the lobby.`);
  });
  return { room, player };
}

export function updatePlayerDisplayName(
  store: GameStore,
  roomId: string,
  actorPubkey: string,
  displayName: string,
): RoomRecord {
  return store.transaction(() => {
    const room = store.getRoomById(roomId);
    if (!room) throw new GameRuleError("Room not found", 404);
    if (room.status !== "LOBBY" && room.status !== "ACTIVE") {
      throw new GameRuleError("Cannot rename after match has ended", 409);
    }
    const player = store.getPlayer(room.id, actorPubkey);
    if (!player) throw new GameRuleError("Only joined players can rename themselves", 403);
    const cleaned = displayName.trim().slice(0, 24) || shortPubkey(actorPubkey);
    if (cleaned !== player.displayName) {
      const prev = player.displayName;
      player.displayName = cleaned;
      store.updatePlayer(player);
      store.addLog(room.id, actorPubkey, `${prev} is now known as ${cleaned}.`);
    }
    return room;
  });
}

export function leaveLobbyRoom(
  store: GameStore,
  roomId: string,
  actorPubkey: string,
): { room: RoomRecord; refunded: boolean } {
  return store.transaction(() => {
    const room = store.getRoomById(roomId);
    if (!room) throw new GameRuleError("Room not found", 404);
    if (room.status !== "LOBBY") {
      throw new GameRuleError("Can only leave before the match starts; use Concede during an active match", 409);
    }
    const player = store.getPlayer(room.id, actorPubkey);
    if (!player) throw new GameRuleError("You are not in this lobby", 403);

    const allPlayers = store.getPlayers(room.id);
    const remaining = allPlayers.filter((p) => p.pubkey !== actorPubkey);

    // If this is the last player in the lobby, cancel the room cleanly (and refund if confirmed)
    if (remaining.length === 0) {
      room.status = "CANCELLED";
      room.finishedAt = Math.floor(Date.now() / 1000);
      store.updateRoom(room);
      if (player.buyInStatus === "CONFIRMED") {
        generateLobbyRefunds(store, room.id);
      }
      store.addLog(room.id, actorPubkey, `${player.displayName} left and closed the empty lobby.`);
      return { room, refunded: player.buyInStatus === "CONFIRMED" };
    }

    let refunded = false;
    if (player.buyInStatus === "CONFIRMED") {
      const now = Math.floor(Date.now() / 1000);
      store.insertSettlement({
        id: `rfd_${randomBytes(10).toString("hex")}`,
        roomId: room.id,
        pubkey: player.pubkey,
        amountGrains: player.buyInGrains,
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
      });
      room.poolGrains = room.poolGrains >= player.buyInGrains ? room.poolGrains - player.buyInGrains : 0n;
      refunded = true;
    }

    store.deletePlayer(room.id, actorPubkey);
    remaining.forEach((p, idx) => {
      if (p.seatIndex !== idx) {
        store.setPlayerSeatIndex(room.id, p.pubkey, idx);
      }
    });

    if (room.hostPubkey === actorPubkey) {
      room.hostPubkey = remaining[0].pubkey;
      store.setRoomHost(room.id, room.hostPubkey);
      store.addLog(
        room.id,
        actorPubkey,
        `${player.displayName} left the lobby. ${remaining[0].displayName} is now host.`,
      );
    } else {
      store.addLog(room.id, actorPubkey, `${player.displayName} left the lobby.`);
    }
    store.updateRoom(room);
    return { room, refunded };
  });
}

/**
 * Confirm a player's verified buy-in deposit inside the authoritative ledger.
 * Must only be called AFTER scruple-mint swap-on-receipt succeeds!
 */
export function confirmPlayerBuyIn(
  store: GameStore,
  params: {
    roomId: string;
    pubkey: string;
    amountGrains: bigint;
    noteHash: string;
    quoteId?: string | null;
  },
): void {
  store.transaction(() => {
    const room = store.getRoomById(params.roomId);
    if (!room) throw new GameRuleError("Room not found", 404);
    if (room.status !== "LOBBY") throw new GameRuleError("Match already started", 409);
    const player = store.getPlayer(room.id, params.pubkey);
    if (!player) throw new GameRuleError("Player not in room", 404);
    if (player.buyInStatus === "CONFIRMED") return; // idempotent
    if (params.amountGrains !== room.buyInGrains) {
      throw new GameRuleError(
        `Deposit amount (${params.amountGrains}) does not match room buy-in (${room.buyInGrains})`,
      );
    }

    appendLedgerEntry(store, {
      roomId: room.id,
      entryType: "BUY_IN",
      fromAccount: POOL_EXTERNAL_ACCOUNT,
      toAccount: params.pubkey,
      amountGrains: params.amountGrains,
      memo: `Verified buy-in deposit (${params.quoteId ?? "note"})`,
      idempotencyKey: `buyin:${room.id}:${params.pubkey}:${params.noteHash}`,
    });

    player.buyInStatus = "CONFIRMED";
    player.depositedNoteHash = params.noteHash;
    player.lastSeenAt = Math.floor(Date.now() / 1000);
    store.updatePlayer(player);

    room.poolGrains += params.amountGrains;
    store.updateRoom(room);
    store.addLog(room.id, params.pubkey, `${player.displayName}'s buy-in is confirmed (${params.amountGrains} grains).`);
  });
}

export function startGame(store: GameStore, roomId: string, actorPubkey: string): RoomRecord {
  return store.transaction(() => {
    const room = store.getRoomById(roomId);
    if (!room) throw new GameRuleError("Room not found", 404);
    if (room.status !== "LOBBY") throw new GameRuleError("Game already started or closed", 409);
    if (room.hostPubkey !== actorPubkey) {
      throw new GameRuleError("Only the room host can start the match", 403);
    }
    const players = store.getPlayers(roomId);
    if (players.length < 2) {
      throw new GameRuleError("At least 2 players are required to start a match");
    }
    const unconfirmed = players.filter((p) => p.buyInStatus !== "CONFIRMED");
    if (unconfirmed.length > 0) {
      throw new GameRuleError(
        `All buy-ins must be confirmed before starting (${unconfirmed.length} pending)`,
        409,
      );
    }

    room.status = "ACTIVE";
    room.currentTurnIndex = 0;
    room.turnPhase = "ROLL";
    room.doublesCount = 0;
    room.turnNumber = 1;
    room.startedAt = Math.floor(Date.now() / 1000);
    if (room.fairness) {
      const clientSeed = computeClientSeed(room.code, players.map((p) => p.pubkey));
      room.fairness.clientSeed = clientSeed;
      room.chanceDeckOrder = deriveFairShuffle(room.fairness.serverSeed, clientSeed, "chance", CHANCE_CARDS.length);
      room.chestDeckOrder = deriveFairShuffle(room.fairness.serverSeed, clientSeed, "chest", COMMUNITY_CHEST_CARDS.length);
      room.chanceDeckPos = 0;
      room.chestDeckPos = 0;
    }
    store.updateRoom(room);
    store.addLog(room.id, actorPubkey, `Match started with ${players.length} players! Pool: ${room.poolGrains} grains.`);
    return room;
  });
}

export function updateHouseRules(
  store: GameStore,
  roomId: string,
  actorPubkey: string,
  patch: Partial<HouseRules>,
): RoomRecord {
  return store.transaction(() => {
    const room = store.getRoomById(roomId);
    if (!room) throw new GameRuleError("Room not found", 404);
    if (room.status !== "LOBBY") {
      throw new GameRuleError("House rules can only be changed before the match starts", 409);
    }
    if (room.hostPubkey !== actorPubkey) {
      throw new GameRuleError("Only the room host can update house rules", 403);
    }
    room.houseRules = normalizeHouseRules(patch, room.houseRules);
    store.updateRoom(room);
    store.addLog(room.id, actorPubkey, "Host updated house rules.");
    return room;
  });
}

export function cancelLobbyRoom(store: GameStore, roomId: string, actorPubkey: string): RoomRecord {
  return store.transaction(() => {
    const room = store.getRoomById(roomId);
    if (!room) throw new GameRuleError("Room not found", 404);
    if (room.status !== "LOBBY") throw new GameRuleError("Only lobby rooms can be cancelled for full refund", 409);
    if (room.hostPubkey !== actorPubkey) {
      throw new GameRuleError("Only the host can cancel the lobby", 403);
    }
    room.status = "CANCELLED";
    room.finishedAt = Math.floor(Date.now() / 1000);
    store.updateRoom(room);
    generateLobbyRefunds(store, room.id);
    return room;
  });
}

function getActivePlayers(players: PlayerRecord[]): PlayerRecord[] {
  return players.filter((p) => !p.bankrupt && !p.conceded);
}

const EACH_PLAYER_CREDITOR = "EACH_PLAYER";

function requireActivePlayer(
  store: GameStore,
  roomId: string,
  actorPubkey: string,
): { room: RoomRecord; players: PlayerRecord[]; player: PlayerRecord } {
  const room = store.getRoomById(roomId);
  if (!room) throw new GameRuleError("Room not found", 404);
  if (room.status !== "ACTIVE") throw new GameRuleError("Match is not active", 409);
  const players = store.getPlayers(roomId);
  const player = players.find((p) => p.pubkey === actorPubkey);
  if (!player) throw new GameRuleError("You are not seated in this match", 403);
  if (player.bankrupt || player.conceded) {
    throw new GameRuleError("You are no longer active in this match", 409);
  }
  return { room, players, player };
}

function requireActiveTurnPlayer(
  store: GameStore,
  roomId: string,
  actorPubkey: string,
): { room: RoomRecord; players: PlayerRecord[]; current: PlayerRecord } {
  const room = store.getRoomById(roomId);
  if (!room) throw new GameRuleError("Room not found", 404);
  if (room.status !== "ACTIVE") throw new GameRuleError("Match is not active", 409);
  const players = store.getPlayers(roomId);
  const current = players[room.currentTurnIndex];
  if (!current || current.pubkey !== actorPubkey) {
    throw new GameRuleError("It is not your turn", 403);
  }
  if (current.bankrupt || current.conceded) {
    throw new GameRuleError("You are no longer active in this match", 409);
  }
  return { room, players, current };
}

function ownsFullColorGroup(props: PropertyState[], ownerPubkey: string, group: ColorGroup): boolean {
  const indices = COLOR_GROUPS[group];
  return indices.every((idx) => props.some((p) => p.spaceIndex === idx && p.ownerPubkey === ownerPubkey && !p.mortgaged));
}

export function calculateRentGrains(
  store: GameStore,
  room: RoomRecord,
  space: SpaceDefinition,
  prop: PropertyState,
  diceSum: number,
): bigint {
  if (prop.mortgaged) return 0n;
  const props = store.getProperties(room.id);

  if (space.kind === "RAILROAD") {
    const ownedCount = RAILROAD_SPACES.filter((idx) =>
      props.some((p) => p.spaceIndex === idx && p.ownerPubkey === prop.ownerPubkey && !p.mortgaged),
    ).length;
    const rentDollars = 25 * Math.pow(2, Math.max(0, ownedCount - 1));
    return dollarsToGrains(rentDollars, room.grainsPerDollar);
  }

  if (space.kind === "UTILITY") {
    const ownedCount = UTILITY_SPACES.filter((idx) =>
      props.some((p) => p.spaceIndex === idx && p.ownerPubkey === prop.ownerPubkey && !p.mortgaged),
    ).length;
    const multiplier = ownedCount >= 2 ? 10 : 4;
    return dollarsToGrains(multiplier * diceSum, room.grainsPerDollar);
  }

  if (space.kind === "PROPERTY" && space.rentDollars && space.colorGroup) {
    if (prop.houses > 0) {
      return dollarsToGrains(space.rentDollars[prop.houses], room.grainsPerDollar);
    }
    const base = space.rentDollars[0];
    const hasMonopoly = ownsFullColorGroup(props, prop.ownerPubkey, space.colorGroup);
    return dollarsToGrains(hasMonopoly ? base * 2 : base, room.grainsPerDollar);
  }

  return 0n;
}

function feeRecipient(room: RoomRecord): string {
  return room.houseRules.freeParkingPot ? FREE_PARKING_ACCOUNT : BANK_ACCOUNT;
}

function chargeOrDebt(
  store: GameStore,
  room: RoomRecord,
  payer: PlayerRecord,
  creditorAccount: string,
  amountGrains: bigint,
  entryType: "RENT" | "TAX" | "CARD_DEBIT" | "JAIL_FINE",
  memo: string,
): boolean {
  if (amountGrains <= 0n) return true;
  const balance = getAccountBalance(store, room.id, payer.pubkey);
  if (balance >= amountGrains) {
    appendLedgerEntry(store, {
      roomId: room.id,
      entryType,
      fromAccount: payer.pubkey,
      toAccount: creditorAccount,
      amountGrains,
      memo,
    });
    pushEvent(room, {
      kind: "TRANSFER",
      actorPubkey: payer.pubkey,
      fromAccount: payer.pubkey,
      toAccount: creditorAccount,
      amountGrains: amountGrains.toString(),
      title: entryType === "RENT" ? "Rent Paid" : entryType === "TAX" ? "Tax Paid" : entryType === "JAIL_FINE" ? "Jail Fine" : "Card Fee",
      detail: memo,
    });
    return true;
  }

  // Enter debt resolution phase so the player can sell houses, mortgage, or declare bankruptcy.
  room.turnPhase = "DEBT_RESOLUTION";
  room.pendingDebtGrains = amountGrains;
  room.pendingCreditorPubkey = creditorAccount === BANK_ACCOUNT || creditorAccount === FREE_PARKING_ACCOUNT ? null : creditorAccount;
  pushEvent(room, {
    kind: "DEBT",
    actorPubkey: payer.pubkey,
    fromAccount: payer.pubkey,
    toAccount: creditorAccount,
    amountGrains: amountGrains.toString(),
    title: "Insufficient Funds",
    detail: `Owes ${amountGrains.toLocaleString()} gr (${memo})`,
  });
  store.addLog(
    room.id,
    payer.pubkey,
    `${payer.displayName} owes ${amountGrains} grains (${memo}) but only has ${balance}. Raise funds or declare bankruptcy.`,
  );
  return false;
}

function sendToJail(store: GameStore, room: RoomRecord, player: PlayerRecord): void {
  const fromSpace = player.position;
  player.position = JAIL_SPACE_INDEX;
  player.inJail = true;
  player.jailTurns = 0;
  room.doublesCount = 0;
  room.turnPhase = "END_TURN";
  store.updatePlayer(player);
  pushEvent(room, {
    kind: "JAIL",
    actorPubkey: player.pubkey,
    fromSpace,
    toSpace: JAIL_SPACE_INDEX,
    title: "Sent to Jail",
    detail: `${player.displayName} goes directly to Jail`,
  });
  store.addLog(room.id, player.pubkey, `${player.displayName} was sent to Jail.`);
}

function resolveCardDraw(
  store: GameStore,
  room: RoomRecord,
  player: PlayerRecord,
  players: PlayerRecord[],
  deckType: "CHANCE" | "COMMUNITY_CHEST",
  diceSum: number,
  cardDepth: number,
): void {
  const deck = deckType === "CHANCE" ? CHANCE_CARDS : COMMUNITY_CHEST_CARDS;
  const order = deckType === "CHANCE" ? room.chanceDeckOrder : room.chestDeckOrder;
  const pos = deckType === "CHANCE" ? room.chanceDeckPos : room.chestDeckPos;
  const card = deck[order[pos % order.length]];
  if (deckType === "CHANCE") room.chanceDeckPos = (pos + 1) % order.length;
  else room.chestDeckPos = (pos + 1) % order.length;

  const deckLabel = deckType === "CHANCE" ? "Chance" : "Community Chest";
  const singleText = `${deckLabel}: ${card.text}`;
  room.lastCardText = cardDepth > 0 && room.lastCardText ? `${room.lastCardText}  →  ${singleText}` : singleText;
  pushEvent(room, {
    kind: "CARD",
    actorPubkey: player.pubkey,
    spaceIndex: player.position,
    deckType,
    title: deckLabel,
    detail: card.text,
  });
  store.addLog(room.id, player.pubkey, `${player.displayName} drew ${singleText}`);

  const effect = card.effect;
  switch (effect.kind) {
    case "CREDIT": {
      const amount = dollarsToGrains(effect.amountDollars, room.grainsPerDollar);
      appendLedgerEntry(store, {
        roomId: room.id,
        entryType: "CARD_CREDIT",
        fromAccount: BANK_ACCOUNT,
        toAccount: player.pubkey,
        amountGrains: amount,
        memo: card.text,
      });
      pushEvent(room, {
        kind: "TRANSFER",
        actorPubkey: player.pubkey,
        fromAccount: BANK_ACCOUNT,
        toAccount: player.pubkey,
        amountGrains: amount.toString(),
        title: deckLabel,
        detail: card.text,
      });
      break;
    }
    case "DEBIT": {
      const amount = dollarsToGrains(effect.amountDollars, room.grainsPerDollar);
      chargeOrDebt(store, room, player, feeRecipient(room), amount, "CARD_DEBIT", card.text);
      break;
    }
    case "GET_OUT_OF_JAIL":
      player.getOutOfJailCards += 1;
      store.updatePlayer(player);
      break;
    case "GO_TO_JAIL":
      sendToJail(store, room, player);
      break;
    case "MOVE_TO": {
      const fromSpace = player.position;
      const passedGo = effect.collectGo && effect.spaceIndex < player.position;
      if (passedGo) {
        const goDollars = effect.spaceIndex === 0 && room.houseRules.doubleOnGo ? PASS_GO_DOLLARS * 2 : PASS_GO_DOLLARS;
        const salary = dollarsToGrains(goDollars, room.grainsPerDollar);
        appendLedgerEntry(store, {
          roomId: room.id,
          entryType: "PASS_GO",
          fromAccount: BANK_ACCOUNT,
          toAccount: player.pubkey,
          amountGrains: salary,
          memo: effect.spaceIndex === 0 && room.houseRules.doubleOnGo ? "Landed on GO (2×)" : "Passed GO via card",
        });
        pushEvent(room, {
          kind: "PASS_GO",
          actorPubkey: player.pubkey,
          fromAccount: BANK_ACCOUNT,
          toAccount: player.pubkey,
          amountGrains: salary.toString(),
          title: effect.spaceIndex === 0 && room.houseRules.doubleOnGo ? "Landed on GO (2×)" : "Passed GO",
          detail: `Collected ${salary.toLocaleString()} gr`,
        });
      }
      player.position = effect.spaceIndex;
      store.updatePlayer(player);
      pushEvent(room, {
        kind: "MOVE",
        actorPubkey: player.pubkey,
        fromSpace,
        toSpace: effect.spaceIndex,
        title: `Moved to ${getSpace(effect.spaceIndex).name}`,
        detail: deckLabel,
        backward: false,
      });
      resolveLanding(store, room, player, players, diceSum, cardDepth + 1);
      break;
    }
    case "MOVE_BACK": {
      const fromSpace = player.position;
      const toSpace = (player.position - effect.steps + BOARD_SIZE) % BOARD_SIZE;
      player.position = toSpace;
      store.updatePlayer(player);
      pushEvent(room, {
        kind: "MOVE",
        actorPubkey: player.pubkey,
        fromSpace,
        toSpace,
        title: `Moved back ${effect.steps} spaces`,
        detail: `Now on ${getSpace(toSpace).name}`,
        backward: true,
      });
      resolveLanding(store, room, player, players, diceSum, cardDepth + 1);
      break;
    }
    case "PAY_EACH_PLAYER": {
      const perPlayer = dollarsToGrains(effect.amountDollars, room.grainsPerDollar);
      const others = getActivePlayers(players).filter((p) => p.pubkey !== player.pubkey);
      const total = perPlayer * BigInt(others.length);
      if (total > 0n && getAccountBalance(store, room.id, player.pubkey) >= total) {
        for (const other of others) {
          appendLedgerEntry(store, {
            roomId: room.id,
            entryType: "CARD_DEBIT",
            fromAccount: player.pubkey,
            toAccount: other.pubkey,
            amountGrains: perPlayer,
            memo: card.text,
          });
          pushEvent(room, {
            kind: "TRANSFER",
            actorPubkey: player.pubkey,
            fromAccount: player.pubkey,
            toAccount: other.pubkey,
            amountGrains: perPlayer.toString(),
            title: deckLabel,
            detail: `Paid ${other.displayName}`,
          });
        }
      } else if (total > 0n) {
        chargeOrDebt(store, room, player, EACH_PLAYER_CREDITOR, total, "CARD_DEBIT", card.text);
      }
      break;
    }
    case "COLLECT_FROM_EACH": {
      const perPlayer = dollarsToGrains(effect.amountDollars, room.grainsPerDollar);
      const others = getActivePlayers(players).filter((p) => p.pubkey !== player.pubkey);
      for (const other of others) {
        const otherBal = getAccountBalance(store, room.id, other.pubkey);
        const transfer = otherBal >= perPlayer ? perPlayer : otherBal;
        if (transfer > 0n) {
          appendLedgerEntry(store, {
            roomId: room.id,
            entryType: "CARD_CREDIT",
            fromAccount: other.pubkey,
            toAccount: player.pubkey,
            amountGrains: transfer,
            memo: card.text,
          });
          pushEvent(room, {
            kind: "TRANSFER",
            actorPubkey: player.pubkey,
            fromAccount: other.pubkey,
            toAccount: player.pubkey,
            amountGrains: transfer.toString(),
            title: deckLabel,
            detail: `From ${other.displayName}`,
          });
        }
      }
      break;
    }
    case "REPAIRS": {
      const props = store.getProperties(room.id).filter((p) => p.ownerPubkey === player.pubkey);
      let houses = 0;
      let hotels = 0;
      for (const p of props) {
        if (p.houses === 5) hotels += 1;
        else houses += p.houses;
      }
      const houseTotal = houses * effect.perHouseDollars;
      const hotelTotal = hotels * effect.perHotelDollars;
      const grandTotalDollars = houseTotal + hotelTotal;
      const total = dollarsToGrains(grandTotalDollars, room.grainsPerDollar);
      const breakdown = `${houses} house${houses === 1 ? "" : "s"} × 𝕄${effect.perHouseDollars} (𝕄${houseTotal}) + ${hotels} hotel${hotels === 1 ? "" : "s"} × 𝕄${effect.perHotelDollars} (𝕄${hotelTotal}) = 𝕄${grandTotalDollars}`;
      if (total > 0n) {
        store.addLog(room.id, player.pubkey, `${player.displayName} street repairs breakdown: ${breakdown}.`);
        chargeOrDebt(store, room, player, feeRecipient(room), total, "CARD_DEBIT", `${card.text} — ${breakdown}`);
      } else {
        pushEvent(room, {
          kind: "INFO",
          actorPubkey: player.pubkey,
          title: "No Repairs Owed",
          detail: "0 houses, 0 hotels (𝕄0)",
        });
      }
      break;
    }
  }
}

function resolveLanding(
  store: GameStore,
  room: RoomRecord,
  player: PlayerRecord,
  players: PlayerRecord[],
  diceSum: number,
  cardDepth = 0,
): void {
  const space = getSpace(player.position);
  store.addLog(room.id, player.pubkey, `${player.displayName} landed on ${space.name} (#${space.index}).`);

  if (space.kind === "GO_TO_JAIL") {
    sendToJail(store, room, player);
    return;
  }

  if (space.kind === "FREE_PARKING") {
    if (room.houseRules.freeParkingPot) {
      const pot = getAccountBalance(store, room.id, FREE_PARKING_ACCOUNT);
      if (pot > 0n) {
        appendLedgerEntry(store, {
          roomId: room.id,
          entryType: "CARD_CREDIT",
          fromAccount: FREE_PARKING_ACCOUNT,
          toAccount: player.pubkey,
          amountGrains: pot,
          memo: "Free Parking jackpot",
        });
        pushEvent(room, {
          kind: "FREE_PARKING",
          actorPubkey: player.pubkey,
          fromAccount: FREE_PARKING_ACCOUNT,
          toAccount: player.pubkey,
          amountGrains: pot.toString(),
          spaceIndex: space.index,
          title: "Free Parking Pot",
          detail: `${player.displayName} collected ${pot.toLocaleString()} gr`,
        });
        store.addLog(room.id, player.pubkey, `${player.displayName} collected the Free Parking pot (${pot} grains).`);
      }
    }
    room.turnPhase = "END_TURN";
    return;
  }

  if (space.kind === "TAX" && space.taxDollars) {
    const tax = dollarsToGrains(space.taxDollars, room.grainsPerDollar);
    chargeOrDebt(store, room, player, feeRecipient(room), tax, "TAX", space.name);
    if (room.turnPhase !== "DEBT_RESOLUTION") room.turnPhase = "END_TURN";
    return;
  }

  // Trigger Chance and Community Chest even when arriving via a previous card
  // (e.g., Chance #36 "Go back 3 spaces" -> Community Chest #33), bounded by cardDepth < 5.
  if ((space.kind === "CHANCE" || space.kind === "COMMUNITY_CHEST") && cardDepth < 5) {
    resolveCardDraw(store, room, player, players, space.kind, diceSum, cardDepth);
    if (room.turnPhase !== "DEBT_RESOLUTION" && room.turnPhase !== "BUY_OR_PASS") {
      room.turnPhase = "END_TURN";
    }
    return;
  }

  if (isOwnableSpace(space)) {
    const prop = store.getProperty(room.id, space.index);
    if (!prop) {
      room.pendingSpaceIndex = space.index;
      room.turnPhase = "BUY_OR_PASS";
      pushEvent(room, {
        kind: "BUY_PROMPT",
        actorPubkey: player.pubkey,
        spaceIndex: space.index,
        title: `Available: ${space.name}`,
        detail: `Buy for 𝕄${space.priceDollars} or Pass`,
      });
      return;
    }
    if (prop.ownerPubkey !== player.pubkey) {
      const owner = players.find((p) => p.pubkey === prop.ownerPubkey);
      if (owner?.inJail && room.houseRules.noRentInJail) {
        pushEvent(room, {
          kind: "INFO",
          actorPubkey: player.pubkey,
          spaceIndex: space.index,
          title: "No Rent Due",
          detail: `${owner.displayName} is in Jail (house rule)`,
        });
        store.addLog(room.id, player.pubkey, `${owner.displayName} is in Jail — no rent due on ${space.name}.`);
      } else {
        const rent = calculateRentGrains(store, room, space, prop, diceSum);
        if (rent > 0n) {
          const paid = chargeOrDebt(
            store,
            room,
            player,
            prop.ownerPubkey,
            rent,
            "RENT",
            `Rent for ${space.name}`,
          );
          if (paid) {
            store.addLog(
              room.id,
              player.pubkey,
              `${player.displayName} paid ${rent} grains rent for ${space.name}.`,
            );
          }
        } else if (prop.mortgaged) {
          pushEvent(room, {
            kind: "INFO",
            actorPubkey: player.pubkey,
            spaceIndex: space.index,
            title: "Mortgaged Property",
            detail: `No rent due on ${space.name}`,
          });
          store.addLog(room.id, player.pubkey, `${space.name} is mortgaged — no rent due.`);
        }
      }
    }
    if (room.turnPhase !== "DEBT_RESOLUTION") room.turnPhase = "END_TURN";
    return;
  }

  room.turnPhase = "END_TURN";
}

export function rollDice(
  store: GameStore,
  roomId: string,
  actorPubkey: string,
  diceOverride?: [number, number],
): RoomRecord {
  return store.transaction(() => {
    const { room, players, current } = requireActiveTurnPlayer(store, roomId, actorPubkey);
    if (room.turnPhase !== "ROLL") {
      throw new GameRuleError(`Cannot roll during phase ${room.turnPhase}`);
    }

    let rolled: [number, number];
    if (diceOverride) {
      rolled = diceOverride;
    } else if (room.fairness && room.fairness.clientSeed) {
      const nonce = room.fairness.nonce;
      rolled = deriveFairDiceRoll(room.fairness.serverSeed, room.fairness.clientSeed, nonce);
      room.fairness.rolls.push({
        nonce,
        turnNumber: room.turnNumber,
        actorPubkey: current.pubkey,
        d1: rolled[0],
        d2: rolled[1],
      });
      room.fairness.nonce = nonce + 1;
    } else {
      rolled = defaultDiceRoller();
    }
    const [d1, d2] = rolled;
    if (d1 < 1 || d1 > 6 || d2 < 1 || d2 > 6) {
      throw new GameRuleError("Dice values must be between 1 and 6");
    }
    const isDoubles = d1 === d2;
    const sum = d1 + d2;
    room.lastDice = [d1, d2];
    room.lastCardText = null;
    room.pendingSpaceIndex = null;
    resetEvents(room);
    pushEvent(room, {
      kind: "ROLL",
      actorPubkey: current.pubkey,
      title: `${current.displayName} rolled ${d1} + ${d2}`,
      detail: isDoubles ? `Total ${sum} — Doubles` : `Total ${sum}`,
    });

    if (current.inJail) {
      if (isDoubles) {
        current.inJail = false;
        current.jailTurns = 0;
        store.addLog(room.id, current.pubkey, `${current.displayName} rolled doubles (${d1}+${d2}) and left Jail!`);
      } else {
        current.jailTurns += 1;
        if (current.jailTurns >= 3) {
          const fine = dollarsToGrains(JAIL_FINE_DOLLARS, room.grainsPerDollar);
          const paid = chargeOrDebt(store, room, current, feeRecipient(room), fine, "JAIL_FINE", "3rd turn Jail fine");
          if (!paid) {
            // Keep player flagged inJail until payPendingDebt settles the forced 3rd-turn fine,
            // at which point payPendingDebt releases them and completes this roll's movement.
            store.updatePlayer(current);
            store.updateRoom(room);
            return room;
          }
          current.inJail = false;
          current.jailTurns = 0;
          store.updatePlayer(current);
        } else {
          store.updatePlayer(current);
          room.turnPhase = "END_TURN";
          room.doublesCount = 0;
          pushEvent(room, {
            kind: "INFO",
            actorPubkey: current.pubkey,
            spaceIndex: current.position,
            title: "Stays in Jail",
            detail: `Attempt ${current.jailTurns}/3 — end turn`,
          });
          store.addLog(room.id, current.pubkey, `${current.displayName} rolled ${d1}+${d2} and stays in Jail (turn ${current.jailTurns}/3).`);
          store.updateRoom(room);
          return room;
        }
      }
    } else if (isDoubles && room.houseRules.doublesExtraRoll) {
      room.doublesCount += 1;
      if (room.doublesCount >= 3) {
        sendToJail(store, room, current);
        store.updateRoom(room);
        return room;
      }
    } else {
      room.doublesCount = 0;
    }

    const oldPos = current.position;
    const newPos = (oldPos + sum) % BOARD_SIZE;
    const passedGo = newPos < oldPos;
    pushEvent(room, {
      kind: "MOVE",
      actorPubkey: current.pubkey,
      fromSpace: oldPos,
      toSpace: newPos,
      title: `Moved to ${getSpace(newPos).name}`,
      detail: `${sum} spaces`,
      backward: false,
    });
    if (passedGo) {
      const isExactGo = newPos === 0 && room.houseRules.doubleOnGo;
      const salary = dollarsToGrains(isExactGo ? PASS_GO_DOLLARS * 2 : PASS_GO_DOLLARS, room.grainsPerDollar);
      appendLedgerEntry(store, {
        roomId: room.id,
        entryType: "PASS_GO",
        fromAccount: BANK_ACCOUNT,
        toAccount: current.pubkey,
        amountGrains: salary,
        memo: isExactGo ? "Landed on GO (2× bonus)" : "Passed GO salary",
      });
      pushEvent(room, {
        kind: "PASS_GO",
        actorPubkey: current.pubkey,
        fromAccount: BANK_ACCOUNT,
        toAccount: current.pubkey,
        amountGrains: salary.toString(),
        title: isExactGo ? "Landed on GO (2×)" : "Passed GO",
        detail: `Collected ${salary.toLocaleString()} gr`,
      });
      store.addLog(room.id, current.pubkey, `${current.displayName} ${isExactGo ? "landed on GO (2×)" : "passed GO"} and collected ${salary} grains.`);
    }

    current.position = newPos;
    store.updatePlayer(current);
    resolveLanding(store, room, current, players, sum, 0);
    store.updateRoom(room);
    return room;
  });
}

export function payJailFine(store: GameStore, roomId: string, actorPubkey: string): RoomRecord {
  return store.transaction(() => {
    const { room, current } = requireActiveTurnPlayer(store, roomId, actorPubkey);
    if (!current.inJail) throw new GameRuleError("You are not in Jail");
    if (room.turnPhase !== "ROLL") throw new GameRuleError("Can only pay jail fine before rolling");
    const fine = dollarsToGrains(JAIL_FINE_DOLLARS, room.grainsPerDollar);
    const bal = getAccountBalance(store, room.id, current.pubkey);
    if (bal < fine) {
      throw new GameRuleError(
        `You need ${fine} grains (𝕄${JAIL_FINE_DOLLARS}) to pay the Jail fine, but only have ${bal}. Roll for doubles or raise funds first.`,
      );
    }
    resetEvents(room);
    room.lastCardText = null;
    const paid = chargeOrDebt(store, room, current, feeRecipient(room), fine, "JAIL_FINE", "Paid Jail fine");
    if (paid) {
      current.inJail = false;
      current.jailTurns = 0;
      store.updatePlayer(current);
      store.addLog(room.id, current.pubkey, `${current.displayName} paid ${fine} grains to leave Jail.`);
    }
    store.updateRoom(room);
    return room;
  });
}

export function useJailCard(store: GameStore, roomId: string, actorPubkey: string): RoomRecord {
  return store.transaction(() => {
    const { room, current } = requireActiveTurnPlayer(store, roomId, actorPubkey);
    if (!current.inJail) throw new GameRuleError("You are not in Jail");
    if (room.turnPhase !== "ROLL") throw new GameRuleError("Can only use a Jail card before rolling");
    if (current.getOutOfJailCards <= 0) throw new GameRuleError("No Get Out of Jail Free cards available");
    resetEvents(room);
    room.lastCardText = null;
    current.getOutOfJailCards -= 1;
    current.inJail = false;
    current.jailTurns = 0;
    store.updatePlayer(current);
    store.updateRoom(room);
    store.addLog(room.id, current.pubkey, `${current.displayName} used a Get Out of Jail Free card.`);
    return room;
  });
}

export function buyPendingProperty(store: GameStore, roomId: string, actorPubkey: string): RoomRecord {
  return store.transaction(() => {
    const { room, current } = requireActiveTurnPlayer(store, roomId, actorPubkey);
    if (room.turnPhase !== "BUY_OR_PASS" || room.pendingSpaceIndex === null) {
      throw new GameRuleError("No property is currently available to purchase");
    }
    const space = getSpace(room.pendingSpaceIndex);
    if (!isOwnableSpace(space) || !space.priceDollars) {
      throw new GameRuleError("This space cannot be purchased");
    }
    if (store.getProperty(room.id, space.index)) {
      throw new GameRuleError("Property is already owned (double-spend prevented)", 409);
    }

    const price = dollarsToGrains(space.priceDollars, room.grainsPerDollar);
    appendLedgerEntry(store, {
      roomId: room.id,
      entryType: "PURCHASE",
      fromAccount: current.pubkey,
      toAccount: BANK_ACCOUNT,
      amountGrains: price,
      memo: `Purchased ${space.name}`,
      idempotencyKey: `purchase:${room.id}:${space.index}:t${room.turnNumber}:d${room.doublesCount}`,
    });

    store.upsertProperty({
      roomId: room.id,
      spaceIndex: space.index,
      ownerPubkey: current.pubkey,
      houses: 0,
      mortgaged: false,
    });

    room.pendingSpaceIndex = null;
    room.turnPhase = "END_TURN";
    resetEvents(room);
    pushEvent(room, {
      kind: "BUY",
      actorPubkey: current.pubkey,
      fromAccount: current.pubkey,
      toAccount: BANK_ACCOUNT,
      amountGrains: price.toString(),
      spaceIndex: space.index,
      title: `Purchased ${space.name}`,
      detail: `${current.displayName} acquired deed`,
    });
    store.updateRoom(room);
    store.addLog(room.id, current.pubkey, `${current.displayName} bought ${space.name} for ${price} grains.`);
    return room;
  });
}

export function passPendingProperty(store: GameStore, roomId: string, actorPubkey: string): RoomRecord {
  return store.transaction(() => {
    const { room, players, current } = requireActiveTurnPlayer(store, roomId, actorPubkey);
    if (room.turnPhase !== "BUY_OR_PASS" || room.pendingSpaceIndex === null) {
      throw new GameRuleError("No pending property decision");
    }
    const space = getSpace(room.pendingSpaceIndex);
    const active = getActivePlayers(players);

    if (room.houseRules.auctionsOnPass && active.length >= 2) {
      room.auction = {
        spaceIndex: space.index,
        highestBidGrains: "0",
        highestBidderPubkey: null,
        passedPubkeys: [],
        startedAt: Math.floor(Date.now() / 1000),
      };
      room.turnPhase = "AUCTION";
      resetEvents(room);
      pushEvent(room, {
        kind: "AUCTION",
        actorPubkey: current.pubkey,
        spaceIndex: space.index,
        title: `Auction: ${space.name}`,
        detail: `${current.displayName} passed — open to all bidders`,
      });
      store.updateRoom(room);
      store.addLog(room.id, current.pubkey, `${current.displayName} passed on ${space.name} — auction opened!`);
      return room;
    }

    room.pendingSpaceIndex = null;
    room.turnPhase = "END_TURN";
    store.updateRoom(room);
    store.addLog(room.id, current.pubkey, `${current.displayName} passed on buying ${space.name}.`);
    return room;
  });
}

function maybeResolveAuction(store: GameStore, room: RoomRecord, players: PlayerRecord[]): void {
  const auction = room.auction;
  if (!auction) return;
  const active = getActivePlayers(players);
  const remaining = active.filter((p) => !auction.passedPubkeys.includes(p.pubkey));
  const space = getSpace(auction.spaceIndex);

  // Everyone folded without bidding -> stays unowned
  if (remaining.length === 0) {
    room.auction = null;
    room.pendingSpaceIndex = null;
    room.turnPhase = "END_TURN";
    store.addLog(room.id, null, `Auction for ${space.name} ended with no bids.`);
    pushEvent(room, {
      kind: "INFO",
      spaceIndex: space.index,
      title: `Auction Ended: ${space.name}`,
      detail: "No bids placed — remains available",
    });
    return;
  }

  // Only the highest bidder remains -> SOLD!
  if (
    remaining.length === 1 &&
    auction.highestBidderPubkey &&
    remaining[0].pubkey === auction.highestBidderPubkey
  ) {
    const winner = remaining[0];
    const bidGrains = BigInt(auction.highestBidGrains);
    if (store.getProperty(room.id, space.index)) {
      room.auction = null;
      room.pendingSpaceIndex = null;
      room.turnPhase = "END_TURN";
      return;
    }
    if (getAccountBalance(store, room.id, winner.pubkey) < bidGrains) {
      room.auction = null;
      room.pendingSpaceIndex = null;
      room.turnPhase = "END_TURN";
      store.addLog(room.id, winner.pubkey, `Auction for ${space.name} voided: winning bidder no longer holds ${bidGrains} grains.`);
      return;
    }
    appendLedgerEntry(store, {
      roomId: room.id,
      entryType: "PURCHASE",
      fromAccount: winner.pubkey,
      toAccount: BANK_ACCOUNT,
      amountGrains: bidGrains,
      memo: `Won auction for ${space.name}`,
      idempotencyKey: `auction:${room.id}:${space.index}:t${room.turnNumber}:d${room.doublesCount}`,
    });
    store.upsertProperty({
      roomId: room.id,
      spaceIndex: space.index,
      ownerPubkey: winner.pubkey,
      houses: 0,
      mortgaged: false,
    });
    room.auction = null;
    room.pendingSpaceIndex = null;
    room.turnPhase = "END_TURN";
    resetEvents(room);
    pushEvent(room, {
      kind: "BUY",
      actorPubkey: winner.pubkey,
      fromAccount: winner.pubkey,
      toAccount: BANK_ACCOUNT,
      amountGrains: bidGrains.toString(),
      spaceIndex: space.index,
      title: `Auction Won: ${space.name}`,
      detail: `${winner.displayName} won the deed`,
    });
    store.addLog(room.id, winner.pubkey, `${winner.displayName} won the auction for ${space.name} (${bidGrains} grains).`);
  }
}

export function placeAuctionBid(
  store: GameStore,
  roomId: string,
  actorPubkey: string,
  amountGrains: bigint,
): RoomRecord {
  return store.transaction(() => {
    const room = store.getRoomById(roomId);
    if (!room) throw new GameRuleError("Room not found", 404);
    if (room.status !== "ACTIVE" || room.turnPhase !== "AUCTION" || !room.auction) {
      throw new GameRuleError("No active auction in this room", 409);
    }
    const players = store.getPlayers(roomId);
    const bidder = players.find((p) => p.pubkey === actorPubkey);
    if (!bidder || bidder.bankrupt || bidder.conceded) {
      throw new GameRuleError("Only active players can bid", 403);
    }
    if (room.auction.passedPubkeys.includes(actorPubkey)) {
      throw new GameRuleError("You already passed on this auction", 409);
    }
    if (room.auction.highestBidderPubkey === actorPubkey) {
      throw new GameRuleError("You already hold the highest bid", 409);
    }
    const currentHigh = BigInt(room.auction.highestBidGrains);
    if (amountGrains <= 0n || amountGrains <= currentHigh) {
      throw new GameRuleError(`Bid must exceed the current high bid (${currentHigh} grains)`);
    }
    const bal = getAccountBalance(store, room.id, actorPubkey);
    if (bal < amountGrains) {
      throw new GameRuleError(`Insufficient balance: have ${bal} grains, bid ${amountGrains} grains`);
    }

    const space = getSpace(room.auction.spaceIndex);
    const chipStr = `𝕄${(amountGrains / room.grainsPerDollar).toString()}`;
    room.auction.highestBidGrains = amountGrains.toString();
    room.auction.highestBidderPubkey = actorPubkey;
    resetEvents(room);
    pushEvent(room, {
      kind: "AUCTION",
      actorPubkey,
      spaceIndex: space.index,
      amountGrains: amountGrains.toString(),
      title: `New High Bid: ${space.name}`,
      detail: `${bidder.displayName} bid ${chipStr}`,
    });
    store.addLog(room.id, actorPubkey, `${bidder.displayName} bid ${chipStr} on ${space.name}.`);
    maybeResolveAuction(store, room, players);
    store.updateRoom(room);
    return room;
  });
}

export function passAuction(store: GameStore, roomId: string, actorPubkey: string): RoomRecord {
  return store.transaction(() => {
    const room = store.getRoomById(roomId);
    if (!room) throw new GameRuleError("Room not found", 404);
    if (room.status !== "ACTIVE" || room.turnPhase !== "AUCTION" || !room.auction) {
      throw new GameRuleError("No active auction in this room", 409);
    }
    const players = store.getPlayers(roomId);
    const player = players.find((p) => p.pubkey === actorPubkey);
    if (!player || player.bankrupt || player.conceded) {
      throw new GameRuleError("Only active players can fold from an auction", 403);
    }
    if (!room.auction.passedPubkeys.includes(actorPubkey)) {
      if (room.auction.highestBidderPubkey === actorPubkey) {
        throw new GameRuleError("Current highest bidder cannot fold from their own bid");
      }
      room.auction.passedPubkeys.push(actorPubkey);
      store.addLog(room.id, actorPubkey, `${player.displayName} passed on the auction.`);
    }
    maybeResolveAuction(store, room, players);
    store.updateRoom(room);
    return room;
  });
}

export function buildHouse(store: GameStore, roomId: string, actorPubkey: string, spaceIndex: number): RoomRecord {
  return store.transaction(() => {
    const { room, current } = requireActiveTurnPlayer(store, roomId, actorPubkey);
    if (room.turnPhase !== "ROLL" && room.turnPhase !== "END_TURN") {
      throw new GameRuleError(`Cannot build houses during ${room.turnPhase}`);
    }
    const space = getSpace(spaceIndex);
    if (space.kind !== "PROPERTY" || !space.colorGroup || !space.houseCostDollars) {
      throw new GameRuleError("Houses can only be built on color-group properties");
    }
    const props = store.getProperties(room.id);
    const prop = props.find((p) => p.spaceIndex === spaceIndex);
    if (!prop || prop.ownerPubkey !== current.pubkey) {
      throw new GameRuleError("You do not own this property", 403);
    }
    if (prop.mortgaged) throw new GameRuleError("Cannot build on a mortgaged property");
    if (!ownsFullColorGroup(props, current.pubkey, space.colorGroup)) {
      throw new GameRuleError("You must own the full unmortgaged color group before building");
    }
    if (prop.houses >= 5) throw new GameRuleError("Property already has a hotel");

    const groupProps = COLOR_GROUPS[space.colorGroup].map((i) => props.find((p) => p.spaceIndex === i)!);
    const minHouses = Math.min(...groupProps.map((p) => p.houses));
    if (room.houseRules.evenBuildRequired && prop.houses > minHouses) {
      throw new GameRuleError("Even-building rule: build on other properties in this color group first");
    }

    const cost = dollarsToGrains(space.houseCostDollars, room.grainsPerDollar);
    appendLedgerEntry(store, {
      roomId: room.id,
      entryType: "HOUSE_BUILD",
      fromAccount: current.pubkey,
      toAccount: BANK_ACCOUNT,
      amountGrains: cost,
      memo: `Built ${prop.houses === 4 ? "hotel" : "house"} on ${space.name}`,
    });

    prop.houses += 1;
    store.upsertProperty(prop);
    resetEvents(room);
    pushEvent(room, {
      kind: "BUILD",
      actorPubkey: current.pubkey,
      fromAccount: current.pubkey,
      toAccount: BANK_ACCOUNT,
      amountGrains: cost.toString(),
      spaceIndex: space.index,
      title: prop.houses === 5 ? `Hotel on ${space.name}` : `House #${prop.houses} on ${space.name}`,
      detail: `Paid ${cost.toLocaleString()} gr`,
    });
    store.updateRoom(room);
    store.addLog(
      room.id,
      current.pubkey,
      `${current.displayName} built ${prop.houses === 5 ? "a hotel" : `house #${prop.houses}`} on ${space.name}.`,
    );
    return room;
  });
}

export function sellHouse(store: GameStore, roomId: string, actorPubkey: string, spaceIndex: number): RoomRecord {
  return store.transaction(() => {
    const { room, player: current } = requireActivePlayer(store, roomId, actorPubkey);
    const space = getSpace(spaceIndex);
    if (space.kind !== "PROPERTY" || !space.colorGroup || !space.houseCostDollars) {
      throw new GameRuleError("No houses can exist on this space");
    }
    const props = store.getProperties(room.id);
    const prop = props.find((p) => p.spaceIndex === spaceIndex);
    if (!prop || prop.ownerPubkey !== current.pubkey) {
      throw new GameRuleError("You do not own this property", 403);
    }
    if (prop.houses <= 0) throw new GameRuleError("No houses to sell on this property");

    const groupProps = COLOR_GROUPS[space.colorGroup].map((i) => props.find((p) => p.spaceIndex === i)!);
    const maxHouses = Math.max(...groupProps.map((p) => p.houses));
    if (room.houseRules.evenBuildRequired && prop.houses < maxHouses) {
      throw new GameRuleError("Even-selling rule: sell from the highest-developed property in this group first");
    }

    const refund = dollarsToGrains(Math.floor(space.houseCostDollars / 2), room.grainsPerDollar);
    appendLedgerEntry(store, {
      roomId: room.id,
      entryType: "HOUSE_SELL",
      fromAccount: BANK_ACCOUNT,
      toAccount: current.pubkey,
      amountGrains: refund,
      memo: `Sold building on ${space.name}`,
    });

    prop.houses -= 1;
    store.upsertProperty(prop);
    resetEvents(room);
    pushEvent(room, {
      kind: "TRANSFER",
      actorPubkey: current.pubkey,
      fromAccount: BANK_ACCOUNT,
      toAccount: current.pubkey,
      amountGrains: refund.toString(),
      spaceIndex: space.index,
      title: `Sold Building on ${space.name}`,
      detail: `Bank refunded ${refund.toLocaleString()} gr`,
    });
    store.updateRoom(room);
    store.addLog(room.id, current.pubkey, `${current.displayName} sold a building on ${space.name} for ${refund} grains.`);
    return room;
  });
}

export function buildColorSet(store: GameStore, roomId: string, actorPubkey: string, spaceIndex: number): RoomRecord {
  return store.transaction(() => {
    const { room, current } = requireActiveTurnPlayer(store, roomId, actorPubkey);
    if (room.turnPhase !== "ROLL" && room.turnPhase !== "END_TURN") {
      throw new GameRuleError(`Cannot build houses during ${room.turnPhase}`);
    }
    const space = getSpace(spaceIndex);
    if (space.kind !== "PROPERTY" || !space.colorGroup || !space.houseCostDollars) {
      throw new GameRuleError("Houses can only be built on color-group properties");
    }
    const props = store.getProperties(room.id);
    if (!ownsFullColorGroup(props, current.pubkey, space.colorGroup)) {
      throw new GameRuleError("You must own the full unmortgaged color group before building");
    }
    const groupProps = COLOR_GROUPS[space.colorGroup].map((i) => props.find((p) => p.spaceIndex === i)!);
    const minHouses = Math.min(...groupProps.map((p) => p.houses));
    if (minHouses >= 5) throw new GameRuleError("Color set is already fully developed with hotels");

    const targets = groupProps.filter((p) => p.houses === minHouses);
    const totalDollars = space.houseCostDollars * targets.length;
    const totalCost = dollarsToGrains(totalDollars, room.grainsPerDollar);
    appendLedgerEntry(store, {
      roomId: room.id,
      entryType: "HOUSE_BUILD",
      fromAccount: current.pubkey,
      toAccount: BANK_ACCOUNT,
      amountGrains: totalCost,
      memo: `Bulk built ${targets.length} building(s) on ${space.colorGroup}`,
    });

    for (const p of targets) {
      p.houses += 1;
      store.upsertProperty(p);
    }

    const nextLevel = minHouses + 1;
    const label = nextLevel === 5 ? "Hotels" : `Level ${nextLevel}`;
    resetEvents(room);
    pushEvent(room, {
      kind: "BUILD",
      actorPubkey: current.pubkey,
      fromAccount: current.pubkey,
      toAccount: BANK_ACCOUNT,
      amountGrains: totalCost.toString(),
      spaceIndex: space.index,
      title: `${space.colorGroup.replace(/_/g, " ")} → ${label}`,
      detail: `Built ${targets.length}× for 𝕄${totalDollars}`,
    });
    store.updateRoom(room);
    store.addLog(
      room.id,
      current.pubkey,
      `${current.displayName} bulk built ${targets.length}× on ${space.colorGroup.replace(/_/g, " ")} (→ ${label}) for 𝕄${totalDollars}.`,
    );
    return room;
  });
}

export function sellColorSet(store: GameStore, roomId: string, actorPubkey: string, spaceIndex: number): RoomRecord {
  return store.transaction(() => {
    const { room, player: current } = requireActivePlayer(store, roomId, actorPubkey);
    const space = getSpace(spaceIndex);
    if (space.kind !== "PROPERTY" || !space.colorGroup || !space.houseCostDollars) {
      throw new GameRuleError("No houses can exist on this space");
    }
    const props = store.getProperties(room.id);
    const groupProps = COLOR_GROUPS[space.colorGroup]
      .map((i) => props.find((p) => p.spaceIndex === i))
      .filter((p): p is PropertyState => Boolean(p && p.ownerPubkey === current.pubkey));
    if (!groupProps.length) throw new GameRuleError("You do not own properties in this color group", 403);

    const maxHouses = Math.max(...groupProps.map((p) => p.houses));
    if (maxHouses <= 0) throw new GameRuleError("No houses to sell in this color group");

    const targets = groupProps.filter((p) => p.houses === maxHouses);
    const refundPerDollars = Math.floor(space.houseCostDollars / 2);
    const totalRefundDollars = refundPerDollars * targets.length;
    const totalRefund = dollarsToGrains(totalRefundDollars, room.grainsPerDollar);
    appendLedgerEntry(store, {
      roomId: room.id,
      entryType: "HOUSE_SELL",
      fromAccount: BANK_ACCOUNT,
      toAccount: current.pubkey,
      amountGrains: totalRefund,
      memo: `Bulk sold ${targets.length} building(s) on ${space.colorGroup}`,
    });

    for (const p of targets) {
      p.houses -= 1;
      store.upsertProperty(p);
    }

    resetEvents(room);
    pushEvent(room, {
      kind: "TRANSFER",
      actorPubkey: current.pubkey,
      fromAccount: BANK_ACCOUNT,
      toAccount: current.pubkey,
      amountGrains: totalRefund.toString(),
      spaceIndex: space.index,
      title: `Sold ${targets.length}× on ${space.colorGroup.replace(/_/g, " ")}`,
      detail: `Bank refunded 𝕄${totalRefundDollars}`,
    });
    store.updateRoom(room);
    store.addLog(
      room.id,
      current.pubkey,
      `${current.displayName} bulk sold ${targets.length}× on ${space.colorGroup.replace(/_/g, " ")} for 𝕄${totalRefundDollars}.`,
    );
    return room;
  });
}

export function mortgageProperty(store: GameStore, roomId: string, actorPubkey: string, spaceIndex: number): RoomRecord {
  return store.transaction(() => {
    const { room, player: current } = requireActivePlayer(store, roomId, actorPubkey);
    const space = getSpace(spaceIndex);
    if (!isOwnableSpace(space) || !space.priceDollars) throw new GameRuleError("Space cannot be mortgaged");
    const props = store.getProperties(room.id);
    const prop = props.find((p) => p.spaceIndex === spaceIndex);
    if (!prop || prop.ownerPubkey !== current.pubkey) throw new GameRuleError("You do not own this property", 403);
    if (prop.mortgaged) throw new GameRuleError("Property is already mortgaged");
    if (space.colorGroup) {
      const anyHouses = props.some((p) => COLOR_GROUPS[space.colorGroup!].includes(p.spaceIndex) && p.houses > 0);
      if (anyHouses) throw new GameRuleError("Sell all houses in this color group before mortgaging");
    }

    const value = dollarsToGrains(Math.floor(space.priceDollars / 2), room.grainsPerDollar);
    appendLedgerEntry(store, {
      roomId: room.id,
      entryType: "MORTGAGE",
      fromAccount: BANK_ACCOUNT,
      toAccount: current.pubkey,
      amountGrains: value,
      memo: `Mortgaged ${space.name}`,
    });

    prop.mortgaged = true;
    store.upsertProperty(prop);
    resetEvents(room);
    pushEvent(room, {
      kind: "TRANSFER",
      actorPubkey: current.pubkey,
      fromAccount: BANK_ACCOUNT,
      toAccount: current.pubkey,
      amountGrains: value.toString(),
      spaceIndex: space.index,
      title: `Mortgaged ${space.name}`,
      detail: `Bank advanced ${value.toLocaleString()} gr`,
    });
    store.updateRoom(room);
    store.addLog(room.id, current.pubkey, `${current.displayName} mortgaged ${space.name} for ${value} grains.`);
    return room;
  });
}

export function unmortgageProperty(store: GameStore, roomId: string, actorPubkey: string, spaceIndex: number): RoomRecord {
  return store.transaction(() => {
    const { room, current } = requireActiveTurnPlayer(store, roomId, actorPubkey);
    if (room.turnPhase !== "ROLL" && room.turnPhase !== "END_TURN") {
      throw new GameRuleError(`Cannot unmortgage properties during ${room.turnPhase}`);
    }
    const space = getSpace(spaceIndex);
    if (!isOwnableSpace(space) || !space.priceDollars) throw new GameRuleError("Space cannot be unmortgaged");
    const prop = store.getProperty(room.id, spaceIndex);
    if (!prop || prop.ownerPubkey !== current.pubkey) throw new GameRuleError("You do not own this property", 403);
    if (!prop.mortgaged) throw new GameRuleError("Property is not mortgaged");

    const payoff = dollarsToGrains(Math.ceil((space.priceDollars / 2) * 1.1), room.grainsPerDollar);
    appendLedgerEntry(store, {
      roomId: room.id,
      entryType: "UNMORTGAGE",
      fromAccount: current.pubkey,
      toAccount: BANK_ACCOUNT,
      amountGrains: payoff,
      memo: `Unmortgaged ${space.name}`,
    });

    prop.mortgaged = false;
    store.upsertProperty(prop);
    resetEvents(room);
    pushEvent(room, {
      kind: "TRANSFER",
      actorPubkey: current.pubkey,
      fromAccount: current.pubkey,
      toAccount: BANK_ACCOUNT,
      amountGrains: payoff.toString(),
      spaceIndex: space.index,
      title: `Unmortgaged ${space.name}`,
      detail: `Paid ${payoff.toLocaleString()} gr (+10%)`,
    });
    store.updateRoom(room);
    store.addLog(room.id, current.pubkey, `${current.displayName} unmortgaged ${space.name} for ${payoff} grains.`);
    return room;
  });
}

export function payPendingDebt(store: GameStore, roomId: string, actorPubkey: string): RoomRecord {
  return store.transaction(() => {
    const { room, players, current } = requireActiveTurnPlayer(store, roomId, actorPubkey);
    if (room.turnPhase !== "DEBT_RESOLUTION" || room.pendingDebtGrains <= 0n) {
      throw new GameRuleError("No pending debt to pay");
    }
    const debtAmount = room.pendingDebtGrains;
    resetEvents(room);

    if (room.pendingCreditorPubkey === EACH_PLAYER_CREDITOR) {
      const others = getActivePlayers(players).filter((p) => p.pubkey !== current.pubkey);
      if (others.length > 0) {
        const perPlayer = debtAmount / BigInt(others.length);
        const rem = debtAmount % BigInt(others.length);
        for (const other of others) {
          if (perPlayer > 0n) {
            appendLedgerEntry(store, {
              roomId: room.id,
              entryType: "CARD_DEBIT",
              fromAccount: current.pubkey,
              toAccount: other.pubkey,
              amountGrains: perPlayer,
              memo: "Resolved pending debt to each player",
            });
            pushEvent(room, {
              kind: "TRANSFER",
              actorPubkey: current.pubkey,
              fromAccount: current.pubkey,
              toAccount: other.pubkey,
              amountGrains: perPlayer.toString(),
              title: "Debt Paid",
              detail: `Paid ${other.displayName}`,
            });
          }
        }
        if (rem > 0n) {
          appendLedgerEntry(store, {
            roomId: room.id,
            entryType: "CARD_DEBIT",
            fromAccount: current.pubkey,
            toAccount: feeRecipient(room),
            amountGrains: rem,
            memo: "Resolved pending debt remainder",
          });
        }
      } else {
        appendLedgerEntry(store, {
          roomId: room.id,
          entryType: "CARD_DEBIT",
          fromAccount: current.pubkey,
          toAccount: feeRecipient(room),
          amountGrains: debtAmount,
          memo: "Resolved pending debt",
        });
      }
    } else {
      const creditor = room.pendingCreditorPubkey ?? feeRecipient(room);
      appendLedgerEntry(store, {
        roomId: room.id,
        entryType: creditor === BANK_ACCOUNT || creditor === FREE_PARKING_ACCOUNT ? "TAX" : "RENT",
        fromAccount: current.pubkey,
        toAccount: creditor,
        amountGrains: debtAmount,
        memo: "Resolved pending debt",
      });
      pushEvent(room, {
        kind: "TRANSFER",
        actorPubkey: current.pubkey,
        fromAccount: current.pubkey,
        toAccount: creditor,
        amountGrains: debtAmount.toString(),
        title: "Debt Settled",
        detail: "Pending debt paid in full",
      });
    }

    store.addLog(room.id, current.pubkey, `${current.displayName} settled pending debt of ${debtAmount} grains.`);
    room.pendingDebtGrains = 0n;
    room.pendingCreditorPubkey = null;
    room.turnPhase = "END_TURN";

    if (current.inJail) {
      const wasForcedThirdTurn = current.jailTurns >= 3 && room.lastDice !== null;
      current.inJail = false;
      current.jailTurns = 0;
      store.updatePlayer(current);

      if (wasForcedThirdTurn && room.lastDice) {
        const sum = room.lastDice[0] + room.lastDice[1];
        const oldPos = current.position;
        const newPos = (oldPos + sum) % BOARD_SIZE;
        pushEvent(room, {
          kind: "MOVE",
          actorPubkey: current.pubkey,
          fromSpace: oldPos,
          toSpace: newPos,
          title: `Moved to ${getSpace(newPos).name}`,
          detail: `${sum} spaces after 3rd-turn Jail fine`,
          backward: false,
        });
        current.position = newPos;
        store.updatePlayer(current);
        resolveLanding(store, room, current, players, sum, 0);
        store.updateRoom(room);
        return room;
      }
    }

    room.turnPhase = "END_TURN";
    store.updateRoom(room);
    return room;
  });
}

function advanceTurn(store: GameStore, room: RoomRecord, players: PlayerRecord[]): void {
  const active = getActivePlayers(players);
  if (active.length <= 1) {
    finishRoom(store, room, active[0]?.pubkey ?? null);
    return;
  }

  let next = (room.currentTurnIndex + 1) % players.length;
  for (let i = 0; i < players.length; i++) {
    if (!players[next].bankrupt && !players[next].conceded) break;
    next = (next + 1) % players.length;
  }

  room.currentTurnIndex = next;
  room.turnPhase = "ROLL";
  room.doublesCount = 0;
  room.pendingSpaceIndex = null;
  room.lastCardText = null;
  room.turnNumber += 1;
  store.updateRoom(room);
}

export function endTurn(store: GameStore, roomId: string, actorPubkey: string): RoomRecord {
  return store.transaction(() => {
    const { room, players, current } = requireActiveTurnPlayer(store, roomId, actorPubkey);
    if (room.turnPhase !== "END_TURN") {
      throw new GameRuleError(`Cannot end turn during phase ${room.turnPhase}`);
    }

    // Extra roll on doubles if enabled and not in jail
    if (
      room.houseRules.doublesExtraRoll &&
      room.lastDice &&
      room.lastDice[0] === room.lastDice[1] &&
      room.doublesCount > 0 &&
      !current.inJail
    ) {
      room.turnPhase = "ROLL";
      store.updateRoom(room);
      store.addLog(room.id, current.pubkey, `${current.displayName} rolled doubles — roll again!`);
      return room;
    }

    advanceTurn(store, room, players);
    if (current.timeoutStrikes > 0) {
      current.timeoutStrikes = 0;
      store.updatePlayer(current);
    }
    return room;
  });
}

function validateTradeAssets(
  store: GameStore,
  room: RoomRecord,
  fromPlayer: PlayerRecord,
  toPlayer: PlayerRecord,
  offerCash: bigint,
  offerProps: number[],
  offerJailCards: number,
  reqCash: bigint,
  reqProps: number[],
  reqJailCards: number,
): void {
  if (offerCash < 0n || reqCash < 0n) {
    throw new GameRuleError("Trade cash amounts cannot be negative");
  }
  if (
    !Number.isFinite(offerJailCards) ||
    !Number.isInteger(offerJailCards) ||
    !Number.isFinite(reqJailCards) ||
    !Number.isInteger(reqJailCards) ||
    offerJailCards < 0 ||
    reqJailCards < 0
  ) {
    throw new GameRuleError("Get Out of Jail Free card counts must be non-negative integers");
  }
  const isEmpty =
    offerCash === 0n &&
    offerProps.length === 0 &&
    offerJailCards === 0 &&
    reqCash === 0n &&
    reqProps.length === 0 &&
    reqJailCards === 0;
  if (isEmpty) {
    throw new GameRuleError("Trade must include at least one asset");
  }

  const fromLockedBid =
    room.turnPhase === "AUCTION" && room.auction?.highestBidderPubkey === fromPlayer.pubkey
      ? BigInt(room.auction.highestBidGrains)
      : 0n;
  const toLockedBid =
    room.turnPhase === "AUCTION" && room.auction?.highestBidderPubkey === toPlayer.pubkey
      ? BigInt(room.auction.highestBidGrains)
      : 0n;
  const fromBal = getAccountBalance(store, room.id, fromPlayer.pubkey) - fromLockedBid;
  const toBal = getAccountBalance(store, room.id, toPlayer.pubkey) - toLockedBid;
  if (fromBal < offerCash) {
    throw new GameRuleError(`${fromPlayer.displayName} does not have enough available grains for the offered cash`);
  }
  if (toBal < reqCash) {
    throw new GameRuleError(`${toPlayer.displayName} does not have enough available grains for the requested cash`);
  }
  if (fromPlayer.getOutOfJailCards < offerJailCards) {
    throw new GameRuleError(`${fromPlayer.displayName} does not have enough Get Out of Jail Free cards`);
  }
  if (toPlayer.getOutOfJailCards < reqJailCards) {
    throw new GameRuleError(`${toPlayer.displayName} does not have enough Get Out of Jail Free cards`);
  }

  const allProps = store.getProperties(room.id);
  const checkPropList = (indices: number[], owner: PlayerRecord) => {
    for (const idx of indices) {
      const space = getSpace(idx);
      const prop = allProps.find((p) => p.spaceIndex === idx);
      if (!prop || prop.ownerPubkey !== owner.pubkey) {
        throw new GameRuleError(`${owner.displayName} does not own ${space.name}`);
      }
      if (space.colorGroup) {
        const anyHouses = allProps.some(
          (p) => COLOR_GROUPS[space.colorGroup!].includes(p.spaceIndex) && p.houses > 0,
        );
        if (anyHouses) {
          throw new GameRuleError(
            `Sell all buildings in the ${space.colorGroup.replaceAll("_", " ")} group before trading ${space.name}`,
          );
        }
      }
    }
  };
  checkPropList(offerProps, fromPlayer);
  checkPropList(reqProps, toPlayer);
}

function normalizePropIndices(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const unique = new Set<number>();
  for (const item of raw) {
    const n = Number(item);
    if (!Number.isInteger(n) || n < 0 || n >= BOARD_SIZE) {
      throw new GameRuleError(`Invalid space index in trade: ${String(item)}`);
    }
    unique.add(n);
  }
  return Array.from(unique).sort((a, b) => a - b);
}

export function proposeTrade(
  store: GameStore,
  roomId: string,
  actorPubkey: string,
  params: {
    toPubkey: string;
    offerCashGrains?: bigint;
    offerProperties?: unknown;
    offerJailCards?: number;
    requestCashGrains?: bigint;
    requestProperties?: unknown;
    requestJailCards?: number;
    note?: string;
  },
): TradeOfferRecord {
  return store.transaction(() => {
    const room = store.getRoomById(roomId);
    if (!room) throw new GameRuleError("Room not found", 404);
    if (room.status !== "ACTIVE") throw new GameRuleError("Trades are only allowed during an active match", 409);

    const players = store.getPlayers(roomId);
    const from = players.find((p) => p.pubkey === actorPubkey);
    const to = players.find((p) => p.pubkey === params.toPubkey);
    if (!from || from.bankrupt || from.conceded) {
      throw new GameRuleError("Only active players can propose trades", 403);
    }
    if (!to || to.bankrupt || to.conceded) {
      throw new GameRuleError("Target player is not active in this match", 404);
    }
    if (from.pubkey === to.pubkey) {
      throw new GameRuleError("Cannot trade with yourself");
    }

    const offerCash = params.offerCashGrains ?? 0n;
    const reqCash = params.requestCashGrains ?? 0n;
    const offerProps = normalizePropIndices(params.offerProperties);
    const reqProps = normalizePropIndices(params.requestProperties);
    const offerJail = Math.max(0, Math.floor(params.offerJailCards ?? 0));
    const reqJail = Math.max(0, Math.floor(params.requestJailCards ?? 0));
    const note = (params.note ?? "").trim().slice(0, 140);

    validateTradeAssets(store, room, from, to, offerCash, offerProps, offerJail, reqCash, reqProps, reqJail);

    const now = Math.floor(Date.now() / 1000);
    const trade: TradeOfferRecord = {
      id: `tr_${randomBytes(8).toString("hex")}`,
      roomId: room.id,
      fromPubkey: from.pubkey,
      toPubkey: to.pubkey,
      offerCashGrains: offerCash,
      offerProperties: offerProps,
      offerJailCards: offerJail,
      requestCashGrains: reqCash,
      requestProperties: reqProps,
      requestJailCards: reqJail,
      note,
      status: "PENDING",
      createdAt: now,
      updatedAt: now,
    };

    store.insertTrade(trade);
    const summary = [
      offerProps.map((i) => getSpace(i).name).join(", "),
      offerCash > 0n ? `${offerCash} gr` : "",
      offerJail > 0 ? `${offerJail} Jail card` : "",
    ].filter(Boolean).join(" + ") || "nothing";
    const reqSummary = [
      reqProps.map((i) => getSpace(i).name).join(", "),
      reqCash > 0n ? `${reqCash} gr` : "",
      reqJail > 0 ? `${reqJail} Jail card` : "",
    ].filter(Boolean).join(" + ") || "nothing";
    store.addLog(room.id, from.pubkey, `${from.displayName} proposed a trade to ${to.displayName}: ${summary} ↔ ${reqSummary}.`);
    store.updateRoom(room);
    return trade;
  });
}

export function acceptTrade(store: GameStore, roomId: string, actorPubkey: string, tradeId: string): TradeOfferRecord {
  return store.transaction(() => {
    const room = store.getRoomById(roomId);
    if (!room) throw new GameRuleError("Room not found", 404);
    if (room.status !== "ACTIVE") throw new GameRuleError("Match is not active", 409);

    const trade = store.getTradeById(tradeId);
    if (!trade || trade.roomId !== room.id) throw new GameRuleError("Trade offer not found", 404);
    if (trade.status !== "PENDING") throw new GameRuleError(`Trade is already ${trade.status}`, 409);
    if (trade.toPubkey !== actorPubkey) {
      throw new GameRuleError("Only the recipient can accept this trade", 403);
    }

    const players = store.getPlayers(roomId);
    const from = players.find((p) => p.pubkey === trade.fromPubkey);
    const to = players.find((p) => p.pubkey === trade.toPubkey);
    if (!from || !to || from.bankrupt || from.conceded || to.bankrupt || to.conceded) {
      store.updateTradeStatus(trade.id, "CANCELLED");
      throw new GameRuleError("One of the players is no longer active", 409);
    }

    validateTradeAssets(
      store,
      room,
      from,
      to,
      trade.offerCashGrains,
      trade.offerProperties,
      trade.offerJailCards,
      trade.requestCashGrains,
      trade.requestProperties,
      trade.requestJailCards,
    );

    // Transfer cash strictly through the append-only ledger (exact conservation)
    if (trade.offerCashGrains > 0n) {
      appendLedgerEntry(store, {
        roomId: room.id,
        entryType: "TRADE",
        fromAccount: from.pubkey,
        toAccount: to.pubkey,
        amountGrains: trade.offerCashGrains,
        memo: `Trade ${trade.id} cash`,
        idempotencyKey: `trade:${trade.id}:from`,
      });
    }
    if (trade.requestCashGrains > 0n) {
      appendLedgerEntry(store, {
        roomId: room.id,
        entryType: "TRADE",
        fromAccount: to.pubkey,
        toAccount: from.pubkey,
        amountGrains: trade.requestCashGrains,
        memo: `Trade ${trade.id} cash`,
        idempotencyKey: `trade:${trade.id}:to`,
      });
    }

    // Transfer properties (preserving mortgaged flag, classic Monopoly rule)
    const allProps = store.getProperties(room.id);
    for (const idx of trade.offerProperties) {
      const p = allProps.find((x) => x.spaceIndex === idx)!;
      p.ownerPubkey = to.pubkey;
      store.upsertProperty(p);
    }
    for (const idx of trade.requestProperties) {
      const p = allProps.find((x) => x.spaceIndex === idx)!;
      p.ownerPubkey = from.pubkey;
      store.upsertProperty(p);
    }

    // Transfer Get Out of Jail Free cards
    if (trade.offerJailCards !== trade.requestJailCards) {
      from.getOutOfJailCards = from.getOutOfJailCards - trade.offerJailCards + trade.requestJailCards;
      to.getOutOfJailCards = to.getOutOfJailCards - trade.requestJailCards + trade.offerJailCards;
      store.updatePlayer(from);
      store.updatePlayer(to);
    }

    store.updateTradeStatus(trade.id, "ACCEPTED");
    trade.status = "ACCEPTED";

    // Auto-cancel any conflicting pending trades referencing the swapped properties
    const swappedSet = new Set([...trade.offerProperties, ...trade.requestProperties]);
    if (swappedSet.size > 0) {
      for (const other of store.getTrades(room.id, 100)) {
        if (other.id === trade.id || other.status !== "PENDING") continue;
        const overlaps =
          other.offerProperties.some((i) => swappedSet.has(i)) ||
          other.requestProperties.some((i) => swappedSet.has(i));
        if (overlaps) store.updateTradeStatus(other.id, "CANCELLED");
      }
    }

    store.addLog(room.id, to.pubkey, `Trade sealed between ${from.displayName} and ${to.displayName}!`);
    resetEvents(room);
    pushEvent(room, {
      kind: "TRADE",
      actorPubkey: to.pubkey,
      fromAccount: from.pubkey,
      toAccount: to.pubkey,
      amountGrains: (trade.offerCashGrains > 0n ? trade.offerCashGrains : trade.requestCashGrains).toString(),
      title: "Trade Sealed",
      detail: `${from.displayName} ↔ ${to.displayName}`,
    });
    store.updateRoom(room);
    return trade;
  });
}

export function rejectTrade(store: GameStore, roomId: string, actorPubkey: string, tradeId: string): TradeOfferRecord {
  return store.transaction(() => {
    const trade = store.getTradeById(tradeId);
    if (!trade || trade.roomId !== roomId) throw new GameRuleError("Trade offer not found", 404);
    if (trade.status !== "PENDING") throw new GameRuleError(`Trade is already ${trade.status}`, 409);
    if (trade.toPubkey !== actorPubkey) throw new GameRuleError("Only the recipient can reject this trade", 403);
    store.updateTradeStatus(trade.id, "REJECTED");
    trade.status = "REJECTED";
    const to = store.getPlayer(roomId, actorPubkey);
    store.addLog(roomId, actorPubkey, `${to?.displayName ?? shortPubkey(actorPubkey)} declined a trade offer.`);
    return trade;
  });
}

export function cancelTrade(store: GameStore, roomId: string, actorPubkey: string, tradeId: string): TradeOfferRecord {
  return store.transaction(() => {
    const trade = store.getTradeById(tradeId);
    if (!trade || trade.roomId !== roomId) throw new GameRuleError("Trade offer not found", 404);
    if (trade.status !== "PENDING") throw new GameRuleError(`Trade is already ${trade.status}`, 409);
    if (trade.fromPubkey !== actorPubkey) throw new GameRuleError("Only the sender can cancel this trade", 403);
    store.updateTradeStatus(trade.id, "CANCELLED");
    trade.status = "CANCELLED";
    const from = store.getPlayer(roomId, actorPubkey);
    store.addLog(roomId, actorPubkey, `${from?.displayName ?? shortPubkey(actorPubkey)} cancelled a trade offer.`);
    return trade;
  });
}

function finishRoom(store: GameStore, room: RoomRecord, winnerPubkey: string | null): void {
  room.status = "FINISHED";
  room.winnerPubkey = winnerPubkey;
  room.pendingDebtGrains = 0n;
  room.pendingCreditorPubkey = null;
  room.pendingSpaceIndex = null;
  room.auction = null;
  room.finishedAt = Math.floor(Date.now() / 1000);
  store.updateRoom(room);
  for (const t of store.getTrades(room.id, 100)) {
    if (t.status === "PENDING") store.updateTradeStatus(t.id, "CANCELLED");
  }
  generateRoomSettlements(store, room.id);
}

export function concedeOrBankrupt(
  store: GameStore,
  roomId: string,
  actorPubkey: string,
  reason: "CONCEDE" | "BANKRUPT" = "CONCEDE",
): RoomRecord {
  return store.transaction(() => {
    const room = store.getRoomById(roomId);
    if (!room) throw new GameRuleError("Room not found", 404);
    if (room.status === "LOBBY") {
      throw new GameRuleError("Use cancel lobby before the match starts");
    }
    if (room.status !== "ACTIVE") {
      throw new GameRuleError("Match is already finished", 409);
    }
    const players = store.getPlayers(roomId);
    const player = players.find((p) => p.pubkey === actorPubkey);
    if (!player) throw new GameRuleError("Player not in room", 404);
    if (player.bankrupt || player.conceded) return room;

    if (reason === "BANKRUPT") {
      if (room.turnPhase !== "DEBT_RESOLUTION" || players[room.currentTurnIndex]?.pubkey !== actorPubkey) {
        throw new GameRuleError("You can only declare bankruptcy when unable to pay a pending debt on your turn");
      }
      const cash = getAccountBalance(store, room.id, player.pubkey);
      if (cash >= room.pendingDebtGrains) {
        throw new GameRuleError("You have enough cash to pay your pending debt; use Pay Debt or Concede instead");
      }
    }

    // Release player's properties back to bank (or single player creditor on bankruptcy).
    const props = store.getProperties(room.id).filter((p) => p.ownerPubkey === player.pubkey);
    const rawCreditor =
      reason === "BANKRUPT" && room.pendingCreditorPubkey && players[room.currentTurnIndex]?.pubkey === actorPubkey
        ? room.pendingCreditorPubkey
        : null;
    const isEachPlayerDebt = rawCreditor === EACH_PLAYER_CREDITOR;
    const creditor = rawCreditor && !isEachPlayerDebt ? rawCreditor : null;

    for (const p of props) {
      if (creditor) {
        p.ownerPubkey = creditor;
        p.houses = 0;
        store.upsertProperty(p);
      } else {
        store.deleteProperty(room.id, p.spaceIndex);
      }
    }

    // If bankrupt to another player (or to all active players via card), transfer remaining cash balance.
    if (reason === "BANKRUPT" && isEachPlayerDebt) {
      const bal = getAccountBalance(store, room.id, player.pubkey);
      const others = getActivePlayers(players).filter((p) => p.pubkey !== player.pubkey);
      if (bal > 0n && others.length > 0) {
        const share = bal / BigInt(others.length);
        let rem = bal % BigInt(others.length);
        for (const other of others) {
          const extra = rem > 0n ? 1n : 0n;
          if (rem > 0n) rem -= 1n;
          const amt = share + extra;
          if (amt > 0n) {
            appendLedgerEntry(store, {
              roomId: room.id,
              entryType: "BANKRUPT_TRANSFER",
              fromAccount: player.pubkey,
              toAccount: other.pubkey,
              amountGrains: amt,
              memo: `${player.displayName} bankrupt cash split`,
            });
          }
        }
      }
    } else if (reason === "BANKRUPT" && creditor) {
      const bal = getAccountBalance(store, room.id, player.pubkey);
      if (bal > 0n) {
        appendLedgerEntry(store, {
          roomId: room.id,
          entryType: "BANKRUPT_TRANSFER",
          fromAccount: player.pubkey,
          toAccount: creditor,
          amountGrains: bal,
          memo: `${player.displayName} bankrupt cash transfer`,
        });
      }
    }

    if (reason === "BANKRUPT") player.bankrupt = true;
    else player.conceded = true;
    store.updatePlayer(player);

    store.addLog(
      room.id,
      player.pubkey,
      `${player.displayName} ${reason === "BANKRUPT" ? "declared bankruptcy" : "conceded"}.`,
    );

    // Cancel any pending trades involving the exiting player
    for (const t of store.getTrades(room.id, 100)) {
      if (t.status === "PENDING" && (t.fromPubkey === player.pubkey || t.toPubkey === player.pubkey)) {
        store.updateTradeStatus(t.id, "CANCELLED");
      }
    }

    if (room.turnPhase === "AUCTION" && room.auction) {
      if (room.auction.highestBidderPubkey === player.pubkey) {
        room.auction.highestBidderPubkey = null;
        room.auction.highestBidGrains = "0";
      }
      if (!room.auction.passedPubkeys.includes(player.pubkey)) {
        room.auction.passedPubkeys.push(player.pubkey);
      }
      maybeResolveAuction(store, room, players);
    }

    const remaining = getActivePlayers(players);
    if (remaining.length <= 1) {
      finishRoom(store, room, remaining[0]?.pubkey ?? null);
    } else if (players[room.currentTurnIndex]?.pubkey === actorPubkey) {
      room.pendingDebtGrains = 0n;
      room.pendingCreditorPubkey = null;
      advanceTurn(store, room, players);
    }

    return room;
  });
}

/**
 * Deterministic failure handling for abandoned matches:
 * - If still in LOBBY: cancel and issue full buy-in refunds.
 * - If ACTIVE: finish match and settle proportionally on current state.
 */
export function adminBankAdjust(
  store: GameStore,
  params: {
    roomId: string;
    adminPubkey: string;
    fromAccount: string;
    toAccount: string;
    amountGrains: bigint;
    memo: string;
  },
): RoomRecord {
  return store.transaction(() => {
    const room = store.getRoomById(params.roomId);
    if (!room) throw new GameRuleError("Room not found", 404);
    if (params.amountGrains <= 0n) throw new GameRuleError("Adjustment amount must be positive");
    const memo = params.memo.trim().slice(0, 140);
    if (!memo) throw new GameRuleError("A reason memo is required for bank adjustments");

    const allowedSystem = new Set([BANK_ACCOUNT, FREE_PARKING_ACCOUNT]);
    const validAccount = (acc: string) =>
      allowedSystem.has(acc) || Boolean(store.getPlayer(room.id, acc));
    if (!validAccount(params.fromAccount) || !validAccount(params.toAccount)) {
      throw new GameRuleError("Invalid source or destination account");
    }
    if (params.fromAccount === params.toAccount) {
      throw new GameRuleError("Source and destination accounts must differ");
    }

    appendLedgerEntry(store, {
      roomId: room.id,
      entryType: "ADMIN_ADJUST",
      fromAccount: params.fromAccount,
      toAccount: params.toAccount,
      amountGrains: params.amountGrains,
      memo: `[ADMIN] ${memo}`,
    });

    resetEvents(room);
    pushEvent(room, {
      kind: "TRANSFER",
      actorPubkey: params.adminPubkey,
      fromAccount: params.fromAccount,
      toAccount: params.toAccount,
      amountGrains: params.amountGrains.toString(),
      title: "Bank Adjustment",
      detail: memo,
    });
    store.addLog(
      room.id,
      params.adminPubkey,
      `Bank admin adjusted ${params.amountGrains} grains (${params.fromAccount === BANK_ACCOUNT ? "BANK" : params.fromAccount === FREE_PARKING_ACCOUNT ? "FREE_PARKING" : shortPubkey(params.fromAccount)} → ${params.toAccount === BANK_ACCOUNT ? "BANK" : params.toAccount === FREE_PARKING_ACCOUNT ? "FREE_PARKING" : shortPubkey(params.toAccount)}): ${memo}`,
    );
    store.updateRoom(room);
    return room;
  });
}

export function adminForceEndTurn(store: GameStore, roomId: string, adminPubkey: string): RoomRecord {
  return store.transaction(() => {
    const room = store.getRoomById(roomId);
    if (!room) throw new GameRuleError("Room not found", 404);
    if (room.status !== "ACTIVE") throw new GameRuleError("Room is not active", 409);
    const players = store.getPlayers(room.id);
    const prev = players[room.currentTurnIndex];
    room.pendingDebtGrains = 0n;
    room.pendingCreditorPubkey = null;
    room.pendingSpaceIndex = null;
    room.auction = null;
    store.addLog(room.id, adminPubkey, `Bank admin forced end of turn for ${prev?.displayName ?? "current player"}.`);
    advanceTurn(store, room, players);
    return room;
  });
}

/**
 * Advance per-round timeout strikes for the current turn player whenever
 * `turnTimeoutSecs` elapses without an action. Each strike resets the round
 * countdown cleanly so players get 3 strikes before Resolve Timeout unlocks.
 */
export function syncTurnTimeoutStrikes(
  store: GameStore,
  roomId: string,
  turnTimeoutSecs: number,
  maxStrikes = 3,
): boolean {
  if (turnTimeoutSecs <= 0) return false;
  return store.transaction(() => {
    const room = store.getRoomById(roomId);
    if (!room || room.status !== "ACTIVE") return false;
    const now = Math.floor(Date.now() / 1000);
    const elapsed = now - room.updatedAt;
    if (elapsed < turnTimeoutSecs) return false;

    const periods = Math.floor(elapsed / turnTimeoutSecs);
    const players = store.getPlayers(room.id);
    const current = players[room.currentTurnIndex];
    let changed = false;

    if (current && !current.bankrupt && !current.conceded && current.timeoutStrikes < maxStrikes) {
      const nextStrikes = Math.min(maxStrikes, current.timeoutStrikes + periods);
      if (nextStrikes > current.timeoutStrikes) {
        current.timeoutStrikes = nextStrikes;
        store.updatePlayer(current);
        store.addLog(
          room.id,
          current.pubkey,
          `${current.displayName} timed out (Strike ${current.timeoutStrikes}/${maxStrikes}).`,
        );
        changed = true;
      }
    }

    const advancedUpdatedAt = room.updatedAt + periods * turnTimeoutSecs;
    store.setRoomUpdatedAt(room.id, advancedUpdatedAt);
    return changed;
  });
}

export function resolveAbandonedRoom(store: GameStore, roomId: string): RoomRecord {
  return store.transaction(() => {
    const room = store.getRoomById(roomId);
    if (!room) throw new GameRuleError("Room not found", 404);
    if (room.status === "FINISHED" || room.status === "CANCELLED") return room;

    if (room.status === "LOBBY") {
      room.status = "CANCELLED";
      room.finishedAt = Math.floor(Date.now() / 1000);
      store.updateRoom(room);
      generateLobbyRefunds(store, room.id);
      return room;
    }

    // Active room: pick highest net-worth active player as winner label and settle pool.
    const players = getPlayersSafe(store, room.id);
    const properties = store.getProperties(room.id);
    const balances = getRoomBalances(store, room.id);
    const active = getActivePlayers(players);
    let winner: string | null = null;
    let best = -1n;
    for (const p of active) {
      const cash = balances.get(p.pubkey) ?? 0n;
      let propVal = 0n;
      for (const prop of properties) {
        if (prop.ownerPubkey !== p.pubkey) continue;
        const sp = getSpace(prop.spaceIndex);
        if (sp.priceDollars) {
          propVal += dollarsToGrains(
            prop.mortgaged ? Math.floor(sp.priceDollars / 2) : sp.priceDollars,
            room.grainsPerDollar,
          );
        }
        if (sp.houseCostDollars && prop.houses > 0) {
          propVal += dollarsToGrains(prop.houses * Math.floor(sp.houseCostDollars / 2), room.grainsPerDollar);
        }
      }
      const nw = cash + propVal;
      if (nw > best) {
        best = nw;
        winner = p.pubkey;
      }
    }
    store.addLog(room.id, null, "Room resolved due to inactivity timeout; settling on current net worth.");
    finishRoom(store, room, winner);
    return room;
  });
}

function getPlayersSafe(store: GameStore, roomId: string): PlayerRecord[] {
  return store.getPlayers(roomId);
}

export function buildRoomSnapshot(store: GameStore, roomId: string): RoomSnapshot {
  const room = store.getRoomById(roomId);
  if (!room) throw new GameRuleError("Room not found", 404);

  const players = store.getPlayers(roomId);
  const properties = store.getProperties(roomId);
  const trades = store.getTrades(roomId, 30);
  const settlements = store.getSettlements(roomId);
  const logs = store.getLogs(roomId, 60);
  const conservation = verifyLedgerConservation(store, roomId);
  const balances = getRoomBalances(store, roomId);

  const currentTurnPubkey =
    room.status === "ACTIVE" ? (players[room.currentTurnIndex]?.pubkey ?? null) : null;

  return {
    room: {
      id: room.id,
      code: room.code,
      name: room.name,
      hostPubkey: room.hostPubkey,
      status: room.status,
      buyInGrains: room.buyInGrains.toString(),
      grainsPerDollar: room.grainsPerDollar.toString(),
      maxPlayers: room.maxPlayers,
      houseRules: room.houseRules,
      currentTurnIndex: room.currentTurnIndex,
      currentTurnPubkey,
      turnPhase: room.turnPhase,
      doublesCount: room.doublesCount,
      lastDice: room.lastDice,
      pendingSpaceIndex: room.pendingSpaceIndex,
      auction: room.auction,
      pendingDebtGrains: room.pendingDebtGrains.toString(),
      pendingCreditorPubkey: room.pendingCreditorPubkey,
      lastCardText: room.lastCardText,
      lastEvents: room.lastEvents,
      fairness: room.fairness
        ? {
            serverSeedHash: room.fairness.serverSeedHash,
            serverSeed:
              room.status === "FINISHED" || room.status === "CANCELLED"
                ? room.fairness.serverSeed
                : null,
            revealed: room.status === "FINISHED" || room.status === "CANCELLED",
            clientSeed: room.fairness.clientSeed,
            nonce: room.fairness.nonce,
            rolls: room.fairness.rolls,
          }
        : null,
      freeParkingPotGrains: conservation.freeParkingBalance.toString(),
      winnerPubkey: room.winnerPubkey,
      poolGrains: room.poolGrains.toString(),
      bankBalanceGrains: conservation.bankBalance.toString(),
      totalAccountedGrains: conservation.totalAccounted.toString(),
      conservationOk: conservation.ok,
      turnNumber: room.turnNumber,
      createdAt: room.createdAt,
      updatedAt: room.updatedAt,
      startedAt: room.startedAt,
      finishedAt: room.finishedAt,
    },
    players: players.map((p) => {
      const cash = balances.get(p.pubkey) ?? 0n;
      let propValue = 0n;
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
      return {
        pubkey: p.pubkey,
        seatIndex: p.seatIndex,
        displayName: p.displayName,
        position: p.position,
        inJail: p.inJail,
        jailTurns: p.jailTurns,
        getOutOfJailCards: p.getOutOfJailCards,
        bankrupt: p.bankrupt,
        conceded: p.conceded,
        connected: p.connected,
        timeoutStrikes: p.timeoutStrikes,
        buyInStatus: p.buyInStatus,
        buyInGrains: p.buyInGrains.toString(),
        balanceGrains: cash.toString(),
        netWorthGrains: (cash + propValue).toString(),
        depositQuoteId: p.depositQuoteId,
        depositAddress: p.depositAddress,
      };
    }),
    properties: properties.map((p) => ({
      spaceIndex: p.spaceIndex,
      ownerPubkey: p.ownerPubkey,
      houses: p.houses,
      mortgaged: p.mortgaged,
    })),
    trades: trades.map((t) => ({
      id: t.id,
      fromPubkey: t.fromPubkey,
      toPubkey: t.toPubkey,
      offerCashGrains: t.offerCashGrains.toString(),
      offerProperties: t.offerProperties,
      offerJailCards: t.offerJailCards,
      requestCashGrains: t.requestCashGrains.toString(),
      requestProperties: t.requestProperties,
      requestJailCards: t.requestJailCards,
      note: t.note,
      status: t.status,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
    })),
    settlements: settlements.map((s) => ({
      id: s.id,
      pubkey: s.pubkey,
      amountGrains: s.amountGrains.toString(),
      payoutType: s.payoutType,
      status: s.status,
      method: s.method,
      destinationAddress: s.destinationAddress,
      mintQuoteId: s.mintQuoteId,
      txid: s.txid,
      errorMessage: s.errorMessage,
      hasBearerNote: Boolean(s.bearerNote),
    })),
    logs: logs.map((l) => ({
      id: l.id,
      actorPubkey: l.actorPubkey,
      message: l.message,
      createdAt: l.createdAt,
    })),
  };
}
