/**
 * HTTP API server + Server-Sent Events (SSE) real-time updates + static frontend.
 *
 * Security model:
 *   - All player identities come strictly from verified NIP-07 login sessions.
 *   - Client-supplied pubkey fields in action bodies are ignored/rejected.
 *   - All mint calls go strictly through the injected MintClient boundary.
 */

import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { extname, join, normalize, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { EXPERIMENTAL_MINT_WARNING, SCRUPLE_CONSTANTS, type AppConfig } from "../config.ts";
import { AUTH_EVENT_KIND, verifyNostrEvent } from "../crypto/nostr.ts";
import { fetchNostrProfile } from "../crypto/profile.ts";
import type { GameStore } from "../db/store.ts";
import { BOARD_SPACES } from "../game/board.ts";
import {
  acceptTrade,
  adminBankAdjust,
  adminForceEndTurn,
  buildColorSet,
  buildRoomSnapshot,
  buyPendingProperty,
  buildHouse,
  cancelLobbyRoom,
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
  payJailFine,
  payPendingDebt,
  placeAuctionBid,
  proposeTrade,
  rejectTrade,
  resolveAbandonedRoom,
  rollDice,
  sellColorSet,
  sellHouse,
  startGame,
  syncTurnTimeoutStrikes,
  unmortgageProperty,
  updateHouseRules,
  updatePlayerDisplayName,
  useJailCard,
} from "../game/engine.ts";
import { verifyLedgerConservation } from "../game/ledger.ts";
import { claimSettlementPayout, generateRoomSettlements } from "../game/settlement.ts";
import type { MintClient } from "../mint/client.ts";
import type { SettlementRecord } from "../types.ts";

const STATIC_MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      // Ignore malformed percent-encoding in cookies
    }
  }
  return out;
}

const execFileAsync = promisify(execFile);

function sendJson(res: ServerResponse, statusCode: number, data: unknown, extraHeaders?: Record<string, string>): void {
  const body = JSON.stringify(data, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
  res.end(body);
}

async function readJsonBody(req: IncomingMessage, maxBytes = 64 * 1024): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new GameRuleError("Request body too large", 413);
    }
    chunks.push(buf);
  }
  if (total === 0) return {};
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Expected JSON object");
    }
    return parsed as Record<string, unknown>;
  } catch {
    throw new GameRuleError("Invalid JSON body", 400);
  }
}

export interface ServerContext {
  config: AppConfig;
  store: GameStore;
  mint: MintClient;
  publicDir?: string;
}

export function createAppServer(ctx: ServerContext): Server {
  const { config, store, mint } = ctx;
  const publicDir = resolve(ctx.publicDir ?? join(process.cwd(), "public"));
  const sseClients = new Map<string, Set<ServerResponse>>();

  function broadcastRoom(roomId: string): void {
    const listeners = sseClients.get(roomId);
    if (!listeners || listeners.size === 0) return;
    let payload: string;
    try {
      payload = JSON.stringify(buildRoomSnapshot(store, roomId));
    } catch {
      return;
    }
    for (const res of listeners) {
      try {
        res.write(`event: snapshot\ndata: ${payload}\n\n`);
      } catch {
        listeners.delete(res);
      }
    }
  }

  async function refreshPendingMelt(settlement: SettlementRecord): Promise<boolean> {
    if (
      settlement.status === "CLAIMED" &&
      settlement.method === "ECASH_NOTE" &&
      settlement.bearerNote &&
      mint.checkTokenSpent
    ) {
      try {
        const spent = await mint.checkTokenSpent(settlement.bearerNote);
        if (spent) {
          settlement.status = "CONFIRMED";
          settlement.errorMessage = null;
          store.updateSettlement(settlement);
          store.addLog(
            settlement.roomId,
            settlement.pubkey,
            `eCash payout ${settlement.id} confirmed spent on mint.`,
          );
          broadcastRoom(settlement.roomId);
          return true;
        }
      } catch {
        return false;
      }
      return false;
    }
    if (settlement.status !== "MELT_PENDING" || !settlement.mintQuoteId) return false;
    try {
      const status = await mint.getMeltStatus(settlement.mintQuoteId);
      let changed = false;
      if (status.txid && status.txid !== settlement.txid) {
        settlement.txid = status.txid;
        changed = true;
      }
      if (status.status === "CONFIRMED") {
        settlement.status = "CONFIRMED";
        settlement.errorMessage = null;
        changed = true;
        store.addLog(
          settlement.roomId,
          settlement.pubkey,
          `L1 melt ${settlement.mintQuoteId} confirmed (${status.confirmations} confs)${settlement.txid ? ` · tx ${settlement.txid.slice(0, 12)}…` : ""}.`,
        );
      } else if (status.status === "REFUNDED" || status.status === "FAILED") {
        settlement.status = "FAILED";
        settlement.errorMessage = status.message || `L1 melt ${status.status.toLowerCase()} by mint.`;
        changed = true;
        store.addLog(
          settlement.roomId,
          settlement.pubkey,
          `L1 melt ${settlement.mintQuoteId} ended as ${status.status}.`,
        );
      }
      if (changed) {
        store.updateSettlement(settlement);
        broadcastRoom(settlement.roomId);
      }
      return changed;
    } catch {
      return false;
    }
  }

  function getAuthPubkey(req: IncomingMessage): string | null {
    const authHeader = req.headers.authorization;
    let token: string | null = null;
    if (authHeader && authHeader.startsWith("Bearer ")) {
      token = authHeader.slice(7).trim();
    }
    if (!token) {
      const cookies = parseCookies(req.headers.cookie);
      token = cookies.satsopoly_session ?? null;
    }
    if (!token) return null;
    const session = store.getSession(token);
    return session ? session.pubkey : null;
  }

  function requireAuth(req: IncomingMessage): string {
    const pubkey = getAuthPubkey(req);
    if (!pubkey) throw new GameRuleError("Authentication required: login with NIP-07 signer", 401);
    return pubkey;
  }

  function isAdminPubkey(pubkey: string | null): boolean {
    if (!pubkey) return false;
    return config.adminPubkeys.includes(pubkey.toLowerCase());
  }

  function requireAdmin(req: IncomingMessage): string {
    const pubkey = requireAuth(req);
    if (config.adminPubkeys.length === 0) {
      throw new GameRuleError(
        `Admin access not configured yet. Add ADMIN_PUBKEYS=${pubkey} to .env and restart.`,
        403,
      );
    }
    if (!isAdminPubkey(pubkey)) {
      throw new GameRuleError("Forbidden: your NIP-07 pubkey is not in ADMIN_PUBKEYS", 403);
    }
    return pubkey;
  }

  function serveStatic(reqPath: string, res: ServerResponse): boolean {
    const clean = reqPath === "/" ? "/index.html" : reqPath;
    const candidate = resolve(publicDir, normalize("." + clean));
    if (!candidate.startsWith(publicDir + sep) || !existsSync(candidate)) {
      return false;
    }
    if (!statSync(candidate).isFile()) {
      return false;
    }
    const ext = extname(candidate).toLowerCase();
    const mime = STATIC_MIME[ext] ?? "application/octet-stream";
    const content = readFileSync(candidate);
    res.writeHead(200, {
      "Content-Type": mime,
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "same-origin",
      "Content-Security-Policy":
        "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'",
    });
    res.end(content);
    return true;
  }

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
      const method = (req.method ?? "GET").toUpperCase();
      const pathname = url.pathname;

      if (config.allowedOrigin) {
        res.setHeader("Access-Control-Allow-Origin", config.allowedOrigin);
        res.setHeader("Access-Control-Allow-Credentials", "true");
        res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
        res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
        if (method === "OPTIONS") {
          res.writeHead(204);
          res.end();
          return;
        }
      }

      // ---- Config & metadata ----
      if (method === "GET" && pathname === "/api/config") {
        const mintInfo = await mint.getInfo().catch(() => ({
          network: config.network,
          federationId: config.federationId,
          mode: config.mintMode,
          url: config.mintUrl,
          experimentalWarning: EXPERIMENTAL_MINT_WARNING,
        }));
        sendJson(res, 200, {
          network: config.network,
          mintMode: config.mintMode,
          mintInfo,
          maxBuyInGrains: config.maxBuyInGrains.toString(),
          defaultBuyInGrains: config.defaultBuyInGrains.toString(),
          dustFloorGrains: SCRUPLE_CONSTANTS.DUST_FLOOR_GRAINS.toString(),
          grainsPerXsl: SCRUPLE_CONSTANTS.GRAINS_PER_XSL.toString(),
          standardMeltConfirmations: SCRUPLE_CONSTANTS.STANDARD_MELT_CONFIRMATIONS,
          turnTimeoutSecs: config.turnTimeoutSecs,
          maxTimeoutStrikes: config.maxTimeoutStrikes,
          abandonTimeoutSecs: config.abandonTimeoutSecs,
          experimentalWarning: EXPERIMENTAL_MINT_WARNING,
          board: BOARD_SPACES,
        });
        return;
      }

      // ---- QR SVG generator (for Scruple deposit addresses & scashA payout notes) ----
      if (method === "GET" && pathname === "/api/qr") {
        const text = (url.searchParams.get("text") ?? "").trim();
        if (!text || text.length > 2048) {
          throw new GameRuleError("Invalid QR text length (1..2048 chars)", 400);
        }
        try {
          const { stdout } = await execFileAsync(
            "qrencode",
            ["-t", "SVG", "-m", "2", "-o", "-", "--", text],
            { maxBuffer: 512 * 1024 },
          );
          res.writeHead(200, {
            "Content-Type": "image/svg+xml; charset=utf-8",
            "Cache-Control": "private, max-age=300",
          });
          res.end(stdout);
        } catch {
          sendJson(res, 501, { error: "QR encoder unavailable on this host" });
        }
        return;
      }

      // ---- NIP-07 Auth ----
      if (method === "POST" && pathname === "/api/auth/challenge") {
        const challenge = randomBytes(32).toString("hex");
        const created = store.createChallenge(challenge, config.authChallengeTtlSecs);
        sendJson(res, 200, {
          challenge: created.challenge,
          expiresAt: created.expiresAt,
          kind: AUTH_EVENT_KIND,
          message: `Authenticate to Scrupoly (${config.network})`,
        });
        return;
      }

      if (method === "POST" && pathname === "/api/auth/verify") {
        const body = await readJsonBody(req);
        const event = body.event;
        if (!verifyNostrEvent(event)) {
          throw new GameRuleError("Invalid NIP-07 signed event or Schnorr signature", 401);
        }
        if (event.kind !== AUTH_EVENT_KIND) {
          throw new GameRuleError(`Expected auth event kind ${AUTH_EVENT_KIND}`, 401);
        }
        const now = Math.floor(Date.now() / 1000);
        if (Math.abs(now - event.created_at) > config.authChallengeTtlSecs) {
          throw new GameRuleError("Auth event timestamp expired", 401);
        }
        const challengeTag = event.tags.find((t) => t[0] === "challenge");
        const challenge = challengeTag?.[1];
        if (!challenge || !store.consumeChallenge(challenge)) {
          throw new GameRuleError("Invalid, expired, or already-used auth challenge", 401);
        }

        const token = randomBytes(32).toString("hex");
        const session = store.createSession(token, event.pubkey, config.sessionTtlSecs);
        const isHttps =
          req.headers["x-forwarded-proto"] === "https" ||
          Boolean((req.socket as { encrypted?: boolean }).encrypted);
        const secureAttr = isHttps ? "; Secure" : "";
        const cookie = `satsopoly_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict${secureAttr}; Path=/; Max-Age=${config.sessionTtlSecs}`;
        sendJson(
          res,
          200,
          { pubkey: session.pubkey, token: session.token, expiresAt: session.expiresAt },
          { "Set-Cookie": cookie },
        );
        return;
      }

      if (method === "GET" && pathname === "/api/auth/me") {
        const pubkey = getAuthPubkey(req);
        if (!pubkey) {
          sendJson(res, 200, { authenticated: false, pubkey: null });
          return;
        }
        sendJson(res, 200, { authenticated: true, pubkey });
        return;
      }

      // ---- Read-only Nostr profile/payment metadata (kind:0, kind:10133, kind:10022) ----
      if (method === "GET" && pathname === "/api/nostr/profile") {
        const pubkey = requireAuth(req);
        const profile = await fetchNostrProfile(pubkey, config.network);
        sendJson(res, 200, profile);
        return;
      }

      if (method === "POST" && pathname === "/api/auth/logout") {
        const authHeader = req.headers.authorization;
        if (authHeader && authHeader.startsWith("Bearer ")) {
          const bearer = authHeader.slice(7).trim();
          if (bearer) store.deleteSession(bearer);
        }
        const cookies = parseCookies(req.headers.cookie);
        if (cookies.satsopoly_session) store.deleteSession(cookies.satsopoly_session);
        sendJson(
          res,
          200,
          { ok: true },
          { "Set-Cookie": "satsopoly_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0" },
        );
        return;
      }

      // ---- Public Live Tables Lobby (watch-only / discovery) ----
      if (method === "GET" && pathname === "/api/lobby") {
        const rooms = store.listPublicRooms().map((r) => {
          const players = store.getPlayers(r.id);
          return {
            id: r.id,
            code: r.code,
            name: r.name,
            status: r.status,
            buyInGrains: r.buyInGrains.toString(),
            poolGrains: r.poolGrains.toString(),
            maxPlayers: r.maxPlayers,
            playerCount: players.length,
            players: players.map((p) => p.displayName),
            turnNumber: r.turnNumber,
            updatedAt: r.updatedAt,
          };
        });
        sendJson(res, 200, { rooms });
        return;
      }

      // ---- Rooms CRUD ----
      if (method === "GET" && pathname === "/api/rooms") {
        const pubkey = requireAuth(req);
        const rooms = store.listRoomsForPubkey(pubkey).map((r) => ({
          id: r.id,
          code: r.code,
          name: r.name,
          status: r.status,
          buyInGrains: r.buyInGrains.toString(),
          poolGrains: r.poolGrains.toString(),
          turnNumber: r.turnNumber,
          updatedAt: r.updatedAt,
        }));
        sendJson(res, 200, { rooms });
        return;
      }

      if (method === "POST" && pathname === "/api/rooms") {
        const pubkey = requireAuth(req);
        const body = await readJsonBody(req);
        const buyInGrains =
          typeof body.buyInGrains === "string" || typeof body.buyInGrains === "number"
            ? BigInt(body.buyInGrains)
            : config.defaultBuyInGrains;
        if (buyInGrains < SCRUPLE_CONSTANTS.DUST_FLOOR_GRAINS) {
          throw new GameRuleError(
            `Buy-in must be at least ${SCRUPLE_CONSTANTS.DUST_FLOOR_GRAINS} grains (Scruple dust floor)`,
          );
        }
        if (buyInGrains > config.maxBuyInGrains) {
          throw new GameRuleError(
            `Buy-in exceeds experimental soft cap (${config.maxBuyInGrains} grains)`,
          );
        }
        const maxPlayers = typeof body.maxPlayers === "number" ? body.maxPlayers : 4;
        const displayName = typeof body.displayName === "string" ? body.displayName : undefined;
        const roomName = typeof body.roomName === "string" ? body.roomName : undefined;
        const houseRules = body.houseRules && typeof body.houseRules === "object"
          ? (body.houseRules as Record<string, boolean>)
          : undefined;
        const { room } = createRoom(store, {
          hostPubkey: pubkey,
          hostDisplayName: displayName,
          roomName,
          buyInGrains,
          maxPlayers,
          houseRules,
        });
        sendJson(res, 201, buildRoomSnapshot(store, room.id));
        return;
      }

      if (method === "POST" && pathname === "/api/rooms/join") {
        const pubkey = requireAuth(req);
        const body = await readJsonBody(req);
        const code = typeof body.code === "string" ? body.code : "";
        const displayName = typeof body.displayName === "string" ? body.displayName : undefined;
        if (!code.trim()) throw new GameRuleError("Room code is required");
        const { room } = joinRoom(store, { roomCode: code, pubkey, displayName });
        broadcastRoom(room.id);
        sendJson(res, 200, buildRoomSnapshot(store, room.id));
        return;
      }

      // ---- Room-scoped routes: /api/rooms/:code/... ----
      const roomMatch = pathname.match(/^\/api\/rooms\/([A-Za-z0-9]{4,12})(?:\/(.*))?$/);
      if (roomMatch) {
        const code = roomMatch[1].toUpperCase();
        const sub = roomMatch[2] ?? "";
        const room = store.getRoomByCode(code);
        if (!room) throw new GameRuleError("Room not found", 404);

        if (method === "GET" && sub === "") {
          if (syncTurnTimeoutStrikes(store, room.id, config.turnTimeoutSecs, config.maxTimeoutStrikes)) {
            broadcastRoom(room.id);
          }
          sendJson(res, 200, buildRoomSnapshot(store, room.id));
          return;
        }

        if (method === "GET" && sub === "events") {
          res.writeHead(200, {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache",
            Connection: "keep-alive",
          });
          let set = sseClients.get(room.id);
          if (!set) {
            set = new Set();
            sseClients.set(room.id, set);
          }
          set.add(res);
          const initial = JSON.stringify(buildRoomSnapshot(store, room.id));
          res.write(`event: snapshot\ndata: ${initial}\n\n`);
          const heartbeat = setInterval(() => {
            try {
              res.write(": keepalive\n\n");
            } catch {
              clearInterval(heartbeat);
            }
          }, 25_000);
          heartbeat.unref();
          req.on("close", () => {
            clearInterval(heartbeat);
            set?.delete(res);
          });
          return;
        }

        if (method === "GET" && sub === "ledger") {
          const check = verifyLedgerConservation(store, room.id);
          const entries = store.getLedgerEntries(room.id);
          sendJson(res, 200, { conservation: check, entries });
          return;
        }

        // Everything below requires verified NIP-07 auth
        const pubkey = requireAuth(req);

        if (method === "POST" && sub === "deposit/quote") {
          const player = store.getPlayer(room.id, pubkey);
          if (!player) throw new GameRuleError("Join the room first", 403);
          if (room.status !== "LOBBY") throw new GameRuleError("Match already started", 409);
          if (player.buyInStatus === "CONFIRMED") {
            sendJson(res, 200, { alreadyConfirmed: true, snapshot: buildRoomSnapshot(store, room.id) });
            return;
          }

          const quote = await mint.createMintQuote(room.buyInGrains);
          const now = Math.floor(Date.now() / 1000);
          store.insertDepositQuote({
            quoteId: quote.quoteId,
            roomId: room.id,
            pubkey,
            amountGrains: quote.amountGrains,
            depositAddress: quote.depositAddress,
            status: "UNPAID",
            noteHash: null,
            createdAt: now,
            updatedAt: now,
          });
          player.depositQuoteId = quote.quoteId;
          player.depositAddress = quote.depositAddress;
          player.buyInStatus = "PENDING_DEPOSIT";
          store.updatePlayer(player);
          store.addLog(room.id, pubkey, `${player.displayName} requested buy-in deposit quote (${quote.quoteId}).`);
          broadcastRoom(room.id);
          sendJson(res, 200, { quote, snapshot: buildRoomSnapshot(store, room.id) });
          return;
        }

        // Confirm deposit via quote-and-mint + mandatory swap-on-receipt
        if (method === "POST" && sub === "deposit/confirm-quote") {
          const body = await readJsonBody(req);
          const player = store.getPlayer(room.id, pubkey);
          if (!player) throw new GameRuleError("Join the room first", 403);
          if (room.status !== "LOBBY") throw new GameRuleError("Match already started", 409);
          if (player.buyInStatus === "CONFIRMED") {
            sendJson(res, 200, buildRoomSnapshot(store, room.id));
            return;
          }
          const quoteId = typeof body.quoteId === "string" ? body.quoteId : player.depositQuoteId;
          if (!quoteId) throw new GameRuleError("No deposit quote found; request a quote first");
          const quoteRecord = store.getDepositQuote(quoteId);
          if (!quoteRecord || quoteRecord.roomId !== room.id || quoteRecord.pubkey !== pubkey) {
            throw new GameRuleError("Deposit quote does not belong to you in this room", 403);
          }

          // In mock mode, allow explicit simulatePay flag for local testing/demo UX
          if (config.mintMode === "mock" && body.simulatePay === true && mint.simulatePayQuote) {
            await mint.simulatePayQuote(quoteId);
          }

          const minted = await mint.mintFromQuote(quoteId);
          store.updateDepositQuote(quoteId, "MINTED", minted.noteHash);

          let creditedAmount = minted.amountGrains;
          let creditedNoteHash = minted.noteHash;

          // Mandatory swap-on-receipt before crediting any balance (skipped only when
          // scruple-cash minted directly into the server's own seed-derived wallet).
          if (!minted.alreadyInWallet) {
            const swapped = await mint.swapOnReceipt(minted.bearerNote, room.buyInGrains);
            if (!swapped.valid) {
              store.updateDepositQuote(quoteId, "REJECTED");
              player.buyInStatus = "FAILED";
              store.updatePlayer(player);
              broadcastRoom(room.id);
              throw new GameRuleError(`Deposit note rejected by mint: ${swapped.reason ?? "verification failed"}`, 400);
            }
            creditedAmount = swapped.amountGrains;
            creditedNoteHash = swapped.noteHash;
          }

          store.updateDepositQuote(quoteId, "SWAPPED_CREDITED", creditedNoteHash);
          confirmPlayerBuyIn(store, {
            roomId: room.id,
            pubkey,
            amountGrains: creditedAmount,
            noteHash: creditedNoteHash,
            quoteId,
          });
          broadcastRoom(room.id);
          sendJson(res, 200, buildRoomSnapshot(store, room.id));
          return;
        }

        // Direct bearer-note deposit (still performs mandatory swap-on-receipt!)
        if (method === "POST" && sub === "deposit/note") {
          const body = await readJsonBody(req);
          const bearerNote = typeof body.bearerNote === "string" ? body.bearerNote.trim() : "";
          if (!bearerNote) throw new GameRuleError("bearerNote (scashA...) is required");
          const player = store.getPlayer(room.id, pubkey);
          if (!player) throw new GameRuleError("Join the room first", 403);
          if (room.status !== "LOBBY") throw new GameRuleError("Match already started", 409);
          if (player.buyInStatus === "CONFIRMED") {
            sendJson(res, 200, buildRoomSnapshot(store, room.id));
            return;
          }

          const swapped = await mint.swapOnReceipt(bearerNote, room.buyInGrains);
          if (!swapped.valid) {
            player.buyInStatus = "FAILED";
            store.updatePlayer(player);
            if (swapped.noteHash) {
              const refundStatus = swapped.refundBearerNote
                ? `auto-refunded ${swapped.refundAmountGrains} grains`
                : "MANUAL REFUND NEEDED";
              store.addLog(
                room.id,
                pubkey,
                `${player.displayName}'s direct note (${swapped.noteHash}, ${swapped.amountGrains} grains) rejected: ${refundStatus}.`,
              );
            } else {
              store.addLog(
                room.id,
                pubkey,
                `${player.displayName}'s direct note rejected before receive (token unspent).`,
              );
            }
            broadcastRoom(room.id);
            sendJson(res, 400, {
              error: `Bearer note rejected: ${swapped.reason ?? "invalid note"}`,
              ...(swapped.noteHash ? { noteHash: swapped.noteHash } : {}),
              ...(swapped.refundBearerNote
                ? {
                    refundBearerNote: swapped.refundBearerNote,
                    refundAmountGrains: swapped.refundAmountGrains?.toString(),
                  }
                : {}),
            });
            return;
          }
          confirmPlayerBuyIn(store, {
            roomId: room.id,
            pubkey,
            amountGrains: swapped.amountGrains,
            noteHash: swapped.noteHash,
            quoteId: "direct-note",
          });
          broadcastRoom(room.id);
          sendJson(res, 200, buildRoomSnapshot(store, room.id));
          return;
        }

        if (method === "POST" && sub === "start") {
          startGame(store, room.id, pubkey);
          broadcastRoom(room.id);
          sendJson(res, 200, buildRoomSnapshot(store, room.id));
          return;
        }

        if (method === "POST" && sub === "rules") {
          const body = await readJsonBody(req);
          updateHouseRules(store, room.id, pubkey, body);
          broadcastRoom(room.id);
          sendJson(res, 200, buildRoomSnapshot(store, room.id));
          return;
        }

        if (method === "POST" && sub === "cancel") {
          cancelLobbyRoom(store, room.id, pubkey);
          broadcastRoom(room.id);
          sendJson(res, 200, buildRoomSnapshot(store, room.id));
          return;
        }

        if (method === "POST" && sub === "action") {
          const body = await readJsonBody(req);
          const type = typeof body.type === "string" ? body.type.toUpperCase() : "";
          switch (type) {
            case "ROLL":
              rollDice(store, room.id, pubkey);
              break;
            case "BUY":
              buyPendingProperty(store, room.id, pubkey);
              break;
            case "PASS":
              passPendingProperty(store, room.id, pubkey);
              break;
            case "PLACE_BID": {
              let amountGrains: bigint;
              try {
                amountGrains = BigInt(String(body.amountGrains ?? "0"));
              } catch {
                throw new GameRuleError("Invalid bid amount");
              }
              placeAuctionBid(store, room.id, pubkey, amountGrains);
              break;
            }
            case "PASS_AUCTION":
              passAuction(store, room.id, pubkey);
              break;
            case "END_TURN":
              endTurn(store, room.id, pubkey);
              break;
            case "PAY_JAIL_FINE":
              payJailFine(store, room.id, pubkey);
              break;
            case "USE_JAIL_CARD":
              useJailCard(store, room.id, pubkey);
              break;
            case "PAY_DEBT":
              payPendingDebt(store, room.id, pubkey);
              break;
            case "BUILD_HOUSE":
            case "BUILD_SET":
            case "SELL_HOUSE":
            case "SELL_SET":
            case "MORTGAGE":
            case "UNMORTGAGE": {
              const spaceIndex = Number(body.spaceIndex);
              if (!Number.isInteger(spaceIndex) || spaceIndex < 0 || spaceIndex >= BOARD_SPACES.length) {
                throw new GameRuleError("Invalid board space index");
              }
              if (type === "BUILD_HOUSE") buildHouse(store, room.id, pubkey, spaceIndex);
              else if (type === "BUILD_SET") buildColorSet(store, room.id, pubkey, spaceIndex);
              else if (type === "SELL_HOUSE") sellHouse(store, room.id, pubkey, spaceIndex);
              else if (type === "SELL_SET") sellColorSet(store, room.id, pubkey, spaceIndex);
              else if (type === "MORTGAGE") mortgageProperty(store, room.id, pubkey, spaceIndex);
              else unmortgageProperty(store, room.id, pubkey, spaceIndex);
              break;
            }
            case "PROPOSE_TRADE": {
              const parseBig = (v: unknown) => {
                if (v === undefined || v === null || v === "") return 0n;
                try {
                  return BigInt(String(v));
                } catch {
                  throw new GameRuleError("Invalid cash amount in trade");
                }
              };
              proposeTrade(store, room.id, pubkey, {
                toPubkey: typeof body.toPubkey === "string" ? body.toPubkey : "",
                offerCashGrains: parseBig(body.offerCashGrains),
                offerProperties: body.offerProperties,
                offerJailCards: Number(body.offerJailCards ?? 0),
                requestCashGrains: parseBig(body.requestCashGrains),
                requestProperties: body.requestProperties,
                requestJailCards: Number(body.requestJailCards ?? 0),
                note: typeof body.note === "string" ? body.note : undefined,
              });
              break;
            }
            case "ACCEPT_TRADE":
              acceptTrade(store, room.id, pubkey, typeof body.tradeId === "string" ? body.tradeId : "");
              break;
            case "REJECT_TRADE":
              rejectTrade(store, room.id, pubkey, typeof body.tradeId === "string" ? body.tradeId : "");
              break;
            case "CANCEL_TRADE":
              cancelTrade(store, room.id, pubkey, typeof body.tradeId === "string" ? body.tradeId : "");
              break;
            case "SET_NAME":
              updatePlayerDisplayName(
                store,
                room.id,
                pubkey,
                typeof body.displayName === "string" ? body.displayName : "",
              );
              break;
            case "LEAVE_LOBBY":
              leaveLobbyRoom(store, room.id, pubkey);
              break;
            case "CONCEDE":
              concedeOrBankrupt(store, room.id, pubkey, "CONCEDE");
              break;
            case "BANKRUPT":
              concedeOrBankrupt(store, room.id, pubkey, "BANKRUPT");
              break;
            case "RESOLVE_ABANDONED": {
              const actor = store.getPlayer(room.id, pubkey);
              const isParticipant = Boolean(actor && !actor.bankrupt && !actor.conceded);
              if (!isParticipant && !isAdminPubkey(pubkey)) {
                throw new GameRuleError("Only an active player in this room can resolve a timeout", 403);
              }
              syncTurnTimeoutStrikes(store, room.id, config.turnTimeoutSecs, config.maxTimeoutStrikes);
              const allPlayers = store.getPlayers(room.id);
              const currentPlayer = allPlayers[room.currentTurnIndex];
              const strikes = currentPlayer?.timeoutStrikes ?? 0;
              if (strikes < config.maxTimeoutStrikes) {
                throw new GameRuleError(
                  `Timeout resolution requires ${config.maxTimeoutStrikes} strikes for the current player (${strikes}/${config.maxTimeoutStrikes} reached)`,
                  409,
                );
              }
              resolveAbandonedRoom(store, room.id);
              break;
            }
            default:
              throw new GameRuleError(`Unknown action type: ${type}`);
          }
          broadcastRoom(room.id);
          sendJson(res, 200, buildRoomSnapshot(store, room.id));
          return;
        }

        if (method === "GET" && sub === "settlement/me") {
          const mine = store.getSettlements(room.id).find((s) => s.pubkey === pubkey) ?? null;
          if (!mine) {
            sendJson(res, 200, { settlement: null });
            return;
          }
          // If an L1 melt is pending, refresh status from the mint.
          await refreshPendingMelt(mine);
          sendJson(res, 200, {
            settlement: {
              ...mine,
              amountGrains: mine.amountGrains.toString(),
            },
          });
          return;
        }

        if (method === "POST" && sub === "settlement/claim") {
          const body = await readJsonBody(req);
          const payoutMethod = body.method === "L1_MELT" ? "L1_MELT" : "ECASH_NOTE";
          const destinationAddress =
            typeof body.destinationAddress === "string" ? body.destinationAddress : undefined;
          const settlement = await claimSettlementPayout({
            store,
            mint,
            network: config.network,
            roomId: room.id,
            pubkey,
            method: payoutMethod,
            destinationAddress,
          });
          broadcastRoom(room.id);
          sendJson(res, 200, {
            settlement: {
              ...settlement,
              amountGrains: settlement.amountGrains.toString(),
            },
            snapshot: buildRoomSnapshot(store, room.id),
          });
          return;
        }
      }

      // ---- Operator / Bank Admin API ----
      if (method === "GET" && pathname === "/api/admin/status") {
        const pubkey = getAuthPubkey(req);
        sendJson(res, 200, {
          authenticated: Boolean(pubkey),
          pubkey,
          isAdmin: isAdminPubkey(pubkey),
          configured: config.adminPubkeys.length > 0,
        });
        return;
      }

      if (pathname.startsWith("/api/admin/")) {
        const adminPubkey = requireAdmin(req);

        if (method === "GET" && pathname === "/api/admin/overview") {
          const allRooms = store.listAllRooms(100);
          const allSettlements = store.listAllSettlements(100);
          for (const s of allSettlements) {
            if (s.status === "MELT_PENDING" && s.mintQuoteId) {
              await refreshPendingMelt(s);
            }
          }
          const pendingQuotes = store.listPendingDepositQuotes(100);
          let totalBuyIns = 0n;
          let totalOutflows = 0n;
          let totalFreeParking = 0n;
          let conservationErrors = 0;

          const roomSummaries = allRooms.map((r) => {
            const players = store.getPlayers(r.id);
            const check = verifyLedgerConservation(store, r.id);
            totalBuyIns += check.totalBuyIns;
            totalOutflows += check.totalOutflows;
            totalFreeParking += check.freeParkingBalance;
            if (!check.ok) conservationErrors += 1;
            return {
              id: r.id,
              code: r.code,
              status: r.status,
              turnNumber: r.turnNumber,
              playerCount: players.length,
              maxPlayers: r.maxPlayers,
              players: players.map((p) => p.displayName),
              buyInGrains: r.buyInGrains.toString(),
              poolGrains: r.poolGrains.toString(),
              bankBalanceGrains: check.bankBalance.toString(),
              freeParkingPotGrains: check.freeParkingBalance.toString(),
              conservationOk: check.ok,
              conservationErrors: check.errors,
              updatedAt: r.updatedAt,
            };
          });

          const mintInfo = await mint.getInfo().catch(() => null);
          let walletBalance: { balanceGrains: string; source: string } | null = null;
          let walletBalanceError: string | null = null;
          if (mint.getWalletBalance) {
            try {
              const bal = await mint.getWalletBalance();
              walletBalance = { balanceGrains: bal.balanceGrains.toString(), source: bal.source };
            } catch (err) {
              walletBalanceError = err instanceof Error ? err.message : "Failed to read mint wallet balance";
            }
          }

          sendJson(res, 200, {
            adminPubkey,
            mint: {
              mode: config.mintMode,
              network: config.network,
              url: config.mintUrl,
              federationId: mintInfo?.federationId ?? config.federationId,
              walletBalance,
              walletBalanceError,
            },
            totals: {
              roomCount: allRooms.length,
              activeRooms: allRooms.filter((r) => r.status === "ACTIVE").length,
              lobbyRooms: allRooms.filter((r) => r.status === "LOBBY").length,
              totalBuyInsGrains: totalBuyIns.toString(),
              totalOutflowsGrains: totalOutflows.toString(),
              activeLiabilitiesGrains: (totalBuyIns - totalOutflows).toString(),
              totalFreeParkingGrains: totalFreeParking.toString(),
              conservationErrors,
              pendingSettlements: allSettlements.filter(
                (s) => s.status === "PENDING" || s.status === "FAILED" || s.status === "MELT_PENDING",
              ).length,
              pendingQuotes: pendingQuotes.length,
            },
            rooms: roomSummaries,
            settlements: allSettlements.map((s) => ({
              id: s.id,
              roomId: s.roomId,
              pubkey: s.pubkey,
              amountGrains: s.amountGrains.toString(),
              payoutType: s.payoutType,
              status: s.status,
              method: s.method,
              destinationAddress: s.destinationAddress,
              mintQuoteId: s.mintQuoteId,
              txid: s.txid,
              errorMessage: s.errorMessage,
              updatedAt: s.updatedAt,
            })),
            pendingQuotes: pendingQuotes.map((q) => ({
              quoteId: q.quoteId,
              roomId: q.roomId,
              pubkey: q.pubkey,
              amountGrains: q.amountGrains.toString(),
              depositAddress: q.depositAddress,
              status: q.status,
              updatedAt: q.updatedAt,
            })),
          });
          return;
        }

        const adminRoomMatch = pathname.match(/^\/api\/admin\/rooms\/([A-Za-z0-9]{4,12})(?:\/(.*))?$/);
        if (adminRoomMatch) {
          const code = adminRoomMatch[1].toUpperCase();
          const sub = adminRoomMatch[2] ?? "";
          const room = store.getRoomByCode(code);
          if (!room) throw new GameRuleError("Room not found", 404);

          if (method === "GET" && sub === "") {
            const check = verifyLedgerConservation(store, room.id);
            const entries = store.getLedgerEntries(room.id);
            sendJson(res, 200, {
              snapshot: buildRoomSnapshot(store, room.id),
              conservation: {
                ok: check.ok,
                totalBuyIns: check.totalBuyIns.toString(),
                totalOutflows: check.totalOutflows.toString(),
                bankBalance: check.bankBalance.toString(),
                freeParkingBalance: check.freeParkingBalance.toString(),
                playerBalancesSum: check.playerBalancesSum.toString(),
                totalAccounted: check.totalAccounted.toString(),
                expectedPool: check.expectedPool.toString(),
                errors: check.errors,
              },
              ledger: entries.map((e) => ({
                ...e,
                amountGrains: e.amountGrains.toString(),
              })),
            });
            return;
          }

          if (method === "POST" && sub === "bank-adjust") {
            const body = await readJsonBody(req);
            const fromAccount = typeof body.fromAccount === "string" ? body.fromAccount.trim() : "";
            const toAccount = typeof body.toAccount === "string" ? body.toAccount.trim() : "";
            const memo = typeof body.memo === "string" ? body.memo : "";
            let amountGrains: bigint;
            try {
              amountGrains = BigInt(String(body.amountGrains ?? "0"));
            } catch {
              throw new GameRuleError("Invalid amountGrains");
            }
            adminBankAdjust(store, {
              roomId: room.id,
              adminPubkey,
              fromAccount,
              toAccount,
              amountGrains,
              memo,
            });
            broadcastRoom(room.id);
            sendJson(res, 200, { ok: true, snapshot: buildRoomSnapshot(store, room.id) });
            return;
          }

          if (method === "POST" && sub === "confirm-buyin") {
            const body = await readJsonBody(req);
            const targetPubkey = typeof body.pubkey === "string" ? body.pubkey.trim() : "";
            if (!targetPubkey) throw new GameRuleError("Player pubkey is required");
            confirmPlayerBuyIn(store, {
              roomId: room.id,
              pubkey: targetPubkey,
              amountGrains: room.buyInGrains,
              noteHash: `admin_manual_${Date.now()}`,
              quoteId: "admin-manual",
            });
            broadcastRoom(room.id);
            sendJson(res, 200, { ok: true, snapshot: buildRoomSnapshot(store, room.id) });
            return;
          }

          if (method === "POST" && sub === "force-end-turn") {
            adminForceEndTurn(store, room.id, adminPubkey);
            broadcastRoom(room.id);
            sendJson(res, 200, { ok: true, snapshot: buildRoomSnapshot(store, room.id) });
            return;
          }

          if (method === "POST" && sub === "resolve") {
            resolveAbandonedRoom(store, room.id);
            broadcastRoom(room.id);
            sendJson(res, 200, { ok: true, snapshot: buildRoomSnapshot(store, room.id) });
            return;
          }

          if (method === "POST" && sub === "settle") {
            generateRoomSettlements(store, room.id);
            broadcastRoom(room.id);
            sendJson(res, 200, { ok: true, snapshot: buildRoomSnapshot(store, room.id) });
            return;
          }
        }

        const stlRefreshMatch = pathname.match(/^\/api\/admin\/settlements\/([A-Za-z0-9_]+)\/refresh$/);
        if (method === "POST" && stlRefreshMatch) {
          const stl = store.getSettlementById(stlRefreshMatch[1]);
          if (!stl) throw new GameRuleError("Settlement not found", 404);
          const canRefreshMelt = stl.status === "MELT_PENDING" && Boolean(stl.mintQuoteId);
          const canRefreshEcash =
            stl.status === "CLAIMED" &&
            stl.method === "ECASH_NOTE" &&
            Boolean(stl.bearerNote) &&
            Boolean(mint.checkTokenSpent);
          if (!canRefreshMelt && !canRefreshEcash) {
            throw new GameRuleError("Settlement has no pending melt quote or trackable eCash note to refresh", 409);
          }
          const updated = await refreshPendingMelt(stl);
          sendJson(res, 200, {
            ok: true,
            updated,
            status: stl.status,
            txid: stl.txid,
            mintQuoteId: stl.mintQuoteId,
          });
          return;
        }

        const stlResetMatch = pathname.match(/^\/api\/admin\/settlements\/([A-Za-z0-9_]+)\/reset$/);
        if (method === "POST" && stlResetMatch) {
          const stl = store.getSettlementById(stlResetMatch[1]);
          if (!stl) throw new GameRuleError("Settlement not found", 404);
          if (stl.status !== "FAILED") {
            throw new GameRuleError(`Only FAILED settlements can be reset (current: ${stl.status})`, 409);
          }
          stl.status = "PENDING";
          stl.errorMessage = null;
          store.updateSettlement(stl);
          store.addLog(stl.roomId, adminPubkey, `Bank admin reset failed settlement ${stl.id} to PENDING for retry.`);
          broadcastRoom(stl.roomId);
          sendJson(res, 200, { ok: true });
          return;
        }

        throw new GameRuleError("Admin endpoint not found", 404);
      }

      // ---- Static SPA fallback ----
      if (method === "GET" && pathname === "/admin") {
        if (serveStatic("/admin.html", res)) return;
      }
      if (method === "GET" && !pathname.startsWith("/api/")) {
        if (serveStatic(pathname, res)) return;
        if (serveStatic("/index.html", res)) return;
      }

      sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      if (err instanceof GameRuleError) {
        sendJson(res, err.statusCode, { error: err.message });
        return;
      }
      const message = err instanceof Error ? err.message : "Internal server error";
      sendJson(res, 400, { error: message });
    }
  });

  const strikeTicker = setInterval(() => {
    try {
      for (const roomId of store.listActiveRoomIds()) {
        if (syncTurnTimeoutStrikes(store, roomId, config.turnTimeoutSecs, config.maxTimeoutStrikes)) {
          broadcastRoom(roomId);
        }
      }
    } catch {
      // ignore transient tick errors
    }
  }, 5_000);
  strikeTicker.unref();
  server.on("close", () => clearInterval(strikeTicker));

  return server;
}
