import { Router } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { HttpError } from "../lib/http-error.js";
import { parseObjectId } from "../lib/validation.js";
import { validateBody } from "../middleware/validate-body.js";
import {
  adminBookingListQuerySchema,
  adminManagerAuthorizeSchema,
  adminPackageEditSchema,
  adminPackageListQuerySchema,
  adminPackageVisibilitySchema,
  adminUserActiveSchema,
  adminUserListQuerySchema,
  adminUserRoleSchema,
} from "../schemas/admin.js";
import { toBookingDTO } from "./bookings.js";

function parseQuery(schema, query, message) {
  const parsed = schema.safeParse(query);
  if (!parsed.success) {
    throw new HttpError(400, message, z.flattenError(parsed.error));
  }
  return parsed.data;
}

function emptyPage(page) {
  return { items: [], total: 0, page, totalPages: 0 };
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function toUserDTO(user) {
  return {
    id: user._id.toString(),
    name: user.name ?? "",
    email: user.email,
    role: user.role,
    isActive: user.isActive !== false,
    image: user.image ?? "",
    phone: user.phone ?? "",
    address: user.address ?? "",
    city: user.city ?? "",
    ...(user.role === "manager"
      ? {
          businessName: user.businessName ?? "",
          businessDescription: user.businessDescription ?? "",
          businessImage: user.businessImage ?? "",
        }
      : {}),
    createdAt: user.createdAt,
  };
}

function toPackageDTO(packageDocument) {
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
      if (!menuItem.image) delete menuItem.image;
      return menuItem;
    });
  }
  return normalized;
}

async function paginatedQuery(collection, filter, page, limit, sort) {
  const [items, total] = await Promise.all([
    collection
      .find(filter)
      .sort(sort)
      .skip((page - 1) * limit)
      .limit(limit)
      .toArray(),
    collection.countDocuments(filter),
  ]);
  return {
    items,
    total,
    page,
    totalPages: Math.ceil(total / limit),
  };
}

async function usersById(db, ids) {
  const objectIds = ids
    .filter((id) => /^[\da-f]{24}$/i.test(id))
    .map((id) => new ObjectId(id));
  if (!objectIds.length) return new Map();
  const users = await db
    .collection("user")
    .find({ _id: { $in: objectIds } })
    .toArray();
  return new Map(users.map((user) => [user._id.toString(), user]));
}

async function decorateBookings(db, bookings) {
  const ids = [
    ...new Set(
      bookings.flatMap((booking) => [booking.customerId, booking.managerId]),
    ),
  ];
  const users = await usersById(db, ids);
  return bookings.map((booking) => ({
    ...toBookingDTO(booking),
    customer: users.has(booking.customerId)
      ? {
          id: booking.customerId,
          name: users.get(booking.customerId).name ?? "",
          email: users.get(booking.customerId).email ?? "",
        }
      : null,
    manager: users.has(booking.managerId)
      ? {
          id: booking.managerId,
          name:
            users.get(booking.managerId).businessName ??
            users.get(booking.managerId).name ??
            "",
          email: users.get(booking.managerId).email ?? "",
        }
      : null,
  }));
}

async function decoratePackages(db, packages) {
  const users = await usersById(
    db,
    [...new Set(packages.map((item) => item.managerId))],
  );
  return packages.map((packageDocument) => {
    const manager = users.get(packageDocument.managerId);
    return {
      ...toPackageDTO(packageDocument),
      manager: manager
        ? {
            id: manager._id.toString(),
            name: manager.businessName || manager.name || "",
            email: manager.email,
            businessImage: manager.businessImage ?? manager.image ?? "",
          }
        : null,
    };
  });
}

async function findUsersForQuery(db, q, role) {
  if (!q) return null;
  const regex = new RegExp(escapeRegex(q), "i");
  const users = await db
    .collection("user")
    .find({
      role,
      $or: [{ name: { $regex: regex } }, { email: { $regex: regex } }],
    })
    .project({ _id: 1 })
    .toArray();
  return users.map((user) => user._id.toString());
}

async function detailsForUser(db, user, role) {
  const [packages, bookings] = await Promise.all([
    role === "manager"
      ? db
          .collection("packages")
          .find({ managerId: user._id.toString() })
          .sort({ updatedAt: -1 })
          .limit(10)
          .toArray()
      : Promise.resolve([]),
    db
      .collection("bookings")
      .find({ [role === "manager" ? "managerId" : "customerId"]: user._id.toString() })
      .sort({ createdAt: -1 })
      .limit(10)
      .toArray(),
  ]);
  return {
    user: toUserDTO(user),
    packages: packages.map(toPackageDTO),
    bookings: bookings.map(toBookingDTO),
  };
}

export function createAdminRouter(db) {
  const router = Router();
  const users = db.collection("user");
  const packages = db.collection("packages");

  router.get("/managers", async (req, res) => {
    const query = parseQuery(
      adminUserListQuerySchema,
      req.query,
      "Invalid manager filters.",
    );
    const filter = { role: "manager" };
    if (query.active !== undefined) {
      filter.isActive = query.active === "true";
    }
    if (query.q) {
      const regex = new RegExp(escapeRegex(query.q), "i");
      filter.$or = [{ name: { $regex: regex } }, { email: { $regex: regex } }];
    }
    const result = await paginatedQuery(
      users,
      filter,
      query.page,
      query.limit,
      { createdAt: -1 },
    );
    res.json({
      success: true,
      data: { ...result, items: result.items.map(toUserDTO) },
    });
  });

  router.post(
    "/managers",
    validateBody(adminManagerAuthorizeSchema),
    async (req, res) => {
      const email = req.validatedBody.email.toLowerCase();
      const user = await users.findOne({
        email: { $regex: `^${escapeRegex(email)}$`, $options: "i" },
      });
      if (!user) {
        throw new HttpError(
          404,
          "Register this email through CaterPro before authorizing it as a manager.",
        );
      }
      if (user.role === "admin") {
        throw new HttpError(409, "An admin account cannot be authorized as a manager.");
      }
      if (user.role === "manager") {
        return res.json({ success: true, data: toUserDTO(user) });
      }
      const result = await users.findOneAndUpdate(
        { _id: user._id, role: "customer" },
        { $set: { role: "manager", updatedAt: new Date() } },
        { returnDocument: "after" },
      );
      if (!result) {
        throw new HttpError(409, "This account changed while it was being authorized.");
      }
      return res.status(201).json({ success: true, data: toUserDTO(result) });
    },
  );

  router.get("/managers/:id", async (req, res) => {
    const id = parseObjectId(req.params.id, "manager id");
    const user = await users.findOne({
      _id: new ObjectId(id),
      role: "manager",
    });
    if (!user) throw new HttpError(404, "Manager not found.");
    res.json({ success: true, data: await detailsForUser(db, user, "manager") });
  });

  router.get("/customers", async (req, res) => {
    const query = parseQuery(
      adminUserListQuerySchema,
      req.query,
      "Invalid customer filters.",
    );
    const filter = { role: "customer" };
    if (query.active !== undefined) {
      filter.isActive = query.active === "true";
    }
    if (query.q) {
      const regex = new RegExp(escapeRegex(query.q), "i");
      filter.$or = [{ name: { $regex: regex } }, { email: { $regex: regex } }];
    }
    const result = await paginatedQuery(
      users,
      filter,
      query.page,
      query.limit,
      { createdAt: -1 },
    );
    res.json({
      success: true,
      data: { ...result, items: result.items.map(toUserDTO) },
    });
  });

  router.get("/customers/:id", async (req, res) => {
    const id = parseObjectId(req.params.id, "customer id");
    const user = await users.findOne({
      _id: new ObjectId(id),
      role: "customer",
    });
    if (!user) throw new HttpError(404, "Customer not found.");
    res.json({ success: true, data: await detailsForUser(db, user, "customer") });
  });

  router.patch(
    "/users/:id/role",
    validateBody(adminUserRoleSchema),
    async (req, res) => {
      const id = parseObjectId(req.params.id, "user id");
      const nextRole = req.validatedBody.role;
      if (id === req.user.id && nextRole !== "admin") {
        throw new HttpError(409, "You cannot remove your own admin role.");
      }
      const result = await users.findOneAndUpdate(
        { _id: new ObjectId(id) },
        { $set: { role: nextRole, updatedAt: new Date() } },
        { returnDocument: "after" },
      );
      if (!result) throw new HttpError(404, "User not found.");
      res.json({ success: true, data: toUserDTO(result) });
    },
  );

  router.patch(
    "/users/:id/active",
    validateBody(adminUserActiveSchema),
    async (req, res) => {
      const id = parseObjectId(req.params.id, "user id");
      if (id === req.user.id && !req.validatedBody.isActive) {
        throw new HttpError(409, "You cannot deactivate your own account.");
      }
      const result = await users.findOneAndUpdate(
        { _id: new ObjectId(id) },
        { $set: { isActive: req.validatedBody.isActive, updatedAt: new Date() } },
        { returnDocument: "after" },
      );
      if (!result) throw new HttpError(404, "User not found.");
      res.json({ success: true, data: toUserDTO(result) });
    },
  );

  router.get("/packages", async (req, res) => {
    const query = parseQuery(
      adminPackageListQuerySchema,
      req.query,
      "Invalid package filters.",
    );
    const filter = {};
    if (query.status) filter.status = query.status;
    if (query.availability) filter.availability = query.availability;
    if (query.managerId) filter.managerId = query.managerId;
    if (query.categoryId) filter.categoryId = new ObjectId(query.categoryId);
    if (query.q) {
      const regex = new RegExp(escapeRegex(query.q), "i");
      filter.$or = [{ name: { $regex: regex } }, { description: { $regex: regex } }];
    }
    const result = await paginatedQuery(
      packages,
      filter,
      query.page,
      query.limit,
      { createdAt: -1 },
    );
    res.json({
      success: true,
      data: {
        ...result,
        items: await decoratePackages(db, result.items),
      },
    });
  });

  router.get("/packages/:id", async (req, res) => {
    const id = parseObjectId(req.params.id, "package id");
    const packageDocument = await packages.findOne({ _id: new ObjectId(id) });
    if (!packageDocument) throw new HttpError(404, "Package not found.");
    const [decorated] = await decoratePackages(db, [packageDocument]);
    res.json({ success: true, data: decorated });
  });

  router.put(
    "/packages/:id",
    validateBody(adminPackageEditSchema),
    async (req, res) => {
      const id = parseObjectId(req.params.id, "package id");
      const fields = req.validatedBody;
      if (fields.categoryId) {
        const category = await db.collection("categories").findOne({
          _id: new ObjectId(fields.categoryId),
        });
        if (!category) throw new HttpError(400, "The selected category does not exist.");
      }
      const result = await packages.findOneAndUpdate(
        { _id: new ObjectId(id) },
        {
          $set: {
            ...normalizePackageFields(fields),
            updatedAt: new Date(),
          },
        },
        { returnDocument: "after" },
      );
      if (!result) throw new HttpError(404, "Package not found.");
      const [decorated] = await decoratePackages(db, [result]);
      res.json({ success: true, data: decorated });
    },
  );

  router.patch(
    "/packages/:id/visibility",
    validateBody(adminPackageVisibilitySchema),
    async (req, res) => {
      const id = parseObjectId(req.params.id, "package id");
      const result = await packages.findOneAndUpdate(
        { _id: new ObjectId(id), status: { $ne: "archived" } },
        {
          $set: {
            ...req.validatedBody,
            updatedAt: new Date(),
          },
        },
        { returnDocument: "after" },
      );
      if (!result) throw new HttpError(404, "Package not found.");
      const [decorated] = await decoratePackages(db, [result]);
      res.json({ success: true, data: decorated });
    },
  );

  router.delete("/packages/:id", async (req, res) => {
    const bookings = db.collection("bookings");
    const id = parseObjectId(req.params.id, "package id");
    const packageDocument = await packages.findOne({ _id: new ObjectId(id) });
    if (!packageDocument) throw new HttpError(404, "Package not found.");
    const packageId = packageDocument._id.toString();
    const linkedBooking = await bookings.findOne({
      $or: [
        { packageId },
        { packageId: packageDocument._id },
        { "packageSnapshot.packageId": packageId },
      ],
    });
    if (linkedBooking) {
      await packages.updateOne(
        { _id: packageDocument._id },
        { $set: { status: "archived", archivedAt: new Date(), updatedAt: new Date() } },
      );
      return res.json({
        success: true,
        data: { id: packageId, deleted: true, softDeleted: true },
      });
    }
    await packages.deleteOne({ _id: packageDocument._id });
    return res.json({
      success: true,
      data: { id: packageId, deleted: true, softDeleted: false },
    });
  });

  router.get("/bookings", async (req, res) => {
    const bookings = db.collection("bookings");
    const query = parseQuery(
      adminBookingListQuerySchema,
      req.query,
      "Invalid booking filters.",
    );
    const filter = {};
    if (query.managerId) filter.managerId = query.managerId;
    if (query.status) filter.status = query.status;
    if (query.paymentStatus) filter.paymentStatus = query.paymentStatus;
    if (query.eventDateFrom || query.eventDateTo) {
      filter.eventDate = {
        ...(query.eventDateFrom ? { $gte: query.eventDateFrom } : {}),
        ...(query.eventDateTo ? { $lte: query.eventDateTo } : {}),
      };
    }
    if (query.q) {
      const customerIds = await findUsersForQuery(db, query.q, "customer");
      if (!customerIds.length) {
        return res.json({ success: true, data: emptyPage(query.page) });
      }
      filter.customerId = { $in: customerIds };
    }
    const result = await paginatedQuery(
      bookings,
      filter,
      query.page,
      query.limit,
      { createdAt: -1 },
    );
    res.json({
      success: true,
      data: {
        ...result,
        items: await decorateBookings(db, result.items),
      },
    });
  });

  router.get("/bookings/:id", async (req, res) => {
    const bookings = db.collection("bookings");
    const id = parseObjectId(req.params.id, "booking id");
    const booking = await bookings.findOne({ _id: new ObjectId(id) });
    if (!booking) throw new HttpError(404, "Booking not found.");
    const [decorated] = await decorateBookings(db, [booking]);
    res.json({ success: true, data: decorated });
  });

  return router;
}
