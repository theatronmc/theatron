import { todoReference } from "./rules/todo-reference.mjs";

/** Theatron's own lint rules. Each rule lives in its own kebab-case file under `rules/`. */
export const theatron = {
  meta: { name: "theatron" },
  rules: {
    "todo-reference": todoReference,
  },
};
