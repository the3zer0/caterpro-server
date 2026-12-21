import { Router } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { HttpError } from "../lib/http-error.js";
import { parseObjectId } from "../lib/validation.js";
import { validateBody } from "../middleware/validate-body.js";
import {
  bookingCancelSchema,
  bookingCreateSchema,
  bookingDecisionSchema,
  bookingProgressSchema,
} from "../schemas/booking.js";

const bookingListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(100_000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict();

function parseBookingListQuery(query) {
  const parsed = bookingListQuerySchema.safeParse(query);
  if (!parsed.success) {
    throw new HttpError(400, "Invalid booking pagination.", z.flattenError(parsed.error));
  }
  return parsed.data;
}

async function paginatedBookings(db, filter, page, limit) {
  const collection = db.collection("bookings");
  const [bookings, total] = await Promise.all([
    collection
      .find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .toArray(),
    collection.countDocuments(filter),
  ]);
  return {
    items: bookings.map(toBookingDTO),
    total,
    page,
    totalPages: Math.ceil(total / limit),
  };
}

export function toBookingDTO(booking) {
  return {
    id: booking._id.toString(),
    packageId: booking.packageId,
    packageSnapshot: booking.packageSnapshot,
    customerId: booking.customerId,
    managerId: booking.managerId,
    eventType: booking.eventType,
    eventDate: booking.eventDate,
    location: booking.location,
    guestCount: booking.guestCount,
    specialInstructions: booking.specialInstructions,
    totalAmount: booking.totalAmount,
    status: booking.status,
    paymentStatus: booking.paymentStatus,
    createdAt: booking.createdAt,
    updatedAt: booking.updatedAt,
    ...(booking.completedAt ? { completedAt: booking.completedAt } : {}),
  };
}

function toNotification(recipientId, booking, title, message) {
  return {
    userId: recipientId,
    type: "booking",
    title,
    message,
    bookingId: booking._id.toString(),
    read: false,
    createdAt: new Date(),
  };
}

async function notify(db, recipientId, booking, title, message) {
  await db.collection("notifications").insertOne(
    toNotification(recipientId, booking, title, message),
  );
}

async function getBookingForUser(db, id, field, userId) {
  const booking = await db.collection("bookings").findOne({
    _id: new ObjectId(id),
  });
  if (!booking) {
    throw new HttpError(404, "Booking not found.");
  }
  if (booking[field] !== userId) {
    throw new HttpError(403, "You do not have permission to access this booking.");
  }
  return booking;
}

function conflict(message = "This booking can no longer be changed in its current state.") {
  return new HttpError(409, message);
}

export function createCustomerBookingsRouter(db) {
  const router = Router();

  router.post("/", validateBody(bookingCreateSchema), async (req, res) => {
    const fields = req.validatedBody;
    const packageDocument = await db.collection("packages").findOne({
      _id: new ObjectId(fields.packageId),
      status: "published",
      availability: "available",
    });

    if (!packageDocument) {
      throw new HttpError(404, "Available package not found.");
    }
    if (fields.guestCount < packageDocument.minGuests) {
      throw new HttpError(
        400,
        `Guest count must be at least ${packageDocument.minGuests}.`,
      );
    }

    const totalAmount = packageDocument.pricePerPerson * fields.guestCount;
    if (!Number.isFinite(totalAmount)) {
      throw new HttpError(400, "The booking total cannot be calculated.");
    }

    const now = new Date();
    const packageSnapshot = {
      packageId: packageDocument._id.toString(),
      name: packageDocument.name,
      description: packageDocument.description,
      categoryId: packageDocument.categoryId.toString(),
      images: packageDocument.images ?? [],
      pricePerPerson: packageDocument.pricePerPerson,
      minGuests: packageDocument.minGuests,
      extraInfo: packageDocument.extraInfo ?? "",
      menuItems: packageDocument.menuItems ?? [],
    };
    const booking = {
      packageId: packageDocument._id.toString(),
      packageSnapshot,
      customerId: req.user.id,
      managerId: packageDocument.managerId,
      eventType: fields.eventType,
      eventDate: fields.eventDate,
      location: fields.location,
      guestCount: fields.guestCount,
      specialInstructions: fields.specialInstructions,
      totalAmount,
      status: "Pending",
      paymentStatus: "Unpaid",
      createdAt: now,
      updatedAt: now,
    };
    const result = await db.collection("bookings").insertOne(booking);
    booking._id = result.insertedId;

    await notify(
      db,
      packageDocument.managerId,
      booking,
      "New booking request",
      `A customer requested ${packageDocument.name} for ${fields.eventDate}.`,
    );
    res.status(201).json({ success: true, data: toBookingDTO(booking) });
  });

  router.get("/", async (req, res) => {
    const { page, limit } = parseBookingListQuery(req.query);
    res.json({
      success: true,
      data: await paginatedBookings(
        db,
        { customerId: req.user.id },
        page,
        limit,
      ),
    });
  });

  router.get("/:id", async (req, res) => {
    const id = parseObjectId(req.params.id, "booking id");
    const booking = await getBookingForUser(db, id, "customerId", req.user.id);
    res.json({ success: true, data: toBookingDTO(booking) });
  });

  router.patch(
    "/:id/cancel",
    validateBody(bookingCancelSchema),
    async (req, res) => {
      const id = parseObjectId(req.params.id, "booking id");
      const booking = await getBookingForUser(db, id, "customerId", req.user.id);
      if (booking.status !== "Pending") {
        throw conflict("Only pending bookings can be cancelled.");
      }

      const now = new Date();
      const result = await db.collection("bookings").findOneAndUpdate(
        {
          _id: new ObjectId(id),
          customerId: req.user.id,
          status: "Pending",
        },
        { $set: { status: "Cancelled", updatedAt: now } },
        { returnDocument: "after" },
      );
      if (!result) {
        throw conflict();
      }

      await notify(
        db,
        result.managerId,
        result,
        "Booking cancelled",
        "A customer cancelled a pending booking.",
      );
      res.json({ success: true, data: toBookingDTO(result) });
    },
  );

  return router;
}

export function createManagerBookingsRouter(db) {
  const router = Router();

  router.get("/", async (req, res) => {
    const { page, limit } = parseBookingListQuery(req.query);
    res.json({
      success: true,
      data: await paginatedBookings(
        db,
        { managerId: req.user.id },
        page,
        limit,
      ),
    });
  });

  router.get("/:id", async (req, res) => {
    const id = parseObjectId(req.params.id, "booking id");
    const booking = await getBookingForUser(db, id, "managerId", req.user.id);
    res.json({ success: true, data: toBookingDTO(booking) });
  });

  router.patch(
    "/:id/decision",
    validateBody(bookingDecisionSchema),
    async (req, res) => {
      const id = parseObjectId(req.params.id, "booking id");
      const booking = await getBookingForUser(db, id, "managerId", req.user.id);
      if (booking.status !== "Pending") {
        throw conflict("Only pending bookings can be accepted or rejected.");
      }

      const status = req.validatedBody.decision === "accept" ? "Confirmed" : "Rejected";
      const result = await db.collection("bookings").findOneAndUpdate(
        {
          _id: new ObjectId(id),
          managerId: req.user.id,
          status: "Pending",
        },
        { $set: { status, updatedAt: new Date() } },
        { returnDocument: "after" },
      );
      if (!result) {
        throw conflict();
      }

      await notify(
        db,
        result.customerId,
        result,
        `Booking ${status.toLowerCase()}`,
        status === "Confirmed"
          ? "Your booking has been confirmed."
          : "Your booking request was rejected.",
      );
      res.json({ success: true, data: toBookingDTO(result) });
    },
  );

  router.patch(
    "/:id/progress",
    validateBody(bookingProgressSchema),
    async (req, res) => {
      const id = parseObjectId(req.params.id, "booking id");
      const booking = await getBookingForUser(db, id, "managerId", req.user.id);
      const transitions = {
        Confirmed: "Preparation",
        Preparation: "In Progress",
        "In Progress": "Completed",
      };
      const status = req.validatedBody.status;
      if (transitions[booking.status] !== status) {
        throw conflict("This booking progress transition is not allowed.");
      }

      const now = new Date();
      const changes = { status, updatedAt: now };
      if (status === "Completed") {
        changes.completedAt = now;
      }
      const result = await db.collection("bookings").findOneAndUpdate(
        {
          _id: new ObjectId(id),
          managerId: req.user.id,
          status: booking.status,
        },
        { $set: changes },
        { returnDocument: "after" },
      );
      if (!result) {
        throw conflict();
      }

      await notify(
        db,
        result.customerId,
        result,
        "Booking progress updated",
        `Your booking is now ${status}.`,
      );
      res.json({ success: true, data: toBookingDTO(result) });
    },
  );

  return router;
}
