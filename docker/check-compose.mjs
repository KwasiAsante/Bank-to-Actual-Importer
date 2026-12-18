// Checks the resolved compose file against the deployment rules (#74; spec: Deployment, Security):
//   docker compose config --format json | node docker/check-compose.mjs
import { stdout } from "node:process";
import process from "node:process";

// Read stdin as a stream: readFileSync(0) can fail with EAGAIN when stdin is a non-blocking pipe.
let input = "";
for await (const chunk of process.stdin) input += chunk;
const config = JSON.parse(input);
const services = config.services ?? {};
const problems = [];
const check = (ok, message) => {
    if (!ok) problems.push(message);
};

const importer = services["simplii-importer"];
const browser = services["simplii-browser"];
check(importer !== undefined && browser !== undefined, "both simplii-importer and simplii-browser must be defined");

for (const [name, service] of Object.entries(services)) {
    // Published ports: only noVNC, only on 127.0.0.1.
    for (const port of service.ports ?? []) {
        check(port.host_ip === "127.0.0.1", `${name}: port ${port.target} is published on ${port.host_ip || "every address (0.0.0.0)"}, not 127.0.0.1`);
        check(name === "simplii-browser" && port.target === 6080, `${name}: port ${port.target} must not be published (only the browser's noVNC, 6080)`);
    }
    // No Docker socket, no privileged mode.
    for (const volume of service.volumes ?? []) {
        check(!String(volume.source ?? "").includes("docker.sock"), `${name}: mounts the Docker socket`);
        check(volume.source !== "browser-profile" || name === "simplii-browser", `${name}: mounts the browser profile volume (only the browser may)`);
    }
    check(service.privileged !== true, `${name}: runs privileged`);
    check((service.cap_drop ?? []).includes("ALL"), `${name}: must drop all capabilities (cap_drop: [ALL])`);
    const added = service.cap_add ?? [];
    const allowed = name === "simplii-browser" ? ["SYS_CHROOT"] : [];
    check(added.every((cap) => allowed.includes(cap.replace(/^CAP_/, ""))), `${name}: adds capabilities beyond ${allowed.join(", ") || "none"}: ${added.join(", ")}`);
    check((service.security_opt ?? []).includes("no-new-privileges:true"), `${name}: must set no-new-privileges:true`);
    check((service.security_opt ?? []).every((opt) => !/seccomp[:=]unconfined/.test(opt)), `${name}: seccomp is unconfined`);
}

if (browser) {
    const seccomp = (browser.security_opt ?? []).find((opt) => opt.startsWith("seccomp"));
    check(seccomp !== undefined && seccomp.endsWith("chromium.json"), "simplii-browser: must use the narrow seccomp profile (docker/browser/seccomp/chromium.json)");
    check((browser.volumes ?? []).some((v) => v.source === "browser-profile" && v.target === "/home/browser/profile"), "simplii-browser: must keep its profile in the browser-profile volume");
    check(!Object.keys(browser.networks ?? {}).includes("actual"), "simplii-browser: must not be on Actual's network");
    check(Object.keys(browser.secrets ?? {}).length === 0 || (browser.secrets ?? []).every((s) => s.source === "launcher_api_key"), "simplii-browser: may only have the launcher_api_key secret");
}
if (importer) {
    check(Object.keys(importer.networks ?? {}).includes("actual"), "simplii-importer: must be on Actual's network");
}

if (problems.length > 0) {
    for (const problem of problems) process.stderr.write(`FAIL: ${problem}\n`);
    process.exitCode = 1;
} else {
    stdout.write("ok: compose file follows the deployment rules (127.0.0.1-only noVNC, no other published ports, profile only in the browser, no Docker socket, narrow seccomp)\n");
}
