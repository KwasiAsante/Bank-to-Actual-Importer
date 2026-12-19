/**
 * Development builds only: the button for the idle-lifetime spike (#17). The test
 * itself, and how it is recorded, is in idle-test.ts.
 */
import { ENDPOINTS } from "../simplii-client.js";
import { describeRecord, IDLE_RECORD_KEY, type IdleDeps, type IdleRecord, parseIdlePlan, runIdleTest, simpliiPath } from "./idle-test.js";

/** The real dependencies, for content.ts. */
export function browserIdleDeps(
    client: { get(path: string): Promise<unknown> },
    show: (text: string) => void,
): IdleDeps {
    return {
        now: () => Date.now(),
        sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        refresh: () => client.get(ENDPOINTS.session),
        check: () => client.get(ENDPOINTS.accounts),
        save: (record) => chrome.storage.local.set({ [IDLE_RECORD_KEY]: record }),
        show,
    };
}

/**
 * Adds the button. On load it prints the last test's record, then waits for a click:
 * a prompt asks for the plan, and the page's own Simplii calls and its unloading are
 * added to the record while the test runs.
 */
export async function addIdleTimerButton(
    client: { get(path: string): Promise<unknown> },
    addButton: (label: string, slot: number, action: (show: (text: string) => void) => Promise<string>) => void,
    log: string,
): Promise<void> {
    const stored = (await chrome.storage.local.get(IDLE_RECORD_KEY))[IDLE_RECORD_KEY] as IdleRecord | undefined;
    if (stored) console.info(`${log} last ${describeRecord(stored)}`);

    addButton("Idle timer (dev)", 2, async (show) => {
        const plan = parseIdlePlan(
            window.prompt('Idle test. Minutes to wait, e.g. "20". To test refresh, add GET /sessions every N minutes: "25/5". Don\'t touch the page meanwhile.', "20"),
        );
        if (!plan) return "Idle timer: cancelled";

        const record: IdleRecord = { plan, startedAt: Date.now(), lastSeen: 0, events: [] };
        const deps = browserIdleDeps(client, show);
        const since = () => Math.round((Date.now() - record.startedAt) / 1000);

        // The page's own Simplii calls (ours show up here too, at the same times).
        const observer = new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
                const path = simpliiPath(entry.name);
                if (path) {
                    record.events.push({ at: since(), what: `page call: ${path}` });
                    void deps.save(record);
                }
            }
        });
        observer.observe({ type: "resource", buffered: false });
        const onHide = () => {
            record.events.push({ at: since(), what: "page unloaded (navigated away or closed)" });
            record.lastSeen = since();
            void deps.save(record);
        };
        window.addEventListener("pagehide", onHide);

        try {
            const result = await runIdleTest(plan, record, deps);
            console.info(`${log} ${describeRecord(record)}`);
            return `Idle: ${result}`;
        } finally {
            observer.disconnect();
            window.removeEventListener("pagehide", onHide);
        }
    });
}
