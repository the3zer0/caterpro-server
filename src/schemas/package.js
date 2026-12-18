import { z } from "zod";

const objectIdSchema = z.string().regex(/^[\da-f]{24}$/i);
const imageUrlSchema = z.union([
  z.string().url().max(2048),
  z.literal(""),
]);

export const foodCategories = [
  "Appetizer",
  "Main Course",
  "Dessert",
  "Beverage",
  "Side",
  "Other",
];

export const menuItemSchema = z
  .object({
    id: z.string().trim().min(1).max(128),
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(1000),
    foodCategory: z.enum(foodCategories),
    image: imageUrlSchema.optional(),
  })
  .strict();

const packageFields = {
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().min(1).max(3000),
  categoryId: objectIdSchema,
  images: z.array(z.string().url().max(2048)).min(1).max(20),
  pricePerPerson: z.number().finite().positive(),
  minGuests: z.number().int().min(1),
  availability: z.enum(["available", "unavailable"]),
  extraInfo: z.string().max(2000),
  menuItems: z.array(menuItemSchema).max(100),
  status: z.enum(["published", "hidden"]),
};

export const packageCreateSchema = z.object(packageFields).strict();

export const packageUpdateSchema = z
  .object(packageFields)
  .partial()
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one package field is required.",
  });
