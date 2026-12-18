import "dotenv/config";
import { z } from "zod";

const configSchema = z.object({
  PORT: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.coerce.number().int().positive().default(4000),
  ),
  CLIENT_ORIGIN: z.string().url(),
  MONGODB_URI: z.string().min(1),
  MONGODB_DB: z.string().min(1),
  BETTER_AUTH_URL: z.string().url(),
  BETTER_AUTH_JWKS_URL: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().url().optional(),
  ),
  BETTER_AUTH_AUDIENCE: z.string().min(1),
});

export function loadConfig(env = process.env) {
  const result = configSchema.safeParse(env);

  if (!result.success) {
    throw new Error(
      `Invalid server environment: ${JSON.stringify(z.flattenError(result.error))}`,
    );
  }

  return {
    port: result.data.PORT,
    clientOrigin: result.data.CLIENT_ORIGIN,
    mongoUri: result.data.MONGODB_URI,
    mongoDb: result.data.MONGODB_DB,
    authIssuer: result.data.BETTER_AUTH_URL,
    authJwksUrl:
      result.data.BETTER_AUTH_JWKS_URL ??
      new URL("/api/auth/jwks", result.data.BETTER_AUTH_URL).toString(),
    authAudience: result.data.BETTER_AUTH_AUDIENCE,
  };
}
