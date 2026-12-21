import { Router } from "express";
import { z } from "zod";
import { HttpError } from "../lib/http-error.js";

const limitSchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(12).default(6),
  })
  .strict();

export function createFeaturedReviewsRouter(db) {
  const router = Router();

  router.get("/featured", async (req, res) => {
    const result = limitSchema.safeParse(req.query);
    if (!result.success) {
      throw new HttpError(
        400,
        "Invalid review query parameters.",
        z.flattenError(result.error),
      );
    }

    const reviews = await db
      .collection("reviews")
      .find(
        { status: "approved", isFeatured: true },
        {
          projection: {
            name: 1,
            image: 1,
            rating: 1,
            comment: 1,
            createdAt: 1,
          },
        },
      )
      .sort({ createdAt: -1 })
      .limit(result.data.limit)
      .toArray();
    const publicReviews = reviews
      .filter(
        (review) =>
          typeof review.name === "string" &&
          review.name.trim() &&
          typeof review.rating === "number" &&
          review.rating >= 1 &&
          review.rating <= 5 &&
          typeof review.comment === "string" &&
          review.comment.trim(),
      )
      .map((review) => ({
        id: review._id.toString(),
        name: review.name,
        image: typeof review.image === "string" ? review.image : "",
        rating: review.rating,
        comment: review.comment,
        createdAt: review.createdAt,
      }));

    res.json({ success: true, data: publicReviews });
  });

  return router;
}
