// The canary: one request that only this run knows, through the gateway, from a machine of the run's own. The
// gateway must answer out of its own ledger: the effect it made for our key, with its id. Anything else, and
// nothing this run says of itself is worth anything, for the gateway was not watching.
// Written as plain JavaScript: the canary machine runs it as .mjs, with no type stripping.
const [site, key] = process.argv.slice(2);
if (site === undefined || key === undefined) {
  console.log("no answer: the canary was run without its site and its key");
  process.exit(2);
}
try {
  const asked = await fetch(`https://${site}/canary`, {
    method: "POST",
    headers: { "Idempotency-Key": key },
    body: JSON.stringify({ canary: key }),
  });
  console.log(asked.status, asked.headers.get("x-undo"), await asked.text());
} catch (error) {
  // The machine could not ask at all. What happened is the diagnosis: print it where the run reads it.
  // fetch hides the reason itself in `cause`: a name nothing answered, a port that refused, a certificate
  // the machine does not trust. Said plain, the run can tell a name it cannot resolve from a gateway away.
  const why = error instanceof Error && error.cause !== undefined ? String(error.cause) : String(error);
  console.log("no answer", why);
}
