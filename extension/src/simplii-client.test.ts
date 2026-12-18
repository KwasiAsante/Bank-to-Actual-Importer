import { describe, expect, it } from "vitest";
import {
    createSimpliiClient,
    ENDPOINTS,
    errorCode,
    maskDigits,
    SimpliiError,
    SimpliiForbiddenError,
    SimpliiResponseError,
    SimpliiUnauthorizedError,
    simpliiHeaders,
} from "./simplii-client.js";
import { NotSignedInError } from "./session-token.js";

// Made up, same shape as Simplii's.
const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde";

interface Call {
    url: string;
    init: RequestInit;
}

/** A fake fetch that records calls and answers with the given response. */
function fakeFetch(answer: () => Response | Promise<Response>) {
    const calls: Call[] = [];
    const fn = (async (input: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(input), init: init ?? {} });
        return answer();
    }) as typeof fetch;
    return { fn, calls };
}

const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function client(answer: () => Response | Promise<Response>, token: () => string = () => TOKEN) {
    const fake = fakeFetch(answer);
    return { api: createSimpliiClient({ token, fetch: fake.fn }), calls: fake.calls };
}

async function caught(promise: Promise<unknown>): Promise<SimpliiError> {
    try {
        await promise;
    } catch (error) {
        return error as SimpliiError;
    }
    throw new Error("expected a rejection");
}

describe("simpliiHeaders", () => {
    it("matches the spec's header table exactly, with no content-type", () => {
        expect(simpliiHeaders(TOKEN)).toEqual({
            "x-auth-token": TOKEN,
            accept: "application/json",
            "accept-language": "en",
            brand: "pcf",
            "client-type": "DEFAULT_WEB",
        });
    });
});

describe("get", () => {
    it("sends a GET to Simplii with the headers, cookies and no cache", async () => {
        const { api, calls } = client(() => json(200, { accounts: [] }));
        expect(await api.get(ENDPOINTS.accounts)).toEqual({ accounts: [] });
        expect(calls).toHaveLength(1);
        const [call] = calls;
        expect(call?.url).toBe("https://online.simplii.com/ebm-ai/api/v2/json/accounts");
        expect(call?.init.method).toBe("GET");
        expect(call?.init.headers).toEqual(simpliiHeaders(TOKEN));
        expect(call?.init.credentials).toBe("include");
        expect(call?.init.cache).toBe("no-store");
        expect(call?.init.body).toBeUndefined();
    });

    it("adds the query parameters", async () => {
        const { api, calls } = client(() => json(200, { transactions: [] }));
        await api.get(ENDPOINTS.transactions, { accountId: "abc", limit: 100, sortAsc: true });
        expect(calls[0]?.url).toBe("https://online.simplii.com/ebm-ai/api/v1/json/transactions?accountId=abc&limit=100&sortAsc=true");
    });

    it("asks for the token on every call, so a new sign-in is picked up", async () => {
        let current = "first";
        const { api, calls } = client(() => json(200, {}), () => current);
        await api.get(ENDPOINTS.accounts);
        current = "second";
        await api.get(ENDPOINTS.accounts);
        expect(calls.map((c) => (c.init.headers as Record<string, string>)["x-auth-token"])).toEqual(["first", "second"]);
    });

    it("refuses paths outside Simplii's API, and never calls another host", async () => {
        const { api, calls } = client(() => json(200, {}));
        await expect(api.get("https://evil.example/ebm-ai")).rejects.toThrow(/Not a Simplii API path/);
        await expect(api.get("//evil.example/ebm-ai")).rejects.toThrow(/Not a Simplii API path/);
        expect(calls).toHaveLength(0);
    });

    it("passes a missing token on as NotSignedInError, without calling Simplii", async () => {
        const { api, calls } = client(
            () => json(200, {}),
            () => {
                throw new NotSignedInError();
            },
        );
        await expect(api.get(ENDPOINTS.accounts)).rejects.toThrow(NotSignedInError);
        expect(calls).toHaveLength(0);
    });
});

describe("errors", () => {
    const precheck = { problems: [{ code: "0403", details: { reason: "api-precheck-fail" } }] };

    it("401 → SimpliiUnauthorizedError", async () => {
        const error = await caught(client(() => json(401, {})).api.get(ENDPOINTS.accounts));
        expect(error).toBeInstanceOf(SimpliiUnauthorizedError);
        expect(error.status).toBe(401);
        expect(error.message).toContain("sign in again");
    });

    it("403 → SimpliiForbiddenError with Simplii's reason as the code", async () => {
        const error = await caught(client(() => json(403, precheck)).api.get(ENDPOINTS.accounts));
        expect(error).toBeInstanceOf(SimpliiForbiddenError);
        expect(error.status).toBe(403);
        expect(error.code).toBe("api-precheck-fail");
        expect(error.message).toContain("403 (api-precheck-fail)");
    });

    it("other statuses → SimpliiResponseError", async () => {
        const error = await caught(client(() => json(500, { problems: [{ code: "0001" }] })).api.get(ENDPOINTS.accounts));
        expect(error).toBeInstanceOf(SimpliiResponseError);
        expect([error.status, error.code]).toEqual([500, "0001"]);
    });

    it("a 200 whose body isn't JSON → SimpliiResponseError", async () => {
        const error = await caught(client(() => new Response("<html>maintenance</html>", { status: 200 })).api.get(ENDPOINTS.accounts));
        expect(error).toBeInstanceOf(SimpliiResponseError);
        expect(error.message).toContain("not JSON");
    });

    it("an error without a JSON body still carries the status", async () => {
        const error = await caught(client(() => new Response("Bad gateway", { status: 502 })).api.get(ENDPOINTS.accounts));
        expect([error.status, error.code]).toEqual([502, undefined]);
    });

    it("no response → SimpliiResponseError with status 0", async () => {
        const error = await caught(
            client(() => {
                throw new TypeError("Failed to fetch");
            }).api.get(ENDPOINTS.accounts),
        );
        expect(error).toBeInstanceOf(SimpliiResponseError);
        expect(error.status).toBe(0);
        expect(error.message).toContain("network error");
    });

    it("a timeout says so", async () => {
        const error = await caught(
            client(() => {
                throw new DOMException("The operation timed out.", "TimeoutError");
            }).api.get(ENDPOINTS.accounts),
        );
        expect(error.message).toContain("timed out");
    });

    it("never puts the token, or long digit runs from Simplii, into an error", async () => {
        const lettersOnly = "AbCdEfGhIjKlMnOp";
        const echo = { problems: [{ details: { reason: `bad ${lettersOnly} card 4500123412341234` } }] };
        for (const status of [401, 403, 500]) {
            const error = await caught(client(() => json(status, echo), () => lettersOnly).api.get(ENDPOINTS.accounts));
            const shown = `${error.message} ${error.code ?? ""} ${JSON.stringify(error)}`;
            expect(shown).not.toContain(lettersOnly);
            expect(shown).not.toContain("4500123412341234");
        }
    });
});

describe("errorCode", () => {
    it("prefers details.reason, then code", () => {
        expect(errorCode({ problems: [{ code: "X1", details: { reason: "why" } }] })).toBe("why");
        expect(errorCode({ problems: [{ code: "X1" }] })).toBe("X1");
    });

    it("returns undefined for anything else", () => {
        for (const body of [null, "text", {}, { problems: [] }, { problems: ["x"] }, { problems: [{ code: 5 }] }]) {
            expect(errorCode(body)).toBeUndefined();
        }
    });
});

describe("maskDigits", () => {
    it("keeps only the last 4 of long digit runs", () => {
        expect(maskDigits("card 4500123412341234 code 0403")).toBe("card ############1234 code 0403");
    });
});

describe("endSession", () => {
    it("sends the one DELETE, to the session endpoint, with the same headers and no body", async () => {
        const { api, calls } = client(() => new Response(null, { status: 204 }));
        expect(await api.endSession()).toBe("ended");
        expect(calls).toHaveLength(1);
        const [call] = calls;
        expect(call?.url).toBe("https://online.simplii.com/ebm-anp/api/v1/json/sessions");
        expect(call?.init.method).toBe("DELETE");
        expect(call?.init.headers).toEqual(simpliiHeaders(TOKEN));
        expect(call?.init.credentials).toBe("include");
        expect(call?.init.body).toBeUndefined();
    });

    it("accepts a 200 with a JSON body or with none", async () => {
        expect(await client(() => json(200, { ok: true })).api.endSession()).toBe("ended");
        expect(await client(() => new Response("", { status: 200 })).api.endSession()).toBe("ended");
    });

    it("reads 401 as a session that had already ended", async () => {
        expect(await client(() => json(401, { problems: [{ code: "0001" }] })).api.endSession()).toBe("already-ended");
    });

    it("throws the typed error for other failures, without the token", async () => {
        const forbidden = await caught(client(() => json(403, { problems: [{ code: `bad ${TOKEN}` }] })).api.endSession());
        expect(forbidden).toBeInstanceOf(SimpliiForbiddenError);
        expect(forbidden.message).toMatch(/^Simplii DELETE \/ebm-anp\/api\/v1\/json\/sessions: 403/);
        expect(forbidden.message).not.toContain(TOKEN);

        const down = await caught(client(() => json(500, {})).api.endSession());
        expect(down).toBeInstanceOf(SimpliiResponseError);
        expect(down.status).toBe(500);

        const offline = await caught(
            client(() => {
                throw new TypeError("Failed to fetch");
            }).api.endSession(),
        );
        expect(offline.status).toBe(0);
    });

    it("sends nothing when no token is held", async () => {
        const { api, calls } = client(
            () => json(200, {}),
            () => {
                throw new NotSignedInError("No session token held");
            },
        );
        await expect(api.endSession()).rejects.toBeInstanceOf(NotSignedInError);
        expect(calls).toHaveLength(0);
    });
});
