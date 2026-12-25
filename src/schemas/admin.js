import { z } from "zod";
import { packageUpdateSchema } from "./package.js";

const objectIdSchema = z.string().regex(/^[\da-f]{24}$/i);
const pageFields = {
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
};
const optionalSearch = z.string().trim().max(100).optional();

export const adminUserListQuerySchema = z
  .object({
    ...pageFields,
    q: optionalSearch,
    active: z.enum(["true", "false"]).optional(),
  })
  .strict();

export const adminPackageListQuerySchema = z
  .object({
    ...pageFields,
    q: optionalSearch,
    status: z.enum(["published", "hidden", "archived"]).optional(),
    availability: z.enum(["available", "unavailable"]).optional(),
    managerId: objectIdSchema.optional(),
    categoryId: objectIdSchema.optional(),
  })
  .strict();

export const adminBookingListQuerySchema = z
  .object({
    ...pageFields,
    q: optionalSearch,
    managerId: objectIdSchema.optional(),
    status: z
      .enum([
        "Pending",
        "Confirmed",
        "Preparation",
        "In Progress",
        "Completed",
        "Cancelled",
        "Rejected",
      ])
      .optional(),
    paymentStatus: z
      .enum(["Unpaid", "Pending", "Paid", "Failed", "Refunded"])
      .optional(),
    issue: z.enum(["Open", "Resolved"]).optional(),
    eventDateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    eventDateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  })
  .strict()
  .refine(
    ({ eventDateFrom, eventDateTo }) =>
      !eventDateFrom || !eventDateTo || eventDateFrom <= eventDateTo,
    {
      message: "eventDateFrom cannot be after eventDateTo.",
      path: ["eventDateFrom"],
    },
  );

export const adminUserRoleSchema = z
  .object({ role: z.enum(["customer", "manager", "admin"]) })
  .strict();

export const adminUserActiveSchema = z
  .object({ isActive: z.boolean() })
  .strict();

export const adminManagerAuthorizeSchema = z
  .object({ email: z.string().trim().email().max(254) })
  .strict();

export const adminPackageVisibilitySchema = z
  .object({
    status: z.enum(["published", "hidden"]).optional(),
    availability: z.enum(["available", "unavailable"]).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: "A status or availability value is required.",
  });

export const adminPackageEditSchema = packageUpdateSchema;
