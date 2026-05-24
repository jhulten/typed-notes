import eslint from "@typescript-eslint/eslint-plugin";
import parser from "@typescript-eslint/parser";
import n from "eslint-plugin-n";

export default [
  {
    files: ["src/**/*.ts"],
    languageOptions: {
      parser,
      parserOptions: {
        project: "./tsconfig.json",
        ecmaVersion: 2022,
        sourceType: "module",
      },
    },
    plugins: {
      "@typescript-eslint": eslint,
      n,
    },
    rules: {
      // TypeScript strict rules
      ...eslint.configs["strict-type-checked"].rules,
      ...eslint.configs["stylistic-type-checked"].rules,

      // Require node: protocol prefix on all built-in imports
      "n/prefer-node-protocol": "error",

      // Ban packages that have direct Node.js stdlib equivalents.
      // Each ban includes a message pointing to the native alternative.
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "fs-extra",
              message:
                "Use node:fs/promises instead (mkdir, rm, cp, readdir all supported natively in Node 20).",
            },
            {
              name: "rimraf",
              message:
                "Use fs.rm(path, { recursive: true, force: true }) from node:fs/promises.",
            },
            {
              name: "mkdirp",
              message:
                "Use fs.mkdir(path, { recursive: true }) from node:fs/promises.",
            },
            {
              name: "make-dir",
              message:
                "Use fs.mkdir(path, { recursive: true }) from node:fs/promises.",
            },
            {
              name: "path-exists",
              message:
                "Use fs.access(path) from node:fs/promises, wrapped in try/catch.",
            },
            {
              name: "node-fetch",
              message: "Use the global fetch() built into Node.js 18+.",
            },
            {
              name: "axios",
              message:
                "Use the global fetch() built into Node.js 18+. It supports streaming, abort signals, and JSON bodies.",
            },
            {
              name: "got",
              message: "Use the global fetch() built into Node.js 18+.",
            },
            {
              name: "request",
              message: "Use the global fetch() built into Node.js 18+.",
            },
            {
              name: "path",
              message:
                'Use node:path instead. Prefer the node: protocol prefix: import path from "node:path".',
            },
            {
              name: "execa",
              message:
                "Use node:child_process (spawn, exec, execFile) from the Node.js stdlib.",
            },
            {
              name: "cross-spawn",
              message:
                "Use node:child_process from the Node.js stdlib. Cross-platform concerns are handled by Node itself on supported platforms.",
            },
            {
              name: "lodash",
              message:
                "Use native Array, Object, and String methods. Node 20 / ES2022 covers all common lodash use cases.",
            },
          ],
          patterns: [
            {
              group: ["lodash/*"],
              message:
                "Use native Array, Object, and String methods instead of lodash.",
            },
          ],
        },
      ],
    },
  },
];
