import obsidianmd from "eslint-plugin-obsidianmd";

export default [
  { ignores: ["node_modules/**", "Release/**", "main.js", "release.mjs", ".vscode/**"] },
  ...obsidianmd.configs.recommended,
  {
    files: ["src/**/*.ts"],
    languageOptions: { parserOptions: { projectService: true } },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/explicit-module-boundary-types": "warn",
      "no-console": ["warn", { allow: ["warn", "error", "debug"] }],
      "no-regex-spaces": "error",
    },
  },
];
