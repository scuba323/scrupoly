/**
 * Scruple (XSL) consensus & policy constants from spec.md,
 * plus runtime configuration loaded from environment variables.
 */

export const SCRUPLE_CONSTANTS = {
  /** 1 XSL (℈) = 100,000,000 grains */
  GRAINS_PER_XSL: 100_000_000n,
  /** Strict consensus minimum output (spec.md §1) */
  CONSENSUS_MIN_OUTPUT_GRAINS: 1n,
  /** Mempool/wallet dust floor policy (spec.md §1 & §8) */
  DUST_FLOOR_GRAINS: 5_000n,
  /** Minimum relay fee rate in grains/byte (spec.md §8) */
  MIN_RELAY_FEE_PER_BYTE: 1n,
  /** Standard L1 confirmation threshold before mint melts finalize (mint.md) */
  STANDARD_MELT_CONFIRMATIONS: 6,
  /** Target block time in seconds (spec.md §1) */
  TARGET_BLOCK_TIME_SECS: 300,
  /** STARK proof hard cap in bytes (mint.md / SIP-0002) */
  MAX_STARK_PROOF_BYTES: 64 * 1024,
} as const;

/**
 * Default in-game scaling:
 * Classic Monopoly uses $1,500 starting cash ($200 pass-GO).
 * Here 1 game dollar = 1,000 grains (0.00001 XSL), so:
 *   $1,500 = 1,500,000 grains (0.015 XSL) — well above the 5,000-grain dust floor.
 * Rooms may choose a custom buy-in; game-dollar values scale cleanly by ratio or exact grains.
 */
export const DEFAULT_GRAINS_PER_DOLLAR = 1_000n;
export const CLASSIC_STARTING_DOLLARS = 1_500n;

export const EXPERIMENTAL_MINT_WARNING =
  "EXPERIMENTAL, UNAUDITED SOFTWARE: scruple-mint has NOT undergone independent cryptographic or security audits. There is real risk of loss of funds. Deposit only amounts you can afford to lose.";

export type ScrupleNetwork = "mainnet" | "testnet" | "devnet";
export type MintMode = "mock" | "live";

export interface AppConfig {
  port: number;
  host: string;
  dbPath: string;
  network: ScrupleNetwork;
  mintMode: MintMode;
  mintUrl: string;
  federationId: string;
  scrupleCashBin: string;
  scrupleWalletDir: string;
  maxBuyInGrains: bigint;
  defaultBuyInGrains: bigint;
  sessionTtlSecs: number;
  authChallengeTtlSecs: number;
  turnTimeoutSecs: number;
  maxTimeoutStrikes: number;
  abandonTimeoutSecs: number;
  allowedOrigin: string;
  adminPubkeys: string[];
}

function parseBigIntEnv(name: string, fallback: bigint): bigint {
  const raw = process.env[name];
  if (!raw || raw.trim() === "") return fallback;
  const val = BigInt(raw.trim());
  if (val <= 0n) throw new Error(`${name} must be a positive integer`);
  return val;
}

function parseIntEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw || raw.trim() === "") return fallback;
  const val = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(val) || val <= 0) throw new Error(`${name} must be a positive integer`);
  return val;
}

export function loadConfig(): AppConfig {
  const networkRaw = (process.env.SCRUPLE_NETWORK ?? "devnet").trim().toLowerCase();
  const network: ScrupleNetwork =
    networkRaw === "mainnet" || networkRaw === "testnet" || networkRaw === "devnet"
      ? networkRaw
      : "devnet";

  const mintModeRaw = (process.env.MINT_MODE ?? "mock").trim().toLowerCase();
  const mintMode: MintMode = mintModeRaw === "live" ? "live" : "mock";

  // === OPERATOR CONFIGURATION POINT ===
  // Configure SCRUPLE_MINT_URL to point at your live scruple-mint HTTP gateway.
  const mintUrl = (process.env.SCRUPLE_MINT_URL ?? "http://127.0.0.1:3338").trim().replace(/\/+$/, "");

  return {
    port: parseIntEnv("PORT", 3000),
    host: (process.env.HOST ?? "127.0.0.1").trim(),
    dbPath: (process.env.DB_PATH ?? "./data/satsopoly.sqlite").trim(),
    network,
    mintMode,
    mintUrl,
    federationId: (process.env.SCRUPLE_FEDERATION_ID ?? "").trim(),
    scrupleCashBin: (process.env.SCRUPLE_CASH_BIN ?? "").trim(),
    scrupleWalletDir: (process.env.SCRUPLE_WALLET_DIR ?? "./data/scruple-cash-wallet").trim(),
    maxBuyInGrains: parseBigIntEnv("MAX_BUY_IN_GRAINS", 100_000_000n),
    defaultBuyInGrains: parseBigIntEnv(
      "DEFAULT_BUY_IN_GRAINS",
      CLASSIC_STARTING_DOLLARS * DEFAULT_GRAINS_PER_DOLLAR,
    ),
    sessionTtlSecs: parseIntEnv("SESSION_TTL_SECS", 86_400),
    authChallengeTtlSecs: parseIntEnv("AUTH_CHALLENGE_TTL_SECS", 300),
    turnTimeoutSecs: parseIntEnv("TURN_TIMEOUT_SECS", 90),
    maxTimeoutStrikes: 3,
    abandonTimeoutSecs: parseIntEnv("ABANDON_TIMEOUT_SECS", 1_800),
    allowedOrigin: (process.env.ALLOWED_ORIGIN ?? "").trim(),
    adminPubkeys: (process.env.ADMIN_PUBKEYS ?? "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter((s) => /^[0-9a-f]{64}$/.test(s)),
  };
}

export function formatXsl(grains: bigint): string {
  const negative = grains < 0n;
  const abs = negative ? -grains : grains;
  const whole = abs / SCRUPLE_CONSTANTS.GRAINS_PER_XSL;
  const frac = (abs % SCRUPLE_CONSTANTS.GRAINS_PER_XSL).toString().padStart(8, "0").replace(/0+$/, "");
  const sign = negative ? "-" : "";
  return frac.length > 0 ? `${sign}${whole}.${frac} XSL` : `${sign}${whole} XSL`;
}

export function addressPrefixForNetwork(network: ScrupleNetwork): string {
  switch (network) {
    case "mainnet":
      return "xsl1";
    case "testnet":
      return "txsl1";
    case "devnet":
      return "dxsl1";
  }
}

export function isValidScrupleAddress(address: string, network: ScrupleNetwork): boolean {
  const trimmed = address.trim();
  const prefix = addressPrefixForNetwork(network);
  // Checksummed Bech32m addresses (xsl1p.../xsl1z..., txsl1..., dxsl1...)
  if (trimmed.startsWith(`${prefix}p`) || trimmed.startsWith(`${prefix}z`)) {
    return trimmed.length >= prefix.length + 12 && /^[a-z0-9]+$/.test(trimmed);
  }
  // Legacy hex format xsl1:<64-hex> / xsl2:<64-hex> (spec.md §2.2)
  if (/^xsl[12]:[0-9a-f]{64}$/.test(trimmed)) {
    return true;
  }
  return false;
}
