import express from "express";
import { getServerRuntime } from "./runtime.js";

const app = express();
app.disable("x-powered-by");

app.get(["/health", "/api/health"], (_req, res) => {
  res.json({ success: true, data: { status: "ok" } });
});

app.get("/", (_req, res) => {
  res.json({
    success: true,
    data: { name: "CaterPro API", status: "ok", health: "/api/health" },
  });
});

app.use(async (req, res, next) => {
  try {
    const { app: apiApp } = await getServerRuntime();
    return apiApp(req, res, next);
  } catch (error) {
    console.error("CaterPro API runtime is unavailable:", error);
    return res.status(503).json({
      success: false,
      message: "CaterPro API is not configured.",
    });
  }
});

export default app;
