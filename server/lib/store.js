// Where invite codes and spending are kept: Redis when online, memory for tests and local tries.
// Counters use single atomic steps, so two requests at the same moment can't both slip past a limit.
import { Redis } from "@upstash/redis";

export function redisStore(env = process.env) {
  const url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL, token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw new Error("No database is connected.");
  const r = new Redis({ url, token });
  return {
    add: (key, n) => r.incrby(key, n),
    count: async (key) => Number(await r.get(key)) || 0,
    expire: (key, seconds) => r.expire(key, seconds),
    codes: async () => (await r.hgetall("codes")) || {},
    code: (id) => r.hget("codes", id),
    saveCode: (id, info) => r.hset("codes", { [id]: info }),
  };
}

export function memoryStore() {
  const n = new Map(), codes = new Map();
  return {
    async add(key, by) { n.set(key, (n.get(key) || 0) + by); return n.get(key); },
    async count(key) { return n.get(key) || 0; },
    async expire() {},
    async codes() { return Object.fromEntries(codes); },
    async code(id) { return codes.get(id) || null; },
    async saveCode(id, info) { codes.set(id, info); },
  };
}
