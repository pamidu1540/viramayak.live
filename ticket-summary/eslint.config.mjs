// SPDX-License-Identifier: MPL-2.0
import js from "@eslint/js";
import globals from "globals";

export default [
  { ignores: ["node_modules/**", ".tools/**", ".wrangler/**", "generated/**"] },
  js.configs.recommended,
  { rules: { "prefer-const": "error", eqeqeq: ["error", "always"] } },
  {
    files: ["public/**/*.js"],
    languageOptions: { sourceType: "script", globals: globals.browser },
  },
  {
    files: ["worker/**/*.mjs"],
    languageOptions: { globals: globals.worker },
  },
  {
    files: ["*.cjs", "eslint.config.mjs"],
    languageOptions: { globals: globals.node },
  },
];
