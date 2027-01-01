// Calls a website COUNT times, one after another, and says how long each took.
//   node load-client.mjs URL COUNT [OUT]
// With OUT it writes the JSON there (as NAME.new first, then renames it), else it prints it.
// The times are of whole calls: connect (and the TLS handshake, when the URL is https), request, answer.
// Plain JavaScript, for it runs in the machine too, where node does not read TypeScript.
const [url, count, out] = process.argv.slice(2);
const n = Number(count);
if (!url || !Number.isInteger(n) || n < 1) {
    console.error("usage: node load-client.mjs URL COUNT [OUT]");
    process.exit(2);
}
const took = [];
let failed = 0;
for (let step = 0; step < n; step++) {
    const began = performance.now();
    try {
        const answer = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ step }) });
        await answer.text();
        if (answer.status !== 200) failed++;
    } catch {
        failed++;
    }
    took.push(performance.now() - began);
}
took.sort((a, b) => a - b);
const wallMs = took.reduce((a, b) => a + b, 0);
const round = (ms) => Math.round(ms * 100) / 100;
const result = {
    url,
    requests: n,
    failed,
    req_per_s: round((n / wallMs) * 1000),
    median_ms: round(took[Math.floor(n / 2)]),
    p95_ms: round(took[Math.min(n - 1, Math.floor(n * 0.95))]),
    slowest_ms: round(took[n - 1]),
};
if (out === undefined) {
    console.log(JSON.stringify(result));
} else {
    const { writeFileSync, renameSync } = await import("node:fs");
    writeFileSync(`${out}.new`, JSON.stringify(result));
    renameSync(`${out}.new`, out);
}
