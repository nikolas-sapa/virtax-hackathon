// Which request was the mistake: who asked for it, who heard of it, and what went back because of it.
//
// It reads the journal as the operator's door serves it — segments, effects, messages — and answers
// out of that alone. Nothing is added and nothing is guessed: a machine is named as standing on the
// request only when the journal says so, by its own line or by a message it was given.
import { type Effect, type Segment, Refused } from "./ledger.ts";
import { line } from "./show.ts";

export interface Believer {
  machine: string;
  name?: string | undefined;
  /** Its segments that stand on the request, oldest first. */
  segments: readonly Segment[];
  /** What was asked on those segments. */
  asked: readonly Effect[];
}

export interface Blame {
  /** The request itself, in the words every other command uses for it. */
  effect: Effect;
  /** The machine that asked, with its name in its group, if it has one. */
  asked: { machine: string; name?: string | undefined; segment: Segment };
  /** The line the request stands on, from the root of its history down to its own segment. */
  line: readonly Segment[];
  /** The machines that stand on the request, the one that asked among them, oldest first. */
  believed: readonly Believer[];
  /** What was asked on those segments, and was given up when a machine went back. */
  givenUp: readonly Effect[];
  /** What had already left when a machine went back: no undo takes it back. */
  left: readonly Effect[];
  /** What still waits for a person on those segments. */
  waiting: readonly Effect[];
  /** The segments that went back because of the request, oldest first. */
  undone: readonly Segment[];
}

export function blame(journal: { segments: readonly Segment[]; effects: readonly Effect[]; messages: readonly { id: string; segment: string; to: string }[] }, id: string): Blame {
  const effect = journal.effects.find(({ id: mine }) => mine === id);
  if (effect === undefined) throw new Refused("not-found", `there is no effect ${id}`);
  const asked = journal.segments.find(({ id }) => id === effect.segment);
  if (asked === undefined) throw new Refused("not-found", `there is no segment ${effect.segment}`);

  // Everything that stands on the request: the segment it was asked in, whatever was built below it,
  // and whatever a machine was told by any of them.
  const stand = new Set<string>([effect.segment]);
  for (let grown = true; grown; ) {
    grown = false;
    for (const segment of journal.segments) if (segment.parent !== null && stand.has(segment.parent) && !stand.has(segment.id)) { stand.add(segment.id); grown = true; }
    for (const message of journal.messages) if (stand.has(message.segment) && !stand.has(message.to)) { stand.add(message.to); grown = true; }
  }

  const names = new Map(journal.segments.flatMap((segment) => (segment.name === undefined ? [] : [[segment.machine, segment.name] as const])));
  const mine = new Map<string, Segment[]>();
  for (const id of stand) {
    const segment = journal.segments.find(({ id: own }) => own === id)!;
    const held = mine.get(segment.machine);
    if (held) held.push(segment);
    else mine.set(segment.machine, [segment]);
  }
  const on = journal.effects.filter((effect) => stand.has(effect.segment));
  return {
    effect,
    asked: { machine: asked.machine, ...(names.has(asked.machine) ? { name: names.get(asked.machine) } : {}), segment: asked },
    line: lineOf(journal, effect.segment),
    believed: [...mine].map(([machine, segments]) => ({ machine, ...(names.has(machine) ? { name: names.get(machine) } : {}), segments, asked: on.filter((effect) => effect.machine === machine) })),
    givenUp: on.filter((effect) => effect.state === "discarded"),
    left: on.filter(({ state }) => state === "sending" || state === "sent" || state === "unknown"),
    waiting: on.filter((effect) => effect.state === "held" || effect.state === "approved"),
    undone: [...stand].map((id) => journal.segments.find(({ id: own }) => own === id)!).filter((segment) => segment.state === "void"),
  };
}

/** The way through the segments from the root of the history to this one. */
export function lineOf(journal: { segments: readonly Segment[] }, id: string): Segment[] {
  const way: Segment[] = [];
  for (let at: string | null = id; at !== null; ) {
    const segment = journal.segments.find(({ id: own }) => own === at);
    if (segment === undefined) throw new Refused("not-found", `there is no segment ${at}`);
    way.unshift(segment);
    at = segment.parent;
  }
  return way;
}

/** What `undo blame` says: the request, in the words everywhere else uses, and who stood on it. */
export const blameAccount = ({ effect, asked, line: way, believed, givenUp, left, waiting, undone }: Blame): string =>
  [
    line(effect),
    `Asked by ${asked.name ?? asked.machine} (machine ${asked.machine}), in segment ${asked.segment.id}, on the line to checkpoint ${way[0]?.id ?? asked.segment.id}.`,
    ...believed.length ? [
      `It was believed on ${believed.length} ${believed.length === 1 ? "machine" : "machines"}, by what they heard from the one that asked:`,
      ...believed.flatMap(({ machine, name, segments, asked }) => [`  ${name ?? machine} stands on it in ${segments.length} ${segments.length === 1 ? "segment" : "segments"}, ${asked.length} ${asked.length === 1 ? "request" : "requests"} asked there`]),
    ] : ["Nobody heard of it: nothing stands on it but what the machine that asked went on to ask."],
    ...givenUp.length ? [`Given up, because it stood on this request: ${givenUp.map(({ id }) => id).join(", ")}.`] : [],
    ...left.length ? [`It had already left, and no undo takes it back: ${left.map(({ id }) => id).join(", ")}.`] : [],
    ...waiting.length ? [`Still waiting for a person on it: ${waiting.map(({ id }) => id).join(", ")}.`] : [],
    ...undone.length ? [`Undone because of it: ${undone.map(({ id }) => id).join(", ")}.`] : [],
  ].join("\n");
