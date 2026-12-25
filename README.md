# Scrupoly

Multiplayer Monopoly-style board game using **NIP-07 (`window.nostr`)** browser-extension authentication and **`scruple-mint`** eCash buy-ins over the Scruple (`XSL` / `℈`) stack.

> **WARNING: Experimental & Unaudited Mint**
>
> `scruple-mint` is experimental, unaudited software. Its STARK AIR circuit, distributed BFT state machine, `xsl2:` vault custody, and wallet have **not** undergone independent cryptographic or security audits. There is **real risk of loss of funds**. Keep buy-in soft caps conservative (`MAX_BUY_IN_GRAINS`), never deposit more `XSL` than you can afford to lose, and use `MINT_MODE=mock` for local testing.

## Stack

- **Backend:** Node.js (`>= 22.13`, tested on Node 26) with native TypeScript execution, `node:http`, Server-Sent Events (SSE), and built-in `node:sqlite` (`DatabaseSync`) persistence.
- **Auth:** Pure-TypeScript BIP-340 Schnorr signature verification for NIP-07 (`window.nostr`) challenge-response login (event kind `27235`).
- **Provably Fair RNG:** Commit-reveal SHA-256 server seed + deterministic player `clientSeed` driving rejection-sampled HMAC-SHA256 dice rolls and Fisher-Yates deck shuffles, with an in-browser Web Crypto verifier.
- **eCash Boundary:** Isolated `src/mint/client.ts` targeting `scruple-mint` via `scruple-cash` post-quantum wallet CLI or `/v1/*` HTTP API (`quote`, `mint`, `swap`, `melt`, `melt-status`), plus a deterministic `MockMintClient`.
- **Frontend:** Vanilla HTML/CSS/JS SPA (`public/`) + dedicated Bank & Operator Admin Console (`/admin`) gated by `ADMIN_PUBKEYS`.
- **Zero runtime npm dependencies.**

## Scruple Constants Used

- `1 XSL (℈)` = `100,000,000 grains`
- Consensus minimum output: `1 grain`
- Wallet / mempool dust floor (`DUST_FLOOR`): `5,000 grains` (enforced for L1 melts and room buy-in minimums)
- Minimum relay fee rate: `1 grain / byte`
- Standard melt confirmation gating: `6 confirmations`
- Default in-game scaling: `$1 = 1,000 grains` (`$1,500` starting cash = `1,500,000 grains` = `0.015 XSL`)

## Quick Start

1. Copy environment config (optional; defaults to local `devnet` mock mode):

   ```bash
   cp .env.example .env
   ```

2. Run the server:

   ```bash
   npm start
   ```

   Open `http://127.0.0.1:3000` in a browser with a NIP-07 extension (e.g. Alby or nos2x).

3. Run the test suite:

   ```bash
   npm test
   ```

## Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | HTTP server port |
| `HOST` | `127.0.0.1` | Bind address |
| `DB_PATH` | `./data/satsopoly.sqlite` | SQLite database file path |
| `SCRUPLE_NETWORK` | `devnet` | `mainnet`, `testnet`, or `devnet` |
| `MINT_MODE` | `mock` | `mock` (no real funds) or `live` |
| `SCRUPLE_MINT_URL` | `http://127.0.0.1:3338` | **Operator configuration point** for live `scruple-mint` gateway |
| `SCRUPLE_FEDERATION_ID` | *(empty)* | Optional 64-hex federation ID |
| `SCRUPLE_CASH_BIN` | `scruple-cash` *(unset)* | Path to `scruple-cash` post-quantum CLI wallet for live mode |
| `SCRUPLE_WALLET_DIR` | `./data/scruple-cash-wallet` | Directory for the server's `scruple-cash` wallet state |
| `MAX_BUY_IN_GRAINS` | `100000000` | Soft safety cap per buy-in (1 XSL default) |
| `DEFAULT_BUY_IN_GRAINS` | `1500000` | Default room buy-in (`0.015 XSL`) |
| `SESSION_TTL_SECS` | `86400` | Session cookie/token lifetime |
| `AUTH_CHALLENGE_TTL_SECS` | `300` | Single-use NIP-07 challenge lifetime |
| `TURN_TIMEOUT_SECS` | `90` | Per-round turn timer (3 strikes unlocks Resolve Timeout) |
| `ABANDON_TIMEOUT_SECS` | `1800` | Fallback timeout before an inactive room can be resolved |
| `ALLOWED_ORIGIN` | *(empty)* | Optional CORS origin allowlist |
| `ADMIN_PUBKEYS` | *(empty)* | Comma-separated 64-hex Nostr pubkeys authorized for `/admin` |

## Money Flow & Conservation

1. Players log in via NIP-07 (`POST /api/auth/challenge` -> `window.nostr.signEvent` -> `POST /api/auth/verify`).
2. Players fund their buy-in before the match starts using either quote-and-mint or a direct `scashA...` bearer note.
3. **Mandatory swap-on-receipt:** `src/mint/client.ts` swaps every incoming note at the mint into a fresh note before any ledger balance is credited. Malformed, mismatched, or already-spent notes are rejected.
4. All in-game transactions (purchase, rent, tax, pass-go, Chance/Community Chest, houses, mortgages, bankruptcy) are append-only entries in `ledger_entries`. Player balances are derived from entries and can never go negative.
5. At game end (or concession/abandonment), `src/game/settlement.ts` verifies ledger conservation and redistributes the exact match buy-in pool proportionally using largest-remainder integer math (`sum(payouts) === totalBuyIns` to the exact grain, zero platform float). Unstarted cancelled rooms and lobby departures issue full buy-in refunds.
6. **Payout claims:** Winners can claim via fresh `scashA...` bearer note (topped up by the mint's `swapFeeGrains`, so operators should keep a small fee buffer in live mode) or L1 melt (minus `meltFeeReserveGrains`, enforcing the `5,000 grain` dust floor). Settlement claims atomically transition `PENDING -> PROCESSING` before any mint call; `FAILED` claims require operator review and reset via `/admin`.

## Project Structure

```text
satsopoly/
├── src/
│   ├── config.ts          # Env config & Scruple consensus constants
│   ├── types.ts           # Shared TypeScript interfaces
│   ├── crypto/nostr.ts    # Pure-TS NIP-01 event hashing & BIP-340 Schnorr verify
│   ├── mint/
│   │   ├── client.ts      # Isolated scruple-mint HTTP / scruple-cash CLI + MockMintClient
│   │   └── scash.ts       # Pure-TS BLAKE3 scashA... nullifier decoder (/v1/checkstate)
│   ├── db/store.ts        # node:sqlite persistent store & atomic transitions
│   ├── game/
│   │   ├── board.ts       # 40 spaces, Chance & Community Chest decks
│   │   ├── fairness.ts    # Commit-reveal SHA-256 + HMAC-SHA256 dice/deck RNG
│   │   ├── ledger.ts      # Append-only ledger & conservation invariant
│   │   ├── engine.ts      # Monopoly rules engine, auctions, trades, timeouts
│   │   └── settlement.ts  # Exact-grain settlement, refunds, payout claims
│   └── server/
│       ├── http.ts        # HTTP API, SSE (/events), /admin, /api/qr, static SPA
│       └── index.ts       # Server entrypoint
├── public/
│   ├── index.html
│   ├── styles.css
│   ├── app.js
│   ├── admin.html
│   └── admin.js
└── tests/
    ├── nostr.test.ts
    ├── fairness.test.ts
    ├── ledger.test.ts
    ├── engine.test.ts
    ├── multiplayer.test.ts
    └── settlement.test.ts
```

## Live Mint Configuration

To connect to a real `scruple-mint` federation (with `scruple-cash` built locally):

```bash
MINT_MODE=live \
SCRUPLE_NETWORK=testnet \
SCRUPLE_MINT_URL=https://g1.testnet.example.com \
SCRUPLE_FEDERATION_ID=<64-hex-federation-id> \
SCRUPLE_CASH_BIN=/path/to/scruple-cash \
npm start
```

The single operator configuration boundary is `SCRUPLE_MINT_URL` / `SCRUPLE_CASH_BIN` (loaded in `src/config.ts` and passed to the mint client in `src/mint/client.ts`).
