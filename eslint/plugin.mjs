import { engineNoRawDataAccess } from "./rules/engine-no-raw-data-access.mjs";
import { enginePublicEntry } from "./rules/engine-public-entry.mjs";
import { enginePublicEntryNoRepository } from "./rules/engine-public-entry-no-repository.mjs";
import { todoReference } from "./rules/todo-reference.mjs";

/**
 * Theatron's own lint rules. Each rule lives in its own kebab-case file under `rules/`. The Studio
 * rules are the exception: they live inside `studio.mjs`, so that one file can be copied alone.
 */
export const theatron = {
  meta: { name: "theatron" },
  rules: {
    "engine-no-raw-data-access": engineNoRawDataAccess,
    "engine-public-entry": enginePublicEntry,
    "engine-public-entry-no-repository": enginePublicEntryNoRepository,
    "todo-reference": todoReference,
  },
};
