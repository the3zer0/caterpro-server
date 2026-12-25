import { HttpError } from "../lib/http-error.js";

/** Small per-instance limiter for unauthenticated write endpoints. */
export function createRateLimit({ limit, windowMs }) {
  const buckets = new Map();

  return function rateLimit(req, _res, next) {
    const now = Date.now();
    if (buckets.size > 5_000) {
      for (const [key, bucket] of buckets) {
        if (bucket.resetAt <= now) buckets.delete(key);
      }
    }
    const key = req.ip ?? "anonymous";
    const bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    if (bucket.count >= limit) {
      return next(new HttpError(429, "Too many requests. Please try again later."));
    }
    bucket.count += 1;
    return next();
  };
}
