import { Router } from "express";
import { createRateLimit } from "../middleware/rate-limit.js";
import { validateBody } from "../middleware/validate-body.js";
import { contactSchema, newsletterSchema } from "../schemas/engagement.js";

export function createPublicFormsRouter(db) {
  const router = Router();
  const limiter = createRateLimit({ limit: 20, windowMs: 10 * 60 * 1000 });

  router.post(
    "/contact",
    limiter,
    validateBody(contactSchema),
    async (req, res) => {
      const createdAt = new Date();
      const { name, email, subject, message } = req.validatedBody;
      await db.collection("contactMessages").insertOne({
        name,
        email,
        subject,
        message,
        createdAt,
      });

      const admins = await db
        .collection("user")
        .find({ role: "admin", isActive: { $ne: false } })
        .toArray();
      if (admins.length) {
        await db.collection("notifications").insertMany(
          admins.map((admin) => ({
            userId: admin._id.toString(),
            type: "contact",
            title: `Contact: ${subject}`,
            message: `${name} (${email}): ${message}`,
            read: false,
            createdAt,
          })),
        );
      }
      res.status(201).json({ success: true, data: { received: true } });
    },
  );

  router.post(
    "/newsletter",
    limiter,
    validateBody(newsletterSchema),
    async (req, res) => {
      await db.collection("newsletterSubscribers").updateOne(
        { email: req.validatedBody.email },
        { $setOnInsert: { createdAt: new Date() } },
        { upsert: true },
      );
      res.status(201).json({ success: true, data: { subscribed: true } });
    },
  );

  return router;
}
