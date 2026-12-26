import { defineConfig, globalIgnores } from "eslint/config";
import nextCoreWebVitals from "eslint-config-next/core-web-vitals";
import reactHooks from "eslint-plugin-react-hooks";

export default defineConfig([
  // Keep the starter on the flat config export that actually runs under the pinned ESLint/Next toolchain.
  ...nextCoreWebVitals,
  {
    plugins: { "react-hooks": reactHooks },
    rules: {
      // Keep async data-loading and browser-storage effects visible as warnings;
      // this static rule cannot infer updates made after awaited client requests.
      "react-hooks/set-state-in-effect": "warn",
    },
  },
  globalIgnores([".next/**", "out/**", "build/**", "android/**", "next-env.d.ts"]),
]);
