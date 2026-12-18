import { Router } from "express";

export function createCategoriesRouter(db) {
  const router = Router();

  router.get("/", async (_req, res) => {
    const categories = await db
      .collection("categories")
      .find({})
      .sort({ name: 1 })
      .toArray();

    res.json({
      success: true,
      data: categories.map((category) => ({
        id: category._id.toString(),
        name: category.name,
        slug: category.slug,
        description: category.description,
        image: category.image,
        icon: category.icon,
      })),
    });
  });

  return router;
}
