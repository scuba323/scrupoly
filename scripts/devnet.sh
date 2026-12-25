#!/usr/bin/env bash
# All-in-one local devnet demo harness for Scrupoly + scruple-mint.
#
# Uses conflict-free local ports so it never collides with running mainnet
# (18332/18333) or testnet (28332/28333) nodes.
#
# Usage:
#   ./scripts/devnet.sh start         # Start devnet node + scruple-mint + Scrupoly
#   ./scripts/devnet.sh fund [amount] # Mine/fund demo player wallet & print balance
#   ./scripts/devnet.sh note [amount] # Mint a fresh scashA... bearer note (default 1500001 = 1.5M + 1gr swap fee)
#   ./scripts/devnet.sh stop          # Stop Scrupoly, scruple-mint, and devnet node
#   ./scripts/devnet.sh status        # Show PIDs, ports, balances, and mint /v1/info
#   ./scripts/devnet.sh logs          # Tail node, mint, and Scrupoly logs
#   ./scripts/devnet.sh env           # Print .env snippet for live devnet mode

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

SCRUPLE_BIN="${SCRUPLE_BIN:-/usr/bin/scruple}"
MINT_BIN="${MINT_BIN:-${PROJECT_DIR}/../scruple-mint/target/release/scruple-mint}"
CASH_BIN="${CASH_BIN:-${PROJECT_DIR}/../scruple-mint/target/release/scruple-cash}"

DEVNET_DATA_DIR="${DEVNET_DATA_DIR:-${PROJECT_DIR}/../devnet-data}"
DEVNET_L1_WALLET="${DEVNET_L1_WALLET:-${PROJECT_DIR}/../devnet-wallet.json}"
MINT_DATA_DIR="${MINT_DATA_DIR:-${PROJECT_DIR}/data/devnet-mint}"
SERVER_WALLET_DIR="${SERVER_WALLET_DIR:-${PROJECT_DIR}/data/scruple-cash-wallet}"
DEMO_WALLET_DIR="${DEMO_WALLET_DIR:-${PROJECT_DIR}/data/demo-player-wallet}"

RUN_DIR="${PROJECT_DIR}/data/devnet-run"
LOG_DIR="${RUN_DIR}/logs"
PID_DIR="${RUN_DIR}/pids"

# Conflict-free local ports
DEVNET_RPC_ADDR="${DEVNET_RPC_ADDR:-127.0.0.1:38332}"
DEVNET_P2P_ADDR="${DEVNET_P2P_ADDR:-127.0.0.1:38333}"
MINT_BIND_ADDR="${MINT_BIND_ADDR:-127.0.0.1:3338}"
APP_PORT="${APP_PORT:-10999}"
APP_HOST="${APP_HOST:-127.0.0.1}"

NODE_PID_FILE="${PID_DIR}/node.pid"
MINT_PID_FILE="${PID_DIR}/mint.pid"
APP_PID_FILE="${PID_DIR}/app.pid"

NODE_LOG="${LOG_DIR}/node.log"
MINT_LOG="${LOG_DIR}/mint.log"
APP_LOG="${LOG_DIR}/app.log"
COOKIE_FILE="${DEVNET_DATA_DIR}/.cookie"

mkdir -p "${LOG_DIR}" "${PID_DIR}" "${DEVNET_DATA_DIR}"

is_running() {
  local pid_file="$1"
  [[ -f "${pid_file}" ]] && kill -0 "$(cat "${pid_file}")" 2>/dev/null
}

wait_for_file() {
  local file="$1"
  local retries=30
  while (( retries > 0 )); do
    [[ -f "${file}" ]] && return 0
    sleep 0.5
    (( retries-- ))
  done
  return 1
}

wait_for_http() {
  local url="$1"
  local retries=40
  while (( retries > 0 )); do
    curl -fsS "${url}" >/dev/null 2>&1 && return 0
    sleep 0.5
    (( retries-- ))
  done
  return 1
}

get_fed_id() {
  if [[ -f "${MINT_DATA_DIR}/federation.json" ]]; then
    node -e "const f=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')); console.log(f.federation_id_hex||f.federation_id||'');" "${MINT_DATA_DIR}/federation.json" 2>/dev/null || true
  fi
}

require_bins() {
  for b in "${SCRUPLE_BIN}" "${MINT_BIN}" "${CASH_BIN}"; do
    if [[ ! -x "${b}" ]]; then
      echo "Error: required binary not found/executable: ${b}" >&2
      exit 1
    fi
  done
}

start_node() {
  if is_running "${NODE_PID_FILE}"; then
    echo "Devnet node already running (pid $(cat "${NODE_PID_FILE}"))."
    return
  fi
  echo "Starting Scruple devnet node (RPC ${DEVNET_RPC_ADDR}, P2P ${DEVNET_P2P_ADDR})..."
  nohup "${SCRUPLE_BIN}" node \
    --network devnet \
    --data-dir "${DEVNET_DATA_DIR}" \
    --rpc "${DEVNET_RPC_ADDR}" \
    --p2p "${DEVNET_P2P_ADDR}" \
    --no-dns-seeds \
    --txindex \
    >>"${NODE_LOG}" 2>&1 &
  echo $! >"${NODE_PID_FILE}"

  if wait_for_file "${COOKIE_FILE}"; then
    echo "Devnet node RPC cookie ready."
  else
    echo "Warning: RPC cookie not seen yet; check ${NODE_LOG}" >&2
  fi
}

start_mint() {
  if [[ ! -f "${MINT_DATA_DIR}/federation.json" ]]; then
    echo "Initializing single-host 1-of-1 devnet mint in ${MINT_DATA_DIR}..."
    mkdir -p "${MINT_DATA_DIR}"
    "${MINT_BIN}" \
      --network devnet \
      --mode single \
      --data-dir "${MINT_DATA_DIR}" \
      --bind "${MINT_BIND_ADDR}" \
      init-federation >>"${MINT_LOG}" 2>&1
  fi

  if is_running "${MINT_PID_FILE}"; then
    echo "scruple-mint already running (pid $(cat "${MINT_PID_FILE}"))."
    return
  fi
  echo "Starting scruple-mint on http://${MINT_BIND_ADDR}..."
  nohup "${MINT_BIN}" \
    --network devnet \
    --data-dir "${MINT_DATA_DIR}" \
    --rpc-url "http://${DEVNET_RPC_ADDR}" \
    --rpc-cookie "${COOKIE_FILE}" \
    --bind "${MINT_BIND_ADDR}" \
    serve \
    >>"${MINT_LOG}" 2>&1 &
  echo $! >"${MINT_PID_FILE}"

  if wait_for_http "http://${MINT_BIND_ADDR}/v1/info"; then
    echo "scruple-mint is up (fed_id: $(get_fed_id))."
  else
    echo "Warning: mint /v1/info did not respond yet; check ${MINT_LOG}" >&2
  fi
}

start_app() {
  if is_running "${APP_PID_FILE}"; then
    echo "Scrupoly already running (pid $(cat "${APP_PID_FILE}"))."
    return
  fi
  local fed_id
  fed_id="$(get_fed_id)"
  echo "Starting Scrupoly on http://${APP_HOST}:${APP_PORT} (MINT_MODE=live)..."
  (
    cd "${PROJECT_DIR}"
    nohup env \
      PORT="${APP_PORT}" \
      HOST="${APP_HOST}" \
      SCRUPLE_NETWORK=devnet \
      MINT_MODE=live \
      SCRUPLE_MINT_URL="http://${MINT_BIND_ADDR}" \
      SCRUPLE_FEDERATION_ID="${fed_id}" \
      SCRUPLE_CASH_BIN="${CASH_BIN}" \
      SCRUPLE_WALLET_DIR="${SERVER_WALLET_DIR}" \
      node --env-file-if-exists=.env src/server/index.ts \
      >>"${APP_LOG}" 2>&1 &
    echo $! >"${APP_PID_FILE}"
  )

  if wait_for_http "http://${APP_HOST}:${APP_PORT}/api/config"; then
    echo "Scrupoly is up at http://${APP_HOST}:${APP_PORT}"
  else
    echo "Warning: Scrupoly did not respond yet; check ${APP_LOG}" >&2
  fi
}

ensure_demo_wallet() {
  local fed_id
  fed_id="$(get_fed_id)"
  if [[ ! -f "${DEMO_WALLET_DIR}/wallet.json" ]]; then
    echo "Initializing demo player eCash wallet in ${DEMO_WALLET_DIR}..." >&2
    "${CASH_BIN}" --network devnet --wallet-dir "${DEMO_WALLET_DIR}" init >/dev/null
  fi
  "${CASH_BIN}" --network devnet --wallet-dir "${DEMO_WALLET_DIR}" join "http://${MINT_BIND_ADDR}" >/dev/null
  echo "${fed_id}"
}

cmd_fund() {
  require_bins
  local fund_grains="${1:-10000000}" # 0.1 XSL default (covers multiple 1,500,000 + 1-grain swap fees)
  local fed_id
  fed_id="$(ensure_demo_wallet)"

  # Check if L1 wallet has spendable coins; if not, mine 4 devnet blocks.
  local bal_line
  bal_line="$("${SCRUPLE_BIN}" balance --network devnet --data-dir "${DEVNET_DATA_DIR}" --rpc "http://${DEVNET_RPC_ADDR}" --wallet "${DEVNET_L1_WALLET}" 2>&1 || true)"
  if echo "${bal_line}" | grep -q "(0 grains"; then
    echo "Devnet L1 wallet empty — mining 4 quick devnet blocks..."
    "${SCRUPLE_BIN}" mine --network devnet --data-dir "${DEVNET_DATA_DIR}" --rpc "http://${DEVNET_RPC_ADDR}" --wallet "${DEVNET_L1_WALLET}" --blocks 4 >/dev/null
  fi

  echo "Creating mint quote for ${fund_grains} grains..."
  local quote_json quote_id deposit_addr xsl_amount
  quote_json="$("${CASH_BIN}" --network devnet --wallet-dir "${DEMO_WALLET_DIR}" mint-quote --fed-id "${fed_id}" --amount "${fund_grains}")"
  quote_id="$(echo "${quote_json}" | node -e "const q=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(q.quote_id);")"
  deposit_addr="$(echo "${quote_json}" | node -e "const q=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(q.address);")"
  xsl_amount="$(node -e "const g=BigInt(process.argv[1]); const w=g/100000000n; const f=(g%100000000n).toString().padStart(8,'0').replace(/0+$/,''); console.log(f ? w+'.'+f : w.toString());" "${fund_grains}")"

  echo "Sending ${xsl_amount} XSL (${fund_grains} grains) to ${deposit_addr}..."
  "${SCRUPLE_BIN}" send \
    --network devnet \
    --data-dir "${DEVNET_DATA_DIR}" \
    --rpc "http://${DEVNET_RPC_ADDR}" \
    --wallet "${DEVNET_L1_WALLET}" \
    --to "${deposit_addr}" \
    --amount "${xsl_amount}"

  echo "Mining 2 devnet confirmation blocks..."
  "${SCRUPLE_BIN}" mine \
    --network devnet \
    --data-dir "${DEVNET_DATA_DIR}" \
    --rpc "http://${DEVNET_RPC_ADDR}" \
    --wallet "${DEVNET_L1_WALLET}" \
    --blocks 2 >/dev/null

  echo "Minting eCash into demo player wallet (quote ${quote_id})..."
  "${CASH_BIN}" --network devnet --wallet-dir "${DEMO_WALLET_DIR}" mint --fed-id "${fed_id}" --quote-id "${quote_id}" --wait >/dev/null
  echo "Demo player wallet balance:"
  "${CASH_BIN}" --network devnet --wallet-dir "${DEMO_WALLET_DIR}" balance --fed-id "${fed_id}"
}

cmd_note() {
  require_bins
  # Default includes +1 grain for scruple-mint's mandatory swap-on-receipt fee
  # so the server receives exactly 1,500,000 grains net.
  local note_grains="${1:-1500001}"
  local fed_id
  fed_id="$(ensure_demo_wallet)"
  echo "Generating ${note_grains}-grain scashA... bearer note (+1 grain swap fee deducted on receipt)..." >&2
  "${CASH_BIN}" --network devnet --wallet-dir "${DEMO_WALLET_DIR}" send \
    --fed-id "${fed_id}" \
    --amount "${note_grains}" \
    --memo "scrupoly-buyin"
}

cmd_start() {
  require_bins
  start_node
  start_mint
  start_app
  echo
  echo "Ready! Open http://${APP_HOST}:${APP_PORT}"
  echo "To fund a demo player eCash wallet:  ./scripts/devnet.sh fund"
  echo "To print a 1,500,001-gr buy-in note: ./scripts/devnet.sh note"
  echo "To watch logs:                       ./scripts/devnet.sh logs"
}

cmd_stop() {
  for label_file in "Scrupoly:${APP_PID_FILE}" "scruple-mint:${MINT_PID_FILE}" "devnet node:${NODE_PID_FILE}"; do
    local label="${label_file%%:*}"
    local pid_file="${label_file#*:}"
    if is_running "${pid_file}"; then
      local pid
      pid="$(cat "${pid_file}")"
      echo "Stopping ${label} (pid ${pid})..."
      kill "${pid}" 2>/dev/null || true
      for _ in {1..10}; do
        kill -0 "${pid}" 2>/dev/null || break
        sleep 0.3
      done
      kill -9 "${pid}" 2>/dev/null || true
      rm -f "${pid_file}"
    else
      rm -f "${pid_file}"
      echo "${label} is not running."
    fi
  done
}

cmd_status() {
  for pair in "devnet node:${NODE_PID_FILE}" "scruple-mint:${MINT_PID_FILE}" "Scrupoly:${APP_PID_FILE}"; do
    local label="${pair%%:*}"
    local pid_file="${pair#*:}"
    if is_running "${pid_file}"; then
      echo "${label}: RUNNING (pid $(cat "${pid_file}"))"
    else
      echo "${label}: STOPPED"
    fi
  done
  if curl -fsS "http://${MINT_BIND_ADDR}/v1/info" >/dev/null 2>&1; then
    echo "mint /v1/info: OK (fed_id: $(get_fed_id))"
  else
    echo "mint /v1/info: UNREACHABLE"
  fi
  if curl -fsS "http://${APP_HOST}:${APP_PORT}/api/config" >/dev/null 2>&1; then
    echo "Scrupoly API: OK (http://${APP_HOST}:${APP_PORT})"
  else
    echo "Scrupoly API: UNREACHABLE"
  fi
  echo "logs: ${NODE_LOG} | ${MINT_LOG} | ${APP_LOG}"
}

cmd_logs() {
  touch "${NODE_LOG}" "${MINT_LOG}" "${APP_LOG}"
  tail -n 30 -f "${NODE_LOG}" "${MINT_LOG}" "${APP_LOG}"
}

cmd_env() {
  cat <<EOF
SCRUPLE_NETWORK=devnet
MINT_MODE=live
SCRUPLE_MINT_URL=http://${MINT_BIND_ADDR}
SCRUPLE_FEDERATION_ID=$(get_fed_id)
PORT=${APP_PORT}
HOST=${APP_HOST}
EOF
}

case "${1:-}" in
  start)  cmd_start ;;
  stop)   cmd_stop ;;
  status) cmd_status ;;
  fund)   cmd_fund "${2:-10000000}" ;;
  note)   cmd_note "${2:-1500001}" ;;
  logs)   cmd_logs ;;
  env)    cmd_env ;;
  *)
    echo "Usage: $0 {start|stop|status|fund [grains]|note [grains]|logs|env}" >&2
    exit 1
    ;;
esac
