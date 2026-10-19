import js from "@eslint/js";
import tseslint from "typescript-eslint";
import hooks from "eslint-plugin-react-hooks";

export default tseslint.config(
  { ignores: [".next/**", ".wrangler/**", "cloudflare/.wrangler/**", ".db-tools/**",
    "node_modules/**", "frontend/**", "backend/**", "next-env.d.ts", "public/**"] },
  { files: ["**/*.ts", "**/*.tsx"], extends: [js.configs.recommended, ...tseslint.configs.recommended],
    plugins: { "react-hooks": hooks }, rules: { ...hooks.configs.recommended.rules } },
);
