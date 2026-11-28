// useKeepChoicesOnReset: a form's selects, checkboxes and radios keep what the person chose
// when React resets the form.
//
// WHY. React 19 resets a form's DOM once its action answers, a refused save included (it calls
// the form's own reset()). A controlled text input comes through that unharmed, because React
// keeps its default in step with its value. A controlled <select>, checkbox or radio does not:
// the reset puts it back to its default (what the page was loaded with, or the first option),
// while the component's state keeps what the person chose. The control then disagrees with the
// state, and the next submit sends what the control shows. (First found by hand in the
// checkout, step 2.2; found again on the dashboard forms on 2026-11-27.)
//
// THE GUARD. reset() announces itself with a "reset" event BEFORE it touches the fields. At
// that moment every controlled field still shows the state. The hook writes down what each
// select, checkbox and radio shows, lets the reset happen, and puts those values back right
// after it (a microtask: before the browser paints, so nothing flickers).
//
//   const keepChoices = useKeepChoicesOnReset();
//   <form ref={keepChoices} action={action}> ... </form>
//
// ONLY for a form whose selects, checkboxes and radios are all controlled (value or checked
// from state), and that has no reset button: this deliberately undoes the reset for them. Text
// inputs are not touched, so an uncontrolled text input is still cleared by React as before.
//
// Not a component and not a client boundary of its own: it runs inside the client form that
// calls it. rememberChoices is exported for the tests.

import { useCallback } from "react";

type SelectLike = { value: string };
type CheckLike = { checked: boolean };

/** The part of a form this file reads: enough for the real element and for a test's stand-in. */
export type ChoiceForm = {
  querySelectorAll(selectors: string): Iterable<unknown>;
};

const SELECTS = "select";
const CHECKS = 'input[type="checkbox"], input[type="radio"]';

/**
 * Writes down what every select, checkbox and radio of the form shows now, and returns the
 * function that puts those values back. A control that already shows its value is left alone.
 */
export function rememberChoices(form: ChoiceForm): () => void {
  const selects = Array.from(form.querySelectorAll(SELECTS) as Iterable<SelectLike>, (select) => ({
    select,
    value: select.value,
  }));
  const checks = Array.from(form.querySelectorAll(CHECKS) as Iterable<CheckLike>, (check) => ({
    check,
    checked: check.checked,
  }));
  return () => {
    for (const { select, value } of selects) {
      if (select.value !== value) select.value = value;
    }
    for (const { check, checked } of checks) {
      if (check.checked !== checked) check.checked = checked;
    }
  };
}

/** A ref for the <form>. It listens for the form's reset and undoes it for the choice controls. */
export function useKeepChoicesOnReset(): (form: HTMLFormElement | null) => (() => void) | undefined {
  return useCallback((form: HTMLFormElement | null) => {
    if (form === null) return undefined;
    const onReset = () => {
      const restore = rememberChoices(form);
      queueMicrotask(restore);
    };
    form.addEventListener("reset", onReset);
    return () => form.removeEventListener("reset", onReset);
  }, []);
}
