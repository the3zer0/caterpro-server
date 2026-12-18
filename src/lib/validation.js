import { z } from "zod";
import { HttpError } from "./http-error.js";

export function parseBody(schema, body) {
  const result = schema.safeParse(body);

  if (!result.success) {
    throw new HttpError(
      400,
      "Validation failed.",
      z.flattenError(result.error),
    );
  }

  return result.data;
}

export function parseObjectId(value, field = "id") {
  if (!/^[\da-f]{24}$/i.test(value)) {
    throw new HttpError(400, `Invalid ${field}.`);
  }

  return value;
}
