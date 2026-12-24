// Only rules that find mistakes. Style is not checked.
const mistakes = ["array-callback-return", "constructor-super", "for-direction", "getter-return",
  "no-async-promise-executor", "no-class-assign", "no-compare-neg-zero", "no-cond-assign", "no-const-assign",
  "no-constant-binary-expression", "no-dupe-class-members", "no-dupe-else-if", "no-dupe-keys", "no-duplicate-case",
  "no-empty-character-class", "no-ex-assign", "no-fallthrough", "no-func-assign", "no-global-assign",
  "no-import-assign", "no-invalid-regexp", "no-loss-of-precision", "no-new-native-nonconstructor", "no-obj-calls",
  "no-self-assign", "no-self-compare", "no-setter-return", "no-sparse-arrays", "no-template-curly-in-string",
  "no-this-before-super", "no-undef", "no-unexpected-multiline", "no-unreachable", "no-unreachable-loop",
  "no-unsafe-finally", "no-unsafe-negation", "no-unsafe-optional-chaining", "no-unused-private-class-members",
  "no-useless-backreference", "require-yield", "use-isnan", "valid-typeof"];

const readable = names => Object.fromEntries(names.map(name => [name, "readonly"]));
const unused = {args: "none", caughtErrors: "none", ignoreRestSiblings: true};

export default [
  {ignores: ["**/dist/", "**/.*/"]},
  {
    files: ["**/*.js", "**/*.mjs", "**/*.jsx"],
    languageOptions: {
      globals: readable(Object.getOwnPropertyNames(globalThis)),
      parserOptions: {ecmaFeatures: {jsx: true}},
    },
    rules: {...Object.fromEntries(mistakes.map(rule => [rule, "error"])), "no-unused-vars": ["error", unused]},
  },
  {
    // The dashboard tests also pass functions to a browser.
    files: ["packages/plugin/web/**", "packages/plugin/test/*dashboard.browser.mjs"],
    languageOptions: {globals: readable(["document", "window", "getComputedStyle", "innerHeight", "innerWidth",
      "location", "history", "Image", "IntersectionObserver", "ResizeObserver", "requestAnimationFrame",
      "cancelAnimationFrame"])},
  },
  {
    // This rule does not know that JSX uses a component.
    files: ["**/*.jsx"],
    rules: {"no-unused-vars": "off"},
  },
  {
    // Found when this check was added, and still to be fixed there. Remove each line with its fix.
    files: ["packages/service/src/acquisition/clients.js", "packages/plugin/test/status-dashboard.browser.mjs",
      "packages/plugin/web/instances-view.js"],
    rules: {"no-unused-vars": ["warn", unused], "no-fallthrough": "warn"},
  },
];
