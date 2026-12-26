/**
 * Persistent SQLite store backed by Node's built-in `node:sqlite` (DatabaseSync).
 * Stores auth challenges/sessions, rooms, players, append-only ledger entries,
 * property states, deposit quotes, settlement records, and game logs so state
 * survives server restarts cleanly.
 */

import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  DEFAULT_HOUSE_RULES,
  type AuctionState,
  type BuyInStatus,
  type DepositQuoteRecord,
  type GameLogEntry,
  type HouseRules,
  type LedgerEntry,
  type LedgerEntryType,
  type PlayerRecord,
  type PropertyState,
  type RoomFairnessRecord,
  type RoomRecord,
  type RoomStatus,
  type SettlementRecord,
  type SettlementStatus,
  type TradeOfferRecord,
  type TradeStatus,
  type TurnEventRecord,
  type TurnPhase,
} from "../types.ts";

export class GameStore {
  public readonly db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ":memory:") {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.migrate();
  }

  close(): void {
    this.db.close();
  }

  transaction<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const res = fn();
      this.db.exec("COMMIT");
      return res;
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS auth_challenges (
        challenge TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        used INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS sessions (
        token TEXT PRIMARY KEY,
        pubkey TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS rooms (
        id TEXT PRIMARY KEY,
        code TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL DEFAULT '',
        host_pubkey TEXT NOT NULL,
        status TEXT NOT NULL,
        buy_in_grains TEXT NOT NULL,
        grains_per_dollar TEXT NOT NULL,
        max_players INTEGER NOT NULL,
        house_rules_json TEXT NOT NULL DEFAULT '{}',
        current_turn_index INTEGER NOT NULL DEFAULT 0,
        turn_phase TEXT NOT NULL DEFAULT 'ROLL',
        doubles_count INTEGER NOT NULL DEFAULT 0,
        last_dice_json TEXT,
        pending_space_index INTEGER,
        pending_debt_grains TEXT NOT NULL DEFAULT '0',
        pending_creditor_pubkey TEXT,
        chance_deck_json TEXT NOT NULL,
        chance_deck_pos INTEGER NOT NULL DEFAULT 0,
        chest_deck_json TEXT NOT NULL,
        chest_deck_pos INTEGER NOT NULL DEFAULT 0,
        last_card_text TEXT,
        last_events_json TEXT NOT NULL DEFAULT '[]',
        auction_json TEXT,
        fairness_json TEXT,
        winner_pubkey TEXT,
        pool_grains TEXT NOT NULL DEFAULT '0',
        turn_number INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        started_at INTEGER,
        finished_at INTEGER
      );

      CREATE TABLE IF NOT EXISTS players (
        room_id TEXT NOT NULL,
        pubkey TEXT NOT NULL,
        seat_index INTEGER NOT NULL,
        display_name TEXT NOT NULL,
        position INTEGER NOT NULL DEFAULT 0,
        in_jail INTEGER NOT NULL DEFAULT 0,
        jail_turns INTEGER NOT NULL DEFAULT 0,
        get_out_of_jail_cards INTEGER NOT NULL DEFAULT 0,
        bankrupt INTEGER NOT NULL DEFAULT 0,
        conceded INTEGER NOT NULL DEFAULT 0,
        connected INTEGER NOT NULL DEFAULT 1,
        timeout_strikes INTEGER NOT NULL DEFAULT 0,
        buy_in_status TEXT NOT NULL DEFAULT 'PENDING_QUOTE',
        buy_in_grains TEXT NOT NULL,
        deposit_quote_id TEXT,
        deposit_address TEXT,
        deposited_note_hash TEXT,
        joined_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL,
        PRIMARY KEY (room_id, pubkey),
        FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS properties (
        room_id TEXT NOT NULL,
        space_index INTEGER NOT NULL,
        owner_pubkey TEXT NOT NULL,
        houses INTEGER NOT NULL DEFAULT 0,
        mortgaged INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (room_id, space_index),
        FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS ledger_entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        room_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        entry_type TEXT NOT NULL,
        from_account TEXT NOT NULL,
        to_account TEXT NOT NULL,
        amount_grains TEXT NOT NULL,
        memo TEXT NOT NULL,
        idempotency_key TEXT UNIQUE,
        created_at INTEGER NOT NULL,
        FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE,
        UNIQUE (room_id, seq)
      );

      CREATE TABLE IF NOT EXISTS deposit_quotes (
        quote_id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL,
        pubkey TEXT NOT NULL,
        amount_grains TEXT NOT NULL,
        deposit_address TEXT NOT NULL,
        status TEXT NOT NULL,
        note_hash TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS settlements (
        id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL,
        pubkey TEXT NOT NULL,
        amount_grains TEXT NOT NULL,
        payout_type TEXT NOT NULL,
        status TEXT NOT NULL,
        method TEXT,
        destination_address TEXT,
        mint_quote_id TEXT,
        bearer_note TEXT,
        txid TEXT,
        error_message TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE (room_id, pubkey, payout_type),
        FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS trade_offers (
        id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL,
        from_pubkey TEXT NOT NULL,
        to_pubkey TEXT NOT NULL,
        offer_cash_grains TEXT NOT NULL DEFAULT '0',
        offer_props_json TEXT NOT NULL DEFAULT '[]',
        offer_jail_cards INTEGER NOT NULL DEFAULT 0,
        request_cash_grains TEXT NOT NULL DEFAULT '0',
        request_props_json TEXT NOT NULL DEFAULT '[]',
        request_jail_cards INTEGER NOT NULL DEFAULT 0,
        note TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS game_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        room_id TEXT NOT NULL,
        actor_pubkey TEXT,
        message TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE
      );
    `);

    // Safe forward migrations for existing databases
    const roomCols = this.db.prepare("PRAGMA table_info(rooms)").all() as Array<{ name: string }>;
    const colNames = new Set(roomCols.map((c) => c.name));
    if (!colNames.has("house_rules_json")) {
      this.db.exec("ALTER TABLE rooms ADD COLUMN house_rules_json TEXT NOT NULL DEFAULT '{}';");
    }
    if (!colNames.has("last_events_json")) {
      this.db.exec("ALTER TABLE rooms ADD COLUMN last_events_json TEXT NOT NULL DEFAULT '[]';");
    }
    if (!colNames.has("auction_json")) {
      this.db.exec("ALTER TABLE rooms ADD COLUMN auction_json TEXT;");
    }
    if (!colNames.has("fairness_json")) {
      this.db.exec("ALTER TABLE rooms ADD COLUMN fairness_json TEXT;");
    }
    if (!colNames.has("name")) {
      this.db.exec("ALTER TABLE rooms ADD COLUMN name TEXT NOT NULL DEFAULT '';");
    }
    const playerCols = this.db.prepare("PRAGMA table_info(players)").all() as Array<{ name: string }>;
    const playerColNames = new Set(playerCols.map((c) => c.name));
    if (!playerColNames.has("timeout_strikes")) {
      this.db.exec("ALTER TABLE players ADD COLUMN timeout_strikes INTEGER NOT NULL DEFAULT 0;");
    }
  }

  // ---- Auth challenges & sessions ----

  createChallenge(challenge: string, ttlSecs: number): { challenge: string; expiresAt: number } {
    const now = Math.floor(Date.now() / 1000);
    const expiresAt = now + ttlSecs;
    this.db.prepare("DELETE FROM auth_challenges WHERE expires_at < ? OR used = 1").run(now);
    this.db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(now);
    this.db
      .prepare("INSERT INTO auth_challenges (challenge, created_at, expires_at, used) VALUES (?, ?, ?, 0)")
      .run(challenge, now, expiresAt);
    return { challenge, expiresAt };
  }

  consumeChallenge(challenge: string): boolean {
    const now = Math.floor(Date.now() / 1000);
    const row = this.db
      .prepare("SELECT challenge, expires_at, used FROM auth_challenges WHERE challenge = ?")
      .get(challenge) as { challenge: string; expires_at: number; used: number } | undefined;
    if (!row || row.used === 1 || row.expires_at < now) return false;
    this.db.prepare("UPDATE auth_challenges SET used = 1 WHERE challenge = ?").run(challenge);
    return true;
  }

  createSession(token: string, pubkey: string, ttlSecs: number): { token: string; pubkey: string; expiresAt: number } {
    const now = Math.floor(Date.now() / 1000);
    const expiresAt = now + ttlSecs;
    this.db
      .prepare("INSERT INTO sessions (token, pubkey, created_at, expires_at) VALUES (?, ?, ?, ?)")
      .run(token, pubkey, now, expiresAt);
    return { token, pubkey, expiresAt };
  }

  getSession(token: string): { pubkey: string; expiresAt: number } | null {
    const now = Math.floor(Date.now() / 1000);
    const row = this.db
      .prepare("SELECT pubkey, expires_at FROM sessions WHERE token = ?")
      .get(token) as { pubkey: string; expires_at: number } | undefined;
    if (!row || row.expires_at < now) return null;
    return { pubkey: row.pubkey, expiresAt: row.expires_at };
  }

  deleteSession(token: string): void {
    this.db.prepare("DELETE FROM sessions WHERE token = ?").run(token);
  }

  // ---- Rooms ----

  private mapRoom(row: Record<string, unknown>): RoomRecord {
    let parsedRules: Partial<HouseRules> = {};
    try {
      if (row.house_rules_json) parsedRules = JSON.parse(String(row.house_rules_json)) as Partial<HouseRules>;
    } catch {
      parsedRules = {};
    }
    let parsedEvents: TurnEventRecord[] = [];
    try {
      if (row.last_events_json) parsedEvents = JSON.parse(String(row.last_events_json)) as TurnEventRecord[];
    } catch {
      parsedEvents = [];
    }
    let parsedAuction: AuctionState | null = null;
    try {
      if (row.auction_json) parsedAuction = JSON.parse(String(row.auction_json)) as AuctionState;
    } catch {
      parsedAuction = null;
    }
    let parsedFairness: RoomFairnessRecord | null = null;
    try {
      if (row.fairness_json) parsedFairness = JSON.parse(String(row.fairness_json)) as RoomFairnessRecord;
    } catch {
      parsedFairness = null;
    }
    return {
      id: String(row.id),
      code: String(row.code),
      name: row.name === undefined || row.name === null ? "" : String(row.name),
      hostPubkey: String(row.host_pubkey),
      status: String(row.status) as RoomStatus,
      buyInGrains: BigInt(String(row.buy_in_grains)),
      grainsPerDollar: BigInt(String(row.grains_per_dollar)),
      maxPlayers: Number(row.max_players),
      houseRules: { ...DEFAULT_HOUSE_RULES, ...parsedRules },
      currentTurnIndex: Number(row.current_turn_index),
      turnPhase: String(row.turn_phase) as TurnPhase,
      doublesCount: Number(row.doubles_count),
      lastDice: row.last_dice_json ? (JSON.parse(String(row.last_dice_json)) as [number, number]) : null,
      pendingSpaceIndex: row.pending_space_index === null ? null : Number(row.pending_space_index),
      auction: parsedAuction,
      pendingDebtGrains: BigInt(String(row.pending_debt_grains)),
      pendingCreditorPubkey: row.pending_creditor_pubkey === null ? null : String(row.pending_creditor_pubkey),
      chanceDeckOrder: JSON.parse(String(row.chance_deck_json)) as number[],
      chanceDeckPos: Number(row.chance_deck_pos),
      chestDeckOrder: JSON.parse(String(row.chest_deck_json)) as number[],
      chestDeckPos: Number(row.chest_deck_pos),
      lastCardText: row.last_card_text === null ? null : String(row.last_card_text),
      lastEvents: Array.isArray(parsedEvents) ? parsedEvents : [],
      fairness: parsedFairness,
      winnerPubkey: row.winner_pubkey === null ? null : String(row.winner_pubkey),
      poolGrains: BigInt(String(row.pool_grains)),
      turnNumber: Number(row.turn_number),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
      startedAt: row.started_at === null ? null : Number(row.started_at),
      finishedAt: row.finished_at === null ? null : Number(row.finished_at),
    };
  }

  insertRoom(room: RoomRecord): void {
    this.db
      .prepare(
        `INSERT INTO rooms (
          id, code, name, host_pubkey, status, buy_in_grains, grains_per_dollar, max_players,
          house_rules_json, current_turn_index, turn_phase, doubles_count, last_dice_json,
          pending_space_index, auction_json, pending_debt_grains, pending_creditor_pubkey,
          chance_deck_json, chance_deck_pos, chest_deck_json, chest_deck_pos,
          last_card_text, last_events_json, fairness_json, winner_pubkey, pool_grains, turn_number,
          created_at, updated_at, started_at, finished_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        room.id,
        room.code,
        room.name,
        room.hostPubkey,
        room.status,
        room.buyInGrains.toString(),
        room.grainsPerDollar.toString(),
        room.maxPlayers,
        JSON.stringify(room.houseRules),
        room.currentTurnIndex,
        room.turnPhase,
        room.doublesCount,
        room.lastDice ? JSON.stringify(room.lastDice) : null,
        room.pendingSpaceIndex,
        room.auction ? JSON.stringify(room.auction) : null,
        room.pendingDebtGrains.toString(),
        room.pendingCreditorPubkey,
        JSON.stringify(room.chanceDeckOrder),
        room.chanceDeckPos,
        JSON.stringify(room.chestDeckOrder),
        room.chestDeckPos,
        room.lastCardText,
        JSON.stringify(room.lastEvents),
        room.fairness ? JSON.stringify(room.fairness) : null,
        room.winnerPubkey,
        room.poolGrains.toString(),
        room.turnNumber,
        room.createdAt,
        room.updatedAt,
        room.startedAt,
        room.finishedAt,
      );
  }

  updateRoom(room: RoomRecord): void {
    room.updatedAt = Math.floor(Date.now() / 1000);
    this.db
      .prepare(
        `UPDATE rooms SET
          status = ?, house_rules_json = ?, current_turn_index = ?, turn_phase = ?, doubles_count = ?,
          last_dice_json = ?, pending_space_index = ?, auction_json = ?, pending_debt_grains = ?,
          pending_creditor_pubkey = ?, chance_deck_json = ?, chance_deck_pos = ?,
          chest_deck_json = ?, chest_deck_pos = ?, last_card_text = ?, last_events_json = ?, fairness_json = ?, winner_pubkey = ?,
          pool_grains = ?, turn_number = ?, updated_at = ?, started_at = ?, finished_at = ?
        WHERE id = ?`,
      )
      .run(
        room.status,
        JSON.stringify(room.houseRules),
        room.currentTurnIndex,
        room.turnPhase,
        room.doublesCount,
        room.lastDice ? JSON.stringify(room.lastDice) : null,
        room.pendingSpaceIndex,
        room.auction ? JSON.stringify(room.auction) : null,
        room.pendingDebtGrains.toString(),
        room.pendingCreditorPubkey,
        JSON.stringify(room.chanceDeckOrder),
        room.chanceDeckPos,
        JSON.stringify(room.chestDeckOrder),
        room.chestDeckPos,
        room.lastCardText,
        JSON.stringify(room.lastEvents),
        room.fairness ? JSON.stringify(room.fairness) : null,
        room.winnerPubkey,
        room.poolGrains.toString(),
        room.turnNumber,
        room.updatedAt,
        room.startedAt,
        room.finishedAt,
        room.id,
      );
  }

  getRoomById(roomId: string): RoomRecord | null {
    const row = this.db.prepare("SELECT * FROM rooms WHERE id = ?").get(roomId) as Record<string, unknown> | undefined;
    return row ? this.mapRoom(row) : null;
  }

  getRoomByCode(code: string): RoomRecord | null {
    const row = this.db
      .prepare("SELECT * FROM rooms WHERE UPPER(code) = UPPER(?)")
      .get(code.trim()) as Record<string, unknown> | undefined;
    return row ? this.mapRoom(row) : null;
  }

  listRoomsForPubkey(pubkey: string): RoomRecord[] {
    const rows = this.db
      .prepare(
        `SELECT r.* FROM rooms r
         JOIN players p ON p.room_id = r.id
         WHERE p.pubkey = ?
         ORDER BY r.updated_at DESC
         LIMIT 50`,
      )
      .all(pubkey) as Record<string, unknown>[];
    return rows.map((r) => this.mapRoom(r));
  }

  listPublicRooms(limit = 30): RoomRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM rooms
         WHERE status IN ('ACTIVE', 'LOBBY', 'FINISHED')
         ORDER BY
           CASE status
             WHEN 'ACTIVE' THEN 0
             WHEN 'LOBBY' THEN 1
             ELSE 2
           END,
           updated_at DESC
         LIMIT ?`,
      )
      .all(limit) as Record<string, unknown>[];
    return rows.map((r) => this.mapRoom(r));
  }

  setRoomUpdatedAt(roomId: string, updatedAt: number): void {
    this.db.prepare("UPDATE rooms SET updated_at = ? WHERE id = ?").run(updatedAt, roomId);
  }

  setRoomHost(roomId: string, hostPubkey: string): void {
    this.db.prepare("UPDATE rooms SET host_pubkey = ? WHERE id = ?").run(hostPubkey, roomId);
  }

  deletePlayer(roomId: string, pubkey: string): void {
    this.db.prepare("DELETE FROM players WHERE room_id = ? AND pubkey = ?").run(roomId, pubkey);
  }

  setPlayerSeatIndex(roomId: string, pubkey: string, seatIndex: number): void {
    this.db.prepare("UPDATE players SET seat_index = ? WHERE room_id = ? AND pubkey = ?").run(seatIndex, roomId, pubkey);
  }

  listActiveRoomIds(): string[] {
    const rows = this.db.prepare("SELECT id FROM rooms WHERE status = 'ACTIVE'").all() as Array<{ id: string }>;
    return rows.map((r) => r.id);
  }

  // ---- Players ----

  private mapPlayer(row: Record<string, unknown>): PlayerRecord {
    return {
      roomId: String(row.room_id),
      pubkey: String(row.pubkey),
      seatIndex: Number(row.seat_index),
      displayName: String(row.display_name),
      position: Number(row.position),
      inJail: Number(row.in_jail) === 1,
      jailTurns: Number(row.jail_turns),
      getOutOfJailCards: Number(row.get_out_of_jail_cards),
      bankrupt: Number(row.bankrupt) === 1,
      conceded: Number(row.conceded) === 1,
      connected: Number(row.connected) === 1,
      timeoutStrikes: Number(row.timeout_strikes ?? 0),
      buyInStatus: String(row.buy_in_status) as BuyInStatus,
      buyInGrains: BigInt(String(row.buy_in_grains)),
      depositQuoteId: row.deposit_quote_id === null ? null : String(row.deposit_quote_id),
      depositAddress: row.deposit_address === null ? null : String(row.deposit_address),
      depositedNoteHash: row.deposited_note_hash === null ? null : String(row.deposited_note_hash),
      joinedAt: Number(row.joined_at),
      lastSeenAt: Number(row.last_seen_at),
    };
  }

  insertPlayer(player: PlayerRecord): void {
    this.db
      .prepare(
        `INSERT INTO players (
          room_id, pubkey, seat_index, display_name, position, in_jail, jail_turns,
          get_out_of_jail_cards, bankrupt, conceded, connected, timeout_strikes, buy_in_status,
          buy_in_grains, deposit_quote_id, deposit_address, deposited_note_hash,
          joined_at, last_seen_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        player.roomId,
        player.pubkey,
        player.seatIndex,
        player.displayName,
        player.position,
        player.inJail ? 1 : 0,
        player.jailTurns,
        player.getOutOfJailCards,
        player.bankrupt ? 1 : 0,
        player.conceded ? 1 : 0,
        player.connected ? 1 : 0,
        player.timeoutStrikes,
        player.buyInStatus,
        player.buyInGrains.toString(),
        player.depositQuoteId,
        player.depositAddress,
        player.depositedNoteHash,
        player.joinedAt,
        player.lastSeenAt,
      );
  }

  updatePlayer(player: PlayerRecord): void {
    this.db
      .prepare(
        `UPDATE players SET
          display_name = ?, position = ?, in_jail = ?, jail_turns = ?,
          get_out_of_jail_cards = ?, bankrupt = ?, conceded = ?, connected = ?,
          timeout_strikes = ?, buy_in_status = ?, deposit_quote_id = ?, deposit_address = ?,
          deposited_note_hash = ?, last_seen_at = ?
        WHERE room_id = ? AND pubkey = ?`,
      )
      .run(
        player.displayName,
        player.position,
        player.inJail ? 1 : 0,
        player.jailTurns,
        player.getOutOfJailCards,
        player.bankrupt ? 1 : 0,
        player.conceded ? 1 : 0,
        player.connected ? 1 : 0,
        player.timeoutStrikes,
        player.buyInStatus,
        player.depositQuoteId,
        player.depositAddress,
        player.depositedNoteHash,
        player.lastSeenAt,
        player.roomId,
        player.pubkey,
      );
  }

  getPlayers(roomId: string): PlayerRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM players WHERE room_id = ? ORDER BY seat_index ASC")
      .all(roomId) as Record<string, unknown>[];
    return rows.map((r) => this.mapPlayer(r));
  }

  getPlayer(roomId: string, pubkey: string): PlayerRecord | null {
    const row = this.db
      .prepare("SELECT * FROM players WHERE room_id = ? AND pubkey = ?")
      .get(roomId, pubkey) as Record<string, unknown> | undefined;
    return row ? this.mapPlayer(row) : null;
  }

  // ---- Properties ----

  getProperties(roomId: string): PropertyState[] {
    const rows = this.db
      .prepare("SELECT * FROM properties WHERE room_id = ? ORDER BY space_index ASC")
      .all(roomId) as Record<string, unknown>[];
    return rows.map((r) => ({
      roomId: String(r.room_id),
      spaceIndex: Number(r.space_index),
      ownerPubkey: String(r.owner_pubkey),
      houses: Number(r.houses),
      mortgaged: Number(r.mortgaged) === 1,
    }));
  }

  getProperty(roomId: string, spaceIndex: number): PropertyState | null {
    const row = this.db
      .prepare("SELECT * FROM properties WHERE room_id = ? AND space_index = ?")
      .get(roomId, spaceIndex) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      roomId: String(row.room_id),
      spaceIndex: Number(row.space_index),
      ownerPubkey: String(row.owner_pubkey),
      houses: Number(row.houses),
      mortgaged: Number(row.mortgaged) === 1,
    };
  }

  upsertProperty(prop: PropertyState): void {
    this.db
      .prepare(
        `INSERT INTO properties (room_id, space_index, owner_pubkey, houses, mortgaged)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(room_id, space_index) DO UPDATE SET
           owner_pubkey = excluded.owner_pubkey,
           houses = excluded.houses,
           mortgaged = excluded.mortgaged`,
      )
      .run(prop.roomId, prop.spaceIndex, prop.ownerPubkey, prop.houses, prop.mortgaged ? 1 : 0);
  }

  deleteProperty(roomId: string, spaceIndex: number): void {
    this.db.prepare("DELETE FROM properties WHERE room_id = ? AND space_index = ?").run(roomId, spaceIndex);
  }

  // ---- Append-only ledger ----

  getNextLedgerSeq(roomId: string): number {
    const row = this.db
      .prepare("SELECT COALESCE(MAX(seq), 0) AS max_seq FROM ledger_entries WHERE room_id = ?")
      .get(roomId) as { max_seq: number };
    return Number(row.max_seq) + 1;
  }

  insertLedgerEntry(entry: {
    roomId: string;
    seq: number;
    entryType: LedgerEntryType;
    fromAccount: string;
    toAccount: string;
    amountGrains: bigint;
    memo: string;
    idempotencyKey?: string | null;
    createdAt: number;
  }): LedgerEntry {
    const info = this.db
      .prepare(
        `INSERT INTO ledger_entries (
          room_id, seq, entry_type, from_account, to_account, amount_grains, memo, idempotency_key, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        entry.roomId,
        entry.seq,
        entry.entryType,
        entry.fromAccount,
        entry.toAccount,
        entry.amountGrains.toString(),
        entry.memo,
        entry.idempotencyKey ?? null,
        entry.createdAt,
      );
    return {
      id: Number(info.lastInsertRowid),
      roomId: entry.roomId,
      seq: entry.seq,
      entryType: entry.entryType,
      fromAccount: entry.fromAccount,
      toAccount: entry.toAccount,
      amountGrains: entry.amountGrains,
      memo: entry.memo,
      idempotencyKey: entry.idempotencyKey ?? null,
      createdAt: entry.createdAt,
    };
  }

  getLedgerEntries(roomId: string): LedgerEntry[] {
    const rows = this.db
      .prepare("SELECT * FROM ledger_entries WHERE room_id = ? ORDER BY seq ASC")
      .all(roomId) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: Number(r.id),
      roomId: String(r.room_id),
      seq: Number(r.seq),
      entryType: String(r.entry_type) as LedgerEntryType,
      fromAccount: String(r.from_account),
      toAccount: String(r.to_account),
      amountGrains: BigInt(String(r.amount_grains)),
      memo: String(r.memo),
      idempotencyKey: r.idempotency_key === null ? null : String(r.idempotency_key),
      createdAt: Number(r.created_at),
    }));
  }

  // ---- Deposit quotes ----

  insertDepositQuote(q: DepositQuoteRecord): void {
    this.db
      .prepare(
        `INSERT INTO deposit_quotes (quote_id, room_id, pubkey, amount_grains, deposit_address, status, note_hash, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        q.quoteId,
        q.roomId,
        q.pubkey,
        q.amountGrains.toString(),
        q.depositAddress,
        q.status,
        q.noteHash,
        q.createdAt,
        q.updatedAt,
      );
  }

  updateDepositQuote(quoteId: string, status: DepositQuoteRecord["status"], noteHash?: string | null): void {
    const now = Math.floor(Date.now() / 1000);
    this.db
      .prepare("UPDATE deposit_quotes SET status = ?, note_hash = COALESCE(?, note_hash), updated_at = ? WHERE quote_id = ?")
      .run(status, noteHash ?? null, now, quoteId);
  }

  getDepositQuote(quoteId: string): DepositQuoteRecord | null {
    const row = this.db
      .prepare("SELECT * FROM deposit_quotes WHERE quote_id = ?")
      .get(quoteId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      quoteId: String(row.quote_id),
      roomId: String(row.room_id),
      pubkey: String(row.pubkey),
      amountGrains: BigInt(String(row.amount_grains)),
      depositAddress: String(row.deposit_address),
      status: String(row.status) as DepositQuoteRecord["status"],
      noteHash: row.note_hash === null ? null : String(row.note_hash),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    };
  }

  // ---- Settlements ----

  private mapSettlement(row: Record<string, unknown>): SettlementRecord {
    return {
      id: String(row.id),
      roomId: String(row.room_id),
      pubkey: String(row.pubkey),
      amountGrains: BigInt(String(row.amount_grains)),
      payoutType: String(row.payout_type) as SettlementRecord["payoutType"],
      status: String(row.status) as SettlementStatus,
      method: row.method === null ? null : (String(row.method) as SettlementRecord["method"]),
      destinationAddress: row.destination_address === null ? null : String(row.destination_address),
      mintQuoteId: row.mint_quote_id === null ? null : String(row.mint_quote_id),
      bearerNote: row.bearer_note === null ? null : String(row.bearer_note),
      txid: row.txid === null ? null : String(row.txid),
      errorMessage: row.error_message === null ? null : String(row.error_message),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    };
  }

  insertSettlement(s: SettlementRecord): void {
    this.db
      .prepare(
        `INSERT INTO settlements (
          id, room_id, pubkey, amount_grains, payout_type, status, method,
          destination_address, mint_quote_id, bearer_note, txid, error_message, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(room_id, pubkey, payout_type) DO NOTHING`,
      )
      .run(
        s.id,
        s.roomId,
        s.pubkey,
        s.amountGrains.toString(),
        s.payoutType,
        s.status,
        s.method,
        s.destinationAddress,
        s.mintQuoteId,
        s.bearerNote,
        s.txid,
        s.errorMessage,
        s.createdAt,
        s.updatedAt,
      );
  }

  updateSettlement(s: SettlementRecord): void {
    s.updatedAt = Math.floor(Date.now() / 1000);
    this.db
      .prepare(
        `UPDATE settlements SET
          status = ?, method = ?, destination_address = ?, mint_quote_id = ?,
          bearer_note = ?, txid = ?, error_message = ?, updated_at = ?
        WHERE id = ?`,
      )
      .run(
        s.status,
        s.method,
        s.destinationAddress,
        s.mintQuoteId,
        s.bearerNote,
        s.txid,
        s.errorMessage,
        s.updatedAt,
        s.id,
      );
  }

  claimSettlementTransition(
    id: string,
    method: NonNullable<SettlementRecord["method"]>,
    destinationAddress: string | null,
  ): boolean {
    const now = Math.floor(Date.now() / 1000);
    const info = this.db
      .prepare(
        `UPDATE settlements SET
          status = 'PROCESSING', method = ?, destination_address = ?, error_message = NULL, updated_at = ?
        WHERE id = ? AND status = 'PENDING'`,
      )
      .run(method, destinationAddress, now, id);
    return Number(info.changes) === 1;
  }

  revertSettlementToPending(id: string): void {
    const now = Math.floor(Date.now() / 1000);
    this.db
      .prepare(
        `UPDATE settlements SET
          status = 'PENDING', method = NULL, destination_address = NULL, error_message = NULL, updated_at = ?
        WHERE id = ? AND status = 'PROCESSING'`,
      )
      .run(now, id);
  }

  getSettlements(roomId: string): SettlementRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM settlements WHERE room_id = ? ORDER BY created_at ASC")
      .all(roomId) as Record<string, unknown>[];
    return rows.map((r) => this.mapSettlement(r));
  }

  getSettlementById(id: string): SettlementRecord | null {
    const row = this.db
      .prepare("SELECT * FROM settlements WHERE id = ?")
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapSettlement(row) : null;
  }

  listAllSettlements(limit = 100): SettlementRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM settlements ORDER BY updated_at DESC LIMIT ?")
      .all(limit) as Record<string, unknown>[];
    return rows.map((r) => this.mapSettlement(r));
  }

  listAllRooms(limit = 100): RoomRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM rooms ORDER BY updated_at DESC LIMIT ?")
      .all(limit) as Record<string, unknown>[];
    return rows.map((r) => this.mapRoom(r));
  }

  listPendingDepositQuotes(limit = 100): DepositQuoteRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM deposit_quotes WHERE status IN ('UNPAID', 'PAID', 'MINTED') ORDER BY updated_at DESC LIMIT ?")
      .all(limit) as Record<string, unknown>[];
    return rows.map((r) => ({
      quoteId: String(r.quote_id),
      roomId: String(r.room_id),
      pubkey: String(r.pubkey),
      amountGrains: BigInt(String(r.amount_grains)),
      depositAddress: String(r.deposit_address),
      status: String(r.status) as DepositQuoteRecord["status"],
      noteHash: r.note_hash === null ? null : String(r.note_hash),
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    }));
  }

  // ---- Trades ----

  private mapTrade(row: Record<string, unknown>): TradeOfferRecord {
    return {
      id: String(row.id),
      roomId: String(row.room_id),
      fromPubkey: String(row.from_pubkey),
      toPubkey: String(row.to_pubkey),
      offerCashGrains: BigInt(String(row.offer_cash_grains)),
      offerProperties: JSON.parse(String(row.offer_props_json)) as number[],
      offerJailCards: Number(row.offer_jail_cards),
      requestCashGrains: BigInt(String(row.request_cash_grains)),
      requestProperties: JSON.parse(String(row.request_props_json)) as number[],
      requestJailCards: Number(row.request_jail_cards),
      note: String(row.note),
      status: String(row.status) as TradeStatus,
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    };
  }

  insertTrade(t: TradeOfferRecord): void {
    this.db
      .prepare(
        `INSERT INTO trade_offers (
          id, room_id, from_pubkey, to_pubkey,
          offer_cash_grains, offer_props_json, offer_jail_cards,
          request_cash_grains, request_props_json, request_jail_cards,
          note, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        t.id,
        t.roomId,
        t.fromPubkey,
        t.toPubkey,
        t.offerCashGrains.toString(),
        JSON.stringify(t.offerProperties),
        t.offerJailCards,
        t.requestCashGrains.toString(),
        JSON.stringify(t.requestProperties),
        t.requestJailCards,
        t.note,
        t.status,
        t.createdAt,
        t.updatedAt,
      );
  }

  updateTradeStatus(id: string, status: TradeStatus): void {
    this.db
      .prepare("UPDATE trade_offers SET status = ?, updated_at = ? WHERE id = ?")
      .run(status, Math.floor(Date.now() / 1000), id);
  }

  getTradeById(id: string): TradeOfferRecord | null {
    const row = this.db
      .prepare("SELECT * FROM trade_offers WHERE id = ?")
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapTrade(row) : null;
  }

  getTrades(roomId: string, limit = 30): TradeOfferRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM trade_offers
         WHERE room_id = ?
         ORDER BY
           CASE status WHEN 'PENDING' THEN 0 ELSE 1 END,
           updated_at DESC
         LIMIT ?`,
      )
      .all(roomId, limit) as Record<string, unknown>[];
    return rows.map((r) => this.mapTrade(r));
  }

  // ---- Logs ----

  addLog(roomId: string, actorPubkey: string | null, message: string): void {
    this.db
      .prepare("INSERT INTO game_logs (room_id, actor_pubkey, message, created_at) VALUES (?, ?, ?, ?)")
      .run(roomId, actorPubkey, message, Math.floor(Date.now() / 1000));
  }

  getLogs(roomId: string, limit = 60): GameLogEntry[] {
    const rows = this.db
      .prepare("SELECT * FROM game_logs WHERE room_id = ? ORDER BY id DESC LIMIT ?")
      .all(roomId, limit) as Record<string, unknown>[];
    return rows
      .reverse()
      .map((r) => ({
        id: Number(r.id),
        roomId: String(r.room_id),
        actorPubkey: r.actor_pubkey === null ? null : String(r.actor_pubkey),
        message: String(r.message),
        createdAt: Number(r.created_at),
      }));
  }
}
