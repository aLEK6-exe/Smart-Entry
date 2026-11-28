"use client";

// Replay demo (step 1.13 Part 3.1.2.2): the Replay button, the number and the group of five cards
// that go with it, on the dev-only spike design page. A client component because the button is
// state: the number (Part 3.1.1) and the group (Part 3.1.2.1) are remounted together with a new
// `key`, so both run again from the start.
//
// The button sits OUTSIDE the keyed block on purpose: inside it, every press would remount the
// button too and a keyboard user would lose focus on the control they just used.

import { useState } from "react";
import { AnimatedNumber } from "@/components/ui/animated-number";
import { Button } from "@/components/ui/button";
import { Reveal } from "@/components/ui/reveal";
import { Surface } from "@/components/ui/surface";

/** Five cards, the smallest group that shows a stagger and still fits one row on a wide screen. */
const CARDS = ["Uno", "Dos", "Tres", "Cuatro", "Cinco"];

export function ReplayDemo() {
  const [run, setRun] = useState(0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-display text-xl font-semibold">Reveal + replay</h3>
        <Button onClick={() => setRun((count) => count + 1)}>Replay</Button>
      </div>

      <p className="text-sm text-fg-muted">
        The group enters once on load, one step of stagger per card, moving only opacity and
        translate, and the number counts up with it. Replay remounts both, so they run again. With
        &quot;reduce motion&quot; on in the system settings, both appear at once with no movement.
      </p>

      <div key={run} className="space-y-6">
        <p>
          <AnimatedNumber
            value={150000}
            locale="es-PY"
            options={{ style: "currency", currency: "PYG", maximumFractionDigits: 0 }}
            className="text-3xl font-bold"
          />
        </p>

        <Reveal as="ul" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {CARDS.map((name, index) => (
            <li key={name}>
              <Surface level={2} className="flex flex-col gap-1">
                <p className="font-display text-lg font-semibold">{name}</p>
                <p className="text-sm text-fg-muted">Card {index + 1}</p>
              </Surface>
            </li>
          ))}
        </Reveal>
      </div>
    </div>
  );
}
