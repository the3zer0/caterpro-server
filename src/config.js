import "dotenv/config";
import { z } from "zod";

function isExactOrigin(value) {
  try {
    const url = new URL(value);
    return (
      !value.includes("*") &&
      url.origin === value &&
      (url.protocol === "https:" ||
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    );
  } catch {
    return false;
  }
}

const originsSchema = z
  .string()
  .transform((value) => value.split(",").map((origin) => origin.trim()))
  .refine(
    (origins) =>
      origins.length > 0 &&
      origins.every((origin) => origin.length > 0 && isExactOrigin(origin)),
    {
      message: "Must be a comma-separated list of exact HTTPS origins.",
    },
  );

const exactOriginSchema = z
  .string()
  .url()
  .refine(isExactOrigin, { message: "Must be an exact HTTPS origin." });

const publicServerUrlSchema = z
  .string()
  .url()
  .refine((value) => {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      !url.search &&
      !url.hash &&
      (value === url.origin || value === `${url.origin}/`)
    );
  }, { message: "Must be a public HTTPS origin." });

const configSchema = z.object({
  PORT: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.coerce.number().int().positive().default(4000),
  ),
  CLIENT_ORIGIN: originsSchema,
  MONGODB_URI: z.string().min(1),
  MONGODB_DB: z.string().min(1),
  BETTER_AUTH_URL: exactOriginSchema,
  BETTER_AUTH_JWKS_URL: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().url().optional(),
  ),
  BETTER_AUTH_JWKS: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(1).optional(),
  ),
  BETTER_AUTH_AUDIENCE: z.string().min(1),
  GEMINI_API_KEY: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(1).optional(),
  ),
  GEMINI_MODEL: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(1).optional(),
  ),
  SSLCOMMERZ_STORE_ID: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(1).optional(),
  ),
  SSLCOMMERZ_STORE_PASSWORD: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(1).optional(),
  ),
  SERVER_PUBLIC_URL: z.preprocess(
    (value) => (value === "" ? undefined : value),
    publicServerUrlSchema.optional(),
  ),
  ADMIN_EMAIL: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().email().optional(),
  ),
}).superRefine((value, context) => {
  const expectedJwksUrl = new URL(
    "/api/auth/jwks",
    value.BETTER_AUTH_URL,
  ).toString();
  if (
    value.BETTER_AUTH_JWKS_URL &&
    value.BETTER_AUTH_JWKS_URL !== expectedJwksUrl
  ) {
    context.addIssue({
      code: "custom",
      path: ["BETTER_AUTH_JWKS_URL"],
      message: `Must point to ${expectedJwksUrl}.`,
    });
  }

  const hasStoreId = Boolean(value.SSLCOMMERZ_STORE_ID);
  const hasStorePassword = Boolean(value.SSLCOMMERZ_STORE_PASSWORD);
  if (hasStoreId !== hasStorePassword) {
    context.addIssue({
      code: "custom",
      path: ["SSLCOMMERZ_STORE_PASSWORD"],
      message: "Both SSLCommerz sandbox credentials must be configured.",
    });
  }
  if ((hasStoreId || hasStorePassword) && !value.SERVER_PUBLIC_URL) {
    context.addIssue({
      code: "custom",
      path: ["SERVER_PUBLIC_URL"],
      message: "SERVER_PUBLIC_URL is required when SSLCommerz is configured.",
    });
  }
});

export function loadConfig(env = process.env) {
  const result = configSchema.safeParse(env);

  if (!result.success) {
    throw new Error(
      `Invalid server environment: ${JSON.stringify(z.flattenError(result.error))}`,
    );
  }

  let authJwks;
  if (result.data.BETTER_AUTH_JWKS) {
    try {
      authJwks = JSON.parse(result.data.BETTER_AUTH_JWKS);
    } catch (error) {
      if (error instanceof SyntaxError) {
        throw new Error("BETTER_AUTH_JWKS must be valid JSON.", { cause: error });
      }
      throw error;
    }
    if (!authJwks || !Array.isArray(authJwks.keys) || authJwks.keys.length === 0) {
      throw new Error("BETTER_AUTH_JWKS must contain a non-empty keys array.");
    }
  }

  return {
    port: result.data.PORT,
    clientOrigins: [...new Set(result.data.CLIENT_ORIGIN)],
    clientOrigin: result.data.CLIENT_ORIGIN[0],
    mongoUri: result.data.MONGODB_URI,
    mongoDb: result.data.MONGODB_DB,
    authIssuer: result.data.BETTER_AUTH_URL,
    authJwksUrl:
      result.data.BETTER_AUTH_JWKS_URL ??
      new URL("/api/auth/jwks", result.data.BETTER_AUTH_URL).toString(),
    authJwks,
    authAudience: result.data.BETTER_AUTH_AUDIENCE,
    adminEmail: result.data.ADMIN_EMAIL?.trim().toLowerCase(),
    chatConfig: {
      apiKey: result.data.GEMINI_API_KEY,
      model: result.data.GEMINI_MODEL,
    },
    paymentConfig:
      result.data.SSLCOMMERZ_STORE_ID &&
      result.data.SSLCOMMERZ_STORE_PASSWORD &&
      result.data.SERVER_PUBLIC_URL
        ? {
            storeId: result.data.SSLCOMMERZ_STORE_ID,
            storePassword: result.data.SSLCOMMERZ_STORE_PASSWORD,
            serverUrl: result.data.SERVER_PUBLIC_URL.replace(/\/+$/, ""),
          }
        : null,
  };
}
