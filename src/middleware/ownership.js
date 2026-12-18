import { HttpError } from "../lib/http-error.js";

export function assertOwnsPackage(userId, item) {
  if (item.managerId !== userId) {
    throw new HttpError(403, "You do not own this package.");
  }
}
