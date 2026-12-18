import assert from "node:assert/strict";
import test from "node:test";
import { HttpError } from "../src/lib/http-error.js";
import { assertOwnsPackage } from "../src/middleware/ownership.js";
import {
  packageCreateSchema,
  packageUpdateSchema,
} from "../src/schemas/package.js";

const validPackage = {
  name: "Seasonal lunch",
  description: "A fresh seasonal menu.",
  categoryId: "0123456789abcdef01234567",
  images: ["https://images.example.test/lunch.jpg"],
  pricePerPerson: 850,
  minGuests: 10,
  availability: "available",
  extraInfo: "",
  menuItems: [
    {
      id: "starter-1",
      name: "Garden salad",
      description: "Greens with citrus dressing.",
      foodCategory: "Appetizer",
    },
  ],
  status: "published",
};

test("package schema rejects client-supplied manager IDs and unknown keys", () => {
  const result = packageCreateSchema.safeParse({
    ...validPackage,
    managerId: "another-user",
  });

  assert.equal(result.success, false);
});

test("package schema requires at least one package image", () => {
  const result = packageCreateSchema.safeParse({
    ...validPackage,
    images: [],
  });

  assert.equal(result.success, false);
});

test("package updates reject empty and unknown-field patches", () => {
  assert.equal(packageUpdateSchema.safeParse({}).success, false);
  assert.equal(
    packageUpdateSchema.safeParse({ pricePerPerson: 900, managerId: "other" })
      .success,
    false,
  );
});

test("ownership mismatch returns a 403 error", () => {
  assert.throws(
    () => assertOwnsPackage("manager-a", { managerId: "manager-b" }),
    (error) => error instanceof HttpError && error.status === 403,
  );
});
