import { z } from "zod";

const optionalUrl = z.union([z.string().url().max(2048), z.literal("")]).optional();

export const categoryCreateSchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    slug: z
      .string()
      .trim()
      .min(2)
      .max(100)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    description: z.string().trim().max(500),
    image: optionalUrl,
    icon: z.string().trim().max(80).optional(),
  })
  .strict();

export const categoryUpdateSchema = categoryCreateSchema
  .partial()
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one category field is required.",
  });
