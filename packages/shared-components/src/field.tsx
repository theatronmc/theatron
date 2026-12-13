"use client";

import * as React from "react";
import { AlertCircle } from "lucide-react";

import { cn } from "./utils";
import { Presence } from "./motion/presence";
import { useShakeOnChange, useShakeOnSubmit } from "./motion/use-error-shake";

/**
 * ONE LOOK FOR A LABELLED CONTROL — label above (8px gap), the control, then help OR the error.
 *
 * `Field` wires the accessibility pairs that a hand-rolled `<Label>` + `<Input>` + `<p>` never
 * does: `htmlFor`/`id`, `aria-describedby` to the help and the error, `aria-invalid`, and
 * `role="alert"` on the error so a screen reader announces it when it appears. The error carries
 * an icon, so an invalid field is never signalled by colour alone (WCAG 1.4.1, 3.3.1).
 *
 * The control must be the single child: it receives `id`, `aria-describedby`, `aria-invalid` and
 * `required` through `cloneElement`, so `Input`, `Textarea`, `SelectTrigger` and a combobox
 * trigger all work as-is (`Input` has leading/trailing slots, so it never needs a wrapper). The
 * react-hook-form `FormItem` set in the web app shares `FieldLabel`/`FieldHelp`/`FieldError`, so
 * the two compositions cannot drift apart.
 *
 * An error rises in (and leaves) with the message, and the control shakes once when a NEW message
 * appears: a refusal, never a first paint (`useShakeControlOnError`). Help and error share one grid
 * cell, so the copy that is leaving overlaps the one arriving instead of pushing it down.
 */

const labelClass = "flex items-center gap-1 text-sm leading-none font-medium select-none";
const helpClass = "text-muted-foreground text-xs";
const errorClass = "text-destructive-text flex items-start gap-1.5 text-xs";

function FieldLabel({
  className,
  required,
  children,
  ...props
}: React.ComponentProps<"label"> & { required?: boolean }) {
  return (
    <label data-slot="field-label" className={cn(labelClass, className)} {...props}>
      {children}
      {required ? (
        <span aria-hidden="true" className="text-destructive-text">
          *
        </span>
      ) : null}
    </label>
  );
}

function FieldHelp({ className, ...props }: React.ComponentProps<"p">) {
  return <p data-slot="field-help" className={cn(helpClass, className)} {...props} />;
}

/** Renders nothing for an empty message, so a conditional `role="alert"` mounts only when there is one. */
function FieldError({ className, children, ...props }: React.ComponentProps<"p">) {
  return (
    <Presence show={Boolean(children)}>
      <p data-slot="field-error" role="alert" className={cn(errorClass, className)} {...props}>
        <AlertCircle aria-hidden="true" className="mt-px size-3.5 shrink-0" />
        <span>{children}</span>
      </p>
    </Presence>
  );
}

/**
 * The slot under a control: help and error stack in one grid cell, so an exiting message overlaps
 * the one arriving instead of keeping its space. Collapses to nothing when both are absent.
 */
function FieldFooter({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="field-footer" className={cn("grid empty:hidden [&>*]:[grid-area:1/1]", className)} {...props} />;
}

/**
 * Shakes the control with id `controlId` (its pill wrapper when it has icon slots) on a refusal.
 *
 * Without `submitCount` (the plain `Field`) a new, different `message` is the refusal: use it for
 * errors that arrive on submit, because a message that changes while the person types would shake
 * mid-typing. With `submitCount` (react-hook-form's `formState.submitCount`) only a submit that
 * leaves the field invalid shakes, however often the message changes in between. Nothing happens
 * for a message already there on mount or when it clears. A message that is not text counts as one.
 */
function useShakeControlOnError(controlId: string, message: React.ReactNode, submitCount?: number) {
  const target = React.useRef<HTMLElement | null>(null);
  const key = typeof message === "string" || typeof message === "number" ? String(message) : message ? "error" : "";
  // Declared before the shake hook, so it resolves the element first in each commit.
  React.useEffect(() => {
    const control = document.getElementById(controlId);
    target.current = control?.closest<HTMLElement>('[data-slot="input-wrapper"]') ?? control;
  });
  useShakeOnChange(target, submitCount === undefined ? key : "");
  useShakeOnSubmit(target, submitCount ?? 0, Boolean(key));
}

type ControlProps = {
  id?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
  required?: boolean;
};

function Field({
  label,
  help,
  error,
  required,
  id,
  className,
  live = false,
  children,
}: {
  label: React.ReactNode;
  help?: React.ReactNode;
  /** A message turns the control invalid. Shown instead of the help. */
  error?: React.ReactNode;
  /** Adds the marker and `required` on the control. Mark OPTIONAL fields instead when most are required. */
  required?: boolean;
  /** Overrides the generated control id. */
  id?: string;
  className?: string;
  /**
   * The error is a live check computed while the person types (e.g. "passwords do not match"): it
   * shows, but never shakes the control — a shake is for a refusal, not for a keystroke.
   */
  live?: boolean;
  children: React.ReactElement<ControlProps>;
}) {
  const generated = React.useId();
  const controlId = id ?? children.props.id ?? generated;
  const helpId = `${controlId}-help`;
  const errorId = `${controlId}-error`;
  const hasError = Boolean(error);
  useShakeControlOnError(controlId, live ? undefined : error);
  const describedBy =
    [children.props["aria-describedby"], hasError ? errorId : help ? helpId : null]
      .filter(Boolean)
      .join(" ") || undefined;

  return (
    <div data-slot="field" className={cn("flex flex-col gap-2", className)}>
      <FieldLabel htmlFor={controlId} required={required}>
        {label}
      </FieldLabel>
      {React.cloneElement(children, {
        id: controlId,
        "aria-describedby": describedBy,
        "aria-invalid": hasError || children.props["aria-invalid"] || undefined,
        required: required ?? children.props.required,
      })}
      <FieldFooter>
        <FieldError id={errorId}>{error}</FieldError>
        {!hasError && help ? <FieldHelp id={helpId}>{help}</FieldHelp> : null}
      </FieldFooter>
    </div>
  );
}

export { Field, FieldLabel, FieldHelp, FieldError, FieldFooter, useShakeControlOnError };
