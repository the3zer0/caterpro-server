import { z } from "zod";

export const paymentInitSchema = z
  .object({
    bookingId: z.string().regex(/^[\da-f]{24}$/i, "Invalid booking id."),
  })
  .strict();

export const paymentStatusSchema = z.enum([
  "Pending",
  "Paid",
  "Failed",
  "Refunded",
]);

export const transactionPageSchema = z
  .object({
    page: z.coerce.number().int().min(1).max(100_000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
    status: paymentStatusSchema.optional(),
    q: z.string().trim().max(80).optional(),
  })
  .strict();
