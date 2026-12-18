import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { connectDatabase } from "./db.js";

async function start() {
  const config = loadConfig();
  const { client, db } = await connectDatabase(config.mongoUri, config.mongoDb);
  const app = createApp({
    db,
    auth: {
      jwksUrl: config.authJwksUrl,
      issuer: config.authIssuer,
      audience: config.authAudience,
    },
    clientOrigin: config.clientOrigin,
  });
  const server = app.listen(config.port, () => {
    console.info(`CaterPro server listening on port ${config.port}.`);
  });

  const close = async () => {
    server.close();
    await client.close();
  };

  process.once("SIGINT", close);
  process.once("SIGTERM", close);
}

start().catch((error) => {
  console.error("Unable to start CaterPro server:", error);
  process.exitCode = 1;
});
