import { Router } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { HttpError } from "../lib/http-error.js";
import { parseObjectId } from "../lib/validation.js";

const listQuerySchema = z
  .object({
    q: z.string().trim().min(1).max(100).optional(),
    category: z.string().trim().min(1).max(120).optional(),
    minPrice: z.coerce.number().finite().min(0).optional(),
    maxPrice: z.coerce.number().finite().min(0).optional(),
    sort: z.enum(["price_asc", "price_desc", "newest"]).default("newest"),
    page: z.coerce.number().int().min(1).max(100000).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(12),
  })
  .strict()
  .refine(
    ({ minPrice, maxPrice }) =>
      minPrice === undefined ||
      maxPrice === undefined ||
      minPrice <= maxPrice,
    {
      message: "minPrice cannot be greater than maxPrice.",
      path: ["minPrice"],
    },
  );

const featuredQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(12).default(6),
  })
  .strict();

function parseQuery(schema, query) {
  const result = schema.safeParse(query);

  if (!result.success) {
    throw new HttpError(400, "Invalid package query parameters.", z.flattenError(result.error));
  }

  return result.data;
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function toPublicPackage(packageDocument) {
  return {
    id: packageDocument._id.toString(),
    name: packageDocument.name,
    description: packageDocument.description,
    categoryId: packageDocument.categoryId.toString(),
    images: packageDocument.images ?? [],
    pricePerPerson: packageDocument.pricePerPerson,
    minGuests: packageDocument.minGuests,
    availability: packageDocument.availability,
    extraInfo: packageDocument.extraInfo ?? "",
    menuItems: packageDocument.menuItems ?? [],
    createdAt: packageDocument.createdAt,
  };
}

function emptyPage(page) {
  return { items: [], total: 0, page, totalPages: 0 };
}

export function createPublicPackagesRouter(db) {
  const router = Router();
  const packages = db.collection("packages");

  router.get("/", async (req, res) => {
    const query = parseQuery(listQuerySchema, req.query);
    const filter = {
      status: "published",
      availability: "available",
    };

    if (query.category) {
      let categoryId;
      if (/^[\da-f]{24}$/i.test(query.category)) {
        categoryId = new ObjectId(query.category);
      } else {
        const category = await db
          .collection("categories")
          .findOne({ slug: query.category });
        if (!category) {
          return res.json(emptyPage(query.page));
        }
        categoryId = category._id;
      }
      filter.categoryId = categoryId;
    }

    if (query.q) {
      const regex = new RegExp(escapeRegex(query.q), "i");
      filter.$or = [
        { name: { $regex: regex } },
        { description: { $regex: regex } },
      ];
    }

    if (query.minPrice !== undefined || query.maxPrice !== undefined) {
      filter.pricePerPerson = {
        ...(query.minPrice === undefined ? {} : { $gte: query.minPrice }),
        ...(query.maxPrice === undefined ? {} : { $lte: query.maxPrice }),
      };
    }

    const sort = {
      price_asc: { pricePerPerson: 1, createdAt: -1 },
      price_desc: { pricePerPerson: -1, createdAt: -1 },
      newest: { createdAt: -1 },
    }[query.sort];
    const skip = (query.page - 1) * query.limit;
    const [total, items] = await Promise.all([
      packages.countDocuments(filter),
      packages
        .find(filter)
        .sort(sort)
        .skip(skip)
        .limit(query.limit)
        .toArray(),
    ]);

    res.json({
      items: items.map(toPublicPackage),
      total,
      page: query.page,
      totalPages: Math.ceil(total / query.limit),
    });
  });

  router.get("/featured", async (req, res) => {
    const { limit } = parseQuery(featuredQuerySchema, req.query);
    const items = await packages
      .find({ status: "published", availability: "available" })
      .sort({ createdAt: -1 })
      .limit(limit)
      .toArray();

    res.json({
      success: true,
      data: items.map(toPublicPackage),
    });
  });

  router.get("/:id", async (req, res) => {
    const id = parseObjectId(req.params.id, "package id");
    const packageDocument = await packages.findOne({
      _id: new ObjectId(id),
      status: "published",
    });

    if (!packageDocument) {
      throw new HttpError(404, "Package not found.");
    }

    const managerId = packageDocument.managerId;
    const manager = /^[\da-f]{24}$/i.test(managerId)
      ? await db.collection("user").findOne(
          { _id: new ObjectId(managerId) },
          {
            projection: {
              name: 1,
              image: 1,
              businessName: 1,
              businessDescription: 1,
              businessImage: 1,
            },
          },
        )
      : null;
    const category = await db.collection("categories").findOne(
      { _id: packageDocument.categoryId },
      { projection: { name: 1, slug: 1, image: 1, icon: 1 } },
    );

    res.json({
      success: true,
      data: {
        ...toPublicPackage(packageDocument),
        category: category
          ? {
              name: category.name,
              slug: category.slug,
              image: category.image,
              icon: category.icon,
            }
          : null,
        manager: manager
          ? {
              name: manager.businessName || manager.name || "",
              description: manager.businessDescription || "",
              image: manager.businessImage || manager.image || "",
            }
          : null,
      },
    });
  });

  return router;
}
