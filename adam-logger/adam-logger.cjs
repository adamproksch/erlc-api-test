// Drop-in logger for Node bots (discord.js etc).
// Usage — put this at the top of your main file:
//   require("./adam-logger.cjs")({ app: "my-bot" });                 // CommonJS
//   import startLogger from "./adam-logger.cjs"; startLogger({ app: "my-bot" });   // ESM
// Reads LOG_KEY from env. Does nothing at all if LOG_KEY is not set.
// It captures console.log/warn/error, crashes, unhandled promise errors, and sends a heartbeat every 60s.

module.exports = function startLogger({ url = process.env.LOG_URL || "https://api.adamproksch.com", key = process.env.LOG_KEY, app = process.env.LOG_APP, kind = "bot", heartbeatMs = 60_000, flushMs = 3_000 }) {
  if (!url || !key || !app) return { debug(){}, info(){}, warn(){}, error(){}, flush: async () => {} };
  if (globalThis.__adamLogger) return globalThis.__adamLogger;
  const endpoint = url.replace(/\/$/, "") + "/ingest";
  let queue = [];

  const send = async (logs) => {
    try {
      await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-log-key": key, "User-Agent": "adam-logger/1.0 (+https://api.adamproksch.com)" },
        body: JSON.stringify({ app, kind, logs }),
      });
    } catch { /* API down — never crash the bot over logging */ }
  };
  const flush = async () => { if (!queue.length) return; const batch = queue; queue = []; await send(batch); };

  const fmt = (args) => args.map(a => a instanceof Error ? a.message : typeof a === "object" ? safeJson(a) : String(a)).join(" ");
  const safeJson = (o) => { try { return JSON.stringify(o); } catch { return String(o); } };
  const push = (level, args, extra = {}) => {
    const err = args.find(a => a instanceof Error);
    queue.push({ level, message: fmt(args), stack: err?.stack, ts: Date.now(), ...extra });
    if (queue.length >= 50) flush();
  };

  // Wrap console so existing logs get sent too
  for (const [method, level] of [["log", "info"], ["info", "info"], ["warn", "warn"], ["error", "error"], ["debug", "debug"]]) {
    const orig = console[method].bind(console);
    console[method] = (...args) => { orig(...args); push(level, args); };
  }

  process.on("uncaughtException", async (err) => {
    push("fatal", [err], { source: "uncaughtException" });
    await flush();
    process.exit(1);
  });
  process.on("unhandledRejection", (reason) => {
    push("error", [reason instanceof Error ? reason : new Error(String(reason))], { source: "unhandledRejection" });
  });

  setInterval(flush, flushMs).unref();
  const beat = () => send([]); // empty batch = "I'm alive"
  beat();
  setInterval(beat, heartbeatMs).unref();

  // Manual logging: const log = require("./logger")(...); log.error("Ticket failed", { guild: id })
  const api = {};
  for (const level of ["debug", "info", "warn", "error"]) {
    api[level] = (message, meta) => { queue.push({ level, message: String(message), meta, ts: Date.now() }); };
  }
  api.flush = flush;
  globalThis.__adamLogger = api;
  return api;
};
