// Runs the same handlers on this computer, for tests and local tries.
import { createServer } from "node:http";
import { Readable } from "node:stream";
export function serve(handlers, port = 0) {
  const routes = { "/api/ask": handlers.ask, "/api/code": handlers.code };
  const server = createServer(async (q, s) => {
    const run = q.method === "POST" && routes[q.url];
    if (!run) { s.writeHead(404).end(); return; }
    const res = await run(new Request(`http://localhost${q.url}`, { method: "POST", headers: q.headers, body: Readable.toWeb(q), duplex: "half" }));
    s.writeHead(res.status, Object.fromEntries(res.headers));
    Readable.fromWeb(res.body).on("error", () => s.end()).pipe(s);
  });
  return new Promise((ok) => server.listen(port, "127.0.0.1", () => ok({ server, base: `http://127.0.0.1:${server.address().port}` })));
}
