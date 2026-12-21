import { z } from "zod";

const optionalText = (max) =>
  z.string().trim().max(max).or(z.literal("")).optional();
const optionalUrl = z
  .string()
  .url()
  .max(2048)
  .or(z.literal(""))
  .optional();

const profileFields = {
  name: z.string().trim().min(2).max(100).optional(),
  image: optionalUrl,
  phone: optionalText(30),
  address: optionalText(500),
  city: optionalText(80),
};

const businessFields = {
  businessName: optionalText(120),
  businessDescription: optionalText(2000),
  businessImage: optionalUrl,
};

function requireAtLeastOneField(value, context) {
  if (Object.keys(value).length === 0) {
    context.addIssue({
      code: "custom",
      message: "At least one profile field must be provided.",
    });
  }
}

export const customerProfileUpdateSchema = z
  .object(profileFields)
  .strict()
  .superRefine(requireAtLeastOneField);

export const managerProfileUpdateSchema = z
  .object({ ...profileFields, ...businessFields })
  .strict()
  .superRefine(requireAtLeastOneField);
