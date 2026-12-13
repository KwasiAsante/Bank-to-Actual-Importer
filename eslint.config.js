import { defineConfig, globalIgnores } from "eslint/config"
import js from "@eslint/js"
import tseslint from "typescript-eslint"

export default defineConfig(
    globalIgnores(["dist/", "coverage/", ".history/"]),
    js.configs.recommended,
    tseslint.configs.recommended
)