import { HttpError } from "../lib/http-error.js";

export function requireRole(...roles) {
  return function roleGuard(req, _res, next) {
    if (!req.user) {
      return next(new HttpError(401, "Authentication is required."));
    }

    if (!roles.includes(req.user.role)) {
      return next(new HttpError(403, "You do not have permission to do this."));
    }

    return next();
  };
}
