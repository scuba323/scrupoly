/**
 * Core domain types for Scrupoly.
 * All monetary amounts are stored as exact integer strings (serialized bigint grains)
 * in JSON/SQLite and operated on strictly as bigint in memory.
 */

export type { PublicRoomFairness, RoomFairnessRecord, RollProofEntry } from "./game/fairness.ts";
import type { PublicRoomFairness, RoomFairnessRecord } from "./game/fairness.ts";

export type RoomStatus = "LOBBY" | "ACTIVE" | "FINISHED" | "CANCELLED";

export type BuyInStatus = "PENDING_QUOTE" | "PENDING_DEPOSIT" | "CONFIRMED" | "FAILED" | "REFUNDED";

export type TurnPhase = "ROLL" | "BUY_OR_PASS" | "AUCTION" | "END_TURN" | "DEBT_RESOLUTION";

export type SpaceKind =
  | "GO"
  | "PROPERTY"
  | "RAILROAD"
  | "UTILITY"
  | "TAX"
  | "CHANCE"
  | "COMMUNITY_CHEST"
  | "JAIL"
  | "FREE_PARKING"
  | "GO_TO_JAIL";

export type ColorGroup =
  | "BROWN"
  | "LIGHT_BLUE"
  | "PINK"
  | "ORANGE"
  | "RED"
  | "YELLOW"
  | "GREEN"
  | "DARK_BLUE";

export interface SpaceDefinition {
  index: number;
  name: string;
  kind: SpaceKind;
  colorGroup?: ColorGroup;
  /** Purchase price in classic game dollars (scaled by grainsPerDollar). */
  priceDollars?: number;
  /** House/hotel build cost in classic game dollars. */
  houseCostDollars?: number;
  /** Rent schedule: [base, 1H, 2H, 3H, 4H, hotel] in classic game dollars. */
  rentDollars?: readonly [number, number, number, number, number, number];
  /** Tax amount in classic game dollars. */
  taxDollars?: number;
}

export interface NostrEvent {
  id: string;
  pubkey: string;
  created_at: number;
  kind: number;
  tags: string[][];
  content: string;
  sig: string;
}

export interface HouseRules {
  /** Taxes, jail fines, and card debits collect in Free Parking instead of the bank. */
  freeParkingPot: boolean;
  /** Landing directly on GO pays 𝕄400 instead of 𝕄200. */
  doubleOnGo: boolean;
  /** Rolling doubles grants an extra roll (3 in a row still sends to Jail). */
  doublesExtraRoll: boolean;
  /** Players currently in Jail cannot collect rent. */
  noRentInJail: boolean;
  /** Enforce even-building/selling rule across a color group. */
  evenBuildRequired: boolean;
  /** Default room setting: automatically open the Title-Deed card when landing on an unowned property. */
  autoOpenDeed: boolean;
  /** When a player passes on an unowned property, open it to auction among all active players. */
  auctionsOnPass: boolean;
}

export const DEFAULT_HOUSE_RULES: HouseRules = {
  freeParkingPot: false,
  doubleOnGo: false,
  doublesExtraRoll: true,
  noRentInJail: false,
  evenBuildRequired: true,
  autoOpenDeed: true,
  auctionsOnPass: false,
};

export interface AuctionState {
  spaceIndex: number;
  highestBidGrains: string;
  highestBidderPubkey: string | null;
  passedPubkeys: string[];
  startedAt: number;
}

export interface TurnEventRecord {
  id: number;
  kind:
    | "ROLL"
    | "MOVE"
    | "PASS_GO"
    | "CARD"
    | "BUY_PROMPT"
    | "BUY"
    | "PASS"
    | "AUCTION"
    | "TRANSFER"
    | "JAIL"
    | "FREE_PARKING"
    | "DEBT"
    | "BUILD"
    | "TRADE"
    | "INFO";
  actorPubkey?: string;
  fromAccount?: string;
  toAccount?: string;
  amountGrains?: string;
  fromSpace?: number;
  toSpace?: number;
  spaceIndex?: number;
  deckType?: "CHANCE" | "COMMUNITY_CHEST";
  title: string;
  detail: string;
  backward?: boolean;
}

export interface RoomRecord {
  id: string;
  code: string;
  name: string;
  hostPubkey: string;
  status: RoomStatus;
  buyInGrains: bigint;
  grainsPerDollar: bigint;
  maxPlayers: number;
  houseRules: HouseRules;
  currentTurnIndex: number;
  turnPhase: TurnPhase;
  doublesCount: number;
  lastDice: [number, number] | null;
  pendingSpaceIndex: number | null;
  auction: AuctionState | null;
  pendingDebtGrains: bigint;
  pendingCreditorPubkey: string | null; // null = bank
  chanceDeckOrder: number[];
  chanceDeckPos: number;
  chestDeckOrder: number[];
  chestDeckPos: number;
  lastCardText: string | null;
  lastEvents: TurnEventRecord[];
  fairness: RoomFairnessRecord | null;
  winnerPubkey: string | null;
  poolGrains: bigint;
  turnNumber: number;
  createdAt: number;
  updatedAt: number;
  startedAt: number | null;
  finishedAt: number | null;
}

export interface PlayerRecord {
  roomId: string;
  pubkey: string;
  seatIndex: number;
  displayName: string;
  position: number;
  inJail: boolean;
  jailTurns: number;
  getOutOfJailCards: number;
  bankrupt: boolean;
  conceded: boolean;
  connected: boolean;
  timeoutStrikes: number;
  buyInStatus: BuyInStatus;
  buyInGrains: bigint;
  depositQuoteId: string | null;
  depositAddress: string | null;
  depositedNoteHash: string | null;
  joinedAt: number;
  lastSeenAt: number;
}

export interface PropertyState {
  roomId: string;
  spaceIndex: number;
  ownerPubkey: string;
  houses: number; // 0..4, 5 = hotel
  mortgaged: boolean;
}

export type LedgerEntryType =
  | "BUY_IN"
  | "PURCHASE"
  | "RENT"
  | "TAX"
  | "PASS_GO"
  | "CARD_CREDIT"
  | "CARD_DEBIT"
  | "HOUSE_BUILD"
  | "HOUSE_SELL"
  | "MORTGAGE"
  | "UNMORTGAGE"
  | "JAIL_FINE"
  | "TRADE"
  | "CONCEDE_LIQUIDATION"
  | "BANKRUPT_TRANSFER"
  | "REFUND"
  | "SETTLEMENT_OUT"
  | "ADMIN_ADJUST";

export interface LedgerEntry {
  id: number;
  roomId: string;
  seq: number;
  entryType: LedgerEntryType;
  /** Account pubkey (64-hex Nostr pubkey) or "BANK" / "FREE_PARKING" / "POOL_EXTERNAL". */
  fromAccount: string;
  toAccount: string;
  amountGrains: bigint;
  memo: string;
  idempotencyKey: string | null;
  createdAt: number;
}

export type SettlementStatus = "PENDING" | "PROCESSING" | "CLAIMED" | "MELT_PENDING" | "CONFIRMED" | "REFUNDED" | "FAILED";

export interface SettlementRecord {
  id: string;
  roomId: string;
  pubkey: string;
  amountGrains: bigint;
  payoutType: "SETTLEMENT" | "REFUND";
  status: SettlementStatus;
  method: "ECASH_NOTE" | "L1_MELT" | null;
  destinationAddress: string | null;
  mintQuoteId: string | null;
  bearerNote: string | null;
  txid: string | null;
  errorMessage: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface DepositQuoteRecord {
  quoteId: string;
  roomId: string;
  pubkey: string;
  amountGrains: bigint;
  depositAddress: string;
  status: "UNPAID" | "PAID" | "MINTED" | "SWAPPED_CREDITED" | "EXPIRED" | "REJECTED";
  noteHash: string | null;
  createdAt: number;
  updatedAt: number;
}

export type TradeStatus = "PENDING" | "ACCEPTED" | "REJECTED" | "CANCELLED";

export interface TradeOfferRecord {
  id: string;
  roomId: string;
  fromPubkey: string;
  toPubkey: string;
  offerCashGrains: bigint;
  offerProperties: number[];
  offerJailCards: number;
  requestCashGrains: bigint;
  requestProperties: number[];
  requestJailCards: number;
  note: string;
  status: TradeStatus;
  createdAt: number;
  updatedAt: number;
}

export interface GameLogEntry {
  id: number;
  roomId: string;
  actorPubkey: string | null;
  message: string;
  createdAt: number;
}

export interface RoomSnapshot {
  room: {
    id: string;
    code: string;
    hostPubkey: string;
    status: RoomStatus;
    buyInGrains: string;
    grainsPerDollar: string;
    maxPlayers: number;
    houseRules: HouseRules;
    currentTurnIndex: number;
    currentTurnPubkey: string | null;
    turnPhase: TurnPhase;
    doublesCount: number;
    lastDice: [number, number] | null;
    pendingSpaceIndex: number | null;
    auction: AuctionState | null;
    pendingDebtGrains: string;
    pendingCreditorPubkey: string | null;
    lastCardText: string | null;
    lastEvents: TurnEventRecord[];
    fairness: PublicRoomFairness | null;
    freeParkingPotGrains: string;
    winnerPubkey: string | null;
    poolGrains: string;
    bankBalanceGrains: string;
    totalAccountedGrains: string;
    conservationOk: boolean;
    turnNumber: number;
    createdAt: number;
    updatedAt: number;
    startedAt: number | null;
    finishedAt: number | null;
  };
  players: Array<{
    pubkey: string;
    seatIndex: number;
    displayName: string;
    position: number;
    inJail: boolean;
    jailTurns: number;
    getOutOfJailCards: number;
    bankrupt: boolean;
    conceded: boolean;
    connected: boolean;
    timeoutStrikes: number;
    buyInStatus: BuyInStatus;
    buyInGrains: string;
    balanceGrains: string;
    netWorthGrains: string;
    depositQuoteId: string | null;
    depositAddress: string | null;
  }>;
  properties: Array<{
    spaceIndex: number;
    ownerPubkey: string;
    houses: number;
    mortgaged: boolean;
  }>;
  trades: Array<{
    id: string;
    fromPubkey: string;
    toPubkey: string;
    offerCashGrains: string;
    offerProperties: number[];
    offerJailCards: number;
    requestCashGrains: string;
    requestProperties: number[];
    requestJailCards: number;
    note: string;
    status: TradeStatus;
    createdAt: number;
    updatedAt: number;
  }>;
  settlements: Array<{
    id: string;
    pubkey: string;
    amountGrains: string;
    payoutType: "SETTLEMENT" | "REFUND";
    status: SettlementStatus;
    method: "ECASH_NOTE" | "L1_MELT" | null;
    destinationAddress: string | null;
    mintQuoteId: string | null;
    txid: string | null;
    errorMessage: string | null;
    hasBearerNote: boolean;
  }>;
  logs: Array<{
    id: number;
    actorPubkey: string | null;
    message: string;
    createdAt: number;
  }>;
}
