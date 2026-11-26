// Field, Input, Textarea, Select (UX-02, NFR-11), step 1.13 Part 2.
// Field is the wrapper: a VISIBLE label always (the label is a required prop; a placeholder is
// never the label), an optional hint, an optional error, all tied to the control with
// aria-describedby. It hands the control its props through a function child, so one wrapper
// serves the three controls:
//
//   <Field label="Nombre" hint="..." error={error}>
//     {(control) => <Input name="name" {...control} />}
//   </Field>
//
// Input, Textarea and Select are only the styles (they take every native prop). Server
// components: useId works in them, and Field itself holds no state. No text of its own: label,
// hint, error and the optional-mark all come in as props.

import { useId } from "react";
import type { ComponentPropsWithRef } from "react";
import { cx } from "./cx";

export type FieldControlProps = {
  id: string;
  "aria-describedby"?: string;
  "aria-invalid"?: true;
  required?: true;
};

export type FieldProps = {
  label: string;
  /** Short text beside the label, for example "Optional". Not a replacement for the label. */
  labelSuffix?: string;
  hint?: string;
  error?: string;
  required?: boolean;
  /** Use your own id (for example to match a label elsewhere); otherwise one is generated. */
  id?: string;
  className?: string;
  children: (control: FieldControlProps) => React.ReactNode;
};

export function Field({
  label,
  labelSuffix,
  hint,
  error,
  required,
  id,
  className,
  children,
}: FieldProps) {
  const generated = useId();
  const controlId = id ?? generated;
  const hintId = hint ? `${controlId}-hint` : undefined;
  const errorId = error ? `${controlId}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ");

  const control: FieldControlProps = { id: controlId };
  if (describedBy !== "") {
    control["aria-describedby"] = describedBy;
  }
  if (error) {
    control["aria-invalid"] = true;
  }
  if (required) {
    control.required = true;
  }

  return (
    <div className={cx("flex flex-col gap-1.5", className)}>
      <label htmlFor={controlId} className="font-body text-sm font-medium text-fg">
        {label}
        {labelSuffix ? <span className="ml-2 font-normal text-fg-muted">{labelSuffix}</span> : null}
      </label>
      {hint ? (
        <p id={hintId} className="font-body text-sm text-fg-muted">
          {hint}
        </p>
      ) : null}
      {children(control)}
      {error ? (
        <p id={errorId} role="alert" className="font-body text-sm font-medium text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

// One look for the three controls. text-base is 16 px, so iOS does not zoom on focus. The
// border is line-strong (3 : 1, a control border). A field sits on surface-3, the raised step.
const CONTROL =
  "block min-h-11 w-full rounded-ui-sm border border-line-strong bg-surface-3 px-3.5 py-2.5 font-body text-base text-fg placeholder:text-fg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-text aria-invalid:border-danger disabled:cursor-not-allowed disabled:opacity-50";

export type InputProps = ComponentPropsWithRef<"input">;

/** For text-like types (text, email, tel, number, password, date...). Not for checkbox or radio. */
export function Input({ className, ...rest }: InputProps) {
  return <input {...rest} className={cx(CONTROL, className)} />;
}

export type TextareaProps = ComponentPropsWithRef<"textarea">;

export function Textarea({ className, ...rest }: TextareaProps) {
  return <textarea {...rest} className={cx(CONTROL, "min-h-28 resize-y", className)} />;
}

export type SelectProps = ComponentPropsWithRef<"select">;

/**
 * Native select (so the phone's own picker opens), with its own chevron drawn from borders and
 * a token color. className goes on the select. Single-choice only (not multiple or size > 1).
 */
export function Select({ className, children, ...rest }: SelectProps) {
  return (
    <div className="relative">
      <select {...rest} className={cx(CONTROL, "appearance-none pr-10", className)}>
        {children}
      </select>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 right-4 size-2.5 -translate-y-[70%] rotate-45 border-r-2 border-b-2 border-fg-muted"
      />
    </div>
  );
}
