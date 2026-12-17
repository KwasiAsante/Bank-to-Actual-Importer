// Observes (never changes) the request headers of Simplii API calls, so the proof can
// compare the page's own accounts request with ours. Secret-looking values are hidden,
// digit runs masked. Everything is kept in chrome.storage.session: memory only, cleared
// when Chrome closes, and not readable by the page.
const WATCH = "/ebm-ai/api/v2/json/accounts";
const SECRET = /token|cookie|auth|csrf|xsrf|session|secret|signature|nonce/i;

const show = (name, value) =>
  SECRET.test(name) ? `[hidden, ${String(value ?? "").length} chars]` : String(value ?? "").replace(/\d{4,}/g, "####");

// First 8 hex chars of SHA-256: enough to tell values apart, impossible to turn back into a token.
async function fingerprint(value) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(hash)].slice(0, 4).map((b) => b.toString(16).padStart(2, "0")).join("");
}

chrome.webRequest.onSendHeaders.addListener(
  async (d) => {
    const headers = d.requestHeaders || [];
    const token = headers.find((h) => h.name.toLowerCase() === "x-auth-token")?.value;
    if (token) {
      // The token the page itself is using right now (kept in memory for Test B).
      await chrome.storage.session.set({ latestToken: token, latestTokenFp: await fingerprint(token) });
    }
    if (!new URL(d.url).pathname.endsWith(WATCH)) return;
    const { calls = [] } = await chrome.storage.session.get("calls");
    calls.push({
      id: d.requestId,
      time: d.timeStamp,
      method: d.method,
      headers: headers.map((h) => [h.name.toLowerCase(), show(h.name, h.value)]),
      tokenFp: token ? await fingerprint(token) : null,
      status: null,
    });
    await chrome.storage.session.set({ calls: calls.slice(-10) });
  },
  { urls: ["https://online.simplii.com/*"] },
  ["requestHeaders", "extraHeaders"],
);

chrome.webRequest.onCompleted.addListener(
  async (d) => {
    if (!new URL(d.url).pathname.endsWith(WATCH)) return;
    const { calls = [] } = await chrome.storage.session.get("calls");
    const call = calls.find((c) => c.id === d.requestId);
    if (call) {
      call.status = d.statusCode;
      await chrome.storage.session.set({ calls });
    }
  },
  { urls: ["https://online.simplii.com/*"] },
);

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg === "get-calls") {
    chrome.storage.session.get("calls").then(({ calls = [] }) => reply(calls));
    return true;
  }
  if (msg === "get-page-token") {
    chrome.storage.session.get(["latestToken", "latestTokenFp"]).then((v) => reply(v));
    return true;
  }
  return false;
});
