import type { ExtensionDiagnostic, ExtensionEntry } from "./types";

/** Declarative root-field binding only: never an accessor, expression or runtime callback. */
export function validateLiteralInputBindings(entry: ExtensionEntry): ExtensionDiagnostic[] {
  const errors: ExtensionDiagnostic[] = [];
  const nodes = new Map(entry.configuration.nodes.map((node) => [node.id, node]));
  const root = nodes.get(entry.configuration.root);
  const bound = new Set<string>();
  const fail = (port: string, message: string) =>
    errors.push({ code: "extension.entry", path: `ports.${port}.literalField`, message });
  for (const port of entry.ports) {
    if (port.literalField === undefined) continue;
    const key = port.literalField;
    if (bound.has(key)) fail(port.id, "Literal field must bind exactly one input");
    bound.add(key);
    const field = root?.kind === "object" ? root.fields.find((field) => field.key === key) : undefined;
    const schema = field && nodes.get(field.schema);
    const kind = schema?.kind === "enum" ? "string" : schema?.kind;
    if (port.direction !== "input" || port.channel === "execution" || !port.context || !port.type)
      fail(port.id, "Literal fields require typed context-bound inputs");
    if (
      !field ||
      field.required ||
      !schema ||
      kind !== port.type?.kind ||
      !["boolean", "integer", "decimal", "string", "reference"].includes(kind ?? "")
    )
      fail(port.id, "Literal input must bind an optional root field of the same runtime type");
    if (schema?.kind === "reference" && schema.target !== port.type?.target)
      fail(port.id, "Literal reference target must match input target");
    if (schema?.kind === "string" && schema.maxLength > 4096)
      fail(port.id, "Literal string exceeds the runtime value budget");
  }
  for (const constraint of entry.constraints) {
    if (constraint.schema === entry.configuration.root && (bound.has(constraint.left) || bound.has(constraint.right)))
      errors.push({
        code: "extension.entry",
        path: "constraints",
        message: "Configuration constraints cannot depend on provider-bound fields; use typed condition entries",
      });
  }
  for (const control of entry.presentation.controls) {
    if (control.schema === entry.configuration.root && control.visibleWhen && bound.has(control.visibleWhen.field))
      errors.push({
        code: "extension.entry",
        path: "presentation.controls",
        message: "Editor visibility cannot depend on a runtime provider value",
      });
  }
  return errors;
}
