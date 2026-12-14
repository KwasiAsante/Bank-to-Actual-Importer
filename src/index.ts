// import { loadConfig } from "./config/load.js";
// import type { Config } from "./config/schema.js";
// import { readSecret } from "./config/secrets.js";

// function loadConfigOrExit(path: string): Config {
//     try {
//         return loadConfig(path);
//     } catch (error) {
//         console.error(error instanceof Error ? error.message : error);
//         process.exit(1);
//     }
// }

// function loadSecretOrExit(name: string, envVar: string): string {
//     try {
//         return readSecret(name, envVar);
//     } catch (error) {
//         console.error(error instanceof Error ? error.message : error);
//         process.exit(1);
//     }
// }

// const config = loadConfigOrExit(process.env.CONFIG_PATH || "./config.yml");
// console.log(`Loaded config with ${config.banks.length} bank(s)`);

// const secret = loadSecretOrExit("actual_password", "ACTUAL_PASSWORD");
// console.log(`Secret loaded: ${secret}`);