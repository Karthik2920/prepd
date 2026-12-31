// Runs the same handlers on this computer, for tests and local tries.
import { createServer } from "node:http";
import { Readable } from "node:stream";
export function serve(handlers, port = 0) {
  const routes = { "/api/ask": handlers.ask, "/api/code": handlers.code, "/api/wait": handlers.wait, "/api/note": handlers.note };
  const server = createServer(async (q, s) => {
    const run = ["POST", "OPTIONS"].includes(q.method) && routes[q.url];
    if (!run) { s.writeHead(404).end(); return; }
    const res = await run(new Request(`http://localhost${q.url}`, { method: q.method, headers: q.headers, ...(q.method === "POST" ? { body: Readable.toWeb(q), duplex: "half" } : {}) }));
    s.writeHead(res.status, Object.fromEntries(res.headers));
    if (!res.body) { s.end(); return; }
    Readable.fromWeb(res.body).on("error", () => s.end()).pipe(s);
  });
  return new Promise((ok) => server.listen(port, "127.0.0.1", () => ok({ server, base: `http://127.0.0.1:${server.address().port}` })));
}
