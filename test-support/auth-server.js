import { once } from "node:events";
import { generateKeyPairSync } from "node:crypto";
import {
  createLocalJWKSet,
  exportJWK,
  SignJWT,
} from "jose";
import { createApp } from "../src/create-app.js";

const issuer = "https://auth.example.test";
const audience = "caterpro-api";

export async function startAuthServer(db, options = {}) {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const publicJwk = {
    ...(await exportJWK(publicKey)),
    alg: "RS256",
    kid: "test-key",
    use: "sig",
  };
  const jwks = createLocalJWKSet({ keys: [publicJwk] });
  const app = createApp({
    db,
    ...options,
    auth: { jwks, issuer, audience },
    clientOrigin: "http://localhost:3000",
  });
  const server = app.listen(0);
  await once(server, "listening");
  const address = server.address();

  if (!address || typeof address === "string") {
    throw new Error("The test API did not open a TCP port.");
  }

  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    createToken(id, role) {
      return new SignJWT({
        id,
        email: `${id}@example.test`,
        role,
        isActive: true,
      })
        .setProtectedHeader({ alg: "RS256", kid: "test-key" })
        .setIssuer(issuer)
        .setAudience(audience)
        .setExpirationTime("1h")
        .sign(privateKey);
    },
    close() {
      return new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    },
  };
}
