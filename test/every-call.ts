// Breaks one call to virtax, in one way, as our code makes it. And finds every place in src/ that makes one, so that no
// place can be forgotten: the list comes from the types, not from us.
import { join, relative, sep } from "node:path";
import ts from "typescript";
import { type Client, VirtaxError } from "virtax";
import type { Operator } from "../src/operator.ts";

const ROOT = join(import.meta.dirname, "..");

export const WAYS = {
  "refused": "virtax says no, and has done nothing",
  "answer lost": "virtax does it, and we are told that the connection broke",
  "no answer": "virtax does it, and never says anything. When nothing of ours gives up waiting, the person presses Ctrl-C",
  "killed before": "our process is killed just before the call",
  "killed after": "virtax does it, and our process is killed before it hears so",
} as const;
export type Way = keyof typeof WAYS;

/** Every call in src/ of something that the package `virtax` declares: FILE:LINE:COLUMN, and what it calls. */
export function places(): Map<string, string> {
  const config = ts.parseJsonConfigFileContent(ts.readConfigFile(join(ROOT, "tsconfig.json"), ts.sys.readFile).config, ts.sys, ROOT);
  const program = ts.createProgram(config.fileNames.filter((file) => file.includes("/src/")), config.options);
  const types = program.getTypeChecker();
  const found = new Map<string, string>();
  for (const file of program.getSourceFiles()) {
    if (!file.fileName.startsWith(`${ROOT}/src/`)) continue;
    const look = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && types.getResolvedSignature(node)?.declaration?.getSourceFile().fileName.includes("/node_modules/virtax/")) {
        const called = ts.isPropertyAccessExpression(node.expression) ? node.expression.name : node.expression;
        const { line, character } = file.getLineAndCharacterOfPosition(called.getStart());
        found.set(`${relative(ROOT, file.fileName)}:${line + 1}:${character + 1}`, node.expression.getText().replace(/\s+/g, ""));
      }
      ts.forEachChild(node, look);
    };
    look(file);
  }
  return found;
}

/** Where in src/ the call that is being made now was written. */
function here(): string | undefined {
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = 30;
  const stack = new Error().stack ?? "";
  Error.stackTraceLimit = limit;
  const at = /(src\/[\w-]+\.ts:\d+:\d+)/.exec(stack.split("\n").find((line) => line.includes(`${ROOT}${sep}src${sep}`)) ?? "");
  return at?.[1];
}

const never = (): Promise<never> => new Promise(() => undefined);

/** One process of ours: its way to virtax and its way to the gateway. Once it is dead, neither does anything for it any more. */
export class Process {
  /** Each place that called virtax, as often as it did. */
  readonly called: string[] = [];
  readonly client: Client;
  readonly gateway: Operator;
  /** What was broken, when it was reached. */
  broke = false;
  /** What goes wrong beside that, in this process only: by the name of the call. */
  readonly trouble = new Map<string, () => Promise<never>>();
  /** When it last did anything. */
  last = performance.now();
  #dead = false;
  #stopped!: () => void;
  /** Resolves when it is killed. */
  readonly killed = new Promise<void>((done) => (this.#stopped = done));
  readonly #target: { place: string; way: Way } | undefined;
  readonly #after: (called: string, result: unknown) => void;

  /** `after`: told of each call that virtax did, before our code hears of it. */
  constructor(client: Client, gateway: Operator, target?: { place: string; way: Way }, after: (called: string, result: unknown) => void = () => undefined) {
    this.#target = target;
    this.#after = after;
    this.client = this.#watched(client, "") as Client;
    this.gateway = Object.fromEntries(Object.entries(gateway).map(([name, call]) => [name, async (...given: unknown[]) => {
      if (this.#dead) return never();
      this.last = performance.now();
      const answer = await (call as (...given: unknown[]) => Promise<unknown>)(...given).then((value) => ({ value }), (error: unknown) => ({ error }));
      if (this.#dead) return never();
      this.last = performance.now();
      if ("error" in answer) throw answer.error;
      return answer.value;
    }])) as unknown as Operator;
  }

  get isKilled(): boolean {
    return this.#dead;
  }

  kill(): void {
    this.#dead = true;
    this.#stopped();
  }

  #watched(thing: object, path: string): object {
    return new Proxy(thing, {
      get: (of, name) => {
        const value = Reflect.get(of, name, of) as unknown;
        if (typeof name === "symbol") return value;
        const called = path ? `${path}.${name}` : name;
        if (typeof value === "function") {
          const call = (...given: unknown[]): unknown => Reflect.apply(value, of, given) as unknown;
          // This only writes down what a later call asks for, and never leaves the process.
          return /^machine\.device\./.test(called) ? call : (...given: unknown[]) => this.#call(called, () => call(...given));
        }
        return value !== null && typeof value === "object" && !Array.isArray(value) && /^(machine|machine\.fs|machine\.device|point|disk|network|image|cluster)$/.test(called) ? this.#watched(value, called) : value;
      },
    });
  }

  async #call(called: string, make: () => unknown): Promise<unknown> {
    const place = here();
    if (this.#dead) return never();
    this.last = performance.now();
    if (place) this.called.push(place);
    const way = !this.broke && place === this.#target?.place ? this.#target?.way : undefined;
    if (way) this.broke = true;
    if (way === "refused") throw new VirtaxError({ class: "unavailable", code: "no-leader", message: "broken here: refused" } as never);
    if (way === "killed before") {
      this.kill();
      return never();
    }
    const answer = await Promise.resolve().then(this.trouble.get(called) ?? make).then((value) => ({ value }), (error: unknown) => ({ error }));
    if (this.#dead) return never();
    this.last = performance.now();
    if ("value" in answer) this.#after(called, answer.value);
    if (way === "killed after") this.kill();
    if (way === "killed after" || way === "no answer") return never();
    if (way === "answer lost") throw new VirtaxError({ class: "unavailable", code: "connection-lost", message: "broken here: the connection broke" } as never);
    if ("error" in answer) throw answer.error;
    // What `spawn` gives back is asked further, over the same connection.
    return called === "machine.spawn" ? this.#running(answer.value as object) : answer.value;
  }

  #running(run: object): object {
    return new Proxy(run, {
      get: (of, name) => {
        const value = Reflect.get(of, name, of) as unknown;
        return name === "end" ? () => this.#call("run.end", () => Reflect.apply(value as () => unknown, of, [])) : value;
      },
    });
  }
}
