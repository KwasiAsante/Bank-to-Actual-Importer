/**
 * Development builds only: a fixed button on Simplii's accounts page that runs a test
 * action and shows its short result. `slot` stacks buttons above the capture button. The
 * action can update the label while it runs with `show`.
 */
export function addDevButton(label: string, slot: number, action: (show: (text: string) => void) => Promise<string>): void {
    const button = document.createElement("button");
    button.textContent = label;
    button.style.cssText =
        `position:fixed;right:12px;bottom:${12 + slot * 44}px;z-index:2147483647;padding:8px 12px;font:13px system-ui;` +
        "background:#1f2328;color:#fff;border:0;border-radius:6px;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.3)";
    button.addEventListener("click", () => {
        void (async () => {
            button.disabled = true;
            button.textContent = "Running…";
            try {
                button.textContent = await action((text) => (button.textContent = text));
            } catch (error) {
                button.textContent = "Failed: see console";
                console.warn(`[simplii-importer] ${label} failed: ${error instanceof Error ? error.message : "unknown error"}`);
            }
        })();
    });
    document.documentElement.append(button);
}
