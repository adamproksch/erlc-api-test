// Drop-in logger for websites. Add ONE line to your <head>:
//   <script src="https://your-log-api.up.railway.app/clients/browser.js" data-key="YOUR_LOG_KEY" data-app="erlcpacks-site"></script>
// Captures JS errors, failed promises, console.error/warn, failed fetch calls, and failed images/scripts.
(function () {
  var s = document.currentScript;
  var KEY = s.getAttribute("data-key");
  var APP = s.getAttribute("data-app") || location.hostname;
  var URL_ = s.src.split("/clients/")[0] + "/ingest";
  var queue = [], sent = 0, MAX_PER_PAGE = 100;

  function push(level, message, stack, source) {
    if (sent++ > MAX_PER_PAGE) return; // stop a broken loop from spamming
    queue.push({ level: level, message: String(message).slice(0, 5000), stack: stack, source: source,
      meta: { page: location.href, ua: navigator.userAgent }, ts: Date.now() });
  }
  function flush() {
    if (!queue.length) return;
    var body = JSON.stringify({ key: KEY, app: APP, kind: "web", logs: queue });
    queue = [];
    if (!(navigator.sendBeacon && navigator.sendBeacon(URL_, new Blob([body], { type: "text/plain" })))) {
      fetch(URL_, { method: "POST", body: body, headers: { "Content-Type": "text/plain" }, keepalive: true }).catch(function () {});
    }
  }

  window.addEventListener("error", function (e) {
    if (e.target && e.target !== window && (e.target.src || e.target.href)) {
      push("warn", "Failed to load: " + (e.target.src || e.target.href), null, "resource");
    } else {
      push("error", e.message, e.error && e.error.stack, (e.filename || "") + ":" + e.lineno);
    }
  }, true);
  window.addEventListener("unhandledrejection", function (e) {
    var r = e.reason || {};
    push("error", "Unhandled promise: " + (r.message || r), r.stack, "promise");
  });

  ["error", "warn"].forEach(function (lvl) {
    var orig = console[lvl];
    console[lvl] = function () {
      orig.apply(console, arguments);
      push(lvl, Array.prototype.map.call(arguments, function (a) {
        try { return typeof a === "object" ? (a instanceof Error ? a.message : JSON.stringify(a)) : String(a); } catch (_) { return String(a); }
      }).join(" "), null, "console");
    };
  });

  var origFetch = window.fetch;
  if (origFetch) window.fetch = function (input, init) {
    var u = typeof input === "string" ? input : (input && input.url) || "";
    return origFetch.apply(this, arguments).then(function (res) {
      if (!res.ok && u.indexOf("/ingest") === -1) push(res.status >= 500 ? "error" : "warn", "HTTP " + res.status + " " + u, null, "fetch");
      return res;
    }, function (err) {
      if (u.indexOf("/ingest") === -1) push("error", "Fetch failed: " + u + " (" + err.message + ")", err.stack, "fetch");
      throw err;
    });
  };

  // Manual: window.siteLog("info", "Checkout opened")
  window.siteLog = function (level, msg) { push(level, msg, null, "manual"); };

  setInterval(flush, 5000);
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "hidden") flush(); });
})();
