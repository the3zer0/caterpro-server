import { z } from "zod";

export const reviewCreateSchema = z
  .object({
    rating: z.number().int().min(1).max(5),
    comment: z.string().trim().min(10).max(600),
  })
  .strict();

export const issueCreateSchema = z
  .object({ message: z.string().trim().min(10).max(1000) })
  .strict();

export const issueResolveSchema = z
  .object({ resolution: z.string().trim().min(3).max(1000) })
  .strict();

export const adminCancelSchema = z
  .object({ reason: z.string().trim().min(5).max(500) })
  .strict();

export const contactSchema = z
  .object({
    name: z.string().trim().min(2).max(100),
    email: z.string().trim().email().max(254),
    subject: z.string().trim().min(3).max(120),
    message: z.string().trim().min(10).max(2000),
  })
  .strict();

export const newsletterSchema = z
  .object({ email: z.string().trim().toLowerCase().email().max(254) })
  .strict();
