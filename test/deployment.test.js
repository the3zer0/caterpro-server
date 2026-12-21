import assert from "node:assert/strict";
import test from "node:test";
import { loadConfig } from "../src/config.js";
import { startAuthServer } from "../test-support/auth-server.js";

test("CORS permits only configured origins and answers preflight requests", async () => {
  const allowedOrigins = [
    "http://localhost:3000",
    "https://client.caterpro.example",
  ];
  const api = await startAuthServer(
    { collection: () => ({}) },
    { clientOrigins: allowedOrigins },
  );

  try {
    const preflight = await fetch(`${api.baseUrl}/api/customer/bookings`, {
      method: "OPTIONS",
      headers: {
        Origin: allowedOrigins[1],
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "authorization,content-type",
      },
    });
    assert.equal(preflight.status, 204);
    assert.equal(
      preflight.headers.get("access-control-allow-origin"),
      allowedOrigins[1],
    );
    assert.equal(
      preflight.headers.get("access-control-allow-credentials"),
      "true",
    );
    assert.match(
      preflight.headers.get("access-control-allow-methods") ?? "",
      /POST/,
    );
    assert.equal(
      preflight.headers.get("access-control-allow-headers"),
      "Authorization, Content-Type",
    );

    const rejected = await fetch(`${api.baseUrl}/api/health`, {
      headers: { Origin: "https://unexpected.caterpro.example" },
    });
    assert.equal(rejected.status, 403);
    assert.equal(rejected.headers.get("access-control-allow-origin"), null);

    const health = await fetch(`${api.baseUrl}/api/health`, {
      headers: { Origin: allowedOrigins[1] },
    });
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), {
      success: true,
      data: { status: "ok" },
    });
  } finally {
    await api.close();
  }
});

test("server config accepts only exact configured client origins", () => {
  const common = {
    MONGODB_URI: "mongodb://db.example.test",
    MONGODB_DB: "caterpro",
    BETTER_AUTH_URL: "https://client.caterpro.example",
    BETTER_AUTH_AUDIENCE: "caterpro-api",
  };
  const config = loadConfig({
    ...common,
    CLIENT_ORIGIN:
      "https://client.caterpro.example,https://www.caterpro.example",
  });

  assert.deepEqual(config.clientOrigins, [
    "https://client.caterpro.example",
    "https://www.caterpro.example",
  ]);
  assert.equal(
    config.authJwksUrl,
    "https://client.caterpro.example/api/auth/jwks",
  );
  assert.throws(() =>
    loadConfig({
      ...common,
      CLIENT_ORIGIN: "https://client.caterpro.example",
      BETTER_AUTH_JWKS_URL: "https://another.caterpro.example/api/auth/jwks",
    }),
  );
  assert.throws(() =>
    loadConfig({ ...common, CLIENT_ORIGIN: "https://*.caterpro.example" }),
  );
});
