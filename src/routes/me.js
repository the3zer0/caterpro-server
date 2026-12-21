import { Router } from "express";
import { ObjectId } from "mongodb";
import { HttpError } from "../lib/http-error.js";
import { parseBody } from "../lib/validation.js";
import {
  customerProfileUpdateSchema,
  managerProfileUpdateSchema,
} from "../schemas/profile.js";

function toProfileDTO(user) {
  return {
    id: user._id.toString(),
    name: user.name ?? "",
    email: user.email,
    role: user.role,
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
  };
}

export function createMeRouter(db) {
  const router = Router();
  const users = db.collection("user");

  router.get("/", async (req, res) => {
    const user = await users.findOne({ _id: new ObjectId(req.user.id) });
    if (!user || user.isActive === false) {
      throw new HttpError(404, "User profile not found.");
    }
    res.json({ success: true, data: toProfileDTO(user) });
  });

  router.patch("/", async (req, res, next) => {
    const schema =
      req.user.role === "manager"
        ? managerProfileUpdateSchema
        : customerProfileUpdateSchema;
    try {
      req.validatedBody = parseBody(schema, req.body);
      const result = await users.findOneAndUpdate(
        { _id: new ObjectId(req.user.id), isActive: { $ne: false } },
        {
          $set: {
            ...req.validatedBody,
            updatedAt: new Date(),
          },
        },
        { returnDocument: "after" },
      );
      if (!result) {
        throw new HttpError(404, "User profile not found.");
      }
      return res.json({ success: true, data: toProfileDTO(result) });
    } catch (error) {
      return next(error);
    }
  });

  return router;
}
