import { z } from "zod";

const objectIdSchema = z.string().regex(/^[\da-f]{24}$/i);
const emptyBodySchema = z.object({}).strict().default({});

function isValidFutureEventDate(value) {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== value
  ) {
    return false;
  }

  const tomorrow = new Date();
  tomorrow.setUTCHours(0, 0, 0, 0);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  return parsed >= tomorrow;
}

export const bookingCreateSchema = z
  .object({
    packageId: objectIdSchema,
    eventType: z.string().trim().min(2).max(100),
    eventDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .refine(isValidFutureEventDate, "Event date must be at least tomorrow."),
    location: z.string().trim().min(3).max(500),
    guestCount: z
      .number()
      .int()
      .min(1)
      .refine(Number.isSafeInteger, "Guest count must be a safe integer."),
    specialInstructions: z.string().trim().max(2000).default(""),
  })
  .strict();

export const bookingCancelSchema = emptyBodySchema;

export const bookingDecisionSchema = z
  .object({ decision: z.enum(["accept", "reject"]) })
  .strict();

export const bookingProgressSchema = z
  .object({ status: z.enum(["Preparation", "In Progress", "Completed"]) })
  .strict();

export const notificationReadSchema = emptyBodySchema;
