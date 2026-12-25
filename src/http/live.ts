import type { FastifyReply, FastifyRequest } from "fastify";

/**
 * Tells an open page that something changed, using server-sent events. Pages then fetch what
 * they need, so an idle page costs no database time.
 */
export function openLiveStream(request: FastifyRequest, reply: FastifyReply, subscribe: (send: (data: string) => void) => () => void): void {
  reply.hijack();
  reply.raw.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
  reply.raw.write("retry: 3000\n\n");
  const unsubscribe = subscribe((data) => void reply.raw.write(`data: ${data}\n\n`));
  // Proxies drop connections that go quiet.
  const heartbeat = setInterval(() => reply.raw.write(": still here\n\n"), 25_000);
  request.raw.on("close", () => {
    clearInterval(heartbeat);
    unsubscribe();
  });
}
