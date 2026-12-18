/**
 * The progress panel on Simplii's page. It lives in a closed shadow root, so the page's
 * styles can't change it and the page's scripts can't read it, and it only ever sets
 * textContent (never HTML). What it says comes from panel-model.ts.
 */
import { type PanelState, panelText, type Tone } from "./panel-model.js";

const COLORS: Record<Tone, string> = { busy: "#0969da", ok: "#1a7f37", error: "#cf222e" };

const STYLE = `
:host { all: initial; }
.panel { position: fixed; top: 12px; right: 12px; z-index: 2147483647; width: 300px; box-sizing: border-box;
  padding: 12px 14px; background: #fff; color: #1f2328; font: 13px/1.4 system-ui, sans-serif;
  border: 1px solid #d0d7de; border-left: 4px solid var(--tone); border-radius: 8px; box-shadow: 0 4px 16px rgba(0,0,0,.15); }
.top { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.title { font-size: 11px; color: #656d76; text-transform: uppercase; letter-spacing: .04em; }
.heading { font-weight: 600; margin: 2px 0 6px; color: var(--tone); }
ul { margin: 0; padding: 0; list-style: none; }
li { margin: 2px 0; font-variant-numeric: tabular-nums; }
.problem { margin-top: 8px; }
.next { margin-top: 4px; font-weight: 600; }
button { all: unset; cursor: pointer; color: #656d76; font-size: 16px; line-height: 1; padding: 0 2px; }
button:focus-visible { outline: 2px solid #0969da; border-radius: 3px; }
`;

export class ProgressPanel {
    readonly #host = document.createElement("simplii-importer-panel");
    readonly #box = document.createElement("div");
    readonly #heading = document.createElement("div");
    readonly #list = document.createElement("ul");
    readonly #problem = document.createElement("div");
    readonly #next = document.createElement("div");
    readonly #token: () => string | undefined;
    #closed = false;

    /** `token` returns the session token, if held, so it can be scrubbed from what is shown. */
    constructor(token: () => string | undefined) {
        this.#token = token;
        const root = this.#host.attachShadow({ mode: "closed" });
        const style = document.createElement("style");
        style.textContent = STYLE;

        this.#box.className = "panel";
        this.#box.setAttribute("role", "status");
        this.#box.setAttribute("aria-live", "polite");

        const top = document.createElement("div");
        top.className = "top";
        const title = document.createElement("span");
        title.className = "title";
        title.textContent = "Simplii → Actual";
        const close = document.createElement("button");
        close.type = "button";
        close.textContent = "×";
        close.title = "Hide";
        close.setAttribute("aria-label", "Hide this panel");
        close.addEventListener("click", () => {
            this.#closed = true;
            this.#host.remove();
        });
        top.append(title, close);

        this.#heading.className = "heading";
        this.#problem.className = "problem";
        this.#next.className = "next";
        this.#box.append(top, this.#heading, this.#list, this.#problem, this.#next);
        root.append(style, this.#box);
    }

    /** Shows the state, adding the panel to the page the first time. Once the owner hides it, it stays hidden. */
    show(state: PanelState): void {
        const text = panelText(state, this.#token());
        this.#box.style.setProperty("--tone", COLORS[text.tone]);
        this.#heading.textContent = text.heading;
        this.#list.replaceChildren(
            ...text.lines.map((line) => {
                const item = document.createElement("li");
                item.textContent = line;
                return item;
            }),
        );
        this.#problem.textContent = text.problem ?? "";
        this.#problem.hidden = text.problem === undefined;
        this.#next.textContent = text.nextStep === undefined ? "" : `Next: ${text.nextStep}`;
        this.#next.hidden = text.nextStep === undefined;
        if (!this.#closed && !this.#host.isConnected) document.documentElement.append(this.#host);
    }
}
