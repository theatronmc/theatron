import type { ContentPropertyValue } from "./content-definition-v2";

/** Nominal fully charged main-hand attack, before armor, enchantments and other effects. */
export interface ItemBaseAttack {
  damageHearts: number;
  attackSpeed: number;
}
export type ItemBaseAttackIssue = { path: string; code: string; message: string };
const COMPONENT = "minecraft:attribute_modifiers";
const DAMAGE = "theatron:base_attack_damage";
const SPEED = "theatron:base_attack_speed";
const attributes = ["minecraft:attack_damage", "minecraft:attack_speed"];
export function defaultItemBaseAttack(): ItemBaseAttack {
  return { damageHearts: 3, attackSpeed: 1.6 };
}
export function validateItemBaseAttack(value: unknown): ItemBaseAttackIssue[] {
  if (value === null) return [];
  if (!record(value))
    return [{ path: "baseAttack", code: "item.base-attack.object", message: "Invalid base attack configuration." }];
  const issues: ItemBaseAttackIssue[] = [];
  const fail = (field: string, message: string) =>
    issues.push({ path: `baseAttack.${field}`, code: "item.base-attack.range", message });
  for (const field of Object.keys(value))
    if (!["damageHearts", "attackSpeed"].includes(field))
      issues.push({
        path: `baseAttack.${field}`,
        code: "item.base-attack.field",
        message: "Base attack field not supported.",
      });
  const step = (field: string, min: number, max: number, factor: number) => {
    const number = value[field];
    if (
      typeof number !== "number" ||
      !Number.isFinite(number) ||
      number < min ||
      number > max ||
      number !== Math.round(number * factor) / factor
    )
      fail(field, `Enter a value from ${min} to ${max}, in steps of ${1 / factor}.`);
  };
  step("damageHearts", 0.5, 20, 2);
  step("attackSpeed", 0.1, 4, 10);
  return issues;
}
/** Both native attribute overrides are explicit: do not accidentally keep a material's attack speed when changing damage. */
function modifiers(value: ItemBaseAttack) {
  return [
    {
      key: DAMAGE,
      attribute: attributes[0]!,
      amount: value.damageHearts * 2 - 1,
      operation: "add-value",
      slot: "main-hand",
    },
    {
      key: SPEED,
      attribute: attributes[1]!,
      amount: Math.round((value.attackSpeed - 4) * 10) / 10,
      operation: "add-value",
      slot: "main-hand",
    },
  ];
}
export function inspectItemBaseAttack(dataComponents: unknown): {
  value?: ItemBaseAttack;
  conflict: boolean;
  hasOtherAttributes: boolean;
} {
  const component = record(dataComponents) ? dataComponents[COMPONENT] : undefined;
  if (component === undefined) return { conflict: false, hasOtherAttributes: false };
  if (
    !record(component) ||
    component.type !== "list" ||
    !Array.isArray(component.value) ||
    Object.keys(component).some((key) => !["type", "value"].includes(key))
  )
    return { conflict: true, hasOtherAttributes: true };
  const entries = component.value;
  const owned = entries.filter((entry) => record(entry) && [DAMAGE, SPEED].includes(String(entry.key)));
  const damage = owned.find((entry) => record(entry) && entry.key === DAMAGE);
  const speed = owned.find((entry) => record(entry) && entry.key === SPEED);
  let value: ItemBaseAttack | undefined;
  if (record(damage) && record(speed) && typeof damage.amount === "number" && typeof speed.amount === "number") {
    const candidate = { damageHearts: (damage.amount + 1) / 2, attackSpeed: Math.round((speed.amount + 4) * 10) / 10 };
    const expected = modifiers(candidate);
    if (
      !validateItemBaseAttack(candidate).length &&
      owned.length === 2 &&
      exact(damage, expected[0]) &&
      exact(speed, expected[1])
    )
      value = candidate;
  }
  const others = entries.filter((entry) => !owned.includes(entry));
  // Never override an advanced attack definition or reinterpret a foreign use of our keys.
  const conflict =
    (owned.length > 0 && !value) ||
    others.some((entry) => !record(entry) || attributes.includes(String(entry.attribute)));
  return { ...(value ? { value } : {}), conflict, hasOtherAttributes: others.length > 0 };
}
export function decodeItemBaseAttack(dataComponents: unknown): ItemBaseAttack | undefined {
  const result = inspectItemBaseAttack(dataComponents);
  return result.conflict ? undefined : result.value;
}
export function replaceItemBaseAttack(
  components: Record<string, ContentPropertyValue>,
  value: ItemBaseAttack | null,
): Record<string, ContentPropertyValue> {
  const issues = validateItemBaseAttack(value);
  if (issues.length) throw new Error(issues.map((issue) => issue.message).join(" "));
  const state = inspectItemBaseAttack(components);
  if (state.conflict) throw new Error("Advanced attack attributes present: the existing configuration is preserved.");
  const current = components[COMPONENT];
  const entries = current?.type === "list" && Array.isArray(current.value) ? current.value : [];
  const kept = entries.filter((entry) => !record(entry) || ![DAMAGE, SPEED].includes(String(entry.key)));
  const next = [...kept, ...(value ? modifiers(value) : [])];
  const result = { ...components };
  if (next.length) result[COMPONENT] = { type: "list", value: next };
  else delete result[COMPONENT];
  return result;
}
export function itemBaseAttackSummary(value: ItemBaseAttack): string {
  const number = (n: number) => (Number.isFinite(n) ? String(n) : "—");
  return `${number(value.damageHearts)} hearts of nominal damage · ${number(value.attackSpeed)} attacks/s · main hand`;
}
function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function exact(value: Record<string, unknown>, expected: unknown): boolean {
  return (
    record(expected) &&
    Object.keys(value).length === Object.keys(expected).length &&
    Object.entries(expected).every(([key, entry]) => value[key] === entry)
  );
}
