/**
 * Scrupoly NIP-07 frontend client.
 * Original copyright-free architectural tabletop board, refined SVG icons,
 * multi-step event playback, payment transfer animations, and house rules UI.
 */

const TOKEN_COLORS = ["#d4a657", "#6f9eb5", "#a082b5", "#5a9a76", "#c46d6d", "#c7b052"];
const TOKEN_NAMES = ["Crown", "Shield", "Diamond", "Bolt", "Key", "Anchor"];

const TOKEN_SVGS = [
  `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 18h18l-1.5-10-4.5 4-3-6-3 6-4.5-4L3 18zm1 2h16v2H4v-2z"/></svg>`,
  `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2L4 5v6c0 5 3.4 9.7 8 11 4.6-1.3 8-6 8-11V5l-8-3z"/></svg>`,
  `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2L3 9l9 13 9-13-9-7z"/></svg>`,
  `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M13 2L4 14h6l-1 8 9-12h-6l1-8z"/></svg>`,
  `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M14 3a6 6 0 100 12c1.1 0 2.1-.3 3-.8l3.5 3.5 1.8-1.8-1.6-1.6 1.4-1.4-1.8-1.8-1.4 1.4-.9-.9A6 6 0 0014 3zm0 4a2 2 0 110 4 2 2 0 010-4z"/></svg>`,
  `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a3 3 0 100 6 3 3 0 000-6zm-1 7v9.9A6 6 0 016.2 14H4a8 8 0 0016 0h-2.2a6 6 0 01-4.8 4.9V9h3V7h-8v2h3z"/></svg>`,
];

const COLOR_GROUPS = {
  BROWN: [1, 3],
  LIGHT_BLUE: [6, 8, 9],
  PINK: [11, 13, 14],
  ORANGE: [16, 18, 19],
  RED: [21, 23, 24],
  YELLOW: [26, 27, 29],
  GREEN: [31, 32, 34],
  DARK_BLUE: [37, 39],
};

const RAILROAD_SPACES = [5, 15, 25, 35];
const UTILITY_SPACES = [12, 28];

const RULE_LABELS = {
  autoOpenDeed: "Open Buy Card",
  freeParkingPot: "Free Parking Pot",
  doubleOnGo: "Double on GO (𝕄400)",
  doublesExtraRoll: "Doubles Roll Again",
  noRentInJail: "No Rent in Jail",
  evenBuildRequired: "Even Building",
  auctionsOnPass: "Auction Passed Deeds",
};

const SPEED_PROFILES = {
  relaxed: { hopMs: 230, diceFrames: 8, diceFrameMs: 85, cardHoldMs: 1450, payHoldMs: 1900, afterLandMs: 520, openDelayMs: 420 },
  normal: { hopMs: 140, diceFrames: 6, diceFrameMs: 65, cardHoldMs: 1000, payHoldMs: 1350, afterLandMs: 320, openDelayMs: 260 },
  snappy: { hopMs: 75, diceFrames: 4, diceFrameMs: 45, cardHoldMs: 650, payHoldMs: 900, afterLandMs: 180, openDelayMs: 160 },
  instant: { hopMs: 0, diceFrames: 0, diceFrameMs: 0, cardHoldMs: 0, payHoldMs: 0, afterLandMs: 0, openDelayMs: 0 },
};

const ICON_RAILROAD = `<svg viewBox="0 0 36 36" fill="none" stroke="#1e2023" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <rect x="9" y="6" width="18" height="17" rx="2.5" fill="#2f3238"/>
  <rect x="12" y="9" width="12" height="7" rx="1" fill="#e9e6de"/>
  <circle cx="13.5" cy="19.5" r="1.4" fill="#d4a657" stroke="none"/>
  <circle cx="22.5" cy="19.5" r="1.4" fill="#d4a657" stroke="none"/>
  <path d="M11 23l-3.5 7M25 23l3.5 7M9.5 27h17"/>
</svg>`;

const ICON_POWER = `<svg viewBox="0 0 36 36" fill="none" stroke="#1e2023" stroke-width="1.8" aria-hidden="true">
  <circle cx="18" cy="15" r="8.5" fill="#efe4be"/>
  <path d="M19 8.5l-4.5 7.5h3.5l-1 5.5 4.5-7.5H18l1-5.5z" fill="#b48a3e" stroke="none"/>
  <rect x="14.5" y="23.5" width="7" height="4" rx="1" fill="#4b5d69"/>
  <path d="M15.5 29.5h5" stroke-linecap="round"/>
</svg>`;

const ICON_WATER = `<svg viewBox="0 0 36 36" fill="none" stroke="#1e2023" stroke-width="1.8" aria-hidden="true">
  <path d="M18 6s-9 10.5-9 16.5a9 9 0 0018 0C27 16.5 18 6 18 6z" fill="#6f9eb5"/>
  <path d="M13.5 22.5a4.5 4.5 0 004.5 4.5" stroke="#eef4f7" stroke-linecap="round"/>
</svg>`;

const ICON_CHANCE = `<svg viewBox="0 0 36 36" fill="none" aria-hidden="true">
  <circle cx="18" cy="18" r="14" fill="none" stroke="#a65728" stroke-width="2"/>
  <text x="18" y="24.5" text-anchor="middle" fill="#a65728" font-family="Georgia,serif" font-weight="600" font-size="21">?</text>
</svg>`;

const ICON_CHEST = `<svg viewBox="0 0 36 36" fill="none" stroke="#2b4475" stroke-width="1.8" aria-hidden="true">
  <rect x="6" y="13" width="24" height="15" rx="2" fill="#e6ecf2"/>
  <path d="M6 17h24"/>
  <path d="M8 13c0-3 4-5.5 10-5.5s10 2.5 10 5.5"/>
  <rect x="16" y="14.5" width="4" height="5" rx="0.8" fill="#2b4475"/>
</svg>`;

const ICON_TAX = `<svg viewBox="0 0 36 36" fill="none" stroke="#1e2023" stroke-width="1.7" aria-hidden="true">
  <polygon points="18,5 29,14 18,31 7,14" fill="#efe4be"/>
  <text x="18" y="19.5" text-anchor="middle" fill="#1e2023" font-family="Georgia,serif" font-weight="700" font-size="11" stroke="none">℈</text>
</svg>`;

const ICON_GO = `<svg class="corner-svg" viewBox="0 0 48 48" fill="none" aria-hidden="true">
  <path d="M39 24H12m0 0l8-8m-8 8l8 8" stroke="#9e2f2f" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

const ICON_PARKING = `<svg class="corner-svg" viewBox="0 0 48 48" fill="none" aria-hidden="true">
  <circle cx="24" cy="24" r="16" fill="none" stroke="#396e54" stroke-width="2.6"/>
  <text x="24" y="31" text-anchor="middle" fill="#396e54" font-family="Georgia,serif" font-weight="600" font-size="21">P</text>
</svg>`;

const ICON_GO_TO_JAIL = `<svg class="corner-svg" viewBox="0 0 48 48" fill="none" aria-hidden="true">
  <rect x="10" y="10" width="28" height="28" rx="3" stroke="#9e2f2f" stroke-width="2.4" fill="none"/>
  <path d="M18 10v28M24 10v28M30 10v28" stroke="#9e2f2f" stroke-width="2.2"/>
</svg>`;

const DIE_PIPS = {
  1: [[50, 50]],
  2: [[28, 28], [72, 72]],
  3: [[28, 28], [50, 50], [72, 72]],
  4: [[28, 28], [72, 28], [28, 72], [72, 72]],
  5: [[28, 28], [72, 28], [50, 50], [28, 72], [72, 72]],
  6: [[28, 25], [72, 25], [28, 50], [72, 50], [28, 75], [72, 75]],
};

function renderDieSvg(value, mini = false, rolling = false) {
  const pips = DIE_PIPS[value] || [];
  const circles = pips.map(([cx, cy]) => `<circle cx="${cx}" cy="${cy}" r="8.5" fill="#1c1d20"/>`).join("");
  return `<svg class="die-svg${mini ? " mini" : ""}${rolling ? " rolling" : ""}" viewBox="0 0 100 100" aria-label="Die ${value}">
    <rect x="4" y="4" width="92" height="92" rx="16" fill="#fcfaf5" stroke="#2f2d29" stroke-width="4.5"/>
    ${circles}
  </svg>`;
}

const savedSpeed = localStorage.getItem("satsopoly_speed");
const savedAutoOpen = localStorage.getItem("satsopoly_auto_open");

const state = {
  config: null,
  pubkey: null,
  token: null,
  snapshot: null,
  eventSource: null,
  mySettlement: null,
  showFinalBoard: false,
  inspectedSpaceIndex: null,
  lastAutoBuyPromptKey: null,
  boardRoomCode: null,
  spaceEls: new Map(),
  displayedPositions: new Map(),
  lastEventId: null,
  lastTurnKey: null,
  lastBalances: new Map(),
  balanceDeltas: new Map(),
  stageInfo: null, // { kicker, title, detail, tone, deckType }
  animRunId: 0,
  isAnimating: false,
  lastSnapshotAt: 0,
  syncTimerStarted: false,
  animSpeed: savedSpeed && SPEED_PROFILES[savedSpeed] ? savedSpeed : "relaxed",
  scrumpleAddress: null,
  autoOpenMode: ["room", "on", "off"].includes(savedAutoOpen) ? savedAutoOpen : "room",
  paymentFx: localStorage.getItem("satsopoly_payment_fx") !== "off",
  sfxEnabled: localStorage.getItem("satsopoly_sfx") !== "off",
  boardScale: localStorage.getItem("satsopoly_board_scale") || "fit",
};

const $ = (id) => document.getElementById(id);

async function copyText(text, successMsg = "Copied to clipboard") {
  try {
    await navigator.clipboard.writeText(String(text));
    toast(successMsg);
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = String(text);
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      toast(successMsg);
    } catch {
      toast("Failed to copy to clipboard", true);
    }
  }
}

/* ===========================================================
 * Subtle Synthesized Audio (local Web Audio API)
 * =========================================================== */
let audioCtx = null;
function getAudioCtx() {
  if (!state.sfxEnabled) return null;
  if (!audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    audioCtx = new Ctx();
  }
  if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
  return audioCtx;
}

function playTone(freq, duration = 0.09, type = "sine", gainPeak = 0.045, delay = 0) {
  const ctx = getAudioCtx();
  if (!ctx) return;
  const now = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.02);
}

const sfx = {
  hop() { playTone(260, 0.045, "sine", 0.03); },
  dice() { [0, 0.07, 0.14].forEach((d, i) => playTone(165 + i * 32, 0.04, "triangle", 0.038, d)); },
  card() { playTone(440, 0.09, "sine", 0.035, 0); playTone(554, 0.12, "sine", 0.03, 0.07); },
  pay() { playTone(523, 0.1, "sine", 0.045, 0); playTone(659, 0.16, "sine", 0.04, 0.09); },
  buy() { playTone(392, 0.11, "triangle", 0.045, 0); playTone(523, 0.18, "triangle", 0.045, 0.09); },
  passGo() { playTone(440, 0.11, "sine", 0.05, 0); playTone(554, 0.12, "sine", 0.045, 0.09); playTone(659, 0.2, "sine", 0.045, 0.18); },
  jail() { playTone(196, 0.18, "triangle", 0.045, 0); playTone(146, 0.26, "triangle", 0.04, 0.14); },
  build() { playTone(293, 0.08, "triangle", 0.04, 0); playTone(440, 0.13, "sine", 0.04, 0.08); },
};

function sleep(ms) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getSpeed() {
  return SPEED_PROFILES[state.animSpeed] || SPEED_PROFILES.relaxed;
}

function shouldAutoOpenDeed(room) {
  if (state.autoOpenMode === "on") return true;
  if (state.autoOpenMode === "off") return false;
  return Boolean(room?.houseRules?.autoOpenDeed ?? true);
}

function setUrlRoom(code) {
  const url = new URL(window.location.href);
  const adminLink = $("nav-admin-link");
  if (code) {
    const upper = code.toUpperCase();
    url.searchParams.set("room", upper);
    localStorage.setItem("satsopoly_last_room", upper);
    if (adminLink) adminLink.href = `/admin?room=${encodeURIComponent(upper)}`;
  } else {
    url.searchParams.delete("room");
    if (adminLink) adminLink.href = "/admin";
  }
  window.history.replaceState({}, "", url);
}

function updateSettingsUi() {
  const btn = $("btn-sound-toggle");
  if (btn) btn.textContent = state.sfxEnabled ? "Sound: On" : "Sound: Off";
  if ($("setting-anim-speed")) $("setting-anim-speed").value = state.animSpeed;
  if ($("setting-auto-open")) $("setting-auto-open").value = state.autoOpenMode;
  if ($("setting-payment-fx")) $("setting-payment-fx").checked = state.paymentFx;
  if ($("setting-sfx")) $("setting-sfx").checked = state.sfxEnabled;
  applyBoardScale();
}

const BOARD_ZOOM_STEPS = [560, 640, 720, 800, 880, 960];

function applyBoardScale() {
  const frame = $("board-frame");
  const label = $("board-zoom-label");
  if (!frame) return;
  if (state.boardScale === "fit") {
    frame.style.removeProperty("--board-size");
    if (label) label.textContent = "Fit";
  } else {
    const px = Number(state.boardScale);
    if (Number.isFinite(px) && px >= 480 && px <= 1200) {
      frame.style.setProperty("--board-size", `${px}px`);
      if (label) label.textContent = `${px}px`;
    } else {
      frame.style.removeProperty("--board-size");
      if (label) label.textContent = "Fit";
    }
  }
}

function stepBoardZoom(delta) {
  const frame = $("board-frame");
  const curWidth = frame ? Math.round(frame.getBoundingClientRect().width) : 720;
  let idx = BOARD_ZOOM_STEPS.findIndex((w) => w >= curWidth - 20);
  if (idx === -1) idx = BOARD_ZOOM_STEPS.length - 1;
  const nextIdx = Math.max(0, Math.min(BOARD_ZOOM_STEPS.length - 1, idx + delta));
  state.boardScale = String(BOARD_ZOOM_STEPS[nextIdx]);
  localStorage.setItem("satsopoly_board_scale", state.boardScale);
  applyBoardScale();
}

function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function shortKey(pk) {
  return pk ? `${pk.slice(0, 6)}…${pk.slice(-4)}` : "";
}

function fmtGrainsShort(grainsStr) {
  const g = BigInt(grainsStr || "0");
  const abs = g < 0n ? -g : g;
  const whole = abs / 100_000_000n;
  const frac = (abs % 100_000_000n).toString().padStart(8, "0").replace(/0+$/, "");
  const sign = g < 0n ? "-" : "";
  return frac ? `${sign}${whole}.${frac} XSL` : `${sign}${whole} XSL`;
}

function fmtGrains(grainsStr) {
  const g = BigInt(grainsStr || "0");
  return `${g.toLocaleString()} gr (${fmtGrainsShort(grainsStr)})`;
}

function fmtMonopolyFromGrains(grainsStr, grainsPerDollar) {
  const g = BigInt(grainsStr || "0");
  const gpd = BigInt(grainsPerDollar || "1000");
  if (gpd <= 0n) return "𝕄0";
  const dollars = g / gpd;
  return `𝕄${dollars.toLocaleString()}`;
}

function dollarsToGrainsStr(dollars, grainsPerDollar) {
  return (BigInt(dollars) * BigInt(grainsPerDollar)).toString();
}

function toast(msg, isError = false) {
  const el = $("toast");
  el.textContent = msg;
  el.className = isError ? "toast error" : "toast";
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => el.classList.add("hidden"), 4500);
}

function spawnFloat(text, colorClass = "fx-gold", xPct = 50, yPct = 52) {
  const layer = $("fx-layer");
  if (!layer || state.animSpeed === "instant") return;
  const el = document.createElement("div");
  el.className = `fx-float ${colorClass}`;
  el.textContent = text;
  el.style.left = `${xPct}%`;
  el.style.top = `${yPct}%`;
  layer.appendChild(el);
  setTimeout(() => el.remove(), 1750);
}

function shakeBoard() {
  const frame = $("board-frame");
  if (!frame || state.animSpeed === "instant") return;
  frame.classList.remove("shake");
  void frame.offsetWidth;
  frame.classList.add("shake");
  setTimeout(() => frame.classList.remove("shake"), 420);
}

function describeAccount(snap, account) {
  if (account === "BANK") return { name: "Bank", badge: "℈", color: "#eae6dd" };
  if (account === "FREE_PARKING") return { name: "Parking Pot", badge: "P", color: "#d4e3d8" };
  const idx = snap.players.findIndex((p) => p.pubkey === account);
  if (idx >= 0) {
    const p = snap.players[idx];
    return {
      name: p.displayName,
      badge: p.displayName.slice(0, 1).toUpperCase(),
      color: TOKEN_COLORS[idx % TOKEN_COLORS.length],
    };
  }
  return { name: shortKey(account), badge: "·", color: "#ddd" };
}

async function showCardFlipAnimation(deckType, cardText, runId) {
  const overlay = $("card-flip-overlay");
  if (!overlay || state.animSpeed === "instant") return;
  const sp = getSpeed();
  const isChance = deckType === "CHANCE";
  const cls = isChance ? "chance" : "chest";
  const label = isChance ? "Chance" : "Community Chest";
  const icon = isChance ? ICON_CHANCE : ICON_CHEST;

  overlay.innerHTML = `
    <div class="card-flip-scene" id="card-flip-scene">
      <div class="card-flip-face card-flip-back ${cls}">
        ${icon}
        <div class="card-flip-back-title">${label}</div>
      </div>
      <div class="card-flip-face card-flip-front ${cls}">
        <div class="card-flip-kicker">${label}</div>
        <div class="card-flip-text">${escapeHtml(cardText)}</div>
      </div>
    </div>
  `;
  overlay.classList.remove("hidden");

  const scene = overlay.querySelector("#card-flip-scene");
  await sleep(30);
  if (runId !== state.animRunId) return;
  scene?.classList.add("entered");
  sfx.card();
  await sleep(280);
  if (runId !== state.animRunId) return;
  scene?.classList.add("flipped");
  await sleep(Math.max(700, sp.cardHoldMs));
  if (runId !== state.animRunId) return;
  scene?.classList.add("leaving");
  await sleep(280);
  if (runId === state.animRunId) overlay.classList.add("hidden");
}

function pulseMortgageTile(spaceIndex) {
  const tile = state.spaceEls.get(spaceIndex);
  if (!tile || state.animSpeed === "instant") return;
  tile.classList.remove("mort-flip");
  void tile.offsetWidth;
  tile.classList.add("mort-flip");
  setTimeout(() => tile.classList.remove("mort-flip"), 520);
}

async function showPaymentAnimation(snap, ev, runId) {
  if (!state.paymentFx || state.animSpeed === "instant" || !ev.amountGrains) return;
  const overlay = $("payment-overlay");
  if (!overlay) return;

  const from = describeAccount(snap, ev.fromAccount || "BANK");
  const to = describeAccount(snap, ev.toAccount || "BANK");
  const targetGrains = BigInt(ev.amountGrains);
  const gpd = BigInt(snap.room.grainsPerDollar || "1000");
  const holdMs = getSpeed().payHoldMs;

  overlay.innerHTML = `
    <div class="payment-card" id="payment-card-inner">
      <div class="payment-kicker">${escapeHtml(ev.title || "Transfer")}</div>
      <div class="payment-rail">
        <div class="payment-actor">
          <div class="payment-actor-badge" style="background:${from.color}">${escapeHtml(from.badge)}</div>
          <span class="payment-actor-name">${escapeHtml(from.name)}</span>
        </div>
        <div class="payment-track">
          <span class="payment-pulse"></span>
        </div>
        <div class="payment-actor">
          <div class="payment-actor-badge" style="background:${to.color}">${escapeHtml(to.badge)}</div>
          <span class="payment-actor-name">${escapeHtml(to.name)}</span>
        </div>
      </div>
      <div class="payment-amount" id="payment-amount-live">𝕄0</div>
      <div class="payment-grains" id="payment-grains-live">0 gr</div>
      <div class="payment-memo">${escapeHtml(ev.detail || "")}</div>
    </div>
  `;
  overlay.classList.remove("hidden");
  sfx.pay();

  // Smooth rolling number count-up
  const amtEl = overlay.querySelector("#payment-amount-live");
  const grEl = overlay.querySelector("#payment-grains-live");
  const steps = 16;
  const countMs = Math.min(480, Math.floor(holdMs * 0.45));
  for (let i = 1; i <= steps; i++) {
    if (runId !== state.animRunId) return;
    const partial = (targetGrains * BigInt(i)) / BigInt(steps);
    if (amtEl) amtEl.textContent = fmtMonopolyFromGrains(partial.toString(), gpd);
    if (grEl) grEl.textContent = `${partial.toLocaleString()} gr · ${fmtGrainsShort(partial.toString())}`;
    await sleep(Math.floor(countMs / steps));
  }
  await sleep(Math.max(200, holdMs - countMs));
  if (runId !== state.animRunId) return;

  const inner = overlay.querySelector("#payment-card-inner");
  if (inner) inner.classList.add("leaving");
  await sleep(280);
  if (runId === state.animRunId) overlay.classList.add("hidden");
}

function classifyLogLine(msg) {
  if (/bought /i.test(msg)) return "log-buy";
  if (/paid .* rent|owes /i.test(msg)) return "log-rent";
  if (/drew (Chance|Community Chest)/i.test(msg)) return "log-card";
  if (/sent to Jail|stayed in Jail|stays in Jail/i.test(msg)) return "log-jail";
  if (/passed GO|landed on GO/i.test(msg)) return "log-go";
  if (/built |sold a building|mortgaged|unmortgaged/i.test(msg)) return "log-build";
  if (/trade/i.test(msg)) return "log-trade";
  return "";
}

async function api(path, options = {}) {
  const headers = { "Content-Type": "application/json", ...(options.headers || {}) };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  const res = await fetch(path, {
    ...options,
    headers,
    credentials: "include",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.data = data;
    throw err;
  }
  return data;
}

function boardCoords(index) {
  if (index <= 10) return { row: 11, col: 11 - index, side: index === 0 || index === 10 ? "corner" : "bottom" };
  if (index <= 19) return { row: 11 - (index - 10), col: 1, side: "left" };
  if (index <= 30) return { row: 1, col: index - 20 + 1, side: index === 20 || index === 30 ? "corner" : "top" };
  return { row: index - 30 + 1, col: 11, side: "right" };
}

function getSpaceIconSvg(sp) {
  if (sp.kind === "RAILROAD") return ICON_RAILROAD;
  if (sp.kind === "UTILITY") return sp.index === 12 ? ICON_POWER : ICON_WATER;
  if (sp.kind === "CHANCE") return ICON_CHANCE;
  if (sp.kind === "COMMUNITY_CHEST") return ICON_CHEST;
  if (sp.kind === "TAX") return ICON_TAX;
  if (sp.kind === "GO") return ICON_GO;
  if (sp.kind === "FREE_PARKING") return ICON_PARKING;
  if (sp.kind === "GO_TO_JAIL") return ICON_GO_TO_JAIL;
  return "";
}

function ownsFullColorGroup(props, ownerPubkey, group) {
  const indices = COLOR_GROUPS[group];
  if (!indices) return false;
  return indices.every((idx) => props.some((p) => p.spaceIndex === idx && p.ownerPubkey === ownerPubkey && !p.mortgaged));
}

function canBuildHouseNow(props, prop, space, ownerPubkey, evenRequired) {
  if (!prop || prop.mortgaged || prop.houses >= 5 || !space?.colorGroup) return false;
  if (!ownsFullColorGroup(props, ownerPubkey, space.colorGroup)) return false;
  if (!evenRequired) return true;
  const groupHouses = COLOR_GROUPS[space.colorGroup].map(
    (idx) => props.find((p) => p.spaceIndex === idx)?.houses ?? 0,
  );
  return prop.houses <= Math.min(...groupHouses);
}

function canSellHouseNow(props, prop, space, evenRequired) {
  if (!prop || prop.houses <= 0 || !space?.colorGroup) return false;
  if (!evenRequired) return true;
  const groupHouses = COLOR_GROUPS[space.colorGroup].map(
    (idx) => props.find((p) => p.spaceIndex === idx)?.houses ?? 0,
  );
  return prop.houses >= Math.max(...groupHouses);
}

function resetBoardAnimState() {
  state.animRunId += 1;
  state.isAnimating = false;
  state.boardRoomCode = null;
  state.spaceEls.clear();
  state.displayedPositions.clear();
  state.lastEventId = null;
  state.lastTurnKey = null;
  state.lastBalances.clear();
  state.balanceDeltas.clear();
  state.stageInfo = null;
  $("payment-overlay")?.classList.add("hidden");
  $("card-flip-overlay")?.classList.add("hidden");
}

function renderTokenBadge(seatIdx, isTurn = false, extraClass = "") {
  const color = TOKEN_COLORS[seatIdx % TOKEN_COLORS.length];
  const svg = TOKEN_SVGS[seatIdx % TOKEN_SVGS.length];
  return `<span class="board-token ${isTurn ? "is-turn" : ""} ${extraClass}" style="background:${color}" title="${TOKEN_NAMES[seatIdx % TOKEN_NAMES.length]}">${svg}</span>`;
}

function updateViews() {
  const loggedIn = Boolean(state.pubkey);
  const viewingRoom = Boolean(state.snapshot);
  $("btn-login").classList.toggle("hidden", loggedIn);
  $("btn-logout").classList.toggle("hidden", !loggedIn);
  $("auth-pubkey").classList.toggle("hidden", !loggedIn);
  if (loggedIn) $("auth-pubkey").textContent = shortKey(state.pubkey);

  $("auth-view").classList.toggle("hidden", loggedIn || viewingRoom);
  $("home-view").classList.toggle("hidden", !loggedIn || viewingRoom);
  $("room-view").classList.toggle("hidden", !viewingRoom);
}

async function loadConfig() {
  const cfg = await api("/api/config");
  state.config = cfg;
  $("warning-text").textContent = cfg.experimentalWarning;
  $("network-subtitle").textContent = `Network: ${cfg.network} · Mint: ${cfg.mintMode} · Dust floor: ${Number(cfg.dustFloorGrains).toLocaleString()} gr`;
  $("create-buyin").value = cfg.defaultBuyInGrains;
  $("create-buyin-hint").textContent = `Cap: ${fmtGrains(cfg.maxBuyInGrains)} | Default: ${fmtGrains(cfg.defaultBuyInGrains)}`;
}

async function loadNostrProfile() {
  if (!state.pubkey) return;
  try {
    const profile = await api("/api/nostr/profile");
    state.nostrProfile = profile;
    const nsiteUrl = profile.nsiteUrl || "https://5tzjs3qjjoky652oxnnxehn80ix4tj1s20y8ocjxaosu7pyt3aa3web.nsite.scuba323.com/";

    if (profile.displayName) {
      const createInput = $("create-name");
      const joinInput = $("join-name");
      if (createInput && !createInput.value.trim()) {
        createInput.value = profile.displayName;
        const hint = $("create-name-source");
        if (hint) {
          hint.textContent = "Prefilled from your Nostr kind:0 profile";
          hint.classList.remove("hidden");
        }
      }
      if (joinInput && !joinInput.value.trim()) {
        joinInput.value = profile.displayName;
        const hint = $("join-name-source");
        if (hint) {
          hint.textContent = "Prefilled from your Nostr kind:0 profile";
          hint.classList.remove("hidden");
        }
      }
    }

    const meltInput = $("melt-address-input");
    const meltSource = $("melt-address-source");
    if (profile.l1Address && meltInput && !meltInput.value.trim()) {
      meltInput.value = profile.l1Address;
    }
    if (meltSource) {
      const parts = [];
      if (profile.l1Address) {
        parts.push(`L1 address prefilled from your Nostr <code>kind:10133</code> (<code>payto: scruple</code>) — double-check before melting.`);
      } else {
        parts.push(`Tip: publish a <code>kind:10133</code> <code>payto:scruple</code> address (or <code>kind:10022</code> eCash zap info) to auto-fill payouts.`);
      }
      if (profile.scrupleZapPubkey) {
        const fedId = state.config?.mintInfo?.federationId;
        const mintMatch = fedId && Array.isArray(profile.mints)
          ? profile.mints.some((m) => m.federationId === fedId)
          : false;
        parts.push(
          mintMatch
            ? `Detected <code>kind:10022</code> Scruple eCash zap info (matches this mint).`
            : `Detected <code>kind:10022</code> Scruple eCash zap info.`,
        );
      }
      parts.push(`<a href="${escapeHtml(nsiteUrl)}" target="_blank" rel="noopener noreferrer">Manage on nsite ↗</a>`);
      meltSource.innerHTML = parts.join(" ");
    }
  } catch {
    // Non-fatal: profile lookup is convenience only.
  }
}

async function checkSession() {
  const me = await api("/api/auth/me");
  if (me.authenticated) {
    state.pubkey = me.pubkey;
    await loadMyRooms();
    loadNostrProfile();
  }
  await loadPublicRooms();
  updateViews();
}

async function loginNip07() {
  if (!window.nostr || typeof window.nostr.getPublicKey !== "function" || typeof window.nostr.signEvent !== "function") {
    $("nip07-missing").classList.remove("hidden");
    toast("No NIP-07 extension (window.nostr) found.", true);
    return;
  }
  try {
    const pubkey = await window.nostr.getPublicKey();
    const challengeRes = await api("/api/auth/challenge", { method: "POST" });
    const draft = {
      kind: challengeRes.kind,
      created_at: Math.floor(Date.now() / 1000),
      tags: [["challenge", challengeRes.challenge]],
      content: challengeRes.message,
      pubkey,
    };
    const signed = await window.nostr.signEvent(draft);
    const verified = await api("/api/auth/verify", {
      method: "POST",
      body: JSON.stringify({ event: signed }),
    });
    state.pubkey = verified.pubkey;
    state.token = verified.token;
    toast(`Authenticated as ${shortKey(verified.pubkey)}`);
    await Promise.all([loadMyRooms(), loadPublicRooms()]);
    loadNostrProfile();
    if (state.snapshot) renderRoom();
    updateViews();
  } catch (err) {
    toast(err.message, true);
  }
}

async function logout() {
  await api("/api/auth/logout", { method: "POST" }).catch(() => {});
  if (state.eventSource) {
    state.eventSource.close();
    state.eventSource = null;
  }
  resetBoardAnimState();
  setUrlRoom(null);
  $("sse-pill")?.classList.add("hidden");
  state.pubkey = null;
  state.token = null;
  state.snapshot = null;
  closeDeedModal();
  closeTradeModal();
  closeRulesModal();
  closeFairnessModal();
  updateViews();
}

async function loadPublicRooms() {
  const targets = ["public-rooms-list-auth", "public-rooms-list-home"]
    .map((id) => $(id))
    .filter(Boolean);
  if (!targets.length) return;

  try {
    const { rooms } = await api("/api/lobby");
    for (const box of targets) {
      if (!rooms.length) {
        box.textContent = "No live tables yet. Connect with NIP-07 and create the first room.";
        continue;
      }
      box.innerHTML = "";
      for (const r of rooms) {
        const div = document.createElement("div");
        div.className = "live-table-row";
        const statusCls = r.status === "ACTIVE" ? "pill-ok" : "";
        const playerNames = r.players.length ? r.players.map(escapeHtml).join(", ") : "Empty";
        div.innerHTML = `
          <div class="live-table-meta">
            ${r.name ? `<strong>${escapeHtml(r.name)}</strong>` : ""}
            <strong class="mono accent">${escapeHtml(r.code)}</strong>
            <span class="pill ${statusCls}">${escapeHtml(r.status)}</span>
            <span class="pill">${r.playerCount}/${r.maxPlayers} seats</span>
            <span class="muted small">Buy-in ${fmtGrainsShort(r.buyInGrains)} · Pool ${fmtGrainsShort(r.poolGrains)} · Turn ${r.turnNumber}</span>
            <span class="small" style="color:#d6d4cd;">(${playerNames})</span>
          </div>
          <div class="row-gap">
            <button class="btn btn-sm" data-watch="${escapeHtml(r.code)}">Watch</button>
          </div>
        `;
        div.querySelector("[data-watch]").addEventListener("click", () => openRoom(r.code));
        if (state.pubkey && r.status === "LOBBY" && r.playerCount < r.maxPlayers) {
          const joinBtn = document.createElement("button");
          joinBtn.className = "btn btn-primary btn-sm";
          joinBtn.textContent = "Join";
          joinBtn.addEventListener("click", async () => {
            try {
              const snap = await api("/api/rooms/join", {
                method: "POST",
                body: JSON.stringify({ code: r.code }),
              });
              resetBoardAnimState();
              state.snapshot = snap;
              setUrlRoom(snap.room.code);
              connectSse(snap.room.code);
              updateViews();
              renderRoom();
            } catch (err) {
              toast(err.message, true);
            }
          });
          div.querySelector(".row-gap").appendChild(joinBtn);
        }
        box.appendChild(div);
      }
    }
  } catch (err) {
    for (const box of targets) box.textContent = `Could not load live tables: ${err.message}`;
  }
}

async function loadMyRooms() {
  try {
    const { rooms } = await api("/api/rooms");
    const box = $("my-rooms-list");
    if (!rooms.length) {
      box.textContent = "No rooms yet. Create one or join by code.";
      return;
    }
    box.innerHTML = "";
    for (const r of rooms) {
      const div = document.createElement("div");
      div.className = "room-list-item";
      div.innerHTML = `
        <div>
          ${r.name ? `<strong>${escapeHtml(r.name)}</strong> ` : ""}
          <strong class="mono">${escapeHtml(r.code)}</strong>
          <span class="pill">${escapeHtml(r.status)}</span>
          <span class="muted small">${fmtGrains(r.buyInGrains)} buy-in</span>
        </div>
        <button class="btn btn-sm" data-open="${escapeHtml(r.code)}">Open</button>
      `;
      div.querySelector("button").addEventListener("click", () => openRoom(r.code));
      box.appendChild(div);
    }
  } catch (err) {
    toast(err.message, true);
  }
}

function connectSse(code) {
  if (state.eventSource) {
    state.eventSource.close();
    state.eventSource = null;
  }
  const ssePill = $("sse-pill");
  if (ssePill) {
    ssePill.classList.remove("hidden", "reconnecting");
    ssePill.innerHTML = `<span class="live-dot"></span>Live`;
  }
  const es = new EventSource(`/api/rooms/${encodeURIComponent(code)}/events`);
  es.addEventListener("open", () => {
    if (ssePill) {
      ssePill.classList.remove("reconnecting");
      ssePill.innerHTML = `<span class="live-dot"></span>Live`;
    }
  });
  es.addEventListener("error", () => {
    if (ssePill) {
      ssePill.classList.add("reconnecting");
      ssePill.innerHTML = `<span class="live-dot"></span>Reconnecting…`;
    }
  });
  es.addEventListener("snapshot", (ev) => {
    try {
      state.snapshot = JSON.parse(ev.data);
      state.lastSnapshotAt = Date.now();
      renderRoom();
    } catch {
      // ignore malformed frame
    }
  });
  state.eventSource = es;
  ensureRoomSyncLoop();
}

async function resyncCurrentRoom(force = false) {
  const code = state.snapshot?.room?.code;
  if (!code || state.resyncInFlight) return;
  if (!force && Date.now() - state.lastSnapshotAt < 3800) return;
  state.resyncInFlight = true;
  try {
    const snap = await api(`/api/rooms/${encodeURIComponent(code)}`);
    if (state.snapshot?.room?.code !== code) return;
    state.lastSnapshotAt = Date.now();
    const prev = state.snapshot?.room;
    const next = snap.room;
    const prevMaxEv = prev?.lastEvents?.length ? prev.lastEvents[prev.lastEvents.length - 1].id : 0;
    const nextMaxEv = next.lastEvents?.length ? next.lastEvents[next.lastEvents.length - 1].id : 0;
    const changed =
      !prev ||
      prev.status !== next.status ||
      prev.turnNumber !== next.turnNumber ||
      prev.turnPhase !== next.turnPhase ||
      prev.currentTurnIndex !== next.currentTurnIndex ||
      prev.updatedAt !== next.updatedAt ||
      prevMaxEv !== nextMaxEv;
    state.snapshot = snap;
    if (changed) renderRoom();
  } catch {
    // ignore transient network errors
  } finally {
    state.resyncInFlight = false;
  }
}

function ensureRoomSyncLoop() {
  if (state.syncTimerStarted) return;
  state.syncTimerStarted = true;
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && state.snapshot?.room?.code) {
      resyncCurrentRoom(true);
    }
  });
  setInterval(() => {
    if (state.snapshot?.room?.status === "ACTIVE") {
      renderTurnTimeoutBar(state.snapshot);
      if (!document.hidden) resyncCurrentRoom(false);
    } else if (state.snapshot?.room?.status === "LOBBY" && !document.hidden) {
      resyncCurrentRoom(false);
    }
  }, 1000);
}

async function openRoom(code) {
  try {
    resetBoardAnimState();
    const snap = await api(`/api/rooms/${encodeURIComponent(code)}`);
    state.snapshot = snap;
    state.lastSnapshotAt = Date.now();
    state.lastAutoBuyPromptKey = null;
    setUrlRoom(snap.room.code);
    connectSse(snap.room.code);
    updateViews();
    renderRoom();
    if (snap.room.status === "FINISHED" || snap.room.status === "CANCELLED") {
      await fetchMySettlement(snap.room.code);
    }
  } catch (err) {
    setUrlRoom(null);
    toast(err.message, true);
  }
}

async function fetchMySettlement(code) {
  try {
    const res = await api(`/api/rooms/${encodeURIComponent(code)}/settlement/me`);
    if (state.snapshot?.room?.code !== code) return;
    state.mySettlement = res.settlement;
    renderSettlement();
  } catch {
    // ignore
  }
}

function captureBalanceDeltas(players) {
  const isFirst = state.lastBalances.size === 0;
  for (const p of players) {
    const cur = BigInt(p.balanceGrains || "0");
    if (!isFirst && state.lastBalances.has(p.pubkey)) {
      const prev = state.lastBalances.get(p.pubkey);
      const diff = cur - prev;
      if (diff !== 0n) {
        state.balanceDeltas.set(p.pubkey, { diff, expiresAt: Date.now() + 2800 });
      }
    }
    state.lastBalances.set(p.pubkey, cur);
  }
}

function computeNextActionText(snap) {
  const { room, players } = snap;
  if (room.status !== "ACTIVE") {
    if (room.status === "CANCELLED") return "Match cancelled — full refunds issued.";
    const win = room.winnerPubkey ? players.find((p) => p.pubkey === room.winnerPubkey) : null;
    return win ? `${win.displayName} won the match.` : "Match finished — viewing final board.";
  }
  const current = players[room.currentTurnIndex];
  const isMyTurn = room.status === "ACTIVE" && current && current.pubkey === state.pubkey && !current.bankrupt && !current.conceded;
  const actor = current ? current.displayName : "Player";

  if (room.turnPhase === "ROLL") {
    if (current?.inJail) {
      return isMyTurn
        ? "In Jail — roll doubles, pay 𝕄50 fine, or use a Jail Free card."
        : `${actor} is in Jail (${current.jailTurns}/3 attempts).`;
    }
    return isMyTurn ? "Your turn — roll the dice to move." : `Waiting for ${actor} to roll.`;
  }
  if (room.turnPhase === "BUY_OR_PASS" && room.pendingSpaceIndex !== null) {
    const sp = state.config.board[room.pendingSpaceIndex];
    const passHint = room.houseRules?.auctionsOnPass ? "pass to start an auction" : "pass";
    return isMyTurn
      ? `${sp.name} is unowned — buy for 𝕄${sp.priceDollars} or ${passHint}.`
      : `${actor} landed on ${sp.name} — deciding whether to buy.`;
  }
  if (room.turnPhase === "AUCTION" && room.auction) {
    const sp = state.config.board[room.auction.spaceIndex];
    const highD = fmtMonopolyFromGrains(room.auction.highestBidGrains, room.grainsPerDollar);
    const bidder = room.auction.highestBidderPubkey
      ? players.find((p) => p.pubkey === room.auction.highestBidderPubkey)?.displayName || "Bidder"
      : null;
    return bidder
      ? `Auction for ${sp.name} — high bid ${highD} by ${bidder}.`
      : `Auction for ${sp.name} (face value 𝕄${sp.priceDollars}) — waiting for opening bid.`;
  }
  if (room.turnPhase === "DEBT_RESOLUTION") {
    const debt = BigInt(room.pendingDebtGrains || "0");
    const canPay = current && BigInt(current.balanceGrains || "0") >= debt;
    const amtLabel = fmtMonopolyFromGrains(room.pendingDebtGrains, room.grainsPerDollar);
    if (canPay) {
      return isMyTurn
        ? `Funds ready — click Pay Debt (${amtLabel}) to settle.`
        : `${actor} raised enough funds to pay ${amtLabel}.`;
    }
    return isMyTurn
      ? `You owe ${amtLabel} — sell houses, mortgage deeds, or declare bankruptcy.`
      : `${actor} is raising funds to settle a debt.`;
  }
  if (room.turnPhase === "END_TURN") {
    const hasExtra =
      room.houseRules?.doublesExtraRoll &&
      room.lastDice &&
      room.lastDice[0] === room.lastDice[1] &&
      room.doublesCount > 0 &&
      !current?.inJail;
    if (hasExtra) {
      return isMyTurn ? "Doubles rolled — click End Turn to roll again." : `${actor} rolled doubles and will roll again.`;
    }
    return isMyTurn ? "Manage properties or trade, then click End Turn." : `Waiting for ${actor} to end their turn.`;
  }
  return "";
}

function renderRoom() {
  const snap = state.snapshot;
  if (!snap) return;
  const { room, players, logs } = snap;
  const isHost = room.hostPubkey === state.pubkey;
  const isPlayer = Boolean(state.pubkey && players.some((p) => p.pubkey === state.pubkey));

  captureBalanceDeltas(players);

  const titlePrefix = $("room-title-prefix");
  if (titlePrefix) {
    titlePrefix.textContent = room.name ? room.name : "Room";
  }
  $("room-code").textContent = room.code;
  $("room-status-pill").textContent = room.status;
  $("spectator-pill").classList.toggle("hidden", isPlayer);
  $("btn-room-fairness")?.classList.toggle("hidden", !room.fairness);
  $("conservation-pill").textContent = room.conservationOk ? "Conservation: OK" : "Conservation: ERROR";
  $("conservation-pill").className = room.conservationOk ? "pill pill-ok" : "pill pill-bad";
  const potPart = room.houseRules?.freeParkingPot
    ? ` · Parking Pot: ${fmtMonopolyFromGrains(room.freeParkingPotGrains, room.grainsPerDollar)}`
    : "";
  $("room-meta").textContent = `Buy-in: ${fmtGrains(room.buyInGrains)} · Pool: ${fmtGrains(room.poolGrains)}${potPart} · Turn #${room.turnNumber}`;

  const inLobby = room.status === "LOBBY";
  const inActive = room.status === "ACTIVE";
  const isDone = room.status === "FINISHED" || room.status === "CANCELLED";

  $("lobby-panel").classList.toggle("hidden", !inLobby);
  $("game-panel").classList.toggle("hidden", !(inActive || (isDone && state.showFinalBoard)));
  const showRefundInLobby = Boolean(inLobby && !isPlayer && state.mySettlement);
  $("settlement-panel").classList.toggle("hidden", !(isDone || showRefundInLobby));

  if (inLobby) {
    renderLobby(room, players, isHost);
    if (showRefundInLobby) renderSettlement();
  } else if (inActive) {
    renderBoardStaticState(snap);
    renderSidebar(snap);

    const events = Array.isArray(room.lastEvents) ? room.lastEvents : [];
    const maxEventId = events.length ? events[events.length - 1].id : null;
    const turnKey = `${room.code}:${room.turnNumber}:${room.currentTurnIndex}`;
    const turnChanged = state.lastTurnKey !== null && state.lastTurnKey !== turnKey;
    state.lastTurnKey = turnKey;

    if (state.lastEventId === null) {
      // Initial mount: snap pawns cleanly to real positions without replaying old turn animations
      state.lastEventId = maxEventId ?? 0;
      for (const p of players) state.displayedPositions.set(p.pubkey, p.position);
      renderTokensOnBoard(snap);
      if (room.lastCardText) {
        state.stageInfo = {
          kicker: room.lastCardText.startsWith("Chance:") ? "Chance" : "Community Chest",
          title: room.lastCardText,
          detail: computeNextActionText(snap),
          tone: room.lastCardText.startsWith("Chance:") ? "tone-chance" : "tone-chest",
          deckType: null,
        };
      } else {
        state.stageInfo = null;
      }
      renderCenterArena(snap);
    } else {
      const fresh = events.filter((e) => e.id > state.lastEventId);
      if (fresh.length > 0) {
        state.lastEventId = maxEventId;
        playTurnSequence(snap, fresh);
      } else if (!state.isAnimating) {
        if (turnChanged) state.stageInfo = null;
        for (const p of players) state.displayedPositions.set(p.pubkey, p.position);
        renderTokensOnBoard(snap);
        renderCenterArena(snap);
      }
    }

    if (state.inspectedSpaceIndex !== null && !$("deed-modal").classList.contains("hidden")) {
      renderDeedModal(state.inspectedSpaceIndex);
    }
  } else if (isDone) {
    renderSettlement();
    if (!state.mySettlement) fetchMySettlement(room.code);
    if (state.showFinalBoard) {
      renderBoardStaticState(snap);
      for (const p of players) state.displayedPositions.set(p.pubkey, p.position);
      renderTokensOnBoard(snap);
      renderCenterArena(snap);
      renderSidebar(snap);
    }
  }

  // Update Activity log
  const logBox = $("game-log");
  logBox.innerHTML = "";
  for (const entry of logs) {
    const line = document.createElement("div");
    line.className = `log-line ${classifyLogLine(entry.message)}`;
    line.textContent = entry.message;
    logBox.appendChild(line);
  }
  logBox.scrollTop = logBox.scrollHeight;
}

function allPlayersConfirmedText(room, players, isHost) {
  const ready = players.length >= 2 && players.every((p) => p.buyInStatus === "CONFIRMED");
  if (ready) {
    return isHost
      ? "<strong>All buy-ins confirmed.</strong> Click <strong>Start Match</strong> below when you're ready."
      : "<strong>All buy-ins confirmed.</strong> Waiting for the host to start the match.";
  }
  const waiting = players.filter((p) => p.buyInStatus !== "CONFIRMED").length;
  return `<strong>Your buy-in is confirmed.</strong> Waiting for ${waiting} more player${waiting === 1 ? "" : "s"} to confirm.`;
}

function renderLobby(room, players, isHost) {
  const wrap = $("lobby-players");
  const rows = players
    .map(
      (p) => `
      <tr>
        <td>${p.seatIndex + 1}</td>
        <td>${escapeHtml(p.displayName)} ${p.pubkey === state.pubkey ? '<button type="button" class="btn-link-inline" data-edit-name title="Edit your display name">✎</button>' : ""} ${p.pubkey === room.hostPubkey ? '<span class="pill">Host</span>' : ""}</td>
        <td class="mono">${shortKey(p.pubkey)}</td>
        <td><span class="pill ${p.buyInStatus === "CONFIRMED" ? "pill-ok" : ""}">${escapeHtml(p.buyInStatus)}</span></td>
        <td class="mono">${fmtGrains(p.balanceGrains)}</td>
      </tr>`,
    )
    .join("");
  wrap.innerHTML = `<table><thead><tr><th>Seat</th><th>Player</th><th>NIP-07 Pubkey</th><th>Buy-In</th><th>Balance</th></tr></thead><tbody>${rows}</tbody></table>`;
  wrap.querySelector("[data-edit-name]")?.addEventListener("click", () => {
    const me = players.find((pl) => pl.pubkey === state.pubkey);
    promptRenamePlayer(me?.displayName || "");
  });

  const rulesSummary = $("lobby-rules-summary");
  const rules = room.houseRules || {};
  const enabled = Object.entries(RULE_LABELS)
    .filter(([key]) => Boolean(rules[key]))
    .map(([, label]) => `<span class="pill pill-gold">${escapeHtml(label)}</span>`)
    .join("");
  const seatsPill = `<span class="pill ${players.length >= 2 ? "pill-ok" : ""}">Seats: ${players.length}/${room.maxPlayers} (min 2 to start)</span>`;
  rulesSummary.innerHTML = `${seatsPill} <span class="muted small">House Rules:</span> ${enabled || `<span class="muted small">Standard</span>`}`;

  const me = players.find((p) => p.pubkey === state.pubkey);
  const isPlayer = Boolean(me);
  const myConfirmed = Boolean(me && me.buyInStatus === "CONFIRMED");
  $("lobby-deposit-grid").classList.toggle("hidden", !isPlayer || myConfirmed);
  const specNote = $("lobby-spectator-note");
  if (!isPlayer) {
    specNote.classList.remove("hidden");
    if (state.pubkey && players.length < room.maxPlayers) {
      specNote.innerHTML = `
        <div class="row-between" style="flex-wrap:wrap;gap:0.5rem;">
          <span>You are watching in <strong>Watch-Only</strong> mode (${players.length}/${room.maxPlayers} seats filled).</span>
          <button type="button" id="btn-inline-join-lobby" class="btn btn-primary btn-sm">Join This Lobby</button>
        </div>
      `;
      specNote.querySelector("#btn-inline-join-lobby")?.addEventListener("click", async () => {
        try {
          const name = window.prompt("Display name for this match (optional):", "") ?? "";
          const snap = await api("/api/rooms/join", {
            method: "POST",
            body: JSON.stringify({ code: room.code, displayName: name.trim() || undefined }),
          });
          state.snapshot = snap;
          renderRoom();
          toast(`Joined room ${room.code}`);
        } catch (err) {
          toast(err.message, true);
        }
      });
    } else if (players.length >= room.maxPlayers) {
      specNote.innerHTML = `This lobby is full (${players.length}/${room.maxPlayers} seats). You are watching in <strong>Watch-Only</strong> mode.`;
    } else {
      specNote.innerHTML = "You are watching this lobby in <strong>Watch-Only</strong> mode. Connect your NIP-07 signer to join.";
    }
  } else if (myConfirmed) {
    specNote.classList.remove("hidden");
    specNote.innerHTML = allPlayersConfirmedText(room, players, isHost);
  } else {
    specNote.classList.add("hidden");
  }
  if (me && me.depositQuoteId) {
    $("quote-box").classList.remove("hidden");
    $("quote-id").textContent = me.depositQuoteId;
    $("quote-address").textContent = me.depositAddress || "";
    const amtEl = $("quote-amount-info");
    if (amtEl) amtEl.textContent = `Exact L1 amount: ${fmtGrains(room.buyInGrains)}`;
    const qr = $("quote-qr");
    if (qr && me.depositAddress) {
      qr.src = `/api/qr?text=${encodeURIComponent(me.depositAddress)}`;
      qr.classList.remove("hidden");
    }
    $("btn-sim-pay-confirm").classList.toggle("hidden", state.config?.mintMode !== "mock");
  } else {
    $("quote-box").classList.add("hidden");
    $("quote-qr")?.classList.add("hidden");
  }

  const swapFee = BigInt(state.config?.mintInfo?.swapFeeGrains ?? 1);
  const exactSend = BigInt(room.buyInGrains || "0") + swapFee;
  const exactXslStr = fmtGrainsShort(exactSend.toString());
  const exactXslNum = exactXslStr.replace(/\s*XSL$/, "");
  const feeHint = $("direct-note-fee-hint");
  if (feeHint) {
    feeHint.textContent = `Send exactly ${exactXslStr} (${exactSend.toLocaleString()} gr) — includes the ${swapFee.toString()} gr mint swap fee deducted on receipt.`;
  }
  const copyXslBtn = $("btn-copy-buyin-xsl");
  if (copyXslBtn) {
    copyXslBtn.textContent = `Copy ${exactXslStr}`;
    copyXslBtn.onclick = () => copyText(exactXslNum, `Copied ${exactXslStr} for wallet send`);
  }
  const copyAmtBtn = $("btn-copy-buyin-exact");
  if (copyAmtBtn) {
    copyAmtBtn.textContent = `Copy ${exactSend.toLocaleString()} gr`;
    copyAmtBtn.onclick = () => copyText(exactSend.toString(), `Copied ${exactSend.toLocaleString()} gr`);
  }

  const allConfirmed = players.length >= 2 && players.every((p) => p.buyInStatus === "CONFIRMED");
  $("btn-start-game").classList.toggle("hidden", !isHost);
  $("btn-start-game").disabled = !allConfirmed;
  $("btn-leave-lobby").classList.toggle("hidden", !me);
  $("btn-cancel-lobby").classList.toggle("hidden", !isHost);
}

function buildBoardShell(grid) {
  grid.innerHTML = "";
  state.spaceEls.clear();

  const center = document.createElement("div");
  center.className = "board-center";
  center.id = "board-center-arena";
  grid.appendChild(center);

  for (const sp of state.config.board) {
    const { row, col, side } = boardCoords(sp.index);
    const cell = document.createElement("div");
    cell.style.gridRow = String(row);
    cell.style.gridColumn = String(col);
    cell.setAttribute("role", "button");
    cell.setAttribute("tabindex", "0");
    cell.setAttribute("title", `${sp.name}${sp.priceDollars ? ` (𝕄${sp.priceDollars})` : ""} — click to inspect card`);
    cell.addEventListener("click", () => openDeedModal(sp.index));
    cell.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openDeedModal(sp.index);
      }
    });

    if (sp.kind === "JAIL") {
      cell.className = "space space-jail";
      cell.innerHTML = `
        <div class="jail-visiting-left">JUST</div>
        <div class="jail-cell">
          <div class="jail-bars"></div>
          <span class="jail-cell-label">IN JAIL</span>
          <div class="space-tokens" data-tokens-jail="${sp.index}"></div>
        </div>
        <div class="jail-visiting-bottom">
          <span>VISITING</span>
          <div class="space-tokens" data-tokens-visit="${sp.index}" style="position:static;display:inline-flex;"></div>
        </div>
      `;
    } else if (side === "corner") {
      cell.className = `space space-corner ${sp.kind === "GO" ? "corner-go" : ""}`;
      let sub = "";
      if (sp.kind === "GO") sub = "COLLECT 𝕄200";
      if (sp.kind === "FREE_PARKING") sub = "FREE PARKING";
      if (sp.kind === "GO_TO_JAIL") sub = "TO JAIL";
      cell.innerHTML = `
        <div class="corner-title">${escapeHtml(sp.name)}</div>
        ${getSpaceIconSvg(sp)}
        <div class="corner-sub" data-corner-sub="${sp.index}">${sub}</div>
        <div class="space-tokens" data-tokens="${sp.index}"></div>
      `;
    } else {
      cell.className = `space space-${side}`;
      const barHtml = sp.colorGroup ? `<div class="space-bar color-${sp.colorGroup}" data-bar="${sp.index}"></div>` : "";
      const iconSvg = getSpaceIconSvg(sp);
      const priceText = sp.priceDollars ? `𝕄${sp.priceDollars}` : sp.taxDollars ? `𝕄${sp.taxDollars}` : "";
      cell.innerHTML = `
        ${barHtml}
        <div class="space-body">
          <div class="space-name">${escapeHtml(sp.name)}</div>
          ${iconSvg ? `<div class="space-icon">${iconSvg}</div>` : ""}
          ${priceText ? `<div class="space-price">${priceText}</div>` : ""}
        </div>
        <div class="space-owner-ribbon hidden" data-owner="${sp.index}"></div>
        <div class="space-tokens" data-tokens="${sp.index}"></div>
      `;
    }

    grid.appendChild(cell);
    state.spaceEls.set(sp.index, cell);
  }
}

function renderBoardStaticState(snap) {
  const grid = $("board-grid");
  const { room, players, properties } = snap;
  if (state.boardRoomCode !== room.code || state.spaceEls.size !== state.config.board.length) {
    state.boardRoomCode = room.code;
    buildBoardShell(grid);
    for (const p of players) state.displayedPositions.set(p.pubkey, p.position);
  }

  const current = players[room.currentTurnIndex];
  const playerSeatMap = new Map(players.map((p, i) => [p.pubkey, i]));
  const propMap = new Map(properties.map((p) => [p.spaceIndex, p]));

  for (const sp of state.config.board) {
    const cell = state.spaceEls.get(sp.index);
    if (!cell) continue;
    const prop = propMap.get(sp.index);

    cell.classList.toggle("mortgaged", Boolean(prop && prop.mortgaged));
    cell.classList.toggle("pending-highlight", room.turnPhase === "BUY_OR_PASS" && room.pendingSpaceIndex === sp.index);
    cell.classList.toggle("active-player-here", Boolean(current && !current.bankrupt && !current.conceded && current.position === sp.index));

    if (sp.kind === "GO") {
      const sub = cell.querySelector(`[data-corner-sub="${sp.index}"]`);
      if (sub) sub.textContent = room.houseRules?.doubleOnGo ? "2× LAND 𝕄400" : "COLLECT 𝕄200";
    }
    if (sp.kind === "FREE_PARKING") {
      const sub = cell.querySelector(`[data-corner-sub="${sp.index}"]`);
      if (sub) {
        sub.textContent = room.houseRules?.freeParkingPot
          ? `POT ${fmtMonopolyFromGrains(room.freeParkingPotGrains, room.grainsPerDollar)}`
          : "REST SPACE";
      }
    }

    const bar = cell.querySelector(`[data-bar="${sp.index}"]`);
    if (bar) {
      if (prop && prop.houses > 0) {
        bar.innerHTML =
          prop.houses === 5
            ? `<span class="mini-hotel" title="Hotel"></span>`
            : Array.from({ length: prop.houses }, () => `<span class="mini-house" title="House"></span>`).join("");
      } else {
        bar.innerHTML = "";
      }
    }

    const ownerDot = cell.querySelector(`[data-owner="${sp.index}"]`);
    if (ownerDot) {
      if (prop) {
        const ownerSeat = playerSeatMap.get(prop.ownerPubkey) ?? 0;
        const ownerColor = TOKEN_COLORS[ownerSeat % TOKEN_COLORS.length];
        cell.classList.add("owned");
        cell.style.setProperty("--owner-color", ownerColor);
        ownerDot.classList.remove("hidden");
        ownerDot.style.background = ownerColor;
        ownerDot.title = `Owned by ${players[ownerSeat]?.displayName || shortKey(prop.ownerPubkey)}`;
      } else {
        cell.classList.remove("owned");
        cell.style.removeProperty("--owner-color");
        ownerDot.classList.add("hidden");
      }
    }
  }
}

function renderTokensOnBoard(snap, hoppingPubkey = null) {
  const { room, players } = snap;
  const current = players[room.currentTurnIndex];
  const playerSeatMap = new Map(players.map((p, i) => [p.pubkey, i]));

  for (const sp of state.config.board) {
    const cell = state.spaceEls.get(sp.index);
    if (!cell) continue;

    const hereAll = players.filter((p) => {
      if (p.bankrupt || p.conceded) return false;
      const pos = state.displayedPositions.get(p.pubkey) ?? p.position;
      return pos === sp.index;
    });

    if (sp.kind === "JAIL") {
      const jailBox = cell.querySelector(`[data-tokens-jail="${sp.index}"]`);
      const visitBox = cell.querySelector(`[data-tokens-visit="${sp.index}"]`);
      const jailed = hereAll.filter((p) => p.inJail && (state.displayedPositions.get(p.pubkey) ?? p.position) === sp.index);
      const visiting = hereAll.filter((p) => !p.inJail || (state.displayedPositions.get(p.pubkey) ?? p.position) !== sp.index);
      if (jailBox) {
        jailBox.innerHTML = jailed
          .map((p) => renderTokenBadge(playerSeatMap.get(p.pubkey) ?? 0, current?.pubkey === p.pubkey, p.pubkey === hoppingPubkey ? "hopping" : ""))
          .join("");
      }
      if (visitBox) {
        visitBox.innerHTML = visiting
          .map((p) => renderTokenBadge(playerSeatMap.get(p.pubkey) ?? 0, current?.pubkey === p.pubkey, p.pubkey === hoppingPubkey ? "hopping" : ""))
          .join("");
      }
    } else {
      const tokenBox = cell.querySelector(`[data-tokens="${sp.index}"]`);
      if (tokenBox) {
        tokenBox.innerHTML = hereAll
          .map((p) => renderTokenBadge(playerSeatMap.get(p.pubkey) ?? 0, current?.pubkey === p.pubkey, p.pubkey === hoppingPubkey ? "hopping" : ""))
          .join("");
      }
    }
  }
}

function renderCenterArena(snap, diceOverride = null, diceRolling = false) {
  const center = $("board-center-arena");
  if (!center) return;
  const { room, players, trades = [] } = snap;
  const current = players[room.currentTurnIndex];
  const isMyTurn = room.status === "ACTIVE" && current && current.pubkey === state.pubkey && !current.bankrupt && !current.conceded;
  const incomingCount = trades.filter((t) => t.status === "PENDING" && t.toPubkey === state.pubkey).length;
  const dice = diceOverride || room.lastDice;
  const isDoubles = !diceOverride && room.lastDice && room.lastDice[0] === room.lastDice[1];

  const activeDeck = state.stageInfo?.deckType || null;
  const nextText = computeNextActionText(snap);
  const stage =
    room.status !== "ACTIVE"
      ? {
          kicker: "Final Board",
          title: nextText,
          detail: `Turn #${room.turnNumber} · Pool ${fmtGrainsShort(room.poolGrains)}`,
          tone: "tone-gold",
        }
      : state.stageInfo || {
          kicker: current ? `${current.displayName} · ${room.turnPhase.replaceAll("_", " ")}` : "Table Ready",
          title: nextText || "Roll the dice to begin.",
          detail: "",
          tone: room.turnPhase === "BUY_OR_PASS" ? "tone-buy" : room.turnPhase === "DEBT_RESOLUTION" ? "tone-rent" : "",
        };

  center.innerHTML = `
    <div class="board-center-top">
      <div class="deck-card deck-chest ${activeDeck === "COMMUNITY_CHEST" ? "active-deck" : ""}">
        ${ICON_CHEST}
        <span>Community Chest</span>
      </div>
      <div class="center-stat">Turn ${room.turnNumber}</div>
      <div class="deck-card deck-chance ${activeDeck === "CHANCE" ? "active-deck" : ""}">
        ${ICON_CHANCE}
        <span>Chance</span>
      </div>
    </div>

    <div class="center-banner-wrap">
      <div class="center-logo-box">
        <div class="center-logo-title">SCRUPOLY</div>
        <div class="center-logo-rule"></div>
        <div class="center-logo-sub">Scruple Edition · ℈</div>
      </div>
      <div class="center-stats-bar">
        <span class="center-stat">Pool <strong>${fmtGrainsShort(room.poolGrains)}</strong></span>
        ${room.houseRules?.freeParkingPot ? `<span class="center-stat pot-stat">Pot ${fmtMonopolyFromGrains(room.freeParkingPotGrains, room.grainsPerDollar)}</span>` : ""}
        ${incomingCount > 0 ? `<span class="center-stat pot-stat">${incomingCount} Trade Offer${incomingCount > 1 ? "s" : ""}</span>` : ""}
      </div>
    </div>

    <div class="center-stage-card ${stage.tone || ""}" id="center-stage-card">
      <div class="center-stage-kicker">${escapeHtml(stage.kicker)}</div>
      <div class="center-stage-title">${escapeHtml(stage.title)}</div>
      ${stage.detail ? `<div class="center-stage-detail">${escapeHtml(stage.detail)}</div>` : ""}
    </div>

    <div class="center-dice-tray">
      <div class="dice-pair" id="center-dice-pair">
        ${
          dice
            ? `${renderDieSvg(dice[0], false, diceRolling)}${renderDieSvg(dice[1], false, diceRolling)}${isDoubles ? `<span class="doubles-badge">Doubles</span>` : ""}`
            : `<span class="center-stat">Ready to roll</span>`
        }
      </div>
      <div id="center-quick-actions" class="center-quick-actions"></div>
    </div>
  `;

  const quick = center.querySelector("#center-quick-actions");
  if (isMyTurn && !state.isAnimating) {
    if (room.turnPhase === "ROLL") {
      const b = document.createElement("button");
      b.className = "btn btn-primary btn-sm";
      b.textContent = current.inJail ? "Roll for Doubles" : "Roll Dice";
      b.addEventListener("click", () => sendAction({ type: "ROLL" }));
      quick.appendChild(b);
      if (current.inJail) {
        const fineGrains = 50n * BigInt(room.grainsPerDollar || "1000");
        const canPayFine = BigInt(current.balanceGrains || "0") >= fineGrains;
        const fineBtn = document.createElement("button");
        fineBtn.className = "btn btn-sm";
        fineBtn.disabled = !canPayFine;
        fineBtn.textContent = canPayFine ? "Pay 𝕄50 Fine" : "Pay 𝕄50 (Low Funds)";
        fineBtn.title = canPayFine
          ? "Pay 𝕄50 to leave Jail immediately"
          : `Need ${fineGrains.toLocaleString()} gr (have ${BigInt(current.balanceGrains || "0").toLocaleString()} gr)`;
        fineBtn.addEventListener("click", () => sendAction({ type: "PAY_JAIL_FINE" }));
        quick.appendChild(fineBtn);
        if (current.getOutOfJailCards > 0) {
          const cardBtn = document.createElement("button");
          cardBtn.className = "btn btn-sm";
          cardBtn.textContent = "Use Jail Card";
          cardBtn.addEventListener("click", () => sendAction({ type: "USE_JAIL_CARD" }));
          quick.appendChild(cardBtn);
        }
      }
    } else if (room.turnPhase === "BUY_OR_PASS" && room.pendingSpaceIndex !== null) {
      const sp = state.config.board[room.pendingSpaceIndex];
      const b = document.createElement("button");
      b.className = "btn btn-primary btn-sm";
      b.textContent = `Open Deed · ${sp.name}`;
      b.addEventListener("click", () => openDeedModal(sp.index));
      quick.appendChild(b);
    } else if (room.turnPhase === "END_TURN") {
      const b = document.createElement("button");
      b.className = "btn btn-success btn-sm";
      b.textContent = "End Turn";
      b.addEventListener("click", () => sendAction({ type: "END_TURN" }));
      quick.appendChild(b);
    }
  }
}

async function hopPawn(snap, pubkey, fromSpace, toSpace, backward, runId) {
  const sp = getSpeed();
  if (sp.hopMs <= 0 || fromSpace === toSpace) {
    state.displayedPositions.set(pubkey, toSpace);
    renderTokensOnBoard(snap);
    return;
  }

  const forwardDist = (toSpace - fromSpace + 40) % 40;
  const backwardDist = (fromSpace - toSpace + 40) % 40;
  const isBack = Boolean(backward) || (backwardDist > 0 && backwardDist <= 6 && forwardDist > 12);
  const steps = isBack ? backwardDist : forwardDist;
  const dir = isBack ? -1 : 1;

  if (steps <= 0 || steps > 20) {
    state.displayedPositions.set(pubkey, toSpace);
    renderTokensOnBoard(snap, pubkey);
    const dest = state.spaceEls.get(toSpace);
    if (dest) {
      dest.classList.remove("land-flash");
      void dest.offsetWidth;
      dest.classList.add("land-flash");
    }
    await sleep(sp.afterLandMs);
    return;
  }

  for (let s = 1; s <= steps; s++) {
    if (runId !== state.animRunId) return;
    const curPos = (fromSpace + dir * s + 40) % 40;
    state.displayedPositions.set(pubkey, curPos);
    renderTokensOnBoard(snap, pubkey);
    sfx.hop();

    const tile = state.spaceEls.get(curPos);
    if (tile) {
      tile.classList.add("hop-trail");
      setTimeout(() => tile.classList.remove("hop-trail"), Math.max(240, sp.hopMs + 120));
    }
    await sleep(sp.hopMs);
  }

  const dest = state.spaceEls.get(toSpace);
  if (dest) {
    dest.classList.remove("land-flash");
    void dest.offsetWidth;
    dest.classList.add("land-flash");
  }
  await sleep(sp.afterLandMs);
}

async function playTurnSequence(snap, events) {
  const runId = ++state.animRunId;
  state.isAnimating = true;
  const sp = getSpeed();

  // Anchor displayed positions to the start of the first MOVE event if present
  const firstMove = events.find((e) => e.kind === "MOVE" && typeof e.fromSpace === "number" && e.actorPubkey);
  if (firstMove) {
    state.displayedPositions.set(firstMove.actorPubkey, firstMove.fromSpace);
    renderTokensOnBoard(snap);
  }

  let buyPromptToOpen = null;

  for (const ev of events) {
    if (runId !== state.animRunId) return;

    if (ev.kind === "ROLL") {
      state.stageInfo = { kicker: "Dice Roll", title: ev.title, detail: ev.detail, tone: "", deckType: null };
      if (sp.diceFrames > 0 && snap.room.lastDice) {
        sfx.dice();
        for (let f = 1; f < sp.diceFrames; f++) {
          if (runId !== state.animRunId) return;
          const d1 = ((f * 2 + 1) % 6) + 1;
          const d2 = ((f * 3 + 2) % 6) + 1;
          renderCenterArena(snap, [d1, d2], true);
          await sleep(sp.diceFrameMs);
        }
        renderCenterArena(snap, snap.room.lastDice, true);
        await sleep(Math.max(160, sp.diceFrameMs * 2));
      } else {
        renderCenterArena(snap);
      }
      continue;
    }

    if (ev.kind === "MOVE" && ev.actorPubkey && typeof ev.fromSpace === "number" && typeof ev.toSpace === "number") {
      state.stageInfo = {
        kicker: ev.backward ? "Card Move (Back)" : "Moving",
        title: ev.title,
        detail: ev.detail,
        tone: ev.backward ? "tone-chance" : "",
        deckType: null,
      };
      renderCenterArena(snap);
      await hopPawn(snap, ev.actorPubkey, ev.fromSpace, ev.toSpace, ev.backward, runId);
      continue;
    }

    if (ev.kind === "CARD") {
      state.stageInfo = {
        kicker: ev.deckType === "CHANCE" ? "Chance Card Drawn" : "Community Chest Drawn",
        title: ev.detail,
        detail: "",
        tone: ev.deckType === "CHANCE" ? "tone-chance" : "tone-chest",
        deckType: ev.deckType,
      };
      renderCenterArena(snap);
      if (sp.cardHoldMs > 0) {
        await showCardFlipAnimation(ev.deckType, ev.detail, runId);
      } else {
        sfx.card();
      }
      continue;
    }

    if (ev.kind === "PASS_GO" || ev.kind === "FREE_PARKING") {
      state.stageInfo = {
        kicker: ev.kind === "PASS_GO" ? "Salary" : "Jackpot",
        title: ev.title,
        detail: ev.detail,
        tone: "tone-gold",
        deckType: null,
      };
      renderCenterArena(snap);
      sfx.passGo();
      await showPaymentAnimation(snap, ev, runId);
      continue;
    }

    if (ev.kind === "TRANSFER") {
      const isRent = /rent/i.test(ev.title || "");
      const isMort = /mortgag/i.test(ev.title || "");
      if (isMort && typeof ev.spaceIndex === "number") pulseMortgageTile(ev.spaceIndex);
      state.stageInfo = {
        kicker: ev.title,
        title: ev.detail,
        detail: ev.amountGrains ? fmtMonopolyFromGrains(ev.amountGrains, snap.room.grainsPerDollar) : "",
        tone: isRent ? "tone-rent" : "tone-gold",
        deckType: null,
      };
      renderCenterArena(snap);
      await showPaymentAnimation(snap, ev, runId);
      continue;
    }

    if (ev.kind === "BUY") {
      state.stageInfo = { kicker: "Deed Acquired", title: ev.title, detail: ev.detail, tone: "tone-buy", deckType: null };
      renderCenterArena(snap);
      sfx.buy();
      await showPaymentAnimation(snap, ev, runId);
      continue;
    }

    if (ev.kind === "BUILD") {
      state.stageInfo = { kicker: "Development", title: ev.title, detail: ev.detail, tone: "tone-buy", deckType: null };
      renderCenterArena(snap);
      sfx.build();
      spawnFloat(ev.title, "fx-blue", 50, 48);
      continue;
    }

    if (ev.kind === "TRADE") {
      state.stageInfo = { kicker: "Trade Sealed", title: ev.detail, detail: "", tone: "tone-gold", deckType: null };
      renderCenterArena(snap);
      if (ev.amountGrains && BigInt(ev.amountGrains) > 0n) {
        await showPaymentAnimation(snap, ev, runId);
      } else {
        spawnFloat("Trade sealed", "fx-gold", 50, 48);
        sfx.buy();
      }
      continue;
    }

    if (ev.kind === "JAIL") {
      state.stageInfo = { kicker: "Jail", title: ev.title, detail: ev.detail, tone: "tone-jail", deckType: null };
      renderCenterArena(snap);
      shakeBoard();
      sfx.jail();
      if (ev.actorPubkey) {
        state.displayedPositions.set(ev.actorPubkey, ev.toSpace ?? 10);
        renderTokensOnBoard(snap);
      }
      await sleep(sp.afterLandMs);
      continue;
    }

    if (ev.kind === "DEBT") {
      state.stageInfo = { kicker: "Action Required", title: ev.title, detail: ev.detail, tone: "tone-rent", deckType: null };
      renderCenterArena(snap);
      shakeBoard();
      sfx.jail();
      continue;
    }

    if (ev.kind === "BUY_PROMPT") {
      state.stageInfo = {
        kicker: "Unowned Property",
        title: ev.title,
        detail: `${ev.detail} · Click Buy or Pass`,
        tone: "tone-buy",
        deckType: null,
      };
      renderCenterArena(snap);
      buyPromptToOpen = ev.spaceIndex ?? null;
      continue;
    }

    if (ev.kind === "AUCTION") {
      state.stageInfo = {
        kicker: "Live Auction",
        title: ev.title,
        detail: ev.detail,
        tone: "tone-gold",
        deckType: null,
      };
      renderCenterArena(snap);
      sfx.card();
      continue;
    }

    if (ev.kind === "INFO") {
      state.stageInfo = { kicker: "Notice", title: ev.title, detail: ev.detail, tone: "", deckType: null };
      renderCenterArena(snap);
      await sleep(Math.min(550, sp.afterLandMs));
    }
  }

  if (runId !== state.animRunId) return;
  state.isAnimating = false;
  // Always render from the latest snapshot so fast-mode turns arriving mid-animation are never overwritten
  const latest = state.snapshot || snap;
  const latestEvents = Array.isArray(latest.room.lastEvents) ? latest.room.lastEvents : [];
  const latestMaxEv = latestEvents.length ? latestEvents[latestEvents.length - 1].id : 0;
  if (latestMaxEv > (state.lastEventId ?? 0)) {
    renderRoom();
    return;
  }
  for (const p of latest.players) state.displayedPositions.set(p.pubkey, p.position);
  renderTokensOnBoard(latest);
  renderCenterArena(latest);
  renderSidebar(latest);

  // Open Title Deed card only AFTER pawn finishes hopping and any card/payment sequence completes
  const { room, players } = latest;
  const current = players[room.currentTurnIndex];
  const isMyTurn = room.status === "ACTIVE" && current && current.pubkey === state.pubkey && !current.bankrupt && !current.conceded;
  if (
    buyPromptToOpen !== null &&
    isMyTurn &&
    room.turnPhase === "BUY_OR_PASS" &&
    room.pendingSpaceIndex === buyPromptToOpen &&
    shouldAutoOpenDeed(room)
  ) {
    const promptKey = `${room.code}:${room.turnNumber}:${buyPromptToOpen}:${room.doublesCount}`;
    if (state.lastAutoBuyPromptKey !== promptKey) {
      state.lastAutoBuyPromptKey = promptKey;
      await sleep(sp.openDelayMs);
      if (
        runId === state.animRunId &&
        state.snapshot?.room.turnPhase === "BUY_OR_PASS" &&
        state.snapshot?.room.pendingSpaceIndex === buyPromptToOpen
      ) {
        openDeedModal(buyPromptToOpen);
      }
    }
  }
}

function promptRenamePlayer(currentName) {
  const next = window.prompt("Display name for this match (max 24 chars):", currentName || "");
  if (next === null) return;
  sendAction({ type: "SET_NAME", displayName: next });
}

function renderTurnTimeoutBar(snap) {
  const wrap = $("turn-timeout-wrap");
  if (!wrap) return;
  const { room, players } = snap;
  if (room.status !== "ACTIVE") {
    wrap.classList.add("hidden");
    return;
  }
  wrap.classList.remove("hidden");
  const turnTimeoutSecs = Math.max(10, Number(state.config?.turnTimeoutSecs || 90));
  const maxStrikes = Number(state.config?.maxTimeoutStrikes || 3);
  const nowSec = Math.floor(Date.now() / 1000);
  const elapsed = Math.max(0, nowSec - Number(room.updatedAt || nowSec));
  const rem = Math.max(0, turnTimeoutSecs - (elapsed % turnTimeoutSecs));
  const pct = Math.max(0, Math.min(100, (rem / turnTimeoutSecs) * 100));
  const mins = Math.floor(rem / 60);
  const secs = String(rem % 60).padStart(2, "0");

  const current = players[room.currentTurnIndex];
  const activeStrikes = Number(current?.timeoutStrikes || 0);

  const label = $("turn-timeout-label");
  if (label) label.textContent = `Round Timer · ${mins}:${secs}`;

  const fill = $("turn-timeout-fill");
  if (fill) {
    fill.style.width = `${pct.toFixed(1)}%`;
    fill.classList.toggle("warn", pct <= 35 && pct > 15);
    fill.classList.toggle("danger", pct <= 15);
  }

  const pips = $("turn-strikes-pips");
  if (pips) {
    const pipHtml = Array.from({ length: maxStrikes }, (_, i) =>
      `<span class="strike-pip ${i < activeStrikes ? "active" : ""}"></span>`,
    ).join("");
    pips.innerHTML = `<span class="mono">Strikes ${activeStrikes}/${maxStrikes}</span> ${pipHtml}`;
    pips.title = `${current?.displayName || "Active player"} has ${activeStrikes}/${maxStrikes} timeout strikes. Any action resets the timer.`;
  }
}

function renderSidebar(snap) {
  const { room, players, properties } = snap;
  const me = players.find((p) => p.pubkey === state.pubkey);
  const current = players[room.currentTurnIndex];
  const isMyTurn = room.status === "ACTIVE" && current && current.pubkey === state.pubkey && !current.bankrupt && !current.conceded;

  const diceEl = $("dice-display");
  if (room.lastDice) {
    diceEl.innerHTML = `${renderDieSvg(room.lastDice[0], true)}${renderDieSvg(room.lastDice[1], true)}`;
  } else {
    diceEl.textContent = "–";
  }

  $("turn-indicator").textContent =
    room.status !== "ACTIVE"
      ? "Final Board · Read-Only"
      : isMyTurn
        ? `Your turn · ${room.turnPhase.replaceAll("_", " ")}`
        : `Waiting for ${current ? current.displayName : "…"} · ${room.turnPhase.replaceAll("_", " ")}`;

  const summaryEl = $("action-summary");
  const summaryText = computeNextActionText(snap);
  summaryEl.textContent = summaryText;
  summaryEl.classList.toggle("hidden", !summaryText);

  const cardBanner = $("card-banner");
  if (room.lastCardText) {
    const isChance = room.lastCardText.startsWith("Chance:");
    cardBanner.classList.remove("hidden", "chance", "chest");
    cardBanner.classList.add(isChance ? "chance" : "chest");
    cardBanner.textContent = room.lastCardText;
  } else {
    cardBanner.classList.add("hidden");
  }

  const actions = $("action-buttons");
  actions.innerHTML = "";
  const addAction = (label, payload, cls = "btn", confirmMsg = null) => {
    const b = document.createElement("button");
    b.className = cls;
    b.textContent = label;
    b.addEventListener("click", () => {
      if (confirmMsg && !window.confirm(confirmMsg)) return;
      sendAction(payload);
    });
    actions.appendChild(b);
  };

  if (isMyTurn) {
    if (room.turnPhase === "ROLL") {
      addAction("Roll Dice", { type: "ROLL" }, "btn btn-primary");
      if (me?.inJail) {
        const fineGrains = 50n * BigInt(room.grainsPerDollar || "1000");
        const canPayFine = BigInt(me.balanceGrains || "0") >= fineGrains;
        const fineBtn = document.createElement("button");
        fineBtn.className = "btn";
        fineBtn.disabled = !canPayFine;
        fineBtn.textContent = canPayFine ? "Pay 𝕄50 Fine" : "Pay 𝕄50 (Low Funds)";
        fineBtn.title = canPayFine
          ? "Pay 𝕄50 to leave Jail immediately"
          : `Need ${fineGrains.toLocaleString()} gr (have ${BigInt(me.balanceGrains || "0").toLocaleString()} gr)`;
        fineBtn.addEventListener("click", () => sendAction({ type: "PAY_JAIL_FINE" }));
        actions.appendChild(fineBtn);
        if (me.getOutOfJailCards > 0) addAction("Use Jail Free Card", { type: "USE_JAIL_CARD" });
      }
    } else if (room.turnPhase === "BUY_OR_PASS" && room.pendingSpaceIndex !== null) {
      const sp = state.config.board[room.pendingSpaceIndex];
      const cost = BigInt(sp.priceDollars || 0) * BigInt(room.grainsPerDollar);
      addAction(`Buy ${sp.name} (${fmtMonopolyFromGrains(cost.toString(), room.grainsPerDollar)})`, { type: "BUY" }, "btn btn-primary");
      const viewBtn = document.createElement("button");
      viewBtn.className = "btn";
      viewBtn.textContent = "Inspect Deed";
      viewBtn.addEventListener("click", () => openDeedModal(sp.index));
      actions.appendChild(viewBtn);
      addAction(room.houseRules?.auctionsOnPass ? "Pass (Auction)" : "Pass", { type: "PASS" });
    } else if (room.turnPhase === "DEBT_RESOLUTION") {
      const debt = BigInt(room.pendingDebtGrains || "0");
      const canPayDebt = me && BigInt(me.balanceGrains || "0") >= debt;
      const payDebtBtn = document.createElement("button");
      payDebtBtn.className = "btn btn-primary";
      payDebtBtn.disabled = !canPayDebt;
      payDebtBtn.textContent = canPayDebt
        ? `Pay Debt (${fmtMonopolyFromGrains(room.pendingDebtGrains, room.grainsPerDollar)})`
        : `Need ${fmtMonopolyFromGrains((debt - BigInt(me?.balanceGrains || "0")).toString(), room.grainsPerDollar)} More`;
      payDebtBtn.addEventListener("click", () => sendAction({ type: "PAY_DEBT" }));
      actions.appendChild(payDebtBtn);
      addAction(
        "Declare Bankruptcy",
        { type: "BANKRUPT" },
        "btn btn-danger",
        "Declare bankruptcy? This eliminates you from the match and forfeits your payout share.",
      );
    } else if (room.turnPhase === "END_TURN") {
      addAction("End Turn", { type: "END_TURN" }, "btn btn-success");
    }
  }
  if (me && !me.bankrupt && !me.conceded && room.status === "ACTIVE") {
    addAction(
      "Concede",
      { type: "CONCEDE" },
      "btn btn-danger btn-sm",
      "Concede the match? You will forfeit all properties and receive 0 XSL from the prize pool.",
    );
    const maxAllowedStrikes = Number(state.config?.maxTimeoutStrikes || 3);
    const highestStrikes = players
      .filter((p) => !p.bankrupt && !p.conceded)
      .reduce((m, p) => Math.max(m, Number(p.timeoutStrikes || 0)), 0);
    const canResolve = highestStrikes >= maxAllowedStrikes;
    const resolveBtn = document.createElement("button");
    resolveBtn.className = canResolve ? "btn btn-danger btn-sm" : "btn btn-sm";
    resolveBtn.disabled = !canResolve;
    resolveBtn.textContent = canResolve ? "Resolve Timeout" : `Timeout (${highestStrikes}/${maxAllowedStrikes})`;
    resolveBtn.title = canResolve
      ? "3 timeout strikes reached — end match now and settle the buy-in pool by net worth"
      : `Disabled until a player reaches ${maxAllowedStrikes} timeout strikes (${highestStrikes}/${maxAllowedStrikes}). Any action resets the round timer.`;
    resolveBtn.addEventListener("click", () => {
      if (!window.confirm("Resolve match by timeout? This ends the game for all players and settles the pool by net worth.")) return;
      sendAction({ type: "RESOLVE_ABANDONED" });
    });
    actions.appendChild(resolveBtn);
  }
  renderTurnTimeoutBar(snap);

  // Players list with honest live pool share (% · ≈ XSL) instead of misleading 1:1 chip XSL
  const now = Date.now();
  const list = $("players-panel");
  list.innerHTML = "";
  const poolGr = BigInt(room.poolGrains || "0");
  const totalActiveNw = players.reduce((acc, pl) => {
    if (pl.bankrupt || pl.conceded) return acc;
    const nw = BigInt(pl.netWorthGrains || "0");
    return acc + (nw > 0n ? nw : 0n);
  }, 0n);
  players.forEach((p, idx) => {
    const owned = properties
      .filter((pr) => pr.ownerPubkey === p.pubkey)
      .sort((a, b) => a.spaceIndex - b.spaceIndex);
    const swatches = owned.length
      ? `<div class="player-swatches">${owned
          .map((pr) => {
            const s = state.config.board[pr.spaceIndex];
            const bg = s.colorGroup ? `var(--c-${s.colorGroup})` : s.kind === "RAILROAD" ? "var(--c-RAILROAD)" : "var(--c-UTILITY)";
            return `<span class="prop-swatch ${pr.mortgaged ? "mort" : ""}" style="background:${bg}" title="${escapeHtml(s.name)}"></span>`;
          })
          .join("")}</div>`
      : "";
    const deltaRec = state.balanceDeltas.get(p.pubkey);
    let deltaHtml = "";
    if (deltaRec && deltaRec.expiresAt > now) {
      const plus = deltaRec.diff > 0n;
      const absStr = (plus ? deltaRec.diff : -deltaRec.diff).toString();
      deltaHtml = `<span class="balance-delta ${plus ? "plus" : "minus"}">${plus ? "+" : "-"}${fmtMonopolyFromGrains(absStr, room.grainsPerDollar)}</span>`;
    }
    let shareLine = "0% · 0 XSL";
    if (!p.bankrupt && !p.conceded && totalActiveNw > 0n && poolGr > 0n) {
      const nw = BigInt(p.netWorthGrains || "0");
      const clamped = nw > 0n ? nw : 0n;
      const pctTenths = (clamped * 1000n) / totalActiveNw;
      const estGr = (clamped * poolGr) / totalActiveNw;
      const pctStr = (Number(pctTenths) / 10).toFixed(1).replace(/\.0$/, "");
      shareLine = `${pctStr}% · ≈ ${fmtGrainsShort(estGr.toString())}`;
    } else if (!p.bankrupt && !p.conceded && poolGr === 0n) {
      shareLine = "No pool";
    }
    const row = document.createElement("div");
    row.className = `player-row ${idx === room.currentTurnIndex ? "active-turn" : ""}`;
    row.innerHTML = `
      <div class="player-row-left">
        ${renderTokenBadge(idx, idx === room.currentTurnIndex, "list-token")}
        <div>
          <strong>${escapeHtml(p.displayName)}</strong>
          ${p.pubkey === state.pubkey ? '<button type="button" class="btn-link-inline" data-edit-name title="Edit your display name">✎</button>' : ""}
          ${p.inJail ? '<span class="pill">Jail</span>' : ""}
          ${p.getOutOfJailCards > 0 ? `<span class="pill pill-gold" title="Get Out of Jail Free">${p.getOutOfJailCards}× Jail Free</span>` : ""}
          ${Number(p.timeoutStrikes || 0) > 0 && !p.bankrupt && !p.conceded ? `<span class="pill pill-bad" title="Timeout strikes (${p.timeoutStrikes}/${state.config?.maxTimeoutStrikes || 3})">⚠ ${p.timeoutStrikes}/${state.config?.maxTimeoutStrikes || 3}</span>` : ""}
          ${p.bankrupt ? '<span class="pill pill-bad">Bankrupt</span>' : ""}
          ${p.conceded ? '<span class="pill pill-bad">Conceded</span>' : ""}
          <div class="muted" style="font-size:0.7rem;">Net ${fmtMonopolyFromGrains(p.netWorthGrains, room.grainsPerDollar)} · ${owned.length} deeds</div>
          ${swatches}
        </div>
      </div>
      <div class="mono small" style="text-align:right;">
        <div><strong>${fmtMonopolyFromGrains(p.balanceGrains, room.grainsPerDollar)}</strong>${deltaHtml}</div>
        <div class="muted" style="font-size:0.66rem;" title="Live share of the locked XSL buy-in pool if settled now by net worth">${shareLine}</div>
      </div>
    `;
    list.appendChild(row);
    row.querySelector("[data-edit-name]")?.addEventListener("click", () => promptRenamePlayer(p.displayName));
  });

  // Live Auction panel (visible to all players and spectators during AUCTION phase)
  renderAuctionPanel(snap);

  // Inline Raise-Funds panel when the active player is in DEBT_RESOLUTION
  renderDebtPanel(snap);

  // My Deeds
  $("my-deeds-card").classList.toggle("hidden", !me);
  renderTradesPanel(snap);
  const myProps = properties
    .filter((p) => p.ownerPubkey === state.pubkey)
    .sort((a, b) => a.spaceIndex - b.spaceIndex);
  const myJailCards = me ? me.getOutOfJailCards : 0;
  $("my-prop-count").textContent = String(myProps.length + myJailCards);
  const propBox = $("my-properties");
  if (!myProps.length && !myJailCards) {
    propBox.textContent = "None owned yet.";
  } else {
    propBox.innerHTML = "";
    for (let i = 0; i < myJailCards; i++) {
      const jc = document.createElement("div");
      jc.className = "deed-pill jail-free-card";
      jc.innerHTML = `
        <div class="deed-pill-bar" style="background:var(--gold)"></div>
        <div class="deed-pill-body">
          <span class="deed-pill-name">Get Out of Jail Free</span>
          <span class="deed-pill-meta">CARD</span>
        </div>
      `;
      propBox.appendChild(jc);
    }
    for (const p of myProps) {
      const sp = state.config.board[p.spaceIndex];
      const pill = document.createElement("button");
      pill.type = "button";
      pill.className = `deed-pill ${p.mortgaged ? "mortgaged" : ""}`;
      const barColor = sp.colorGroup
        ? `var(--c-${sp.colorGroup})`
        : sp.kind === "RAILROAD"
          ? "var(--c-RAILROAD)"
          : "var(--c-UTILITY)";
      const pips = p.houses === 5
        ? `<span class="mini-hotel"></span>`
        : Array.from({ length: p.houses }, () => `<span class="mini-house"></span>`).join("");
      const meta = p.mortgaged ? "MORT" : p.houses === 5 ? "HTL" : p.houses > 0 ? `${p.houses}H` : `𝕄${sp.priceDollars}`;
      pill.innerHTML = `
        <div class="deed-pill-bar" style="background:${barColor}">${pips}</div>
        <div class="deed-pill-body">
          <span class="deed-pill-name">${escapeHtml(sp.name)}</span>
          <span class="deed-pill-meta">${meta}</span>
        </div>
      `;
      pill.addEventListener("click", () => openDeedModal(p.spaceIndex));
      propBox.appendChild(pill);
    }
  }
}

function renderDebtPanel(snap) {
  const panel = $("debt-panel");
  if (!panel) return;
  const { room, players, properties } = snap;
  const current = players[room.currentTurnIndex];
  const isMyDebt = Boolean(
    room.turnPhase === "DEBT_RESOLUTION" &&
    current &&
    current.pubkey === state.pubkey &&
    !current.bankrupt &&
    !current.conceded,
  );
  if (!isMyDebt) {
    panel.classList.add("hidden");
    panel.innerHTML = "";
    return;
  }

  const myProps = properties
    .filter((p) => p.ownerPubkey === state.pubkey)
    .sort((a, b) => a.spaceIndex - b.spaceIndex);

  const sellable = myProps.filter((p) =>
    canSellHouseNow(properties, p, state.config.board[p.spaceIndex], room.houseRules?.evenBuildRequired),
  );
  const mortgageable = myProps.filter((p) => {
    if (p.mortgaged) return false;
    const sp = state.config.board[p.spaceIndex];
    return !groupHasHouses(properties, sp.colorGroup);
  });

  const debt = BigInt(room.pendingDebtGrains || "0");
  const canPayNow = BigInt(current.balanceGrains || "0") >= debt;
  if (canPayNow) {
    panel.classList.add("hidden");
    panel.innerHTML = "";
    return;
  }

  panel.classList.remove("hidden");
  panel.innerHTML = `<div class="debt-panel-title">Raise Funds</div>`;

  if (!sellable.length && !mortgageable.length) {
    const empty = document.createElement("div");
    empty.className = "muted small";
    empty.textContent = "No houses or unmortgaged deeds left — declare bankruptcy to settle.";
    panel.appendChild(empty);
    return;
  }

  for (const p of sellable) {
    const sp = state.config.board[p.spaceIndex];
    const refund = Math.floor((sp.houseCostDollars || 0) / 2);
    const row = document.createElement("div");
    row.className = "debt-item-row";
    row.innerHTML = `<span>${escapeHtml(sp.name)} (${p.houses === 5 ? "Hotel" : `${p.houses}H`})</span>`;
    const btn = document.createElement("button");
    btn.className = "btn btn-sm";
    btn.textContent = `Sell +𝕄${refund}`;
    btn.addEventListener("click", () => sendAction({ type: "SELL_HOUSE", spaceIndex: p.spaceIndex }));
    row.appendChild(btn);
    panel.appendChild(row);
  }

  for (const p of mortgageable) {
    const sp = state.config.board[p.spaceIndex];
    const val = Math.floor((sp.priceDollars || 0) / 2);
    const row = document.createElement("div");
    row.className = "debt-item-row";
    row.innerHTML = `<span>${escapeHtml(sp.name)}</span>`;
    const btn = document.createElement("button");
    btn.className = "btn btn-danger btn-sm";
    btn.textContent = `Mortgage +𝕄${val}`;
    btn.addEventListener("click", () => sendAction({ type: "MORTGAGE", spaceIndex: p.spaceIndex }));
    row.appendChild(btn);
    panel.appendChild(row);
  }
}

function renderAuctionPanel(snap) {
  const panel = $("auction-panel");
  if (!panel) return;
  const { room, players } = snap;
  if (room.turnPhase !== "AUCTION" || !room.auction) {
    panel.classList.add("hidden");
    panel.innerHTML = "";
    return;
  }

  const auction = room.auction;
  const sp = state.config.board[auction.spaceIndex];
  const gpd = BigInt(room.grainsPerDollar || "1000");
  const highGrains = BigInt(auction.highestBidGrains || "0");
  const highDollars = Number(highGrains / gpd);
  const highBidder = auction.highestBidderPubkey
    ? players.find((p) => p.pubkey === auction.highestBidderPubkey)
    : null;
  const me = players.find((p) => p.pubkey === state.pubkey);
  const canBid = Boolean(me && !me.bankrupt && !me.conceded && !auction.passedPubkeys.includes(me.pubkey));
  const isHighBidder = Boolean(me && auction.highestBidderPubkey === me.pubkey);
  const barColor = sp.colorGroup ? `var(--c-${sp.colorGroup})` : sp.kind === "RAILROAD" ? "var(--c-RAILROAD)" : "var(--c-UTILITY)";

  const passedNames = auction.passedPubkeys
    .map((pk) => players.find((p) => p.pubkey === pk)?.displayName || shortKey(pk))
    .join(", ");

  panel.classList.remove("hidden");
  panel.innerHTML = `
    <div class="auction-header">
      <span><span class="auction-bar" style="background:${barColor}"></span><strong>${escapeHtml(sp.name)}</strong></span>
      <span class="pill pill-gold">Face 𝕄${sp.priceDollars}</span>
    </div>
    <div class="auction-high">
      ${highBidder ? `High bid: 𝕄${highDollars} (${escapeHtml(highBidder.displayName)})` : "No bids yet — opening bid."}
    </div>
    <div class="muted" style="font-size:0.72rem;">
      ${passedNames ? `Folded: ${escapeHtml(passedNames)}` : "All active players still in"}
    </div>
    <div class="auction-quick-row" data-auc-quick></div>
    <div class="auction-custom-row" data-auc-custom></div>
  `;

  if (!canBid || isHighBidder) {
    const note = document.createElement("div");
    note.className = "muted small top-gap";
    note.textContent = isHighBidder
      ? "You hold the high bid — waiting for other players."
      : me
        ? "You folded from this auction."
        : "Watching auction live.";
    panel.querySelector("[data-auc-custom]").appendChild(note);
    return;
  }

  const quick = panel.querySelector("[data-auc-quick]");
  for (const inc of [1, 10, 25, 50]) {
    const nextD = highDollars + inc;
    const nextGr = BigInt(nextD) * gpd;
    const btn = document.createElement("button");
    btn.className = "btn btn-sm";
    btn.textContent = `𝕄${nextD}`;
    btn.disabled = BigInt(me.balanceGrains) < nextGr;
    btn.addEventListener("click", () => sendAction({ type: "PLACE_BID", amountGrains: nextGr.toString() }));
    quick.appendChild(btn);
  }

  const customRow = panel.querySelector("[data-auc-custom]");
  const input = document.createElement("input");
  input.type = "number";
  input.min = String(highDollars + 1);
  input.step = "1";
  input.value = String(highDollars + 10);
  const bidBtn = document.createElement("button");
  bidBtn.className = "btn btn-primary btn-sm";
  bidBtn.textContent = "Bid";
  bidBtn.addEventListener("click", () => {
    const d = Math.floor(Number(input.value) || 0);
    if (d <= highDollars) {
      toast(`Bid must be above 𝕄${highDollars}.`, true);
      return;
    }
    sendAction({ type: "PLACE_BID", amountGrains: (BigInt(d) * gpd).toString() });
  });
  const foldBtn = document.createElement("button");
  foldBtn.className = "btn btn-danger btn-sm";
  foldBtn.textContent = "Fold";
  foldBtn.disabled = isHighBidder;
  foldBtn.title = isHighBidder ? "High bidder cannot fold" : "Pass on this auction";
  foldBtn.addEventListener("click", () => sendAction({ type: "PASS_AUCTION" }));
  customRow.append(input, bidBtn, foldBtn);
}

/* ===========================================================
 * Trading UI
 * =========================================================== */
function groupHasHouses(properties, colorGroup) {
  if (!colorGroup) return false;
  const indices = COLOR_GROUPS[colorGroup] || [];
  return properties.some((p) => indices.includes(p.spaceIndex) && p.houses > 0);
}

function formatTradeLeg(cashGrainsStr, propIndices, jailCards) {
  const parts = [];
  const cash = BigInt(cashGrainsStr || "0");
  if (cash > 0n) {
    const gpd = state.snapshot?.room?.grainsPerDollar || "1000";
    parts.push(`<span class="trade-chip"><strong>${fmtMonopolyFromGrains(cashGrainsStr, gpd)}</strong></span>`);
  }
  for (const idx of propIndices || []) {
    const sp = state.config.board[idx];
    const bg = sp.colorGroup ? `var(--c-${sp.colorGroup})` : sp.kind === "RAILROAD" ? "var(--c-RAILROAD)" : "var(--c-UTILITY)";
    parts.push(`<span class="trade-chip"><span class="trade-chip-dot" style="background:${bg}"></span>${escapeHtml(sp.name)}</span>`);
  }
  if (jailCards > 0) {
    parts.push(`<span class="trade-chip">${jailCards} Jail Card${jailCards > 1 ? "s" : ""}</span>`);
  }
  return parts.length ? parts.join("") : `<span class="muted">nothing</span>`;
}

function renderTradesPanel(snap) {
  const { room, players, trades = [] } = snap;
  const me = players.find((p) => p.pubkey === state.pubkey);
  const canPropose = Boolean(
    me && !me.bankrupt && !me.conceded && room.status === "ACTIVE" &&
    players.some((p) => p.pubkey !== me.pubkey && !p.bankrupt && !p.conceded),
  );
  $("btn-open-trade").classList.toggle("hidden", !canPropose);

  const pending = trades.filter((t) => t.status === "PENDING");
  const incoming = pending.filter((t) => t.toPubkey === state.pubkey);
  const badge = $("trade-pending-badge");
  badge.textContent = String(pending.length);
  badge.classList.toggle("hidden", pending.length === 0);

  // Header quick-jump pill (always visible in Fit-to-Screen mode)
  const headerPill = $("header-trade-pill");
  if (headerPill) {
    headerPill.classList.toggle("hidden", pending.length === 0);
    headerPill.classList.toggle("has-incoming", incoming.length > 0);
    headerPill.textContent =
      incoming.length > 0
        ? `${incoming.length} Trade Offer${incoming.length > 1 ? "s" : ""}`
        : `${pending.length} Pending Trade${pending.length > 1 ? "s" : ""}`;
  }

  // Prominent incoming trade alert inside Turn Controls (above the fold!)
  const alertBox = $("incoming-trade-alert");
  if (alertBox) {
    if (!incoming.length) {
      alertBox.classList.add("hidden");
      alertBox.innerHTML = "";
    } else {
      const t = incoming[0];
      const fromP = players.find((p) => p.pubkey === t.fromPubkey);
      alertBox.classList.remove("hidden");
      alertBox.innerHTML = `
        <div class="incoming-trade-alert-title">
          <span>Trade from ${escapeHtml(fromP?.displayName || shortKey(t.fromPubkey))}</span>
          ${incoming.length > 1 ? `<span class="pill pill-gold">+${incoming.length - 1} more</span>` : ""}
        </div>
        <div class="incoming-trade-alert-legs">
          <div><strong>Gives:</strong> ${formatTradeLeg(t.offerCashGrains, t.offerProperties, t.offerJailCards)}</div>
          <div><strong>Wants:</strong> ${formatTradeLeg(t.requestCashGrains, t.requestProperties, t.requestJailCards)}</div>
        </div>
        ${t.note ? `<div class="trade-item-note">"${escapeHtml(t.note)}"</div>` : ""}
        <div class="row-gap top-gap" data-alert-actions></div>
      `;
      const actBox = alertBox.querySelector("[data-alert-actions]");
      const acceptBtn = document.createElement("button");
      acceptBtn.className = "btn btn-success btn-sm";
      acceptBtn.textContent = "Accept";
      acceptBtn.addEventListener("click", () => sendAction({ type: "ACCEPT_TRADE", tradeId: t.id }));
      const declineBtn = document.createElement("button");
      declineBtn.className = "btn btn-danger btn-sm";
      declineBtn.textContent = "Decline";
      declineBtn.addEventListener("click", () => sendAction({ type: "REJECT_TRADE", tradeId: t.id }));
      const viewBtn = document.createElement("button");
      viewBtn.className = "btn btn-sm";
      viewBtn.textContent = "All Trades";
      viewBtn.addEventListener("click", jumpToTradesCard);
      actBox.append(acceptBtn, declineBtn, viewBtn);
    }
  }

  const panel = $("trades-panel");
  if (!pending.length) {
    panel.textContent = "No pending trades.";
    return;
  }

  panel.innerHTML = "";
  for (const t of pending) {
    const fromP = players.find((p) => p.pubkey === t.fromPubkey);
    const toP = players.find((p) => p.pubkey === t.toPubkey);
    const isIncoming = state.pubkey === t.toPubkey;
    const isOutgoing = state.pubkey === t.fromPubkey;

    const card = document.createElement("div");
    card.className = `trade-item ${isIncoming ? "incoming" : ""}`;
    card.innerHTML = `
      <div class="trade-item-header">
        <span>${escapeHtml(fromP?.displayName || shortKey(t.fromPubkey))} → ${escapeHtml(toP?.displayName || shortKey(t.toPubkey))}</span>
        <span class="pill">${isIncoming ? "Incoming" : isOutgoing ? "Sent" : "Pending"}</span>
      </div>
      <div class="trade-item-legs">
        <div><strong>Gives:</strong> ${formatTradeLeg(t.offerCashGrains, t.offerProperties, t.offerJailCards)}</div>
        <div><strong>Wants:</strong> ${formatTradeLeg(t.requestCashGrains, t.requestProperties, t.requestJailCards)}</div>
      </div>
      ${t.note ? `<div class="trade-item-note">"${escapeHtml(t.note)}"</div>` : ""}
      <div class="row-gap top-gap" data-trade-actions></div>
    `;
    const actBox = card.querySelector("[data-trade-actions]");
    if (isIncoming) {
      const accept = document.createElement("button");
      accept.className = "btn btn-success btn-sm";
      accept.textContent = "Accept";
      accept.addEventListener("click", () => sendAction({ type: "ACCEPT_TRADE", tradeId: t.id }));
      const reject = document.createElement("button");
      reject.className = "btn btn-danger btn-sm";
      reject.textContent = "Decline";
      reject.addEventListener("click", () => sendAction({ type: "REJECT_TRADE", tradeId: t.id }));
      actBox.append(accept, reject);
    } else if (isOutgoing) {
      const cancel = document.createElement("button");
      cancel.className = "btn btn-sm";
      cancel.textContent = "Cancel";
      cancel.addEventListener("click", () => sendAction({ type: "CANCEL_TRADE", tradeId: t.id }));
      actBox.appendChild(cancel);
    }
    panel.appendChild(card);
  }
}

function renderTradePropChecklist(containerEl, ownerPubkey, preselectedSpace = null) {
  const snap = state.snapshot;
  if (!snap) return;
  const props = snap.properties
    .filter((p) => p.ownerPubkey === ownerPubkey)
    .sort((a, b) => a.spaceIndex - b.spaceIndex);

  if (!props.length) {
    containerEl.innerHTML = `<div class="muted" style="font-size:0.75rem;color:#5c5b55;">No properties owned.</div>`;
    return;
  }

  containerEl.innerHTML = "";
  for (const p of props) {
    const sp = state.config.board[p.spaceIndex];
    const hasBuildings = groupHasHouses(snap.properties, sp.colorGroup);
    const barColor = sp.colorGroup ? `var(--c-${sp.colorGroup})` : sp.kind === "RAILROAD" ? "var(--c-RAILROAD)" : "var(--c-UTILITY)";
    const label = document.createElement("label");
    label.className = `trade-prop-option ${hasBuildings ? "disabled" : ""}`;
    if (hasBuildings) label.title = "Sell all houses in this color group before trading.";
    label.innerHTML = `
      <input type="checkbox" value="${p.spaceIndex}" ${hasBuildings ? "disabled" : ""} ${preselectedSpace === p.spaceIndex && !hasBuildings ? "checked" : ""} />
      <span class="trade-prop-bar" style="background:${barColor}"></span>
      <span style="flex:1;"><strong>${escapeHtml(sp.name)}</strong> ${p.mortgaged ? "(M)" : ""} ${hasBuildings ? "(houses)" : ""}</span>
      <span class="mono" style="font-size:0.69rem;color:#5b5954;">𝕄${sp.priceDollars}</span>
    `;
    containerEl.appendChild(label);
  }
}

function updateTradeCashHints() {
  const snap = state.snapshot;
  if (!snap) return;
  const gpd = BigInt(snap.room.grainsPerDollar);
  const offerD = Math.max(0, Math.floor(Number($("trade-offer-cash").value) || 0));
  const reqD = Math.max(0, Math.floor(Number($("trade-req-cash").value) || 0));
  $("trade-offer-cash-hint").textContent = `𝕄${offerD.toLocaleString()} (${(BigInt(offerD) * gpd).toLocaleString()} chip units)`;
  $("trade-req-cash-hint").textContent = `𝕄${reqD.toLocaleString()} (${(BigInt(reqD) * gpd).toLocaleString()} chip units)`;
}

function populateTradePartnerView(preselectedSpace = null) {
  const snap = state.snapshot;
  if (!snap) return;
  const me = snap.players.find((p) => p.pubkey === state.pubkey);
  const partner = snap.players.find((p) => p.pubkey === $("trade-partner-select").value);
  if (!me || !partner) return;

  $("trade-offer-heading").textContent = `You Offer (${me.displayName})`;
  $("trade-req-heading").textContent = `You Request (${partner.displayName})`;

  $("trade-offer-jail-wrap").classList.toggle("hidden", me.getOutOfJailCards <= 0);
  $("trade-req-jail-wrap").classList.toggle("hidden", partner.getOutOfJailCards <= 0);
  $("trade-offer-jail").value = "0";
  $("trade-offer-jail").max = String(me.getOutOfJailCards);
  $("trade-req-jail").value = "0";
  $("trade-req-jail").max = String(partner.getOutOfJailCards);

  renderTradePropChecklist($("trade-offer-props"), me.pubkey, null);
  renderTradePropChecklist($("trade-req-props"), partner.pubkey, preselectedSpace);
  updateTradeCashHints();
}

function openTradeModal(partnerPubkey = null, preselectedSpace = null) {
  const snap = state.snapshot;
  if (!snap) return;
  const others = snap.players.filter((p) => p.pubkey !== state.pubkey && !p.bankrupt && !p.conceded);
  if (!others.length) {
    toast("No active opponents available to trade with.", true);
    return;
  }
  const select = $("trade-partner-select");
  select.innerHTML = others
    .map((p) => `<option value="${escapeHtml(p.pubkey)}">${escapeHtml(p.displayName)} (${fmtMonopolyFromGrains(p.balanceGrains, snap.room.grainsPerDollar)})</option>`)
    .join("");
  if (partnerPubkey && others.some((p) => p.pubkey === partnerPubkey)) select.value = partnerPubkey;
  $("trade-offer-cash").value = "0";
  $("trade-req-cash").value = "0";
  $("trade-note-input").value = "";
  populateTradePartnerView(preselectedSpace);
  $("trade-modal").classList.remove("hidden");
}

function closeTradeModal() {
  $("trade-modal").classList.add("hidden");
}

/* ===========================================================
 * House Rules & Table Settings Modal
 * =========================================================== */
function openRulesModal() {
  updateSettingsUi();
  const snap = state.snapshot;
  const section = $("room-rules-section");
  if (!snap) {
    section.classList.add("hidden");
  } else {
    section.classList.remove("hidden");
    const isHost = snap.room.hostPubkey === state.pubkey;
    const canEdit = isHost && snap.room.status === "LOBBY";
    const statusPill = $("room-rules-status");
    statusPill.textContent = canEdit ? "Editable (Host)" : snap.room.status === "LOBBY" ? "Host Only" : "Locked";
    statusPill.className = canEdit ? "pill pill-gold" : "pill";
    $("btn-save-room-rules").classList.toggle("hidden", !canEdit);
    const rules = snap.room.houseRules || {};
    $("room-rules-toggles").querySelectorAll("input[data-rule]").forEach((el) => {
      const key = el.getAttribute("data-rule");
      el.checked = Boolean(rules[key]);
      el.disabled = !canEdit;
    });
  }
  $("rules-modal").classList.remove("hidden");
}

function closeRulesModal() {
  $("rules-modal").classList.add("hidden");
}

/* ===========================================================
 * Provably-Fair Client-Side Verifier (Web Crypto API)
 * =========================================================== */
function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function webSha256Hex(text) {
  const data = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return bytesToHex(new Uint8Array(hash));
}

async function webHmacSha256Bytes(keyHex, message) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(keyHex),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return new Uint8Array(sig);
}

async function verifyFairDieBrowser(serverSeed, clientSeed, nonce, dieIndex) {
  for (let round = 0; round < 32; round++) {
    const buf = await webHmacSha256Bytes(serverSeed, `${clientSeed}:roll:${nonce}:${dieIndex}:${round}`);
    for (let i = 0; i < buf.length; i++) {
      if (buf[i] < 252) return (buf[i] % 6) + 1;
    }
  }
  const buf = await webHmacSha256Bytes(serverSeed, `${clientSeed}:roll:${nonce}:${dieIndex}:fallback`);
  return (buf[0] % 6) + 1;
}

function openFairnessModal() {
  const snap = state.snapshot;
  if (!snap || !snap.room.fairness) return;
  const f = snap.room.fairness;
  $("fair-server-hash").textContent = f.serverSeedHash;
  $("fair-client-seed").textContent = f.clientSeed || "Locked when the match starts";
  $("fair-server-seed").textContent = f.revealed && f.serverSeed ? f.serverSeed : "Hidden until match finishes or is cancelled";
  $("btn-verify-fairness").classList.toggle("hidden", !f.revealed || !f.serverSeed || !f.clientSeed);
  $("fair-verify-result").classList.add("hidden");
  $("fair-roll-count").textContent = String((f.rolls || []).length);

  const termBox = $("fair-terminal-box");
  if (termBox) {
    if (f.revealed && f.serverSeed) {
      termBox.classList.remove("hidden");
      const shaCmd = `printf "%s" "${f.serverSeed}" | sha256sum`;
      $("fair-terminal-cmd").textContent = shaCmd;
      $("btn-copy-fair-cmd").onclick = () => copyText(shaCmd, "sha256sum command copied");
      const hmacWrap = $("fair-hmac-wrap");
      if (f.clientSeed && f.rolls && f.rolls.length > 0) {
        const lastRoll = f.rolls[f.rolls.length - 1];
        const hmacCmd = `printf "%s" "${f.clientSeed}:roll:${lastRoll.nonce}:0:0" | openssl dgst -sha256 -hmac "${f.serverSeed}"`;
        hmacWrap.classList.remove("hidden");
        $("fair-hmac-cmd").textContent = hmacCmd;
        $("btn-copy-fair-hmac").onclick = () => copyText(hmacCmd, "openssl HMAC command copied");
      } else {
        hmacWrap.classList.add("hidden");
      }
    } else {
      termBox.classList.add("hidden");
    }
  }

  const list = $("fair-rolls-list");
  if (!f.rolls || !f.rolls.length) {
    list.innerHTML = `<div class="muted small">No rolls recorded yet.</div>`;
  } else {
    const rows = f.rolls
      .slice()
      .reverse()
      .map((r) => {
        const p = snap.players.find((pl) => pl.pubkey === r.actorPubkey);
        return `<tr>
          <td class="mono">#${r.nonce}</td>
          <td>Turn ${r.turnNumber}</td>
          <td>${escapeHtml(p?.displayName || shortKey(r.actorPubkey))}</td>
          <td class="mono"><strong>${r.d1} + ${r.d2}</strong> (${r.d1 + r.d2})</td>
          <td class="mono" data-roll-status="${r.nonce}">–</td>
        </tr>`;
      })
      .join("");
    list.innerHTML = `<table><thead><tr><th>Nonce</th><th>Turn</th><th>Player</th><th>Roll</th><th>Check</th></tr></thead><tbody>${rows}</tbody></table>`;
  }
  $("fairness-modal").classList.remove("hidden");
}

function closeFairnessModal() {
  $("fairness-modal")?.classList.add("hidden");
}

async function runBrowserFairnessCheck() {
  const f = state.snapshot?.room?.fairness;
  if (!f || !f.serverSeed || !f.clientSeed) return;
  const resEl = $("fair-verify-result");
  resEl.className = "pill";
  resEl.textContent = "Checking…";
  resEl.classList.remove("hidden");

  try {
    const computedHash = await webSha256Hex(f.serverSeed);
    if (computedHash !== f.serverSeedHash) {
      resEl.className = "pill pill-bad";
      resEl.textContent = "Server seed hash mismatch";
      return;
    }
    let mismatches = 0;
    for (const r of f.rolls || []) {
      const d1 = await verifyFairDieBrowser(f.serverSeed, f.clientSeed, r.nonce, 0);
      const d2 = await verifyFairDieBrowser(f.serverSeed, f.clientSeed, r.nonce, 1);
      const ok = d1 === r.d1 && d2 === r.d2;
      if (!ok) mismatches += 1;
      const cell = $("fair-rolls-list").querySelector(`[data-roll-status="${r.nonce}"]`);
      if (cell) {
        cell.textContent = ok ? "OK" : `EXP ${d1}+${d2}`;
        cell.style.color = ok ? "#93dbb2" : "#eba0a0";
      }
    }
    if (mismatches === 0) {
      resEl.className = "pill pill-ok";
      resEl.textContent = `Verified (${(f.rolls || []).length} rolls match)`;
    } else {
      resEl.className = "pill pill-bad";
      resEl.textContent = `${mismatches} roll mismatch(es)`;
    }
  } catch (err) {
    resEl.className = "pill pill-bad";
    resEl.textContent = err.message || "Verification failed";
  }
}

/* ===========================================================
 * Property Title-Deed Modal
 * =========================================================== */
function openDeedModal(spaceIndex) {
  if (!state.snapshot || !state.config) return;
  state.inspectedSpaceIndex = spaceIndex;
  renderDeedModal(spaceIndex);
  $("deed-modal").classList.remove("hidden");
}

function closeDeedModal() {
  state.inspectedSpaceIndex = null;
  $("deed-modal").classList.add("hidden");
}

function renderDeedModal(spaceIndex) {
  const snap = state.snapshot;
  const sp = state.config.board[spaceIndex];
  if (!snap || !sp) return;

  const { room, players, properties } = snap;
  const gpd = BigInt(room.grainsPerDollar);
  const prop = properties.find((p) => p.spaceIndex === sp.index) || null;
  const ownerIdx = prop ? players.findIndex((p) => p.pubkey === prop.ownerPubkey) : -1;
  const owner = ownerIdx >= 0 ? players[ownerIdx] : null;
  const current = players[room.currentTurnIndex];
  const isMyTurn = room.status === "ACTIVE" && current && current.pubkey === state.pubkey && !current.bankrupt && !current.conceded;
  const isMine = prop && prop.ownerPubkey === state.pubkey;
  const isPendingBuy = isMyTurn && room.turnPhase === "BUY_OR_PASS" && room.pendingSpaceIndex === sp.index;

  const fmtD = (d) => `𝕄${d}`;
  const fmtDG = (d) => fmtGrainsShort(dollarsToGrainsStr(d, gpd));
  const container = $("deed-modal-content");

  if (sp.kind !== "PROPERTY" && sp.kind !== "RAILROAD" && sp.kind !== "UTILITY") {
    const descMap = {
      GO: room.houseRules?.doubleOnGo
        ? `Pass GO to collect <strong>𝕄200</strong>. Land directly on GO to collect <strong>𝕄400</strong> (${fmtDG(400)}).`
        : `Pass or land on GO to collect <strong>𝕄200</strong> (${fmtDG(200)}) from the Bank.`,
      JAIL: `Just visiting is free. If sent to Jail, roll doubles within 3 turns, pay a <strong>𝕄50</strong> (${fmtDG(50)}) fine, or use a Get Out of Jail Free card.`,
      FREE_PARKING: room.houseRules?.freeParkingPot
        ? `Free Parking Pot is active. Current jackpot: <strong>${fmtMonopolyFromGrains(room.freeParkingPotGrains, gpd)}</strong> (${fmtGrainsShort(room.freeParkingPotGrains)}).`
        : `A neutral resting space. Enable Free Parking Jackpot in House Rules to collect taxes and fines here.`,
      GO_TO_JAIL: `Go directly to Jail. Do not pass GO, do not collect 𝕄200.`,
      CHANCE: `Draw the top card from the <strong>Chance</strong> deck. If it moves you onto another card space, that space also triggers.`,
      COMMUNITY_CHEST: `Draw the top card from the <strong>Community Chest</strong> deck and follow its instructions immediately.`,
      TAX: `Pay <strong>𝕄${sp.taxDollars}</strong> (${fmtDG(sp.taxDollars)}) ${room.houseRules?.freeParkingPot ? "into the Free Parking pot." : "to the Bank."}`,
    };
    container.innerHTML = `
      <div class="deed-card">
        <div class="deed-inner">
          <div class="deed-header header-SPECIAL">
            <div class="deed-kicker">Space #${sp.index}</div>
            <h2 id="deed-modal-title" class="deed-title">${escapeHtml(sp.name)}</h2>
          </div>
          <div class="deed-icon-center">${getSpaceIconSvg(sp)}</div>
          <div class="deed-special-desc">${descMap[sp.kind] || ""}</div>
        </div>
      </div>
    `;
    return;
  }

  const headerClass = sp.colorGroup
    ? `color-${sp.colorGroup} header-${sp.colorGroup}`
    : sp.kind === "RAILROAD" ? "header-RAILROAD" : "header-UTILITY";
  const kicker = sp.kind === "PROPERTY" ? "Title Deed" : sp.kind === "RAILROAD" ? "Relay Railroad" : "Public Utility";
  const hasMonopoly = sp.kind === "PROPERTY" && prop ? ownsFullColorGroup(properties, prop.ownerPubkey, sp.colorGroup) : false;

  const ownerBadge = owner
    ? `<span style="display:inline-flex;align-items:center;gap:5px;">${renderTokenBadge(ownerIdx, false, "list-token")}<strong>${escapeHtml(owner.displayName)}</strong>${hasMonopoly ? ` <span class="pill" style="background:#efe3c2;color:#18191c;border-color:#b48a3e;">SET</span>` : ""}</span>`
    : `<strong style="color:#316c4d;">Available</strong>`;

  let bodyHtml = "";
  if (sp.kind === "PROPERTY" && sp.rentDollars) {
    const [base, h1, h2, h3, h4, hotel] = sp.rentDollars;
    const activeTier = prop && !prop.mortgaged ? (prop.houses > 0 ? prop.houses : hasMonopoly ? -1 : 0) : -99;
    bodyHtml = `
      <table class="deed-rent-table">
        <tbody>
          <tr class="${activeTier === 0 ? "tier-active" : ""}"><td>Rent (Unimproved)</td><td>${fmtD(base)}</td></tr>
          <tr class="${activeTier === -1 ? "tier-active" : ""}"><td>Color Set (2×)</td><td>${fmtD(base * 2)}</td></tr>
          <tr class="${activeTier === 1 ? "tier-active" : ""}"><td>With 1 House</td><td>${fmtD(h1)}</td></tr>
          <tr class="${activeTier === 2 ? "tier-active" : ""}"><td>With 2 Houses</td><td>${fmtD(h2)}</td></tr>
          <tr class="${activeTier === 3 ? "tier-active" : ""}"><td>With 3 Houses</td><td>${fmtD(h3)}</td></tr>
          <tr class="${activeTier === 4 ? "tier-active" : ""}"><td>With 4 Houses</td><td>${fmtD(h4)}</td></tr>
          <tr class="${activeTier === 5 ? "tier-active" : ""}"><td>With Hotel</td><td>${fmtD(hotel)}</td></tr>
        </tbody>
      </table>
      <div class="deed-subnote">
        ${room.houseRules?.evenBuildRequired ? "Even building required." : "Free building enabled."}
        𝕄1 = ${Number(gpd).toLocaleString()} gr.
      </div>
    `;
  } else if (sp.kind === "RAILROAD") {
    const rrOwned = prop
      ? RAILROAD_SPACES.filter((i) => properties.some((p) => p.spaceIndex === i && p.ownerPubkey === prop.ownerPubkey && !p.mortgaged)).length
      : 0;
    bodyHtml = `
      <div class="deed-icon-center">${ICON_RAILROAD}</div>
      <table class="deed-rent-table">
        <tbody>
          <tr class="${rrOwned === 1 ? "tier-active" : ""}"><td>1 Railroad owned</td><td>𝕄25</td></tr>
          <tr class="${rrOwned === 2 ? "tier-active" : ""}"><td>2 Railroads owned</td><td>𝕄50</td></tr>
          <tr class="${rrOwned === 3 ? "tier-active" : ""}"><td>3 Railroads owned</td><td>𝕄100</td></tr>
          <tr class="${rrOwned === 4 ? "tier-active" : ""}"><td>4 Railroads owned</td><td>𝕄200</td></tr>
        </tbody>
      </table>
    `;
  } else if (sp.kind === "UTILITY") {
    const utOwned = prop
      ? UTILITY_SPACES.filter((i) => properties.some((p) => p.spaceIndex === i && p.ownerPubkey === prop.ownerPubkey && !p.mortgaged)).length
      : 0;
    bodyHtml = `
      <div class="deed-icon-center">${getSpaceIconSvg(sp)}</div>
      <table class="deed-rent-table">
        <tbody>
          <tr class="${utOwned === 1 ? "tier-active" : ""}"><td>1 Utility owned</td><td>4× dice</td></tr>
          <tr class="${utOwned === 2 ? "tier-active" : ""}"><td>2 Utilities owned</td><td>10× dice</td></tr>
        </tbody>
      </table>
      <div class="deed-subnote">Multiplied by dice roll, at ${Number(gpd).toLocaleString()} gr per 𝕄.</div>
    `;
  }

  const mortgageDollars = Math.floor(sp.priceDollars / 2);
  const unmortgageDollars = Math.ceil((sp.priceDollars / 2) * 1.1);

  container.innerHTML = `
    <div class="deed-card">
      <div class="deed-inner">
        ${prop && prop.mortgaged ? `<div class="deed-mortgaged-stamp">MORTGAGED</div>` : ""}
        <div class="deed-header ${headerClass}">
          <div class="deed-kicker">${kicker} · #${sp.index}</div>
          <h2 id="deed-modal-title" class="deed-title">${escapeHtml(sp.name)}</h2>
        </div>

        <div class="deed-status-row">
          <span>Owner: ${ownerBadge}</span>
          ${prop && prop.houses > 0 ? `<span class="pill" style="background:#316c4d;color:#faf8f3;border:none;">${prop.houses === 5 ? "HOTEL" : `${prop.houses}H`}</span>` : ""}
        </div>

        ${
          sp.colorGroup
            ? `<div class="deed-set-row">
                 ${COLOR_GROUPS[sp.colorGroup]
                   .map((idx) => {
                     const sib = state.config.board[idx];
                     const sibProp = properties.find((p) => p.spaceIndex === idx);
                     const sibSeat = sibProp ? players.findIndex((p) => p.pubkey === sibProp.ownerPubkey) : -1;
                     const dotColor = sibSeat >= 0 ? TOKEN_COLORS[sibSeat % TOKEN_COLORS.length] : "transparent";
                     return `<button type="button" class="deed-set-chip ${idx === sp.index ? "is-current" : ""}" data-jump="${idx}" title="${escapeHtml(sib.name)}">
                       <span class="deed-set-owner-dot" style="background:${dotColor}"></span>
                       ${escapeHtml(sib.name.split(" ")[0])}
                     </button>`;
                   })
                   .join("")}
               </div>`
            : ""
        }

        ${
          !prop
            ? `<div class="deed-price-banner">
                 <div class="deed-econ-label">Purchase Price</div>
                 <strong>𝕄${sp.priceDollars}</strong>
                 <div class="deed-econ-grains">${fmtGrains(dollarsToGrainsStr(sp.priceDollars, gpd))}</div>
               </div>`
            : ""
        }

        ${bodyHtml}

        <div class="deed-econ-grid">
          <div class="deed-econ-box">
            <div class="deed-econ-label">Mortgage</div>
            <div class="deed-econ-val">𝕄${mortgageDollars}</div>
            <div class="deed-econ-grains">${fmtDG(mortgageDollars)}</div>
          </div>
          <div class="deed-econ-box">
            <div class="deed-econ-label">Unmortgage (+10%)</div>
            <div class="deed-econ-val">𝕄${unmortgageDollars}</div>
            <div class="deed-econ-grains">${fmtDG(unmortgageDollars)}</div>
          </div>
          ${
            sp.houseCostDollars
              ? `<div class="deed-econ-box" style="grid-column: 1 / -1;">
                   <div class="deed-econ-label">House / Hotel Cost</div>
                   <div class="deed-econ-val">𝕄${sp.houseCostDollars} · ${fmtDG(sp.houseCostDollars)}</div>
                 </div>`
              : ""
          }
        </div>

        <div id="deed-card-actions" class="deed-actions hidden"></div>
      </div>
    </div>
  `;

  const actionsEl = container.querySelector("#deed-card-actions");
  container.querySelectorAll("[data-jump]").forEach((btn) => {
    btn.addEventListener("click", () => openDeedModal(Number(btn.getAttribute("data-jump"))));
  });
  const addBtn = (label, cls, onClick, disabled = false) => {
    const b = document.createElement("button");
    b.className = cls;
    b.textContent = label;
    b.disabled = disabled;
    b.addEventListener("click", onClick);
    actionsEl.appendChild(b);
    actionsEl.classList.remove("hidden");
  };

  const me = players.find((p) => p.pubkey === state.pubkey);
  const amActivePlayer = Boolean(room.status === "ACTIVE" && me && !me.bankrupt && !me.conceded);
  const canDevelopPhase = isMyTurn && (room.turnPhase === "ROLL" || room.turnPhase === "END_TURN");

  if (isPendingBuy) {
    const cost = BigInt(sp.priceDollars) * gpd;
    const canAfford = me && BigInt(me.balanceGrains) >= cost;
    addBtn(
      canAfford ? `Buy · 𝕄${sp.priceDollars}` : `Need ${fmtMonopolyFromGrains(cost.toString(), gpd)}`,
      "btn btn-primary",
      async () => {
        await sendAction({ type: "BUY" });
        closeDeedModal();
      },
      !canAfford,
    );
    addBtn(room.houseRules?.auctionsOnPass ? "Pass (Auction)" : "Pass", "btn", async () => {
      await sendAction({ type: "PASS" });
      closeDeedModal();
    });
  } else if (isMine && amActivePlayer) {
    if (canDevelopPhase && sp.kind === "PROPERTY" && !prop.mortgaged && prop.houses < 5) {
      const buildCostGr = BigInt(sp.houseCostDollars || 0) * gpd;
      const canBuild =
        canBuildHouseNow(properties, prop, sp, me.pubkey, room.houseRules?.evenBuildRequired) &&
        BigInt(me.balanceGrains || "0") >= buildCostGr;
      addBtn(
        prop.houses === 4 ? `Build Hotel (𝕄${sp.houseCostDollars})` : `Build House (𝕄${sp.houseCostDollars})`,
        "btn btn-success",
        () => sendAction({ type: "BUILD_HOUSE", spaceIndex: sp.index }),
        !canBuild,
      );
      // Bulk build across the entire color set (1 level up on all properties at minHouses)
      const groupIndices = COLOR_GROUPS[sp.colorGroup] || [];
      const groupProps = groupIndices.map((idx) => properties.find((p) => p.spaceIndex === idx)).filter(Boolean);
      const ownsAllSet = groupProps.length === groupIndices.length && groupProps.every((p) => p.ownerPubkey === me.pubkey && !p.mortgaged);
      if (ownsAllSet) {
        const minH = Math.min(...groupProps.map((p) => p.houses));
        const targets = groupProps.filter((p) => p.houses === minH);
        const setCostDollars = (sp.houseCostDollars || 0) * targets.length;
        const setCostGr = BigInt(setCostDollars) * gpd;
        if (targets.length > 1 && minH < 5) {
          addBtn(
            minH === 4 ? `Bulk Hotels ×${targets.length} (𝕄${setCostDollars})` : `Bulk Build ×${targets.length} (𝕄${setCostDollars})`,
            "btn btn-success",
            () => sendAction({ type: "BUILD_SET", spaceIndex: sp.index }),
            BigInt(me.balanceGrains || "0") < setCostGr,
          );
        }
      }
    }
    if (prop.houses > 0) {
      const canSell = canSellHouseNow(properties, prop, sp, room.houseRules?.evenBuildRequired);
      addBtn(
        `Sell (+𝕄${Math.floor(sp.houseCostDollars / 2)})`,
        "btn",
        () => sendAction({ type: "SELL_HOUSE", spaceIndex: sp.index }),
        !canSell,
      );
      const groupIndices = COLOR_GROUPS[sp.colorGroup] || [];
      const groupProps = groupIndices.map((idx) => properties.find((p) => p.spaceIndex === idx)).filter((p) => p && p.ownerPubkey === me.pubkey);
      const maxH = groupProps.length ? Math.max(...groupProps.map((p) => p.houses)) : 0;
      const sellTargets = groupProps.filter((p) => p.houses === maxH);
      if (sellTargets.length > 1 && maxH > 0) {
        const setRefund = Math.floor((sp.houseCostDollars || 0) / 2) * sellTargets.length;
        addBtn(
          `Bulk Sell ×${sellTargets.length} (+𝕄${setRefund})`,
          "btn",
          () => sendAction({ type: "SELL_SET", spaceIndex: sp.index }),
        );
      }
    }
    if (prop.mortgaged) {
      if (canDevelopPhase) {
        const unmortGr = BigInt(unmortgageDollars) * gpd;
        const canUnmort = BigInt(me.balanceGrains || "0") >= unmortGr;
        addBtn(
          `Unmortgage (𝕄${unmortgageDollars})`,
          "btn btn-primary",
          () => sendAction({ type: "UNMORTGAGE", spaceIndex: sp.index }),
          !canUnmort,
        );
      }
    } else {
      const hasGroupBldgs = groupHasHouses(properties, sp.colorGroup);
      addBtn(
        `Mortgage (+𝕄${mortgageDollars})`,
        "btn btn-danger",
        () => sendAction({ type: "MORTGAGE", spaceIndex: sp.index }),
        hasGroupBldgs,
      );
    }
  } else if (prop && owner && !isMine && amActivePlayer) {
    const hasBuildings = groupHasHouses(properties, sp.colorGroup);
    addBtn(
      hasBuildings ? "Has Buildings" : `Trade with ${owner.displayName}`,
      "btn btn-primary",
      () => {
        closeDeedModal();
        openTradeModal(owner.pubkey, sp.index);
      },
      hasBuildings,
    );
  }
}

function renderSettlement() {
  const snap = state.snapshot;
  if (!snap) return;
  const { room, players } = snap;
  const winner = room.winnerPubkey
    ? players.find((p) => p.pubkey === room.winnerPubkey)
    : null;
  const titleEl = $("settlement-winner-title");
  const subEl = $("settlement-winner-sub");
  if (titleEl && subEl) {
    if (room.status === "CANCELLED") {
      titleEl.textContent = "Match Cancelled";
      subEl.textContent = "Full buy-in refunds issued for all confirmed seats.";
    } else if (winner) {
      titleEl.textContent = `${winner.displayName} Wins`;
      const nw = fmtMonopolyFromGrains(winner.netWorthGrains, room.grainsPerDollar);
      subEl.textContent = `Turn #${room.turnNumber} · Final net worth ${nw} (board score) · Real buy-in pool: ${fmtGrains(room.poolGrains)}`;
    } else {
      titleEl.textContent = "Match Finished";
      subEl.textContent = `Turn #${room.turnNumber} · Pool conserved at ${fmtGrains(room.poolGrains)}`;
    }
  }
  const toggleBtn = $("btn-toggle-final-board");
  if (toggleBtn) toggleBtn.textContent = state.showFinalBoard ? "Hide Final Board" : "View Final Board";

  const rows = snap.settlements
    .map((s) => {
      const p = players.find((pl) => pl.pubkey === s.pubkey);
      const nameLabel = p ? `<strong>${escapeHtml(p.displayName)}</strong> <span class="mono muted small">(${shortKey(s.pubkey)})</span>` : `<span class="mono">${shortKey(s.pubkey)}</span>`;
      return `
      <tr>
        <td>${nameLabel}</td>
        <td>${escapeHtml(s.payoutType)}</td>
        <td class="mono">${fmtGrains(s.amountGrains)}</td>
        <td><span class="pill ${s.status === "CONFIRMED" ? "pill-ok" : s.status === "CLAIMED" ? "pill-gold" : ""}">${escapeHtml(s.status === "CLAIMED" ? "ISSUED (SCAN QR)" : s.status)}</span></td>
        <td class="mono small">${escapeHtml(s.method || "–")}</td>
      </tr>`;
    })
    .join("");
  $("settlement-table").innerHTML = `<table><thead><tr><th>Player</th><th>Type</th><th>Payout</th><th>Status</th><th>Method</th></tr></thead><tbody>${rows}</tbody></table>`;

  const mine = state.mySettlement;
  const claimBox = $("my-claim-box");
  const copyBtn = $("btn-copy-claim-note");
  const claimQr = $("claim-qr");
  const meltInput = $("melt-address-input");
  const scrumpleBtn = $("btn-scrumple-addr");
  if (scrumpleBtn) {
    scrumpleBtn.classList.toggle("hidden", typeof window.scruple === "undefined");
  }
  if (meltInput && !meltInput.value) {
    const savedAddr = state.scrumpleAddress || localStorage.getItem("scrupoly_payout_addr");
    if (savedAddr) meltInput.value = savedAddr;
  }
  if (!mine || BigInt(mine.amountGrains) === 0n) {
    claimBox.classList.add("hidden");
    copyBtn?.classList.add("hidden");
    claimQr?.classList.add("hidden");
    return;
  }
  claimBox.classList.remove("hidden");
  $("my-claim-info").textContent = `Your ${mine.payoutType}: ${fmtGrains(mine.amountGrains)} · Status: ${mine.status}`;
  const done = mine.status === "CLAIMED" || mine.status === "CONFIRMED" || mine.status === "MELT_PENDING";
  $("btn-claim-note").disabled = done;
  $("btn-claim-melt").disabled = done;
  if (mine.bearerNote) {
    $("claim-result").textContent = `Bearer note (scan QR or copy into your Scruple wallet): ${mine.bearerNote}`;
    copyBtn?.classList.remove("hidden");
    if (claimQr) {
      claimQr.src = `/api/qr?text=${encodeURIComponent(mine.bearerNote)}`;
      claimQr.classList.remove("hidden");
    }
  } else if (mine.txid) {
    $("claim-result").textContent = `Melt txid: ${mine.txid} (${mine.status})`;
    copyBtn?.classList.add("hidden");
    claimQr?.classList.add("hidden");
  } else if (mine.status === "MELT_PENDING" && mine.mintQuoteId) {
    $("claim-result").textContent = `Melt pending (${mine.mintQuoteId}) — waiting for L1 confirmations.`;
    copyBtn?.classList.add("hidden");
    claimQr?.classList.add("hidden");
  } else {
    $("claim-result").textContent = "";
    copyBtn?.classList.add("hidden");
    claimQr?.classList.add("hidden");
  }
}

async function sendAction(payload) {
  try {
    state.snapshot = await api(`/api/rooms/${encodeURIComponent(state.snapshot.room.code)}/action`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    renderRoom();
    if (state.snapshot.room.status === "FINISHED" || state.snapshot.room.status === "CANCELLED") {
      await fetchMySettlement(state.snapshot.room.code);
    }
  } catch (err) {
    toast(err.message, true);
  }
}

// ---- Wire up buttons & modals ----
$("btn-login").addEventListener("click", loginNip07);
$("btn-login-hero").addEventListener("click", loginNip07);
$("btn-logout").addEventListener("click", logout);

$("btn-open-settings").addEventListener("click", openRulesModal);
$("btn-room-rules").addEventListener("click", openRulesModal);
$("btn-room-fairness")?.addEventListener("click", openFairnessModal);
$("btn-close-fairness")?.addEventListener("click", closeFairnessModal);
$("btn-verify-fairness")?.addEventListener("click", runBrowserFairnessCheck);
$("fairness-modal")?.addEventListener("click", (e) => {
  if (e.target === $("fairness-modal")) closeFairnessModal();
});
$("btn-close-rules").addEventListener("click", closeRulesModal);
$("rules-modal").addEventListener("click", (e) => {
  if (e.target === $("rules-modal")) closeRulesModal();
});

$("setting-anim-speed").addEventListener("change", (e) => {
  state.animSpeed = e.target.value;
  localStorage.setItem("satsopoly_speed", state.animSpeed);
});
$("setting-auto-open").addEventListener("change", (e) => {
  state.autoOpenMode = e.target.value;
  localStorage.setItem("satsopoly_auto_open", state.autoOpenMode);
});
$("setting-payment-fx").addEventListener("change", (e) => {
  state.paymentFx = e.target.checked;
  localStorage.setItem("satsopoly_payment_fx", state.paymentFx ? "on" : "off");
});
$("setting-sfx").addEventListener("change", (e) => {
  state.sfxEnabled = e.target.checked;
  localStorage.setItem("satsopoly_sfx", state.sfxEnabled ? "on" : "off");
  updateSettingsUi();
});

$("btn-sound-toggle").addEventListener("click", () => {
  state.sfxEnabled = !state.sfxEnabled;
  localStorage.setItem("satsopoly_sfx", state.sfxEnabled ? "on" : "off");
  updateSettingsUi();
  if (state.sfxEnabled) sfx.hop();
});

$("btn-board-zoom-out").addEventListener("click", () => stepBoardZoom(-1));
$("btn-board-zoom-in").addEventListener("click", () => stepBoardZoom(1));
$("btn-board-zoom-fit").addEventListener("click", () => {
  state.boardScale = "fit";
  localStorage.setItem("satsopoly_board_scale", "fit");
  applyBoardScale();
});

$("btn-save-room-rules").addEventListener("click", async () => {
  if (!state.snapshot) return;
  const patch = {};
  $("room-rules-toggles").querySelectorAll("input[data-rule]").forEach((el) => {
    patch[el.getAttribute("data-rule")] = el.checked;
  });
  try {
    state.snapshot = await api(`/api/rooms/${encodeURIComponent(state.snapshot.room.code)}/rules`, {
      method: "POST",
      body: JSON.stringify(patch),
    });
    renderRoom();
    closeRulesModal();
    toast("House rules updated.");
  } catch (err) {
    toast(err.message, true);
  }
});

function jumpToTradesCard() {
  const card = $("trades-card");
  if (!card) return;
  card.scrollIntoView({ behavior: "smooth", block: "center" });
  card.classList.add("trade-flash");
  setTimeout(() => card.classList.remove("trade-flash"), 1600);
}

$("header-trade-pill")?.addEventListener("click", jumpToTradesCard);

$("btn-open-trade").addEventListener("click", () => openTradeModal());
$("btn-close-trade").addEventListener("click", closeTradeModal);
$("btn-cancel-trade-modal").addEventListener("click", closeTradeModal);
$("trade-modal").addEventListener("click", (e) => {
  if (e.target === $("trade-modal")) closeTradeModal();
});
$("trade-partner-select").addEventListener("change", () => populateTradePartnerView(null));
$("trade-offer-cash").addEventListener("input", updateTradeCashHints);
$("trade-req-cash").addEventListener("input", updateTradeCashHints);
$("btn-submit-trade").addEventListener("click", async () => {
  const snap = state.snapshot;
  if (!snap) return;
  const gpd = BigInt(snap.room.grainsPerDollar);
  const offerD = Math.max(0, Math.floor(Number($("trade-offer-cash").value) || 0));
  const reqD = Math.max(0, Math.floor(Number($("trade-req-cash").value) || 0));
  const offerProperties = Array.from($("trade-offer-props").querySelectorAll("input:checked")).map((el) => Number(el.value));
  const requestProperties = Array.from($("trade-req-props").querySelectorAll("input:checked")).map((el) => Number(el.value));
  try {
    state.snapshot = await api(`/api/rooms/${encodeURIComponent(snap.room.code)}/action`, {
      method: "POST",
      body: JSON.stringify({
        type: "PROPOSE_TRADE",
        toPubkey: $("trade-partner-select").value,
        offerCashGrains: (BigInt(offerD) * gpd).toString(),
        offerProperties,
        offerJailCards: Math.max(0, Math.floor(Number($("trade-offer-jail").value) || 0)),
        requestCashGrains: (BigInt(reqD) * gpd).toString(),
        requestProperties,
        requestJailCards: Math.max(0, Math.floor(Number($("trade-req-jail").value) || 0)),
        note: $("trade-note-input").value.trim(),
      }),
    });
    closeTradeModal();
    renderRoom();
    toast("Trade offer sent.");
  } catch (err) {
    toast(err.message, true);
  }
});

$("btn-close-deed").addEventListener("click", closeDeedModal);
$("btn-deed-prev").addEventListener("click", () => {
  if (state.inspectedSpaceIndex === null || !state.config) return;
  openDeedModal((state.inspectedSpaceIndex + 39) % 40);
});
$("btn-deed-next").addEventListener("click", () => {
  if (state.inspectedSpaceIndex === null || !state.config) return;
  openDeedModal((state.inspectedSpaceIndex + 1) % 40);
});
$("deed-modal").addEventListener("click", (e) => {
  if (e.target === $("deed-modal")) closeDeedModal();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (!$("fairness-modal")?.classList.contains("hidden")) closeFairnessModal();
    else if (!$("rules-modal").classList.contains("hidden")) closeRulesModal();
    else if (!$("trade-modal").classList.contains("hidden")) closeTradeModal();
    else if (!$("deed-modal").classList.contains("hidden")) closeDeedModal();
    return;
  }
  if ($("deed-modal").classList.contains("hidden")) return;
  if (e.key === "ArrowLeft" && state.inspectedSpaceIndex !== null) {
    openDeedModal((state.inspectedSpaceIndex + 39) % 40);
  }
  if (e.key === "ArrowRight" && state.inspectedSpaceIndex !== null) {
    openDeedModal((state.inspectedSpaceIndex + 1) % 40);
  }
});

$("btn-create-room").addEventListener("click", async () => {
  try {
    const houseRules = {
      autoOpenDeed: $("rule-create-autoOpenDeed").checked,
      freeParkingPot: $("rule-create-freeParkingPot").checked,
      doubleOnGo: $("rule-create-doubleOnGo").checked,
      doublesExtraRoll: $("rule-create-doublesExtraRoll").checked,
      noRentInJail: $("rule-create-noRentInJail").checked,
      evenBuildRequired: $("rule-create-evenBuildRequired").checked,
      auctionsOnPass: $("rule-create-auctionsOnPass").checked,
    };
    const snap = await api("/api/rooms", {
      method: "POST",
      body: JSON.stringify({
        displayName: $("create-name").value.trim(),
        roomName: $("create-room-name")?.value.trim() || "",
        buyInGrains: $("create-buyin").value.trim(),
        maxPlayers: Number($("create-max").value),
        houseRules,
      }),
    });
    state.snapshot = snap;
    setUrlRoom(snap.room.code);
    connectSse(snap.room.code);
    updateViews();
    renderRoom();
  } catch (err) {
    toast(err.message, true);
  }
});

$("btn-join-room").addEventListener("click", async () => {
  try {
    const snap = await api("/api/rooms/join", {
      method: "POST",
      body: JSON.stringify({
        code: $("join-code").value.trim().toUpperCase(),
        displayName: $("join-name").value.trim(),
      }),
    });
    state.snapshot = snap;
    setUrlRoom(snap.room.code);
    connectSse(snap.room.code);
    updateViews();
    renderRoom();
  } catch (err) {
    toast(err.message, true);
  }
});

$("btn-copy-code").addEventListener("click", async () => {
  await navigator.clipboard.writeText(state.snapshot.room.code);
  toast(`Copied room code ${state.snapshot.room.code}`);
});

$("btn-copy-link").addEventListener("click", async () => {
  const link = `${window.location.origin}/?room=${encodeURIComponent(state.snapshot.room.code)}`;
  await navigator.clipboard.writeText(link);
  toast(`Copied shareable link for ${state.snapshot.room.code}`);
});

$("btn-room-qr")?.addEventListener("click", () => {
  const box = $("room-qr-box");
  if (!box || !state.snapshot?.room?.code) return;
  const hidden = box.classList.toggle("hidden");
  if (!hidden) {
    const link = `${window.location.origin}/?room=${encodeURIComponent(state.snapshot.room.code)}`;
    $("room-qr-img").src = `/api/qr?text=${encodeURIComponent(link)}`;
    $("room-qr-url").textContent = link;
  }
});

$("btn-leave-lobby")?.addEventListener("click", async () => {
  const snap = state.snapshot;
  if (!snap) return;
  const me = snap.players.find((p) => p.pubkey === state.pubkey);
  if (me?.buyInStatus === "CONFIRMED") {
    const ok = window.confirm("Leave this lobby? Your confirmed buy-in will be refunded for you to claim.");
    if (!ok) return;
  }
  await sendAction({ type: "LEAVE_LOBBY" });
  if (state.snapshot?.room?.status === "LOBBY") {
    await fetchMySettlement(state.snapshot.room.code);
    renderRoom();
  }
});

$("btn-leave-room").addEventListener("click", async () => {
  if (state.eventSource) {
    state.eventSource.close();
    state.eventSource = null;
  }
  resetBoardAnimState();
  setUrlRoom(null);
  state.snapshot = null;
  state.mySettlement = null;
  state.showFinalBoard = false;
  $("sse-pill")?.classList.add("hidden");
  closeDeedModal();
  closeTradeModal();
  closeRulesModal();
  if (state.pubkey) await loadMyRooms();
  await loadPublicRooms();
  updateViews();
});

$("btn-refresh-public-auth").addEventListener("click", loadPublicRooms);
$("btn-refresh-public-home").addEventListener("click", loadPublicRooms);

$("btn-request-quote").addEventListener("click", async () => {
  try {
    const res = await api(`/api/rooms/${encodeURIComponent(state.snapshot.room.code)}/deposit/quote`, {
      method: "POST",
    });
    state.snapshot = res.snapshot;
    renderRoom();
    toast("Deposit quote created.");
  } catch (err) {
    toast(err.message, true);
  }
});

$("btn-confirm-quote").addEventListener("click", async () => {
  try {
    state.snapshot = await api(`/api/rooms/${encodeURIComponent(state.snapshot.room.code)}/deposit/confirm-quote`, {
      method: "POST",
      body: JSON.stringify({ simulatePay: false }),
    });
    renderRoom();
    toast("Buy-in minted, swapped, and confirmed.");
  } catch (err) {
    toast(err.message, true);
  }
});

$("btn-sim-pay-confirm").addEventListener("click", async () => {
  try {
    state.snapshot = await api(`/api/rooms/${encodeURIComponent(state.snapshot.room.code)}/deposit/confirm-quote`, {
      method: "POST",
      body: JSON.stringify({ simulatePay: true }),
    });
    renderRoom();
    toast("Mock deposit paid, minted, swapped, and confirmed.");
  } catch (err) {
    toast(err.message, true);
  }
});

$("btn-submit-note").addEventListener("click", async () => {
  try {
    state.snapshot = await api(`/api/rooms/${encodeURIComponent(state.snapshot.room.code)}/deposit/note`, {
      method: "POST",
      body: JSON.stringify({ bearerNote: $("direct-note-input").value.trim() }),
    });
    $("direct-note-input").value = "";
    renderRoom();
    toast("Bearer note swapped and buy-in confirmed.");
  } catch (err) {
    if (err.data && err.data.refundBearerNote) {
      $("direct-note-input").value = err.data.refundBearerNote;
      window.prompt(
        `Your note did not match the buy-in. Copy this refund note (${err.data.refundAmountGrains} grains):`,
        err.data.refundBearerNote,
      );
    }
    toast(err.message, true);
  }
});

$("btn-start-game").addEventListener("click", async () => {
  try {
    state.snapshot = await api(`/api/rooms/${encodeURIComponent(state.snapshot.room.code)}/start`, { method: "POST" });
    renderRoom();
  } catch (err) {
    toast(err.message, true);
  }
});

$("btn-cancel-lobby").addEventListener("click", async () => {
  if (!window.confirm("Cancel this lobby and refund all confirmed buy-ins?")) return;
  try {
    state.snapshot = await api(`/api/rooms/${encodeURIComponent(state.snapshot.room.code)}/cancel`, { method: "POST" });
    renderRoom();
    await fetchMySettlement(state.snapshot.room.code);
  } catch (err) {
    toast(err.message, true);
  }
});

$("btn-toggle-final-board")?.addEventListener("click", () => {
  state.showFinalBoard = !state.showFinalBoard;
  renderRoom();
});

$("btn-copy-quote-addr")?.addEventListener("click", () => {
  const addr = $("quote-address")?.textContent?.trim();
  if (addr) copyText(addr, "Deposit address copied");
});

$("btn-paste-note")?.addEventListener("click", async () => {
  try {
    const txt = await navigator.clipboard.readText();
    if (txt) {
      $("direct-note-input").value = txt.trim();
      toast("Pasted note from clipboard");
    }
  } catch {
    toast("Clipboard paste blocked — paste manually with Ctrl+V", true);
  }
});

$("btn-copy-claim-note")?.addEventListener("click", async () => {
  if (!state.mySettlement?.bearerNote) return;
  await navigator.clipboard.writeText(state.mySettlement.bearerNote);
  toast("Copied bearer note.");
});

$("btn-claim-note").addEventListener("click", async () => {
  try {
    const res = await api(`/api/rooms/${encodeURIComponent(state.snapshot.room.code)}/settlement/claim`, {
      method: "POST",
      body: JSON.stringify({ method: "ECASH_NOTE" }),
    });
    state.mySettlement = res.settlement;
    state.snapshot = res.snapshot;
    renderRoom();
    renderSettlement();
    toast("Bearer note issued. Claim and swap in your wallet.");
  } catch (err) {
    toast(err.message, true);
  }
});

function refreshScrumpleHeaderUi() {
  const hdrBtn = $("btn-scrumple-header");
  const claimBtn = $("btn-scrumple-addr");
  const hasProvider = typeof window.scruple !== "undefined";
  if (hdrBtn) {
    hdrBtn.classList.toggle("hidden", !hasProvider);
    hdrBtn.textContent = state.scrumpleAddress
      ? `℈ ${shortKey(state.scrumpleAddress)}`
      : "Connect Scrumple";
    hdrBtn.classList.toggle("pill-ok", Boolean(state.scrumpleAddress));
  }
  if (claimBtn) {
    claimBtn.classList.toggle("hidden", !hasProvider);
  }
}

async function connectScrumpleWallet(fillMeltInput = false) {
  if (!window.scruple) {
    toast("Scrumple wallet extension (window.scruple) not detected.", true);
    return null;
  }
  try {
    const res = await window.scruple.connect();
    const expectedNet = state.config?.network;
    if (expectedNet && res.network && res.network !== expectedNet) {
      toast(`Scrumple is on ${res.network}, but this table runs on ${expectedNet}. Switch network in Scrumple.`, true);
      return null;
    }
    if (res.address) {
      state.scrumpleAddress = res.address;
      localStorage.setItem("scrupoly_payout_addr", res.address);
      refreshScrumpleHeaderUi();
      if (fillMeltInput && $("melt-address-input")) {
        $("melt-address-input").value = res.address;
      }
      toast(`Connected Scrumple (${res.network}): ${shortKey(res.address)}`);
      return res.address;
    }
  } catch (err) {
    toast(err.message || "Scrumple connection rejected", true);
  }
  return null;
}

$("btn-scrumple-header")?.addEventListener("click", () => connectScrumpleWallet(true));
$("btn-scrumple-addr")?.addEventListener("click", () => connectScrumpleWallet(true));

// Re-check extension injection shortly after load and listen for account/network changes
setTimeout(() => {
  refreshScrumpleHeaderUi();
  if (window.scruple?.on) {
    window.scruple.on("accountsChanged", (addrs) => {
      if (Array.isArray(addrs) && addrs[0]) {
        state.scrumpleAddress = addrs[0];
        localStorage.setItem("scrupoly_payout_addr", addrs[0]);
      } else {
        state.scrumpleAddress = null;
      }
      refreshScrumpleHeaderUi();
    });
    window.scruple.on("networkChanged", () => {
      refreshScrumpleHeaderUi();
    });
  }
}, 400);

$("btn-claim-melt").addEventListener("click", async () => {
  try {
    const dest = $("melt-address-input").value.trim();
    if (!dest) {
      toast("Enter a Scruple L1 address first.", true);
      return;
    }
    if (!window.confirm(`Melt payout to ${dest}?\n\nL1 melts deduct the mint's network fee reserve and require 6 confirmations.`)) {
      return;
    }
    localStorage.setItem("scrupoly_payout_addr", dest);
    const res = await api(`/api/rooms/${encodeURIComponent(state.snapshot.room.code)}/settlement/claim`, {
      method: "POST",
      body: JSON.stringify({
        method: "L1_MELT",
        destinationAddress: dest,
      }),
    });
    state.mySettlement = res.settlement;
    state.snapshot = res.snapshot;
    renderRoom();
    renderSettlement();
    toast("Melt broadcast. Finality requires 6 confirmations.");
  } catch (err) {
    toast(err.message, true);
  }
});

// One-time Christmas Gift Box Unwrap Overlay (use ?gift=1 to replay anytime)
function hasCookie(name) {
  return document.cookie.split(";").some((part) => part.trim().startsWith(`${name}=`));
}

function setUnwrappedCookie() {
  document.cookie = "scrupoly_unwrapped=1; Max-Age=31536000; Path=/; SameSite=Lax";
}

function playPaperRipSound() {
  const ctx = getAudioCtx();
  if (!ctx) return;
  const dur = 0.28;
  const len = Math.floor(ctx.sampleRate * dur);
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) {
    // Tapered noise envelope resembling crisp wrapping paper tearing
    const env = Math.sin((i / len) * Math.PI);
    data[i] = (Math.random() * 2 - 1) * env * 0.45;
  }
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.setValueAtTime(1800, ctx.currentTime);
  filter.frequency.linearRampToValueAtTime(3600, ctx.currentTime + dur);
  filter.Q.value = 1.2;
  const gain = ctx.createGain();
  gain.gain.value = 0.14;
  src.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);
  src.start();
}

function initGiftOverlay() {
  const overlay = $("gift-overlay");
  const viewport = $("gift-viewport");
  const world = $("gift-world");
  const wrap = $("sbox-wrap");
  const unwrapBtn = $("gift-unwrap-btn");
  const enterBtn = $("gift-enter-btn");
  const skip = $("gift-skip-btn");
  const prompt = $("gift-prompt");
  if (!overlay || !viewport || !world || !wrap) return;

  const forceGift = new URLSearchParams(window.location.search).get("gift") === "1";
  if (!forceGift && hasCookie("scrupoly_unwrapped")) return;

  overlay.classList.remove("hidden");

  let rotX = -14;
  let rotY = -22;
  let dragging = false;
  let moved = 0;
  let startX = 0;
  let startY = 0;
  let done = false;
  let picked = false;
  let unwrapped = false;

  const applyRot = () => {
    world.style.transform = `rotateX(${rotX}deg) rotateY(${rotY}deg)`;
  };
  applyRot();

  const finish = () => {
    if (done) return;
    done = true;
    setUnwrappedCookie();
    overlay.classList.add("fade-out");
    setTimeout(() => overlay.classList.add("hidden"), 700);
  };

  const triggerPickUp = () => {
    if (picked || done) return;
    picked = true;
    overlay.classList.add("picked");
    world.classList.add("smooth");
    rotX = -12;
    rotY = -18;
    applyRot();
    playTone(392, 0.18, "sine", 0.035, 0);
    playTone(523.25, 0.24, "sine", 0.035, 0.08);
    if (prompt) prompt.textContent = "Drag to spin 360° · Click to rip open";
    if (unwrapBtn) unwrapBtn.textContent = "Rip Open";
    setTimeout(() => world.classList.remove("smooth"), 750);
  };

  const triggerRipOpen = () => {
    if (unwrapped || done) return;
    unwrapped = true;
    world.classList.add("smooth");
    rotX = -10;
    rotY = -12;
    applyRot();
    unwrapBtn?.classList.add("hidden");

    setTimeout(() => {
      wrap.classList.add("ripping");
      playPaperRipSound();
      playTone(523.25, 0.35, "sine", 0.04, 0.12);
      playTone(659.25, 0.42, "sine", 0.038, 0.22);
      playTone(783.99, 0.55, "sine", 0.036, 0.32);
    }, 180);

    setTimeout(() => {
      if (prompt) prompt.textContent = "Merry Christmas — drag to inspect the box or jump in.";
      enterBtn?.classList.remove("hidden");
      world.classList.remove("smooth");
      setUnwrappedCookie();
    }, 950);
  };

  viewport.addEventListener("pointerdown", (e) => {
    dragging = true;
    moved = 0;
    startX = e.clientX;
    startY = e.clientY;
    if (picked) {
      world.classList.remove("smooth");
      viewport.setPointerCapture(e.pointerId);
    }
  });

  viewport.addEventListener("pointermove", (e) => {
    if (!dragging || !picked) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    moved += Math.abs(dx) + Math.abs(dy);
    startX = e.clientX;
    startY = e.clientY;
    rotY += dx * 0.5;
    rotX = Math.max(-75, Math.min(75, rotX - dy * 0.4));
    applyRot();
  });

  viewport.addEventListener("pointerup", () => {
    if (!dragging) return;
    dragging = false;
    if (moved < 8) {
      if (!picked) triggerPickUp();
      else if (!unwrapped) triggerRipOpen();
    }
  });

  viewport.addEventListener("pointercancel", () => {
    dragging = false;
  });

  unwrapBtn?.addEventListener("click", () => {
    if (!picked) triggerPickUp();
    else triggerRipOpen();
  });
  enterBtn?.addEventListener("click", finish);
  skip?.addEventListener("click", finish);
}

// Boot
initGiftOverlay();
updateSettingsUi();
loadConfig()
  .then(checkSession)
  .then(() => {
    const roomParam = new URLSearchParams(window.location.search).get("room");
    if (roomParam && /^[A-Za-z0-9]{4,12}$/.test(roomParam.trim())) {
      openRoom(roomParam.trim().toUpperCase());
    }
  })
  .catch((err) => toast(err.message, true));
setInterval(() => {
  if (!state.snapshot) {
    loadPublicRooms();
    return;
  }
  const { room } = state.snapshot;
  if (
    (room.status === "FINISHED" || room.status === "CANCELLED") &&
    (state.mySettlement?.status === "MELT_PENDING" || state.mySettlement?.status === "CLAIMED")
  ) {
    fetchMySettlement(room.code);
  } else if (room.status === "ACTIVE" && !state.isAnimating) {
    const idleSecs = Math.max(0, Math.floor(Date.now() / 1000) - room.updatedAt);
    if (idleSecs >= 120) renderSidebar(state.snapshot);
  }
}, 6000);
