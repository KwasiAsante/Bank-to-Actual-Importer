// Builds chromium.json: Docker's default seccomp profile plus the four namespace calls
// Chromium's sandbox needs, and nothing more. (#72; replaces seccomp=unconfined.)
//
//   node docker/browser/seccomp/make-profile.mjs [moby-default.json] [chromium.json]
//
// moby-default.json is Docker's own default profile, as vendored in Docker's source for
// the version in use (now 29.10.1):
//   https://github.com/moby/moby/blob/docker-v29.10.1/vendor/github.com/moby/profiles/seccomp/default.json
// To move to another Docker version, replace that file and run this script again.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { argv, stdout } from "node:process";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const [src = join(here, "moby-default.json"), out = join(here, "chromium.json")] = argv.slice(2);

// Every CLONE_NEW* flag: the mask Docker's own clone rule uses.
const NS_MASK = 0x7e020000;
const CLONE_NEWUSER = 0x10000000;
const CLONE_NEWPID = 0x20000000;
const CLONE_NEWNET = 0x40000000;

// Each call is allowed only with exactly these namespace flags (other flag bits are free).
// Measured Dec 18, 2026 with Chromium 156: take any one away and the sandbox can't start.
const allowed = [
    // Credentials::CanCreateProcessInNewUserNS: the check that user namespaces work.
    { name: "clone", flags: CLONE_NEWUSER },
    // The namespace sandbox launches the zygote in new user, PID and network namespaces.
    { name: "clone", flags: CLONE_NEWUSER | CLONE_NEWPID | CLONE_NEWNET },
    // Each renderer gets its own PID namespace.
    { name: "clone", flags: CLONE_NEWPID },
    // Moving into a new user namespace.
    { name: "unshare", flags: CLONE_NEWUSER },
];

const profile = JSON.parse(readFileSync(src, "utf8"));
for (const { name, flags } of allowed) {
    profile.syscalls.push({
        names: [name],
        action: "SCMP_ACT_ALLOW",
        // (flags argument & every namespace flag) must equal exactly these flags.
        args: [{ index: 0, value: NS_MASK, valueTwo: flags, op: "SCMP_CMP_MASKED_EQ" }],
        // On s390 the clone flags are the second argument; this image isn't built for it.
        excludes: { arches: ["s390", "s390x"] },
    });
}
writeFileSync(out, JSON.stringify(profile, null, 2) + "\n");
stdout.write(`Wrote ${out}: Docker's default profile plus ${allowed.length} namespace rules for Chromium's sandbox` + "\n");
