import { Router } from "express";
import { ObjectId } from "mongodb";
import { HttpError } from "../lib/http-error.js";
import { parseObjectId } from "../lib/validation.js";
import { validateBody } from "../middleware/validate-body.js";
import { notificationReadSchema } from "../schemas/booking.js";

function toNotificationDTO(notification) {
  return {
    id: notification._id.toString(),
    type: notification.type,
    title: notification.title,
    message: notification.message,
    ...(notification.bookingId ? { bookingId: notification.bookingId } : {}),
    read: notification.read,
    createdAt: notification.createdAt,
    ...(notification.readAt ? { readAt: notification.readAt } : {}),
  };
}

export function createNotificationsRouter(db) {
  const router = Router();

  router.get("/", async (req, res) => {
    const result = await db
      .collection("notifications")
      .find({ userId: req.user.id })
      .sort({ createdAt: -1 })
      .limit(50)
      .toArray();
    res.json({ success: true, data: result.map(toNotificationDTO) });
  });

  router.patch(
    "/:id/read",
    validateBody(notificationReadSchema),
    async (req, res) => {
      const id = parseObjectId(req.params.id, "notification id");
      const result = await db.collection("notifications").findOneAndUpdate(
        { _id: new ObjectId(id), userId: req.user.id },
        { $set: { read: true, readAt: new Date() } },
        { returnDocument: "after" },
      );
      if (!result) {
        throw new HttpError(404, "Notification not found.");
      }
      res.json({ success: true, data: toNotificationDTO(result) });
    },
  );

  return router;
}
