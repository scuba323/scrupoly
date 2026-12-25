/**
 * Faithful 40-space Monopoly-style board definition with Chance & Community Chest decks.
 * All dollar amounts are classic Monopoly units multiplied by `room.grainsPerDollar`
 * (default 1,000 grains per dollar, so $1,500 starting cash = 1,500,000 grains = 0.015 XSL).
 */

import type { ColorGroup, SpaceDefinition } from "../types.ts";

export const BOARD_SIZE = 40;
export const JAIL_SPACE_INDEX = 10;
export const GO_TO_JAIL_INDEX = 30;
export const PASS_GO_DOLLARS = 200;
export const JAIL_FINE_DOLLARS = 50;

export const BOARD_SPACES: readonly SpaceDefinition[] = [
  { index: 0, name: "GO", kind: "GO" },
  {
    index: 1,
    name: "Grain Alley",
    kind: "PROPERTY",
    colorGroup: "BROWN",
    priceDollars: 60,
    houseCostDollars: 50,
    rentDollars: [2, 10, 30, 90, 160, 250],
  },
  { index: 2, name: "Community Chest", kind: "COMMUNITY_CHEST" },
  {
    index: 3,
    name: "Mempool Avenue",
    kind: "PROPERTY",
    colorGroup: "BROWN",
    priceDollars: 60,
    houseCostDollars: 50,
    rentDollars: [4, 20, 60, 180, 320, 450],
  },
  { index: 4, name: "Network Fee Tax", kind: "TAX", taxDollars: 200 },
  { index: 5, name: "North Relay Rail", kind: "RAILROAD", priceDollars: 200 },
  {
    index: 6,
    name: "Bech32 Street",
    kind: "PROPERTY",
    colorGroup: "LIGHT_BLUE",
    priceDollars: 100,
    houseCostDollars: 50,
    rentDollars: [6, 30, 90, 270, 400, 550],
  },
  { index: 7, name: "Chance", kind: "CHANCE" },
  {
    index: 8,
    name: "Blake3 Lane",
    kind: "PROPERTY",
    colorGroup: "LIGHT_BLUE",
    priceDollars: 100,
    houseCostDollars: 50,
    rentDollars: [6, 30, 90, 270, 400, 550],
  },
  {
    index: 9,
    name: "Entropy Place",
    kind: "PROPERTY",
    colorGroup: "LIGHT_BLUE",
    priceDollars: 120,
    houseCostDollars: 50,
    rentDollars: [8, 40, 100, 300, 450, 600],
  },
  { index: 10, name: "Jail / Just Visiting", kind: "JAIL" },
  {
    index: 11,
    name: "Outpoint Plaza",
    kind: "PROPERTY",
    colorGroup: "PINK",
    priceDollars: 140,
    houseCostDollars: 100,
    rentDollars: [10, 50, 150, 450, 625, 750],
  },
  { index: 12, name: "RandomX Power", kind: "UTILITY", priceDollars: 150 },
  {
    index: 13,
    name: "Sighash Row",
    kind: "PROPERTY",
    colorGroup: "PINK",
    priceDollars: 140,
    houseCostDollars: 100,
    rentDollars: [10, 50, 150, 450, 625, 750],
  },
  {
    index: 14,
    name: "Merkle Way",
    kind: "PROPERTY",
    colorGroup: "PINK",
    priceDollars: 160,
    houseCostDollars: 100,
    rentDollars: [12, 60, 180, 500, 700, 900],
  },
  { index: 15, name: "East Relay Rail", kind: "RAILROAD", priceDollars: 200 },
  {
    index: 16,
    name: "Dust Floor Square",
    kind: "PROPERTY",
    colorGroup: "ORANGE",
    priceDollars: 180,
    houseCostDollars: 100,
    rentDollars: [14, 70, 200, 550, 750, 950],
  },
  { index: 17, name: "Community Chest", kind: "COMMUNITY_CHEST" },
  {
    index: 18,
    name: "Schnorr Terrace",
    kind: "PROPERTY",
    colorGroup: "ORANGE",
    priceDollars: 180,
    houseCostDollars: 100,
    rentDollars: [14, 70, 200, 550, 750, 950],
  },
  {
    index: 19,
    name: "Nostr Avenue",
    kind: "PROPERTY",
    colorGroup: "ORANGE",
    priceDollars: 200,
    houseCostDollars: 100,
    rentDollars: [16, 80, 220, 600, 800, 1000],
  },
  { index: 20, name: "Free Parking", kind: "FREE_PARKING" },
  {
    index: 21,
    name: "Epoch Terrace",
    kind: "PROPERTY",
    colorGroup: "RED",
    priceDollars: 220,
    houseCostDollars: 150,
    rentDollars: [18, 90, 250, 700, 875, 1050],
  },
  { index: 22, name: "Chance", kind: "CHANCE" },
  {
    index: 23,
    name: "Quorum Street",
    kind: "PROPERTY",
    colorGroup: "RED",
    priceDollars: 220,
    houseCostDollars: 150,
    rentDollars: [18, 90, 250, 700, 875, 1050],
  },
  {
    index: 24,
    name: "Guardian Blvd",
    kind: "PROPERTY",
    colorGroup: "RED",
    priceDollars: 240,
    houseCostDollars: 150,
    rentDollars: [20, 100, 300, 750, 925, 1100],
  },
  { index: 25, name: "South Relay Rail", kind: "RAILROAD", priceDollars: 200 },
  {
    index: 26,
    name: "STARK Promenade",
    kind: "PROPERTY",
    colorGroup: "YELLOW",
    priceDollars: 260,
    houseCostDollars: 150,
    rentDollars: [22, 110, 330, 800, 975, 1150],
  },
  {
    index: 27,
    name: "Nullifier Park",
    kind: "PROPERTY",
    colorGroup: "YELLOW",
    priceDollars: 260,
    houseCostDollars: 150,
    rentDollars: [22, 110, 330, 800, 975, 1150],
  },
  { index: 28, name: "Mint Waterworks", kind: "UTILITY", priceDollars: 150 },
  {
    index: 29,
    name: "Winterfell Gardens",
    kind: "PROPERTY",
    colorGroup: "YELLOW",
    priceDollars: 280,
    houseCostDollars: 150,
    rentDollars: [24, 120, 360, 850, 1025, 1200],
  },
  { index: 30, name: "Go To Jail", kind: "GO_TO_JAIL" },
  {
    index: 31,
    name: "SQIsign Crescent",
    kind: "PROPERTY",
    colorGroup: "GREEN",
    priceDollars: 300,
    houseCostDollars: 200,
    rentDollars: [26, 130, 390, 900, 1100, 1275],
  },
  {
    index: 32,
    name: "Cold Vault Court",
    kind: "PROPERTY",
    colorGroup: "GREEN",
    priceDollars: 300,
    houseCostDollars: 200,
    rentDollars: [26, 130, 390, 900, 1100, 1275],
  },
  { index: 33, name: "Community Chest", kind: "COMMUNITY_CHEST" },
  {
    index: 34,
    name: "Hot Pool Plaza",
    kind: "PROPERTY",
    colorGroup: "GREEN",
    priceDollars: 320,
    houseCostDollars: 200,
    rentDollars: [28, 150, 450, 1000, 1200, 1400],
  },
  { index: 35, name: "West Relay Rail", kind: "RAILROAD", priceDollars: 200 },
  { index: 36, name: "Chance", kind: "CHANCE" },
  {
    index: 37,
    name: "Genesis Spire",
    kind: "PROPERTY",
    colorGroup: "DARK_BLUE",
    priceDollars: 350,
    houseCostDollars: 200,
    rentDollars: [35, 175, 500, 1100, 1300, 1500],
  },
  { index: 38, name: "Vault Luxury Tax", kind: "TAX", taxDollars: 100 },
  {
    index: 39,
    name: "Sovereign Citadel",
    kind: "PROPERTY",
    colorGroup: "DARK_BLUE",
    priceDollars: 400,
    houseCostDollars: 200,
    rentDollars: [50, 200, 600, 1400, 1700, 2000],
  },
];

export const COLOR_GROUPS: Record<ColorGroup, readonly number[]> = {
  BROWN: [1, 3],
  LIGHT_BLUE: [6, 8, 9],
  PINK: [11, 13, 14],
  ORANGE: [16, 18, 19],
  RED: [21, 23, 24],
  YELLOW: [26, 27, 29],
  GREEN: [31, 32, 34],
  DARK_BLUE: [37, 39],
};

export const RAILROAD_SPACES = [5, 15, 25, 35] as const;
export const UTILITY_SPACES = [12, 28] as const;

export type CardEffect =
  | { kind: "CREDIT"; amountDollars: number }
  | { kind: "DEBIT"; amountDollars: number }
  | { kind: "MOVE_TO"; spaceIndex: number; collectGo: boolean }
  | { kind: "MOVE_BACK"; steps: number }
  | { kind: "GO_TO_JAIL" }
  | { kind: "GET_OUT_OF_JAIL" }
  | { kind: "PAY_EACH_PLAYER"; amountDollars: number }
  | { kind: "COLLECT_FROM_EACH"; amountDollars: number }
  | { kind: "REPAIRS"; perHouseDollars: number; perHotelDollars: number };

export interface CardDefinition {
  text: string;
  effect: CardEffect;
}

export const CHANCE_CARDS: readonly CardDefinition[] = [
  { text: "Advance to GO. Collect 𝕄200.", effect: { kind: "MOVE_TO", spaceIndex: 0, collectGo: true } },
  { text: "Advance to Guardian Blvd.", effect: { kind: "MOVE_TO", spaceIndex: 24, collectGo: true } },
  { text: "Advance to Outpoint Plaza.", effect: { kind: "MOVE_TO", spaceIndex: 11, collectGo: true } },
  { text: "Advance to Sovereign Citadel.", effect: { kind: "MOVE_TO", spaceIndex: 39, collectGo: true } },
  { text: "Take a ride on North Relay Rail.", effect: { kind: "MOVE_TO", spaceIndex: 5, collectGo: true } },
  { text: "Bank pays you a dividend of 𝕄50.", effect: { kind: "CREDIT", amountDollars: 50 } },
  { text: "Get Out of Jail Free.", effect: { kind: "GET_OUT_OF_JAIL" } },
  { text: "Go back 3 spaces.", effect: { kind: "MOVE_BACK", steps: 3 } },
  { text: "Go directly to Jail. Do not pass GO.", effect: { kind: "GO_TO_JAIL" } },
  { text: "General node maintenance: pay 𝕄25 per house, 𝕄100 per hotel.", effect: { kind: "REPAIRS", perHouseDollars: 25, perHotelDollars: 100 } },
  { text: "Pay poor tax of 𝕄15.", effect: { kind: "DEBIT", amountDollars: 15 } },
  { text: "You won a STARK proving contest. Collect 𝕄150.", effect: { kind: "CREDIT", amountDollars: 150 } },
  { text: "You have been elected board chair. Pay each player 𝕄50.", effect: { kind: "PAY_EACH_PLAYER", amountDollars: 50 } },
  { text: "Speeding fine 𝕄20.", effect: { kind: "DEBIT", amountDollars: 20 } },
];

export const COMMUNITY_CHEST_CARDS: readonly CardDefinition[] = [
  { text: "Advance to GO. Collect 𝕄200.", effect: { kind: "MOVE_TO", spaceIndex: 0, collectGo: true } },
  { text: "Bank error in your favor. Collect 𝕄200.", effect: { kind: "CREDIT", amountDollars: 200 } },
  { text: "Doctor's fee. Pay 𝕄50.", effect: { kind: "DEBIT", amountDollars: 50 } },
  { text: "From sale of surplus grains you get 𝕄50.", effect: { kind: "CREDIT", amountDollars: 50 } },
  { text: "Get Out of Jail Free.", effect: { kind: "GET_OUT_OF_JAIL" } },
  { text: "Go directly to Jail. Do not pass GO.", effect: { kind: "GO_TO_JAIL" } },
  { text: "Relay uptime bonus matures. Receive 𝕄100.", effect: { kind: "CREDIT", amountDollars: 100 } },
  { text: "Tax refund. Collect 𝕄20.", effect: { kind: "CREDIT", amountDollars: 20 } },
  { text: "It is your birthday. Collect 𝕄10 from every player.", effect: { kind: "COLLECT_FROM_EACH", amountDollars: 10 } },
  { text: "Life insurance matures. Collect 𝕄100.", effect: { kind: "CREDIT", amountDollars: 100 } },
  { text: "Hospital fees. Pay 𝕄100.", effect: { kind: "DEBIT", amountDollars: 100 } },
  { text: "Consultancy fee received. Collect 𝕄25.", effect: { kind: "CREDIT", amountDollars: 25 } },
  { text: "Assessed for street repairs: 𝕄40 per house, 𝕄115 per hotel.", effect: { kind: "REPAIRS", perHouseDollars: 40, perHotelDollars: 115 } },
  { text: "Second prize in a protocol audit. Collect 𝕄10.", effect: { kind: "CREDIT", amountDollars: 10 } },
];

export function getSpace(index: number): SpaceDefinition {
  const space = BOARD_SPACES[index];
  if (!space) throw new Error(`Invalid board space index: ${index}`);
  return space;
}

export function dollarsToGrains(dollars: number, grainsPerDollar: bigint): bigint {
  return BigInt(dollars) * grainsPerDollar;
}

export function isOwnableSpace(space: SpaceDefinition): boolean {
  return space.kind === "PROPERTY" || space.kind === "RAILROAD" || space.kind === "UTILITY";
}

export function shuffleIndices(length: number): number[] {
  const arr = Array.from({ length }, (_, i) => i);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
