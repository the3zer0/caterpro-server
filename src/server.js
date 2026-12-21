import { getServerRuntime } from "./runtime.js";

async function start() {
  const { app, client, config } = await getServerRuntime();
  const server = app.listen(config.port, () => {
    console.info(`CaterPro server listening on port ${config.port}.`);
  });

  const close = async () => {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    await client.close();
  };

  process.once("SIGINT", close);
  process.once("SIGTERM", close);
}

start().catch((error) => {
  console.error("Unable to start CaterPro server:", error);
  process.exitCode = 1;
});
