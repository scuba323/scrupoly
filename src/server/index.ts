import { EXPERIMENTAL_MINT_WARNING, loadConfig } from "../config.ts";
import { GameStore } from "../db/store.ts";
import { createMintClient } from "../mint/client.ts";
import { createAppServer } from "./http.ts";

const config = loadConfig();
const store = new GameStore(config.dbPath);
const mint = createMintClient(config);
const server = createAppServer({ config, store, mint });

server.listen(config.port, config.host, () => {
  console.log(`Scrupoly listening on http://${config.host}:${config.port}`);
  console.log(`Network: ${config.network} | Mint mode: ${config.mintMode} | Mint URL: ${config.mintUrl}`);
  console.log(`DB: ${config.dbPath}`);
  console.log(`WARNING: ${EXPERIMENTAL_MINT_WARNING}`);
});

function shutdown() {
  // Close active SSE / keep-alive HTTP sockets so Ctrl+C exits immediately.
  if (typeof server.closeAllConnections === "function") {
    server.closeAllConnections();
  }
  const forceTimer = setTimeout(() => process.exit(0), 1000);
  forceTimer.unref();
  server.close(() => {
    clearTimeout(forceTimer);
    store.close();
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
