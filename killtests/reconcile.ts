// An independent reader of the two receipts of a run (#134): the journal, what the gateway says it held
// and released, and the site's own log, what a website outside us says actually arrived. It shares no
// code with what wrote either — no import from src/ or test/ — so a mistake in the writer cannot be
// copied here. Its verdict is one word: the two lists are the same list, or they are not, and the diff
// says which request is at fault.
//
// The two sides do not speak the same language, so each side is read into the same shape first: a
// multiset of requests on the wire, each known by its method, its path and its body. Headers do not
// name a request — many programs put the time or the attempt in one — and the journal does not record
// the key a request went out under, so the key is nobody's name here either.
//
//   On the journal's side, an effect that `like`s an earlier one, or `repeats` one, is the same ask of
//   the same wire: the journal says so itself, and the site must have heard it once, not fifty times.
//   It folds into the request of the effect it names. Every other effect is a request of its own.
//   On the site's side, every line in the log is a request that arrived, whatever brought it.
//
// The diff is the two multisets against each other: a request the journal holds and the site did not
// hear, a request the site heard and no effect in the journal names, and a request heard a different
// number of times than the journal holds effects of it.
//
// Usage: node killtests/reconcile.ts <review.json> <world.jsonl> [out.json]
//   <review.json>  what `undo review --json` said of the commit: its `releases` are the journal's side
//   <world.jsonl>  the site's own log, one line per request it heard
//   <out.json>     where the diff is written. With no diff, `match` is true and every list is empty.
//
// What it can prove: the two receipts agree. What it cannot prove: that the site's log is honest — the
// site is ours, a stand-in. The worth of the diff is that the gateway's word alone is not the evidence.
import { readFileSync, writeFileSync } from "node:fs";

/** A request on the wire, as a count on each side: how many effects of the journal say it, and how
 *  many times the site's log says it arrived. The diff is where the two counts differ. */
interface Request {
  readonly id: string;
  inJournal: number;
  onSite: number;
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const [reviewFile, worldFile, outFile] = process.argv.slice(2);
if (!reviewFile || !worldFile) fail("usage: node killtests/reconcile.ts <review.json> <world.jsonl> [out.json]");

type Wire = { id: string; like?: string; repeats?: string; body: string; web?: { method?: string; path?: string } };
const review = JSON.parse(readFileSync(reviewFile, "utf8")) as { releases?: Wire[] };
if (!Array.isArray(review.releases)) fail(`${reviewFile} says nothing of what it releases: it has no releases`);

// The name both sides use for the same request: where it went, and what it said. Nothing else names it
// on both sides at once.
const nameOf = (request: { method: string; path: string; body: string }): string => `${request.method} ${request.path} ${request.body}`;
const ofEffect = (effect: Wire): string => nameOf({ method: effect.web?.method ?? "?", path: effect.web?.path ?? "?", body: effect.body ?? "" });

// The journal's side: every effect that a commit releases, folded into the requests of the wire. An
// effect that names an earlier one as the same ask is that one's send, not a send of its own — it adds
// nothing, and the count of them is its own number below. An effect that names one that is not in this
// journal (its original already left on a history that was undone) sends again now: it counts.
const byId = new Map((review.releases ?? []).map((effect) => [effect.id, effect]));
const requests = new Map<string, Request>();
let folded = 0;
const count = (id: string, side: "inJournal" | "onSite"): void => {
  const known = requests.get(id);
  if (known) known[side] += 1;
  else requests.set(id, { id, inJournal: side === "inJournal" ? 1 : 0, onSite: side === "onSite" ? 1 : 0 });
};
for (const effect of review.releases ?? []) {
  const sameAs = effect.like ?? effect.repeats;
  if (sameAs !== undefined && byId.has(sameAs)) {
    folded += 1;
    continue;
  }
  count(ofEffect(effect), "inJournal");
}

// The site's side: what arrived, by the same name. The site logs its own words; it does not know ours.
for (const line of readFileSync(worldFile, "utf8").split("\n")) {
  if (!line.trim()) continue;
  let heard: { key?: string; method?: string; path?: string; body?: string };
  try {
    heard = JSON.parse(line) as typeof heard;
  } catch {
    fail(`${worldFile} has a line that is not JSON: ${line.slice(0, 80)}`);
  }
  count(nameOf({ method: heard.method ?? "?", path: heard.path ?? "?", body: heard.body ?? "" }), "onSite");
}

// The diff, both ways.
const onlyInJournal: string[] = [];
const onlyOnSite: string[] = [];
const notTheSameCount: string[] = [];
for (const request of [...requests.values()].sort((a, b) => (a.id < b.id ? -1 : 1))) {
  if (request.inJournal > 0 && request.onSite === 0) onlyInJournal.push(request.id);
  else if (request.onSite > 0 && request.inJournal === 0) onlyOnSite.push(request.id);
  else if (request.inJournal !== request.onSite)
    notTheSameCount.push(`${request.id}: the journal holds ${request.inJournal}, the site heard ${request.onSite}`);
}
const match = onlyInJournal.length === 0 && onlyOnSite.length === 0 && notTheSameCount.length === 0;

const wireRequests = [...requests.values()].reduce((sum, request) => sum + (request.inJournal > 0 ? 1 : 0), 0);
const diff = {
  what: "the journal of what the gateway held and released, against the site's own log of what arrived",
  journal_effects: review.releases?.length ?? 0,
  the_same_ask_again: folded,
  requests_in_journal: wireRequests,
  requests_on_site: [...requests.values()].reduce((sum, request) => sum + (request.onSite > 0 ? 1 : 0), 0),
  only_in_journal: onlyInJournal,
  only_on_site: onlyOnSite,
  not_the_same_count: notTheSameCount,
  match,
};
writeFileSync(outFile ?? "/dev/stdout", `${JSON.stringify(diff, null, 2)}\n`);
console.log(match ? "the journal and the site agree" : `${onlyInJournal.length + onlyOnSite.length + notTheSameCount.length} disagreement(s)`);
if (!match) process.exitCode = 1;
