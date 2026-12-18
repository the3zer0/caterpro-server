import express from "express";
import { HttpError } from "./lib/http-error.js";
import { requireRole } from "./middleware/require-role.js";
import { createVerifyJwt } from "./middleware/verify-jwt.js";
import { createAdminCategoriesRouter } from "./routes/admin-categories.js";
import { createCategoriesRouter } from "./routes/categories.js";
import { createManagerPackagesRouter } from "./routes/manager-packages.js";

export function createApp({ db, auth, clientOrigin }) {
  const app = express();
  const verifyJwt = createVerifyJwt({ db, ...auth });

  app.disable("x-powered-by");
  app.use((req, res, next) => {
    const origin = req.get("origin");

    if (origin && origin !== clientOrigin) {
      return next(new HttpError(403, "This origin is not allowed."));
    }

    if (origin) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
    }

    if (req.method === "OPTIONS") {
      return res.status(204).end();
    }

    return next();
  });
  app.use(express.json({ limit: "1mb" }));

  app.get("/health", (_req, res) => {
    res.json({ success: true, data: { status: "ok" } });
  });

  app.use("/api/categories", createCategoriesRouter(db));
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
