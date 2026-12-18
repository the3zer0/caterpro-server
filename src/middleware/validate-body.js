import { parseBody } from "../lib/validation.js";

export function validateBody(schema) {
  return function bodyValidator(req, _res, next) {
    try {
      req.validatedBody = parseBody(schema, req.body);
      return next();
    } catch (error) {
      return next(error);
    }
  };
}
