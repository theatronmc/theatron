"use client";

import * as React from "react";
import { AlertCircle } from "lucide-react";

import { cn } from "./utils";
import { Presence } from "./motion/presence";
import { useShakeOnChange, useShakeOnSubmit } from "./motion/use-error-shake";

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

function FieldFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div data-slot="field-footer" className={cn("grid empty:hidden [&>*]:[grid-area:1/1]", className)} {...props} />
  );
}

function messageKey(message: React.ReactNode) {
  if (typeof message === "string" || typeof message === "number") return String(message);
  return message ? "error" : "";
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
  const key = messageKey(message);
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

/** The control must be the single child: it receives `id`, `aria-describedby`, `aria-invalid` and `required` through `cloneElement`. */
function Field({
  label,
  help,
  error,
  required,
  id,
  className,
  live = false,
  children,
}: Readonly<{
  label: React.ReactNode;
  help?: React.ReactNode;
  error?: React.ReactNode;
  /** Adds the marker and `required` on the control. Mark OPTIONAL fields instead when most are required. */
  required?: boolean;
  id?: string;
  className?: string;
  /**
   * The error is a live check computed while the person types (e.g. "passwords do not match"): it
   * shows, but never shakes the control — a shake is for a refusal, not for a keystroke.
   */
  live?: boolean;
  children: React.ReactElement<ControlProps>;
}>) {
  const generated = React.useId();
  const controlId = id ?? children.props.id ?? generated;
  const helpId = `${controlId}-help`;
  const errorId = `${controlId}-error`;
  const hasError = Boolean(error);
  useShakeControlOnError(controlId, live ? undefined : error);
  const describedBy =
    [children.props["aria-describedby"], hasError && errorId, !hasError && help && helpId].filter(Boolean).join(" ") ||
    undefined;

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
