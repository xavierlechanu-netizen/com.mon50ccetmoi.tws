/**
 * @jest-environment node
 *
 * Une base qui ne répond plus doit faire échouer la demande (la santé répond alors 503), pas l'attendre sans fin.
 */
const net = require("net");
const { createPgStore } = require("../sovereign-core/server/store-pg");

test("base muette : la demande échoue en moins de 8 s", async () => {
  const sockets = [];
  const server = net.createServer((s) => sockets.push(s)); // accepte, puis se tait
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const store = createPgStore({ connectionString: `postgres://u:p@127.0.0.1:${server.address().port}/db` });
  try {
    await expect(store.ping()).rejects.toThrow(/timeout|terminated/i);
    expect(store.pool.options.query_timeout).toBeGreaterThan(store.pool.options.statement_timeout);
  } finally {
    sockets.forEach((s) => s.destroy());
    server.close();
    await store.pool.end();
  }
}, 8000);
