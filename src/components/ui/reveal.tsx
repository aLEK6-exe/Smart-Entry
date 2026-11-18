"use client";

// Reveal (UX-03), step 1.13 Part 3.1.2.1: ONE orchestrated entrance for a group, not a fade on
// every element. This is a client component because the entrance happens in the browser: it
// needs the reduced-motion preference and a painted frame to move in. The movement itself is
// plain CSS (a transition on the direct children): no keyframe was added to globals.css and no
// animation library was added.
//
// Same convention as AnimatedNumber: the server render, and the first client render, show the
// group IN PLACE (usePrefersReducedMotion answers "reduced" on the server). A visitor without
// JavaScript therefore sees every child: nothing is hidden in the markup for JavaScript to undo.
// Only after hydration, and only when reduced motion was not asked for, are the children set
// back and brought in with a short stagger on opacity and translate.
//
// A change of `key` on the parent remounts this component, which replays the entrance; that is
// what the Replay button of Part 3.1.2.2 uses.

import { useEffect, useState, type ElementType, type ReactNode } from "react";
import { cx } from "./cx";
import { usePrefersReducedMotion } from "./use-reduced-motion";

/**
 * The entrance: opacity and translate on every direct child, --motion-ui long, --ease-ui, and
 * one step of stagger per child up to eight (a ninth child and the rest share the eighth step,
 * so a long list does not crawl). Every delay is a MULTIPLE of --motion-ui and never a number
 * of milliseconds: change the token and the stagger follows. 0.2 x 250ms is the 50ms step.
 *
 * The class names are written out in full: Tailwind reads them from this file, so a delay built
 * by string concatenation would silently produce no CSS at all.
 */
const ENTRANCE = [
  "[&>*]:transition-[opacity,translate]",
  "[&>*]:duration-[var(--motion-ui)]",
  "[&>*]:ease-ui",
  "[&>*:nth-child(2)]:delay-[calc(var(--motion-ui)*0.2)]",
  "[&>*:nth-child(3)]:delay-[calc(var(--motion-ui)*0.4)]",
  "[&>*:nth-child(4)]:delay-[calc(var(--motion-ui)*0.6)]",
  "[&>*:nth-child(5)]:delay-[calc(var(--motion-ui)*0.8)]",
  "[&>*:nth-child(6)]:delay-[calc(var(--motion-ui)*1)]",
  "[&>*:nth-child(7)]:delay-[calc(var(--motion-ui)*1.2)]",
  "[&>*:nth-child(n+8)]:delay-[calc(var(--motion-ui)*1.4)]",
].join(" ");

/** Where the children end up: where they already are in the server render. */
const SHOWN = "[&>*]:opacity-100 [&>*]:translate-y-0";

/**
 * Where they start once the entrance is set up: back and transparent.
 *
 * NO transition class here, on purpose. The set-back must be a JUMP: if the transition were
 * already on the children when they are set back, the browser would fade them OUT of the position
 * they are in (and a child with a stagger delay would barely move at all before the entrance
 * began), which is what the hand test of Part 3.1.2.2 caught on first load. Without it they snap
 * to the start, the next frame adds the transition, and the entrance runs from there.
 */
const SET_BACK = "[&>*]:opacity-0 [&>*]:translate-y-2";

export type RevealTag = "div" | "section" | "ul" | "ol";

export type RevealProps = {
  children?: ReactNode;
  /** The element to render. Default div; ul or ol when the group is a list. */
  as?: RevealTag;
  /** Added last, so the caller's layout classes are never lost. */
  className?: string;
};

export function Reveal({ children, as = "div", className }: RevealProps) {
  const reduced = usePrefersReducedMotion();
  // running is DERIVED, not stored: the group is set back exactly when motion is allowed. It is
  // false on the server and on the first client render (the hook answers "reduced" there), so
  // the markup is never hidden, and it turns true only after hydration. Deriving it also means
  // turning reduced motion on in the middle of an entrance stops it on the next render.
  const running = !reduced;
  // entered: the group has arrived. The only state, and the only thing an effect sets (from a
  // frame callback, never straight from the effect body).
  const [entered, setEntered] = useState(false);

  useEffect(() => {
    if (reduced) return;

    // Two frames: the first lets the browser paint the group where it starts, the second moves
    // it. With a single frame the transition can be skipped and the children simply appear. In a
    // tab that is not being painted (opened in the background) no frame runs, so the group stays
    // where it starts and enters when the visitor first looks at it, which is the moment the
    // entrance is worth seeing.
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => setEntered(true));
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [reduced]);

  // Typed loosely on purpose, as Surface does: a union of tag names makes TypeScript compare the
  // event types of every element. The union above is what callers are held to.
  const Tag = as as ElementType;

  return (
    <Tag
      // The transition goes on only once the children are where they start, so the set-back is a
      // jump and the entrance is the only thing that moves (see SET_BACK).
      // undefined and not "": a group with no className gets no empty class attribute in the DOM.
      className={cx(running && (entered ? `${ENTRANCE} ${SHOWN}` : SET_BACK), className) || undefined}
    >
      {children}
    </Tag>
  );
}
