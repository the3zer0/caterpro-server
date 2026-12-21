import { Router } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { HttpError } from "../lib/http-error.js";
import { parseObjectId } from "../lib/validation.js";
import { validateBody } from "../middleware/validate-body.js";
import {
  categoryCreateSchema,
  categoryUpdateSchema,
} from "../schemas/category.js";

function toCategoryDTO(category) {
  return {
    id: category._id.toString(),
    name: category.name,
    slug: category.slug,
    description: category.description,
    image: category.image,
    icon: category.icon,
    createdAt: category.createdAt,
    updatedAt: category.updatedAt,
  };
}

const categoryListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(100_000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict();

export function createAdminCategoriesRouter(db) {
  const router = Router();
  const categories = db.collection("categories");

  router.get("/", async (req, res) => {
    const query = categoryListQuerySchema.safeParse(req.query);
    if (!query.success) {
      throw new HttpError(400, "Invalid category pagination.", z.flattenError(query.error));
    }
    const { page, limit } = query.data;
    const [items, total] = await Promise.all([
      categories
        .find({})
        .sort({ name: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),
      categories.countDocuments({}),
    ]);
    res.json({
      success: true,
      data: {
        items: items.map(toCategoryDTO),
        total,
        page,
        totalPages: Math.ceil(total / limit),
      },
    });
  });

  router.post("/", validateBody(categoryCreateSchema), async (req, res) => {
    const now = new Date();
    const category = {
      ...req.validatedBody,
      createdAt: now,
      updatedAt: now,
    };
    const result = await categories.insertOne(category);

    res.status(201).json({
      success: true,
      data: toCategoryDTO({ ...category, _id: result.insertedId }),
    });
  });

  router.put(
    "/:id",
    validateBody(categoryUpdateSchema),
    async (req, res) => {
      const id = parseObjectId(req.params.id, "category id");
      const result = await categories.findOneAndUpdate(
        { _id: new ObjectId(id) },
        { $set: { ...req.validatedBody, updatedAt: new Date() } },
        { returnDocument: "after" },
      );

      if (!result) {
        throw new HttpError(404, "Category not found.");
      }

      res.json({ success: true, data: toCategoryDTO(result) });
    },
  );

  router.delete("/:id", async (req, res) => {
    const id = parseObjectId(req.params.id, "category id");
    const objectId = new ObjectId(id);
    const category = await categories.findOne({ _id: objectId });

    if (!category) {
      throw new HttpError(404, "Category not found.");
    }

    const inUse = await db.collection("packages").findOne({
      $or: [{ categoryId: objectId }, { categoryId: id }],
    });

    if (inUse) {
      throw new HttpError(
        409,
        "This category is used by a package and cannot be deleted.",
      );
    }

    await categories.deleteOne({ _id: objectId });
    res.json({ success: true, data: { id, deleted: true } });
  });

  return router;
}
