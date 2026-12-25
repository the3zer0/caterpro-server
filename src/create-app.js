import express from "express";
import { HttpError } from "./lib/http-error.js";
import { createAiChatRouter } from "./routes/ai-chat.js";
import { requireRole } from "./middleware/require-role.js";
import { createVerifyJwt } from "./middleware/verify-jwt.js";
import { createAdminCategoriesRouter } from "./routes/admin-categories.js";
import { createCategoriesRouter } from "./routes/categories.js";
import { createManagerPackagesRouter } from "./routes/manager-packages.js";
import { createFeaturedReviewsRouter } from "./routes/featured-reviews.js";
import { createPublicFormsRouter } from "./routes/public-forms.js";
import { createPublicPackagesRouter } from "./routes/public-packages.js";
import {
  createCustomerBookingsRouter,
  createManagerBookingsRouter,
} from "./routes/bookings.js";
import { createNotificationsRouter } from "./routes/notifications.js";
import { createMeRouter } from "./routes/me.js";
import {
  createAdminDashboardRouter,
  createCustomerDashboardRouter,
  createManagerDashboardRouter,
} from "./routes/dashboards.js";
import { createAdminRouter } from "./routes/admin.js";
import {
  createAdminTransactionsRouter,
  createCustomerPaymentsRouter,
  createManagerPaymentsRouter,
  createPaymentsRouter,
} from "./routes/payments.js";

export function createApp({
  db,
  mongoClient,
  auth,
  clientOrigin,
  clientOrigins,
  paymentConfig,
  paymentFetch,
  chatConfig,
  chatGenerateContent,
}) {
  const app = express();
  const verifyJwt = createVerifyJwt({ db, ...auth });
  const allowedClientOrigins = new Set(
    clientOrigins ?? (clientOrigin ? [clientOrigin] : []),
  );
  const allowedMethods = new Set([
    "GET",
    "HEAD",
    "POST",
    "PUT",
    "PATCH",
    "DELETE",
    "OPTIONS",
  ]);
  const allowedHeaders = new Set(["authorization", "content-type"]);
  // SSLCommerz returns the customer with a cross-site form POST, so these
  // requests carry the gateway's origin. They need no CORS access: the payment
  // is always verified with SSLCommerz before anything changes.
  const paymentReturnPaths = new Set([
    "/api/payments/success",
    "/api/payments/fail",
    "/api/payments/cancel",
    "/api/payments/ipn",
  ]);

  app.disable("x-powered-by");
  // Vercel terminates TLS in front of the app; use the forwarded client IP.
  app.set("trust proxy", 1);
  app.use((req, res, next) => {
    const origin = req.get("origin");

    if (origin && !allowedClientOrigins.has(origin)) {
      if (req.method === "POST" && paymentReturnPaths.has(req.path)) {
        return next();
      }
      return next(new HttpError(403, "This origin is not allowed."));
    }

    if (origin) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Credentials", "true");
      res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
      res.setHeader(
        "Access-Control-Allow-Methods",
        "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS",
      );
      res.setHeader("Access-Control-Max-Age", "600");
    }

    if (req.method === "OPTIONS") {
      const requestedMethod = req.get("access-control-request-method");
      if (requestedMethod && !allowedMethods.has(requestedMethod.toUpperCase())) {
        return next(new HttpError(403, "This request method is not allowed."));
      }

      const requestedHeaders = req
        .get("access-control-request-headers")
        ?.split(",")
        .map((header) => header.trim().toLowerCase())
        .filter(Boolean);
      if (requestedHeaders?.some((header) => !allowedHeaders.has(header))) {
        return next(new HttpError(403, "This request header is not allowed."));
      }

      return res.status(204).end();
    }

    return next();
  });
  app.use(express.urlencoded({ extended: false, limit: "16kb" }));
  app.use(express.json({ limit: "1mb" }));

  const healthCheck = (_req, res) => {
    res.json({ success: true, data: { status: "ok" } });
  };
  app.get("/health", healthCheck);
  app.get("/api/health", healthCheck);

  app.use("/api/categories", createCategoriesRouter(db));
  app.use("/api/packages", createPublicPackagesRouter(db));
  app.use("/api/reviews", createFeaturedReviewsRouter(db));
  app.use("/api/public", createPublicFormsRouter(db));
  app.use(
    "/api/admin/categories",
    verifyJwt,
    requireRole("admin"),
    createAdminCategoriesRouter(db),
  );
  app.use(
    "/api/manager/packages",
    verifyJwt,
    requireRole("manager"),
    createManagerPackagesRouter(db),
  );
  const customerBookingsRouter = createCustomerBookingsRouter(db);
  app.use(
    "/api/bookings",
    verifyJwt,
    requireRole("customer"),
    customerBookingsRouter,
  );
  app.use(
    "/api/customer/bookings",
    verifyJwt,
    requireRole("customer"),
    customerBookingsRouter,
  );
  app.use(
    "/api/manager/bookings",
    verifyJwt,
    requireRole("manager"),
    createManagerBookingsRouter(db),
  );
  app.use("/api/notifications", verifyJwt, createNotificationsRouter(db));
  app.use(
    "/api/ai/chat",
    createAiChatRouter({
      db,
      verifyJwt,
      ...chatConfig,
      ...(chatGenerateContent ? { generateContent: chatGenerateContent } : {}),
    }),
  );
  app.use("/api/me", verifyJwt, createMeRouter(db));
  const customerDashboardRouter = createCustomerDashboardRouter(db);
  app.use(
    "/api/customer/dashboard",
    verifyJwt,
    requireRole("customer"),
    customerDashboardRouter,
  );
  app.use(
    "/api/customer/stats",
    verifyJwt,
    requireRole("customer"),
    customerDashboardRouter,
  );
  const managerDashboardRouter = createManagerDashboardRouter(db);
  app.use(
    "/api/manager/dashboard",
    verifyJwt,
    requireRole("manager"),
    managerDashboardRouter,
  );
  app.use(
    "/api/manager/stats",
    verifyJwt,
    requireRole("manager"),
    managerDashboardRouter,
  );
  const adminDashboardRouter = createAdminDashboardRouter(db);
  app.use(
    "/api/admin/dashboard",
    verifyJwt,
    requireRole("admin"),
    adminDashboardRouter,
  );
  app.use(
    "/api/admin/stats",
    verifyJwt,
    requireRole("admin"),
    adminDashboardRouter,
  );
  app.use(
    "/api/payments",
    createPaymentsRouter({
      db,
      mongoClient,
      config: paymentConfig,
      clientOrigin,
      verifyJwt,
      ...(paymentFetch ? { fetchImpl: paymentFetch } : {}),
    }),
  );
  app.use(
    "/api/customer/payments",
    createCustomerPaymentsRouter({ db, verifyJwt }),
  );
  app.use(
    "/api/manager/payments",
    createManagerPaymentsRouter({ db, verifyJwt }),
  );
  app.use(
    "/api/admin/transactions",
    createAdminTransactionsRouter({ db, verifyJwt }),
  );
  app.use(
    "/api/admin",
    verifyJwt,
    requireRole("admin"),
    createAdminRouter(db),
  );

  app.use((_req, _res, next) => {
    next(new HttpError(404, "Route not found."));
  });

  app.use((error, _req, res, _next) => {
    if (error?.type === "entity.parse.failed") {
      return res.status(400).json({
        success: false,
        message: "Request body must be valid JSON.",
      });
    }

    if (error?.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "A record with the same unique value already exists.",
      });
    }

    const status = Number.isInteger(error?.status) ? error.status : 500;
    if (status >= 500) {
      console.error("Request failed:", error);
    }

    return res.status(status).json({
      success: false,
      message: status >= 500 ? "An unexpected server error occurred." : error.message,
      ...(error?.errors === undefined ? {} : { errors: error.errors }),
    });
  });

  return app;
}
