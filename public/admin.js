/**
 * Scrupoly Bank & Operator Admin Console.
 * Authenticated strictly via NIP-07 + server-side ADMIN_PUBKEYS allowlist.
 */

const state = {
  token: null,
  pubkey: null,
  selectedCode: null,
  detailSnapshot: null,
};

const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function shortKey(pk) {
  if (!pk) return "";
  if (pk === "BANK" || pk === "FREE_PARKING" || pk === "POOL_EXTERNAL") return pk;
  return `${pk.slice(0, 6)}…${pk.slice(-4)}`;
}

function fmtXsl(grainsStr) {
  const g = BigInt(grainsStr || "0");
  const neg = g < 0n;
  const abs = neg ? -g : g;
  const whole = abs / 100_000_000n;
  const frac = (abs % 100_000_000n).toString().padStart(8, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole}${frac ? "." + frac : ""} XSL`;
}

function fmtGrains(grainsStr) {
  const g = BigInt(grainsStr || "0");
  return `${g.toLocaleString()} gr (${fmtXsl(grainsStr)})`;
}

function toast(msg, isError = false) {
  const el = $("toast");
  el.textContent = msg;
  el.className = isError ? "toast error" : "toast";
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add("hidden"), 4500);
}

async function api(path, options = {}) {
  const headers = { "Content-Type": "application/json", ...(options.headers || {}) };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  const res = await fetch(path, { ...options, headers, credentials: "include" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

async function checkAccess() {
  const status = await api("/api/admin/status");
  state.pubkey = status.pubkey;
  const loggedIn = Boolean(status.authenticated);
  $("btn-admin-login").classList.toggle("hidden", loggedIn);
  $("btn-admin-logout").classList.toggle("hidden", !loggedIn);
  $("admin-pubkey").classList.toggle("hidden", !loggedIn);
  if (loggedIn) $("admin-pubkey").textContent = shortKey(status.pubkey);

  if (status.isAdmin) {
    $("admin-gate").classList.add("hidden");
    $("admin-dashboard").classList.remove("hidden");
    $("btn-admin-refresh").classList.remove("hidden");
    await loadOverview();
    return;
  }

  $("admin-dashboard").classList.add("hidden");
  $("btn-admin-refresh").classList.add("hidden");
  $("admin-gate").classList.remove("hidden");

  if (!loggedIn) {
    $("gate-title").textContent = "Connect with an Admin Nostr Key";
    $("gate-message").innerHTML = "Sign in with NIP-07 (<code>window.nostr</code>). Only verified pubkeys listed in <code>ADMIN_PUBKEYS</code> can access bank controls.";
    $("gate-setup-box").classList.add("hidden");
    $("btn-gate-login").classList.remove("hidden");
  } else {
    $("btn-gate-login").classList.add("hidden");
    if (!status.configured) {
      $("gate-setup-box").classList.remove("hidden");
      $("gate-env-snippet").textContent = `ADMIN_PUBKEYS=${status.pubkey}`;
      $("gate-title").textContent = "Admin Key Not Configured";
      $("gate-message").textContent = "You are signed in, but ADMIN_PUBKEYS is empty on the server.";
    } else {
      $("gate-setup-box").classList.add("hidden");
      $("gate-title").textContent = "Access Denied";
      $("gate-message").textContent = "Your connected Nostr pubkey is not in the server's ADMIN_PUBKEYS list.";
    }
  }
}

async function loginNip07() {
  if (!window.nostr?.getPublicKey || !window.nostr?.signEvent) {
    toast("No NIP-07 extension (window.nostr) detected.", true);
    return;
  }
  try {
    const pubkey = await window.nostr.getPublicKey();
    const ch = await api("/api/auth/challenge", { method: "POST" });
    const signed = await window.nostr.signEvent({
      kind: ch.kind,
      created_at: Math.floor(Date.now() / 1000),
      tags: [["challenge", ch.challenge]],
      content: ch.message,
      pubkey,
    });
    const verified = await api("/api/auth/verify", {
      method: "POST",
      body: JSON.stringify({ event: signed }),
    });
    state.token = verified.token;
    state.pubkey = verified.pubkey;
    await checkAccess();
  } catch (err) {
    toast(err.message, true);
  }
}

async function logout() {
  await api("/api/auth/logout", { method: "POST" }).catch(() => {});
  state.token = null;
  state.pubkey = null;
  state.selectedCode = null;
  await checkAccess();
}

async function loadOverview() {
  try {
    const data = await api("/api/admin/overview");
    $("admin-subtitle").textContent = `Network: ${data.mint.network} · Mint: ${data.mint.mode} · ${data.mint.url}`;

    if (data.mint.walletBalance) {
      const wBal = BigInt(data.mint.walletBalance.balanceGrains);
      const liab = BigInt(data.totals.activeLiabilitiesGrains);
      const delta = wBal - liab;
      $("kpi-wallet").textContent = fmtXsl(data.mint.walletBalance.balanceGrains);
      $("kpi-wallet-sub").textContent = `${wBal.toLocaleString()} gr · Solvency delta: ${delta >= 0n ? "+" : ""}${delta.toLocaleString()} gr`;
      $("kpi-wallet-sub").style.color = delta >= 0n ? "#93dbb2" : "#eba0a0";
    } else if (data.mint.mode === "mock") {
      $("kpi-wallet").textContent = "Mock Mode";
      $("kpi-wallet-sub").textContent = "No real funds held";
    } else {
      $("kpi-wallet").textContent = "Unavailable";
      $("kpi-wallet-sub").textContent = data.mint.walletBalanceError || "Could not query wallet";
    }

    $("kpi-liabilities").textContent = fmtXsl(data.totals.activeLiabilitiesGrains);
    $("kpi-liabilities-sub").textContent = `Buy-ins ${fmtXsl(data.totals.totalBuyInsGrains)} · Paid out ${fmtXsl(data.totals.totalOutflowsGrains)}`;

    $("kpi-pots").textContent = fmtXsl(data.totals.totalFreeParkingGrains);

    const errCount = data.totals.conservationErrors;
    $("kpi-conservation").textContent = errCount === 0 ? "All Rooms OK" : `${errCount} Error(s)`;
    $("kpi-conservation").style.color = errCount === 0 ? "#93dbb2" : "#eba0a0";
    $("kpi-rooms-sub").textContent = `${data.totals.activeRooms} active · ${data.totals.lobbyRooms} lobby · ${data.totals.roomCount} total`;

    $("kpi-pending").textContent = `${data.totals.pendingSettlements} / ${data.totals.pendingQuotes}`;
    $("kpi-pending-sub").textContent = "Pending payouts / unpaid quotes";

    // Rooms table
    const roomsWrap = $("admin-rooms-table");
    if (!data.rooms.length) {
      roomsWrap.textContent = "No rooms found.";
    } else {
      const rows = data.rooms
        .map(
          (r) => `
          <tr>
            <td><strong class="mono accent">${escapeHtml(r.code)}</strong></td>
            <td><span class="pill ${r.status === "ACTIVE" ? "pill-ok" : ""}">${escapeHtml(r.status)}</span></td>
            <td>${r.turnNumber}</td>
            <td>${r.playerCount}/${r.maxPlayers} <span class="muted">(${r.players.map(escapeHtml).join(", ")})</span></td>
            <td class="mono">${fmtXsl(r.poolGrains)}</td>
            <td class="mono">${fmtXsl(r.bankBalanceGrains)}</td>
            <td class="mono">${fmtXsl(r.freeParkingPotGrains)}</td>
            <td><span class="pill ${r.conservationOk ? "pill-ok" : "pill-bad"}">${r.conservationOk ? "OK" : "ERR"}</span></td>
            <td><button class="btn btn-sm" data-inspect="${escapeHtml(r.code)}">Inspect</button></td>
          </tr>`,
        )
        .join("");
      roomsWrap.innerHTML = `<table><thead><tr><th>Room</th><th>Status</th><th>Turn</th><th>Players</th><th>Pool</th><th>Bank Δ</th><th>Pot</th><th>Ledger</th><th></th></tr></thead><tbody>${rows}</tbody></table>`;
      roomsWrap.querySelectorAll("[data-inspect]").forEach((btn) => {
        btn.addEventListener("click", () => loadRoomDetail(btn.getAttribute("data-inspect")));
      });
    }

    // Settlements table
    const stlWrap = $("admin-settlements-table");
    if (!data.settlements.length) {
      stlWrap.textContent = "No settlements yet.";
    } else {
      const rows = data.settlements
        .map(
          (s) => `
          <tr>
            <td class="mono">${shortKey(s.pubkey)}${s.mintQuoteId ? `<br><span class="muted" style="font-size:0.68rem;">${escapeHtml(s.mintQuoteId)}</span>` : ""}${s.txid ? `<br><span class="muted" style="font-size:0.68rem;">tx ${escapeHtml(s.txid.slice(0, 10))}…</span>` : ""}</td>
            <td>${escapeHtml(s.payoutType)}</td>
            <td class="mono">${fmtXsl(s.amountGrains)}</td>
            <td><span class="pill ${s.status === "FAILED" ? "pill-bad" : s.status === "CONFIRMED" ? "pill-ok" : s.status === "CLAIMED" ? "pill-gold" : ""}">${escapeHtml(s.status === "CLAIMED" ? "ISSUED (UNCONFIRMED)" : s.status)}</span></td>
            <td>${s.status === "FAILED" ? `<button class="btn btn-sm" data-reset-stl="${escapeHtml(s.id)}">Reset</button>` : s.status === "MELT_PENDING" && s.mintQuoteId ? `<button class="btn btn-sm" data-refresh-stl="${escapeHtml(s.id)}">Check</button>` : escapeHtml(s.method || "–")}</td>
          </tr>`,
        )
        .join("");
      stlWrap.innerHTML = `<table><thead><tr><th>Player</th><th>Type</th><th>Amount</th><th>Status</th><th>Action</th></tr></thead><tbody>${rows}</tbody></table>`;
      stlWrap.querySelectorAll("[data-reset-stl]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const stlId = btn.getAttribute("data-reset-stl");
          if (
            !window.confirm(
              `Reset failed settlement ${stlId} to PENDING? Only do this after verifying the prior payout did NOT leave the mint wallet.`,
            )
          ) {
            return;
          }
          try {
            await api(`/api/admin/settlements/${encodeURIComponent(stlId)}/reset`, {
              method: "POST",
            });
            toast("Settlement reset to PENDING.");
            await loadOverview();
          } catch (err) {
            toast(err.message, true);
          }
        });
      });
      stlWrap.querySelectorAll("[data-refresh-stl]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          try {
            const r = await api(`/api/admin/settlements/${encodeURIComponent(btn.getAttribute("data-refresh-stl"))}/refresh`, {
              method: "POST",
            });
            toast(`Melt status: ${r.status}${r.txid ? " · tx " + r.txid.slice(0, 10) + "…" : ""}`);
            await loadOverview();
          } catch (err) {
            toast(err.message, true);
          }
        });
      });
    }

    // Pending quotes table
    const qWrap = $("admin-quotes-table");
    if (!data.pendingQuotes.length) {
      qWrap.textContent = "No pending deposit quotes.";
    } else {
      const rows = data.pendingQuotes
        .map(
          (q) => `
          <tr>
            <td class="mono">${escapeHtml(q.quoteId.slice(0, 14))}…</td>
            <td class="mono">${shortKey(q.pubkey)}</td>
            <td class="mono">${fmtXsl(q.amountGrains)}</td>
            <td><span class="pill">${escapeHtml(q.status)}</span></td>
          </tr>`,
        )
        .join("");
      qWrap.innerHTML = `<table><thead><tr><th>Quote</th><th>Player</th><th>Amount</th><th>State</th></tr></thead><tbody>${rows}</tbody></table>`;
    }

    if (state.selectedCode) await loadRoomDetail(state.selectedCode);
  } catch (err) {
    toast(err.message, true);
  }
}

async function loadRoomDetail(code) {
  try {
    const data = await api(`/api/admin/rooms/${encodeURIComponent(code)}`);
    state.selectedCode = code;
    state.detailSnapshot = data.snapshot;
    const { snapshot, conservation, ledger } = data;
    const { room, players } = snapshot;

    $("admin-room-detail").classList.remove("hidden");
    $("detail-code").textContent = room.code;
    $("detail-status").textContent = room.status;
    $("detail-conservation").textContent = conservation.ok ? "Conservation: OK" : "Conservation: ERROR";
    $("detail-conservation").className = conservation.ok ? "pill pill-ok" : "pill pill-bad";
    $("detail-watch-link").href = `/?room=${encodeURIComponent(room.code)}`;
    const gpd = BigInt(room.grainsPerDollar || "1000");
    const fmtChips = (rawStr) => {
      const v = BigInt(rawStr || "0");
      const neg = v < 0n;
      const abs = neg ? -v : v;
      return `${neg ? "-" : ""}𝕄${(abs / (gpd > 0n ? gpd : 1n)).toLocaleString()}`;
    };
    $("detail-meta").textContent = `Real Escrow Pool: ${fmtGrains(conservation.expectedPool)}  |  In-game chips — Players: ${fmtChips(conservation.playerBalancesSum)} · Bank Δ: ${fmtChips(conservation.bankBalance)} · Parking Pot: ${fmtChips(conservation.freeParkingBalance)}${conservation.errors.length ? " · ERRORS: " + conservation.errors.join("; ") : ""}`;

    $("btn-force-end-turn").disabled = room.status !== "ACTIVE";
    $("btn-force-settle").disabled = room.status !== "FINISHED";
    $("btn-resolve-room").disabled = room.status === "FINISHED" || room.status === "CANCELLED";
    // Players table
    const pRows = players
      .map(
        (p) => {
          const chips = BigInt(p.balanceGrains || "0") / (gpd > 0n ? gpd : 1n);
          return `
        <tr>
          <td>${p.seatIndex + 1}</td>
          <td><strong>${escapeHtml(p.displayName)}</strong><br><span class="mono muted" style="font-size:0.7rem;">${shortKey(p.pubkey)}</span></td>
          <td><span class="pill ${p.buyInStatus === "CONFIRMED" ? "pill-ok" : ""}">${escapeHtml(p.buyInStatus)}</span></td>
          <td class="mono">𝕄${chips.toLocaleString()}<br><span class="muted" style="font-size:0.68rem;">${Number(p.balanceGrains).toLocaleString()} chip units</span></td>
          <td>${p.buyInStatus !== "CONFIRMED" && room.status === "LOBBY" ? `<button class="btn btn-primary btn-sm" data-confirm-buyin="${escapeHtml(p.pubkey)}">Confirm</button>` : ""}</td>
        </tr>`;
        },
      )
      .join("");
    $("detail-players").innerHTML = `<table><thead><tr><th>Seat</th><th>Player</th><th>Buy-In</th><th>Chips</th><th></th></tr></thead><tbody>${pRows}</tbody></table>`;
    $("detail-players").querySelectorAll("[data-confirm-buyin]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const targetPk = btn.getAttribute("data-confirm-buyin");
        if (!window.confirm(`Manually confirm buy-in for ${shortKey(targetPk)} in room ${room.code}?`)) return;
        try {
          await api(`/api/admin/rooms/${encodeURIComponent(room.code)}/confirm-buyin`, {
            method: "POST",
            body: JSON.stringify({ pubkey: targetPk }),
          });
          toast("Player buy-in confirmed.");
          await loadOverview();
        } catch (err) {
          toast(err.message, true);
        }
      });
    });

    // Populate adjustment dropdowns (avoid repeating pubkey when displayName === shortKey)
    const accountOptions = [
      `<option value="BANK">BANK (Scoreboard)</option>`,
      `<option value="FREE_PARKING">FREE_PARKING (Pot)</option>`,
      ...players.map((p) => {
        const sk = shortKey(p.pubkey);
        const label = p.displayName && p.displayName !== sk ? `${p.displayName} (${sk})` : sk;
        return `<option value="${escapeHtml(p.pubkey)}">${escapeHtml(label)}</option>`;
      }),
    ].join("");
    $("adj-from").innerHTML = accountOptions;
    $("adj-to").innerHTML = accountOptions;
    if (players[0]) $("adj-to").value = players[0].pubkey;

    // Ledger table
    if (!ledger.length) {
      $("detail-ledger").textContent = "No ledger entries yet.";
    } else {
      const lRows = ledger
        .slice()
        .reverse()
        .map(
          (e) => `
          <tr>
            <td class="mono">#${e.seq}</td>
            <td><span class="pill">${escapeHtml(e.entryType)}</span></td>
            <td class="mono">${shortKey(e.fromAccount)}</td>
            <td class="mono">${shortKey(e.toAccount)}</td>
            <td class="mono">${Number(e.amountGrains).toLocaleString()} gr</td>
            <td class="small">${escapeHtml(e.memo)}</td>
          </tr>`,
        )
        .join("");
      $("detail-ledger").innerHTML = `<table><thead><tr><th>Seq</th><th>Type</th><th>From</th><th>To</th><th>Amount</th><th>Memo</th></tr></thead><tbody>${lRows}</tbody></table>`;
    }
  } catch (err) {
    toast(err.message, true);
  }
}

// Wire events
$("btn-admin-login").addEventListener("click", loginNip07);
$("btn-gate-login").addEventListener("click", loginNip07);
$("btn-admin-logout").addEventListener("click", logout);
$("btn-admin-refresh").addEventListener("click", loadOverview);
$("btn-copy-env").addEventListener("click", async () => {
  await navigator.clipboard.writeText($("gate-env-snippet").textContent);
  toast("Copied ADMIN_PUBKEYS line.");
});
$("btn-close-detail").addEventListener("click", () => {
  state.selectedCode = null;
  $("admin-room-detail").classList.add("hidden");
});

$("btn-submit-adjust").addEventListener("click", async () => {
  if (!state.selectedCode) return;
  const fromAccount = $("adj-from").value;
  const toAccount = $("adj-to").value;
  const amountGrains = $("adj-amount").value.trim();
  if (!window.confirm(`Apply chip adjustment of ${amountGrains} units from ${shortKey(fromAccount)} to ${shortKey(toAccount)} in room ${state.selectedCode}?`)) {
    return;
  }
  try {
    await api(`/api/admin/rooms/${encodeURIComponent(state.selectedCode)}/bank-adjust`, {
      method: "POST",
      body: JSON.stringify({
        fromAccount,
        toAccount,
        amountGrains,
        memo: $("adj-memo").value.trim(),
      }),
    });
    $("adj-amount").value = "";
    $("adj-memo").value = "";
    toast("Bank adjustment recorded.");
    await loadOverview();
  } catch (err) {
    toast(err.message, true);
  }
});

$("btn-force-end-turn").addEventListener("click", async () => {
  if (!state.selectedCode) return;
  if (!window.confirm(`Force end the current turn in room ${state.selectedCode}?`)) return;
  try {
    await api(`/api/admin/rooms/${encodeURIComponent(state.selectedCode)}/force-end-turn`, { method: "POST" });
    toast("Turn advanced.");
    await loadOverview();
  } catch (err) {
    toast(err.message, true);
  }
});

$("btn-force-settle").addEventListener("click", async () => {
  if (!state.selectedCode) return;
  if (!window.confirm(`Generate/verify settlements for room ${state.selectedCode}?`)) return;
  try {
    await api(`/api/admin/rooms/${encodeURIComponent(state.selectedCode)}/settle`, { method: "POST" });
    toast("Settlements verified / generated.");
    await loadOverview();
  } catch (err) {
    toast(err.message, true);
  }
});

$("btn-resolve-room").addEventListener("click", async () => {
  if (!state.selectedCode) return;
  if (!window.confirm(`Resolve / refund room ${state.selectedCode} now? This ends the match.`)) return;
  try {
    await api(`/api/admin/rooms/${encodeURIComponent(state.selectedCode)}/resolve`, { method: "POST" });
    toast("Room resolved.");
    await loadOverview();
  } catch (err) {
    toast(err.message, true);
  }
});

const backRoom =
  new URLSearchParams(window.location.search).get("room") ||
  localStorage.getItem("satsopoly_last_room");
if (backRoom && /^[A-Za-z0-9]{4,12}$/.test(backRoom.trim())) {
  const backLink = $("btn-back-to-game");
  if (backLink) backLink.href = `/?room=${encodeURIComponent(backRoom.trim().toUpperCase())}`;
}

checkAccess().catch((err) => toast(err.message, true));
