import { todoReference } from "./rules/todo-reference.mjs";

/**
 * Theatron's own lint rules. Each rule lives in its own kebab-case file under `rules/`. The Studio
 * rules are the exception: they live inside `studio.mjs`, so that one file can be copied alone.
 */
export const theatron = {
  meta: { name: "theatron" },
  rules: {
    "todo-reference": todoReference,
  },
};
