import { createLocalJWKSet } from "jose";
import { createApp } from "./create-app.js";
import { loadConfig } from "./config.js";
import { connectDatabase } from "./db.js";

let runtimePromise;

async function initializeRuntime() {
  const config = loadConfig();
  const { client, db } = await connectDatabase(
    config.mongoUri,
    config.mongoDb,
  );
  const app = createApp({
    db,
    auth: {
      jwksUrl: config.authJwksUrl,
      ...(config.authJwks
        ? { jwks: createLocalJWKSet(config.authJwks) }
        : {}),
      issuer: config.authIssuer,
      audience: config.authAudience,
    },
    clientOrigin: config.clientOrigin,
    clientOrigins: config.clientOrigins,
    paymentConfig: config.paymentConfig,
    chatConfig: config.chatConfig,
    mongoClient: client,
  });

  return { app, client, config };
}

export function getServerRuntime() {
  if (!runtimePromise) {
    runtimePromise = initializeRuntime().catch((error) => {
      runtimePromise = undefined;
      throw error;
    });
  }
  return runtimePromise;
}
