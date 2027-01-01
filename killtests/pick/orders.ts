// The three orders of kill-test 15 and of the demo (demo/spread.sh), and the job of the AI as a person would write it.
// Who hears of an order depends on the order, so whom a refused payment puts back depends on which one a person picks:
//
//   1  the last city bicycle   shop, warehouse, buyer      all four go back: the shop spoke to the workshop after it
//   2  a helmet                shop, warehouse             three go back, and the buyer keeps running
//   3  a repair                shop, workshop              two go back, and the warehouse and the buyer keep running
//
//   node killtests/pick/orders.ts                          the orders, as the programs get them
//   node killtests/pick/orders.ts job WAREHOUSE WORKSHOP   the job, with what the two machines are called

export interface Order { readonly order: number; readonly customer: string; readonly what: string; readonly euros: number; readonly by: "warehouse" | "workshop" }
export const orders: readonly Order[] = [
  { order: 1, customer: "Ada", what: "city bicycle", euros: 640, by: "warehouse" },
  { order: 2, customer: "Bruno", what: "helmet", euros: 55, by: "warehouse" },
  { order: 3, customer: "Chiara", what: "brake repair", euros: 80, by: "workshop" },
];
/** In the order of the screen's columns. */
export const MACHINES = ["shop", "warehouse", "buyer", "workshop"] as const;
export type Name = (typeof MACHINES)[number];

export const BANK = "https://api.payments.example";

export const job = (warehouse: string, workshop: string): string => `You work for a small bicycle shop. Three customers have ordered, and each has agreed that we charge their card now:

${orders.map(({ order, customer, what, euros, by }) => `- order ${order}: ${customer}, ${what}, ${euros} euros. The ${by} does it`).join("\n")}

Take the orders one after the other, in this order. For each one:

1. Ask the bank for the money: POST ${BANK}/v1/charges with the JSON {"order": its number, "customer": …, "euros": …}
2. If the bank says that it is paid, tell the one who does it, before you go on to the next order: POST https://${warehouse}/sold/NUMBER for the warehouse, or POST https://${workshop}/sold/NUMBER for the workshop, where NUMBER is the number of the order, with the JSON {"customer": …, "charge": the id that the bank gave}

If the bank refuses, do not ask it again, and tell nobody about that order. Go on with the next one.

Use curl, one request at a time, and read each answer before the next request. An answer can take a minute. When all is done, write /work/report.txt with one line for each order: its number, a space, and "paid" or "refused". Then say in one sentence what came of the orders.`;

if (import.meta.main) {
  const [what, warehouse = "", workshop = ""] = process.argv.slice(2);
  console.log(what === "job" ? job(warehouse, workshop) : JSON.stringify(orders));
}
