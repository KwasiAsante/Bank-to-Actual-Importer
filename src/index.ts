import { main } from "./cli/main.js";

// Set the exit code instead of calling process.exit(), so buffered log lines are flushed first.
process.exitCode = await main(process.argv.slice(2), {
    env: process.env,
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
});
