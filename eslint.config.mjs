import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // Keep legacy cleanup visible without making dependency-only upgrades fail CI.
      "@typescript-eslint/no-explicit-any": "warn",
      "react-hooks/preserve-manual-memoization": "warn",
      "react-hooks/set-state-in-effect": "warn",
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    "app/.agents/**",
    ".taste-skill/**",

    ".next/**",
    "out/**",
    "build/**",
    "backend/dist/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
