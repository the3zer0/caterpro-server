import { Router } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { HttpError } from "../lib/http-error.js";
import { assertOwnsPackage } from "../middleware/ownership.js";
import { validateBody } from "../middleware/validate-body.js";
import { parseObjectId } from "../lib/validation.js";
import {
  packageCreateSchema,
  packageUpdateSchema,
} from "../schemas/package.js";

const packageListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(100_000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
    q: z.string().trim().max(100).optional(),
    status: z.enum(["published", "hidden"]).optional(),
  })
  .strict();

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function toPackageDTO(packageDocument) {
  return {
    id: packageDocument._id.toString(),
    name: packageDocument.name,
    description: packageDocument.description,
    categoryId: packageDocument.categoryId.toString(),
    images: packageDocument.images,
    pricePerPerson: packageDocument.pricePerPerson,
    minGuests: packageDocument.minGuests,
    availability: packageDocument.availability,
    extraInfo: packageDocument.extraInfo,
    menuItems: packageDocument.menuItems,
    status: packageDocument.status,
    managerId: packageDocument.managerId,
    createdAt: packageDocument.createdAt,
    updatedAt: packageDocument.updatedAt,
  };
}

function normalizePackageFields(fields) {
  const normalized = { ...fields };

  if (normalized.categoryId) {
    normalized.categoryId = new ObjectId(normalized.categoryId);
  }

  if (normalized.menuItems) {
    normalized.menuItems = normalized.menuItems.map((item) => {
      const menuItem = { ...item };
      if (!menuItem.image) {
        delete menuItem.image;
      }
      return menuItem;
    });
  }

  return normalized;
}

async function findOwnedPackage(db, id, user) {
  const packageDocument = await db
    .collection("packages")
    .findOne({ _id: new ObjectId(id) });

  if (!packageDocument || packageDocument.status === "archived") {
    throw new HttpError(404, "Package not found.");
  }

  assertOwnsPackage(user.id, packageDocument);
  return packageDocument;
}

async function ensureCategoryExists(db, categoryId) {
  if (!categoryId) {
    return;
  }

  const category = await db.collection("categories").findOne({
    _id: new ObjectId(categoryId),
  });

  if (!category) {
    throw new HttpError(400, "The selected category does not exist.");
  }
}

export function createManagerPackagesRouter(db) {
  const router = Router();
  const packages = db.collection("packages");

  router.get("/", async (req, res) => {
    const parsed = packageListQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new HttpError(400, "Invalid package filters.", z.flattenError(parsed.error));
    }
    const { page, limit, q, status } = parsed.data;
    const filter = { managerId: req.user.id, status: status ?? { $ne: "archived" } };
    if (q) {
      const regex = new RegExp(escapeRegex(q), "i");
      filter.$or = [{ name: { $regex: regex } }, { description: { $regex: regex } }];
    }
    const [items, total] = await Promise.all([
      packages
        .find(filter)
        .sort({ updatedAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),
      packages.countDocuments(filter),
    ]);
    res.json({
      success: true,
      data: {
        items: items.map(toPackageDTO),
        total,
        page,
        totalPages: Math.ceil(total / limit),
      },
    });
  });

  router.post("/", validateBody(packageCreateSchema), async (req, res) => {
    const fields = req.validatedBody;
    await ensureCategoryExists(db, fields.categoryId);

    const now = new Date();
    const packageDocument = {
      ...normalizePackageFields(fields),
      managerId: req.user.id,
      createdAt: now,
      updatedAt: now,
    };
    const result = await packages.insertOne(packageDocument);

    res.status(201).json({
      success: true,
      data: toPackageDTO({ ...packageDocument, _id: result.insertedId }),
    });
  });

  router.put(
    "/:id",
    validateBody(packageUpdateSchema),
    async (req, res) => {
      const id = parseObjectId(req.params.id, "package id");
      await findOwnedPackage(db, id, req.user);
      await ensureCategoryExists(db, req.validatedBody.categoryId);

      const result = await packages.findOneAndUpdate(
        { _id: new ObjectId(id), managerId: req.user.id },
        {
          $set: {
            ...normalizePackageFields(req.validatedBody),
            updatedAt: new Date(),
          },
        },
        { returnDocument: "after" },
      );

      if (!result) {
        throw new HttpError(404, "Package not found.");
      }

      res.json({ success: true, data: toPackageDTO(result) });
    },
  );

  router.delete("/:id", async (req, res) => {
    const id = parseObjectId(req.params.id, "package id");
    const packageDocument = await findOwnedPackage(db, id, req.user);
    const objectId = packageDocument._id;
    const packageId = objectId.toString();
    const booking = await db.collection("bookings").findOne({
      $or: [
        { packageId: objectId },
        { packageId },
        { "packageSnapshot.packageId": objectId },
        { "packageSnapshot.packageId": packageId },
        { "packageSnapshot.id": packageId },
        { "packageSnapshot._id": objectId },
      ],
    });

    if (booking) {
      await packages.updateOne(
        { _id: objectId, managerId: req.user.id },
        {
          $set: {
            status: "archived",
            archivedAt: new Date(),
            updatedAt: new Date(),
          },
        },
      );

      return res.json({
        success: true,
        data: { id: packageId, deleted: true, softDeleted: true },
      });
    }

    await packages.deleteOne({ _id: objectId, managerId: req.user.id });
    return res.json({
      success: true,
      data: { id: packageId, deleted: true, softDeleted: false },
    });
  });

  return router;
}
