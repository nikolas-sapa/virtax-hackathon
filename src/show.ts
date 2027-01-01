// What the person is told about an effect. The undo command and the watcher print the same account: what left
// before an undo, and could not be taken back, is said in the same words wherever it is said.
import type { Effect, Waits } from "./ledger.ts";

/** Agents write these texts, and could try to look like part of our own output. Control, direction and odd space
 *  characters are spelled out, long runs of spaces counted, and every row of a long text is marked as the agent's. */
export const shown = (text: string): string =>
  text
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\u00a0\u2000-\u200a\u3000]/gu, (character) => `\\u{${character.codePointAt(0)!.toString(16)}}`)
    .replace(/ {4,}/g, (spaces) => `<${spaces.length} spaces>`);
/** Rows that no terminal of 80 columns wraps: a row it wrapped would go on without its mark. */
export const rows = (text: string): string[] => text.match(/[\u1100-\u{10ffff}]/u.test(text) ? /.{1,35}/gu : /.{1,70}/gu) ?? [];
export const line = ({ id, state, passed, refused, route, repeats, like, always, no, guess, ignored, equivalentStatuses, verdict, made, truth, web, atOnce, body }: Effect): string =>
  [
    `  ${id}  ${state}${passed ? ", passed over" : ""}  ${route}${atOnce ? ", asked at once" : ""}`,
    ...(atOnce ? ["    THE SITE WAS NAMED TO BE ASKED AT ONCE: this left without a commit, and no undo takes it back"] : []),
    ...(repeats ? [`    REPEATS ${repeats}, which already left`] : []),
    ...(like ? [`    SAME AS ${like}: meant twice, or the program lost the answer and asked again`] : []),
    ...(no === undefined ? [] : [refused === undefined ? `    A PERSON SAID NO TO THE SAME REQUEST BEFORE: ${no}` : `    THE SAME AS ${no}, and answered with the same no`]),
    ...(refused !== undefined ? rows(shown(`A PERSON SAID NO${always ? ", ALWAYS," : ","} and it is never sent: ${refused}`)).map((row) => `    ${row}`) : verdict !== undefined ? [`    THE GUESS WAS ${verdict.toUpperCase()}: the true answer ${verdict === "right" ? "was what was guessed" : "was not what was guessed"}`] : []),
    ...(guess !== undefined ? [...rows(shown(`the program was given this guess while it waited: ${guess}`)).map((row) => `    = ${row}`)] : []),
    ...(equivalentStatuses?.length ? [`    ALSO COUNTS AS HTTP 200: ${equivalentStatuses.join(", ")}`] : []),
    ...(ignored?.length ? [`    THESE FIELDS OF THE TRUE ANSWER DO NOT MATTER, and are left out of the comparison: ${ignored.join(", ")}`] : []),
    ...(made?.length ? [
      `    THESE IDS WE MADE UP, and what is sent carries the true one in their place:`,
      ...made.map((id, at) => `    - ${id} becomes ${truth?.[at] ?? "the true id, not known yet"}`),
    ] : []),
    ...(web?.without ? ["    WITHOUT these credentials of the program's own:", ...web.without.flatMap(rows).map((row) => `    - ${row}`)] : []),
    ...(web ? [`${web.method} ${web.path}`, ...Object.entries(web.headers).map(([name, value]) => `${name}: ${value}`)] : []).flatMap((text) => rows(shown(text)).map((row) => `    > ${row}`)),
    ...(web?.binary ? ["    not text, here in base64:"] : []),
    ...rows(shown(body)).map((row) => `    | ${row}`),
  ].join("\n");

/** What requests wait for on other machines of the group, and what has to happen there. */
export const waitsAccount = (waits: readonly Waits[]): string =>
  waits.flatMap(({ effect, for: guesses }) => guesses.map((guess) => `  ${effect} waits for ${guess.effect} of ${guess.name} (${guess.machine}): ${{
    held: "nobody has said yes to it yet", approved: "a person said yes, and it is not sent yet", sending: "it is on its way",
    unknown: "nobody can tell what became of it. Say so with `undo settle`",
  }[guess.state as string] ?? "it did not go as guessed, and the machines go back"}`)).join("\n");

/** A word as a shell takes it: what names a made-up id has brackets and spaces. */
export const word = (text: string): string => (/^[\w.,~-]+$/.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`);

/** What was never held, because a person let that website be asked at once. */
export const atOnceAccount = (atOnce: Readonly<Record<string, number>>, indent = "  "): string =>
  Object.entries(atOnce).map(([what, times]) => `${indent}ASKED AT ONCE, and not held: ${times} × ${shown(what)}`).join("\n");

/** What `undo back` says, and the watcher says too: the effects that had already left when the machine went back,
 *  and that no undo can take back. */
export const leftAccount = (left: readonly Effect[]): string =>
  left.length ? `This could NOT be taken back, it left before the undo:\n${left.map(line).join("\n")}` : "";
