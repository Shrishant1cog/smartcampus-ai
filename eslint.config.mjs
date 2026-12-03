// @ts-check
/**
 * SmartCampus AI — ESLint flat configuration.
 *
 * One root config covers every TypeScript workspace (packages/*, apps/api,
 * apps/web). The Python service (services/ai) is linted with ruff instead,
 * and the Flutter app (apps/mobile) with `flutter analyze`.
 */
import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/build/**",
      "**/out/**",
      "**/.next/**",
      "**/coverage/**",
      "**/.venv/**",
      "**/__pycache__/**",
      "**/*.d.ts",
      "packages/database/generated/**",
      "gitleaks-report.*",
      "*.sarif",
    ],
  },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ["**/*.ts", "**/*.tsx"],
    rules: {
      "@typescript-eslint/consistent-type-imports": [
        "error",
        { prefer: "type-imports", fixStyle: "inline-type-imports" },
      ],
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      eqeqeq: ["error", "always"],
      "no-console": "off",
    },
  },
  {
    files: ["**/*.mjs"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
    },
  },
);
