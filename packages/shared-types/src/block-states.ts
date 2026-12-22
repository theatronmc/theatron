/**
 * The `theatron:block` profile's states, light and binding transitions, shared by authoring, projection and the runtime contract;
 * the plugin repeats them (`ContentBlockStates`). At most 16 states, exactly one initial; an override names only `open` (a
 * trapdoor whose native use and redstone are denied) or `lit` (a bulb or redstone lamp); a door's or slab's states change only
 * their light. A state's `light` (0-15) replaces the profile's; omitted is not 0. Two transitions answering one click are
 * refused. The published form writes only what was stated, so a profile without them keeps its revision.
 */
export const BLOCK_STATE_LIMITS = { states: 16, light: 15 } as const;

/** A state's id: the plugin's `CustomBlockEventsContract.STATE_ID`. */
export const BLOCK_STATE_ID = /^[a-z0-9][a-z0-9_.-]{0,31}$/;

/** The native properties a state may override (where the declared state names them), with the values it may place. */
export const BLOCK_STATEFUL_PROPERTIES: Readonly<Record<string, readonly string[]>> = {
  lit: ["false", "true"],
  open: ["false", "true"],
};

const STATE_FIELDS: ReadonlySet<string> = new Set(["id", "state", "light"]);

type Add = (at: string, code: string, message: string) => void;

export function validateBlockStatesConfig(config: Record<string, unknown>, path: string, add: Add): void {
  const declared = isRecord(config.state) ? config.state : {};
  const nativelyLit = hasOwn(declared, "lit");
  const lightProblem = (value: unknown, at: string) => {
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > BLOCK_STATE_LIMITS.light) {
      add(at, "range", `A light level is an integer from 0 to ${BLOCK_STATE_LIMITS.light}.`);
    } else if (nativelyLit) {
      add(
        at,
        "shape-light",
        "This block gives its light natively, from lit: set lit in its states instead of a light level.",
      );
    }
  };
  if (config.light !== undefined) lightProblem(config.light, `${path}.light`);

  const ids = new Set<string>();
  const states = config.states;
  const stateful = Array.isArray(states) && states.length > 0;
  if (states !== undefined && !Array.isArray(states)) {
    add(`${path}.states`, "type", "States must be an array.");
  } else if (Array.isArray(states)) {
    if (states.length > BLOCK_STATE_LIMITS.states)
      add(`${path}.states`, "limit", `At most ${BLOCK_STATE_LIMITS.states} states are allowed.`);
    states.forEach((raw, index) => {
      const at = `${path}.states.${index}`;
      if (!isRecord(raw)) {
        add(at, "type", "A state must be an object.");
        return;
      }
      for (const field of Object.keys(raw)) {
        if (!STATE_FIELDS.has(field)) add(`${at}.${field}`, "unsupported", `A state has no "${field}" field.`);
      }
      if (typeof raw.id !== "string" || !BLOCK_STATE_ID.test(raw.id)) {
        add(`${at}.id`, "format", "A state id is 1-32 lowercase letters, digits, dots, underscores or hyphens.");
      } else {
        if (ids.has(raw.id)) add(`${at}.id`, "duplicate", `State "${raw.id}" is declared twice.`);
        ids.add(raw.id);
      }
      if (!isRecord(raw.state)) {
        add(`${at}.state`, "type", "A state's native overrides must be an explicit object ({} for none).");
      } else {
        for (const [property, value] of Object.entries(raw.state)) {
          const values = hasOwn(BLOCK_STATEFUL_PROPERTIES, property) ? BLOCK_STATEFUL_PROPERTIES[property] : undefined;
          if (config.shape === "door" || config.shape === "slab") {
            // A door or slab declares no state: its states change only their light.
            add(
              `${at}.state.${property}`,
              "state-property",
              config.shape === "door"
                ? `A door's "${property}" never changes with a state: open is its native use's (nativeUse), the rest its placement's. A door's states change only its light.`
                : `A slab's "${property}" never changes with a state: type is its placement's and its merge's. A slab's states change only its light.`,
            );
          } else if (!values || !hasOwn(declared, property)) {
            add(
              `${at}.state.${property}`,
              "state-property",
              `A state overrides only a declared lit or open, not "${property}".`,
            );
          } else if (!values.includes(value as string)) {
            add(`${at}.state.${property}`, "state-property", `A state cannot place ${property}=${String(value)}.`);
          } else if (property === "open" && config.nativeUse === "allow") {
            add(
              `${at}.state.${property}`,
              "state-native-use",
              "The backing's native use already opens and closes it: deny it to change open with states.",
            );
          } else if (property === "open" && isRecord(config.physics) && config.physics.redstone === "allow") {
            // Redstone the physics allows opens it too; a bulb's lit is not this (its redstone stays native).
            add(
              `${at}.state.${property}`,
              "state-redstone",
              "Redstone already opens and closes it (physics.redstone allow): deny it to change open with states.",
            );
          }
        }
      }
      if (raw.light !== undefined) lightProblem(raw.light, `${at}.light`);
    });
  }

  const initial = config.initialState;
  if (stateful) {
    if (initial === undefined)
      add(`${path}.initialState`, "state-initial", "A block with states names its initial state.");
    else if (typeof initial !== "string" || !ids.has(initial))
      add(`${path}.initialState`, "state-reference", "The initial state is one of the block's states.");
  } else if (initial !== undefined) {
    add(`${path}.initialState`, "state-initial", "Only a block with states names an initial state.");
  }
  validateTransitions(config, path, ids, stateful, add);
}

function validateTransitions(
  config: Record<string, unknown>,
  path: string,
  ids: ReadonlySet<string>,
  stateful: boolean,
  add: Add,
): void {
  if (!Array.isArray(config.interactions)) return;
  const changing: Array<{ index: number; id: unknown; click: unknown; sneaking: unknown }> = [];
  config.interactions.forEach((binding, index) => {
    if (!isRecord(binding) || (binding.set === undefined && binding.toggle === undefined)) return;
    const at = `${path}.interactions.${index}`;
    if (binding.set !== undefined && binding.toggle !== undefined) {
      add(at, "combination", "A binding sets one state or toggles two, not both.");
      return;
    }
    if (!stateful) {
      add(at, "state-reference", "A binding changes state only on a block with states.");
      return;
    }
    if (binding.set !== undefined) {
      if (typeof binding.set !== "string" || !ids.has(binding.set))
        add(`${at}.set`, "state-reference", "The state set is one of the block's states.");
    } else {
      const toggle = binding.toggle;
      if (
        !Array.isArray(toggle) ||
        toggle.length !== 2 ||
        toggle.some((state) => typeof state !== "string") ||
        toggle[0] === toggle[1]
      ) {
        add(`${at}.toggle`, "type", "A toggle names two different states.");
      } else if (!toggle.every((state) => ids.has(state as string))) {
        add(`${at}.toggle`, "state-reference", "A toggled state is one of the block's states.");
      }
    }
    changing.push({ index, id: binding.id, click: binding.click, sneaking: binding.sneaking ?? "any" });
  });
  const overlaps = (left: unknown, right: unknown) => left === "any" || right === "any" || left === right;
  for (let second = 1; second < changing.length; second++) {
    const current = changing[second];
    if (!current) continue;
    const other = changing
      .slice(0, second)
      .find((first) => overlaps(first.click, current.click) && overlaps(first.sneaking, current.sneaking));
    if (other) {
      add(
        `${path}.interactions.${current.index}`,
        "transition-ambiguous",
        `Binding "${String(other.id)}" already changes the block's state on the same click.`,
      );
    }
  }
}

/** The published fields of a valid authored profile's states and light: sorted, and only what was stated. */
export function normalizeBlockStates(config: Record<string, unknown>): Record<string, unknown> {
  const states = Array.isArray(config.states) ? config.states.filter(isRecord) : [];
  return {
    ...(config.light !== undefined ? { light: config.light } : {}),
    ...(states.length > 0
      ? {
          states: states
            .map((state) => ({
              id: state.id,
              state: Object.fromEntries(
                Object.entries(isRecord(state.state) ? state.state : {}).sort(([left], [right]) =>
                  left < right ? -1 : left > right ? 1 : 0,
                ),
              ),
              ...(state.light !== undefined ? { light: state.light } : {}),
            }))
            .sort((left, right) =>
              String(left.id) < String(right.id) ? -1 : String(left.id) > String(right.id) ? 1 : 0,
            ),
        }
      : {}),
    ...(config.initialState !== undefined ? { initialState: config.initialState } : {}),
  };
}

/** A binding's transition as published: only the one it states. */
export function normalizeBindingTransition(binding: Record<string, unknown>): Record<string, unknown> {
  if (binding.set !== undefined) return { set: binding.set };
  if (binding.toggle !== undefined) return { toggle: binding.toggle };
  return {};
}

function hasOwn(record: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
