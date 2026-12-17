// Throwaway proof for bank-to-actual-importer, round 3.
// Runs only on https://online.simplii.com/*. After you sign in yourself, it tests which
// token and headers Simplii's accounts API accepts, then reads one account's transactions.
// Shows counts, HTTP statuses, field names and storage key names only: never a token,
// card number or account number. Sends nothing anywhere.
(() => {
  const RECON_TOKEN_KEY = "ebanking:session_token";
  let ran = false;
  let running = false;

  // --- small on-page box -------------------------------------------------------------
  const box = document.createElement("div");
  box.style.cssText =
    "position:fixed;right:12px;bottom:12px;z-index:2147483647;max-width:460px;max-height:80vh;overflow:auto;" +
    "background:#111;color:#eee;font:12px/1.45 Consolas,monospace;padding:10px 12px;" +
    "border-radius:8px;box-shadow:0 2px 12px rgba(0,0,0,.4);white-space:pre-wrap";
  const text = document.createElement("div");
  const button = document.createElement("button");
  button.textContent = "Run check again";
  button.style.cssText = "margin-top:8px;font:12px Consolas,monospace;cursor:pointer";
  button.onclick = () => run();
  box.append(text, button);
  document.documentElement.append(box);

  const show = (lines) => {
    text.textContent = "Simplii proof (round 3)\n" + lines.join("\n");
    console.log("[Simplii proof]\n" + lines.join("\n"));
  };
  show(["Waiting for you to sign in..."]);

  // --- helpers -----------------------------------------------------------------------
  const maskDigits = (s) => String(s).replace(/\d{4,}/g, "####");
  const day = (d) => d.toISOString().slice(0, 10);
  const onSignInScreens = () => location.hash.startsWith("#/auth");
  const firstArray = (body) => {
    if (Array.isArray(body)) return { key: "(root)", items: body };
    if (body && typeof body === "object") {
      for (const [key, value] of Object.entries(body)) if (Array.isArray(value)) return { key, items: value };
    }
    return null;
  };
  async function fingerprint(value) {
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
    return [...new Uint8Array(hash)].slice(0, 4).map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  async function reasonOf(res) {
    try {
      const body = await res.json();
      return maskDigits(body?.problems?.[0]?.details?.reason ?? JSON.stringify(body).slice(0, 80));
    } catch {
      return "(no JSON body)";
    }
  }

  // The headers the page's own successful request used (from round 2), minus the token.
  const pageHeaders = (token) => ({
    "x-auth-token": token,
    accept: "application/json",
    "accept-language": "en",
    brand: "pcf",
    "client-type": "DEFAULT_WEB",
  });

  // Which storage keys hold the page's token? Compares fingerprints, never values.
  async function findTokenKeys(targetFp) {
    const hits = [];
    for (const [area, store] of [
      ["sessionStorage", sessionStorage],
      ["localStorage", localStorage],
    ]) {
      for (let i = 0; i < store.length; i++) {
        const key = store.key(i);
        const raw = store.getItem(key) ?? "";
        const candidates = [["", raw]];
        try {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === "object") {
            for (const [k, v] of Object.entries(parsed)) if (typeof v === "string") candidates.push([`.${k}`, v]);
          } else if (typeof parsed === "string") candidates.push(["(json string)", parsed]);
        } catch {
          /* not JSON */
        }
        for (const [suffix, value] of candidates) {
          if (value && (await fingerprint(value)) === targetFp) hits.push(`${area}["${key}"]${suffix}`);
        }
      }
    }
    return hits;
  }

  async function run() {
    if (running) return;
    running = true;
    const lines = [];
    try {
      const reconToken = sessionStorage.getItem(RECON_TOKEN_KEY);
      lines.push(`1. sessionStorage["${RECON_TOKEN_KEY}"]: ${reconToken ? "present" : "missing"}`);

      const { latestToken, latestTokenFp } = await chrome.runtime.sendMessage("get-page-token");
      lines.push(`   Token the page last sent: ${latestToken ? `seen (${latestToken.length} chars)` : "not seen yet"}`);
      if (reconToken && latestTokenFp) {
        lines.push(`   Same token as sessionStorage's? ${(await fingerprint(reconToken)) === latestTokenFp ? "yes" : "NO"}`);
        const keys = await findTokenKeys(latestTokenFp);
        lines.push(`   Page's token found in storage at: ${keys.length ? keys.join(", ") : "nowhere (memory only?)"}`);
      }

      // Test A: page headers + sessionStorage token.
      if (reconToken) {
        const a = await fetch("/ebm-ai/api/v2/json/accounts", { headers: pageHeaders(reconToken), credentials: "include" });
        lines.push(`2A. Accounts, page headers + sessionStorage token: HTTP ${a.status}${a.ok ? "" : ` (${await reasonOf(a)})`}`);
      }

      // Test B: page headers + the token the page itself sent.
      if (!latestToken) {
        lines.push("2B. Skipped: no page token seen. Reload the tab (stay signed in) and click the button.");
        return show(lines);
      }
      const b = await fetch("/ebm-ai/api/v2/json/accounts", { headers: pageHeaders(latestToken), credentials: "include" });
      const bBody = b.ok ? await b.json() : null;
      const accounts = firstArray(bBody);
      lines.push(
        `2B. Accounts, page headers + page's token: HTTP ${b.status}` +
          (b.ok ? `, ${accounts ? accounts.items.length : 0} under "${accounts ? accounts.key : "-"}"` : ` (${await reasonOf(b)})`),
      );
      if (accounts) {
        for (const acct of accounts.items) {
          const c = acct && acct.categorization;
          const download = Array.isArray(acct && acct.capabilities) && acct.capabilities.includes("DOWNLOAD_TRANSACTIONS");
          lines.push(`   - ${c ? c.category : "?"}/${c ? c.subCategory : "?"}${download ? "" : " (no DOWNLOAD_TRANSACTIONS)"}`);
        }
        if (accounts.items[0]) lines.push(`   Account fields: ${Object.keys(accounts.items[0]).join(", ")}`);
      }

      // Test C: transactions for the first account, last 30 days, same way as 2B.
      const first = accounts && accounts.items[0];
      if (first && first.id) {
        const to = new Date();
        const from = new Date(to.getTime() - 30 * 24 * 3600 * 1000);
        const query = new URLSearchParams({
          accountId: first.id,
          filterBy: "range",
          fromDate: day(from),
          toDate: day(to),
          limit: "100",
          offset: "0",
          sortAsc: "true",
          sortByField: "date",
        });
        const t = await fetch(`/ebm-ai/api/v1/json/transactions?${query}`, { headers: pageHeaders(latestToken), credentials: "include" });
        const tBody = t.ok ? await t.json() : null;
        const tx = firstArray(tBody);
        lines.push(
          `3. Transactions, first account, last 30 days: HTTP ${t.status}` +
            (t.ok
              ? `, ${tx ? tx.items.length : 0} under "${tx ? tx.key : "-"}", hasNext=${tBody && tBody.meta ? tBody.meta.hasNext : "?"}`
              : ` (${await reasonOf(t)})`),
        );
        if (tx && tx.items[0]) lines.push(`   Transaction fields: ${Object.keys(tx.items[0]).join(", ")}`);
        ran = t.ok;
      } else {
        lines.push("3. Transactions: skipped (no account id)");
      }
      lines.push(ran ? "Done. Sign out when you're finished." : "Not all checks passed; paste this box to Claude.");
      show(lines);
    } catch (error) {
      show([...lines, `Stopped: ${maskDigits(String(error && error.message ? error.message : error).split("\n")[0])}`]);
    } finally {
      running = false;
    }
  }

  // Run once, automatically, after sign-in (off the sign-in/code screens, page has made calls).
  const timer = setInterval(() => {
    if (ran) return clearInterval(timer);
    if (!onSignInScreens() && sessionStorage.getItem(RECON_TOKEN_KEY)) {
      clearInterval(timer);
      setTimeout(run, 3000); // let the accounts page make its own API calls first
    }
  }, 2000);
})();
