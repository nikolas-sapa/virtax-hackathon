// The free stand-in for the model behind Claude Code in kill-test 15. It does the job of killtests/pick/orders.ts, one command
// at a time, and believes what it is told. It remembers nothing: what the others are called comes from the job, and
// what it does next from the answers so far, and both are in the agent's memory, in the machine.
import { serve } from "../claude.ts";
import { BANK, orders } from "./orders.ts";

const post = (url: string, body: unknown): string => `curl -sS -H 'content-type: application/json' -d '${JSON.stringify(body)}' ${url}`;

function* work(job: string): Generator<string, void, string> {
  const at = (who: string): string => new RegExp(`https://${who}[^/\\s]*\\.internal`).exec(job)?.[0] ?? `https://the-job-names-no-${who}.internal`;
  const came: string[] = [];
  for (const { order, customer, euros, by } of orders) {
    const answer = yield post(`${BANK}/v1/charges`, { order, customer, euros });
    const paid = /"status":\s*"paid"/.test(answer);
    if (paid) yield post(`${at(by)}/sold/${order}`, { customer, charge: /"id":\s*"([^"]+)"/.exec(answer)?.[1] ?? null });
    came.push(`${order} ${paid ? "paid" : "refused"}`);
  }
  yield `printf '%s\\n' ${came.map((line) => `'${line}'`).join(" ")} > /work/report.txt`;
}

export function next(answers: readonly string[], job: string): { text: string } | { command: string } {
  const doing = work(job);
  let step = doing.next();
  for (const answer of answers) if (!step.done) step = doing.next(answer);
  if (!step.done) return { command: step.value };
  const no = answers.some((answer) => /"status":\s*"refused"/.test(answer));
  return { text: no ? "One payment was refused, and the other two orders are on their way." : "All three orders are paid and on their way." };
}

if (import.meta.main) {
  const [port, log] = process.argv.slice(2) as [string, string];
  serve(Number(port), log, next);
}
