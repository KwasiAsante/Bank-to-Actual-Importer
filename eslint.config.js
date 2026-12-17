import { defineConfig, globalIgnores } from "eslint/config"
import js from "@eslint/js"
import tseslint from "typescript-eslint"

export default defineConfig(
    globalIgnores(["dist/", "extension/dist/", "coverage/", ".history/", "spikes/"]),
    js.configs.recommended,
    tseslint.configs.recommended
)