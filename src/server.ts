import { buildApp } from "./app.js";
import { openDb } from "./db/db.js";

const db = await openDb(process.env.DATABASE_URL, ".data");
const app = buildApp(db);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    await app.close();
    await db.close();
    process.exit(0);
  });
}

await app.listen({ port: Number(process.env.PORT ?? 3000), host: "0.0.0.0" });
