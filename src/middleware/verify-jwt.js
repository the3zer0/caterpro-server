import { createRemoteJWKSet, jwtVerify } from "jose";
import { ObjectId } from "mongodb";
import { HttpError } from "../lib/http-error.js";

const validRoles = new Set(["customer", "manager", "admin"]);

export function createVerifyJwt({
  db,
  jwksUrl,
  issuer,
  audience,
  jwks: configuredJwks,
}) {
  const jwks =
    configuredJwks ?? createRemoteJWKSet(new URL(jwksUrl));

  return async function verifyJwt(req, _res, next) {
    const authorization = req.get("authorization");
    const match = authorization?.match(/^Bearer\s+([^\s]+)$/i);

    if (!match) {
      return next(new HttpError(401, "A valid Bearer token is required."));
    }

    try {
      const { payload } = await jwtVerify(match[1], jwks, {
        issuer,
        audience,
        requiredClaims: ["exp"],
      });
      const userId =
        typeof payload.id === "string"
          ? payload.id
          : typeof payload.sub === "string"
            ? payload.sub
            : null;

      if (
        !userId ||
        typeof payload.email !== "string" ||
        typeof payload.role !== "string" ||
        payload.isActive !== true ||
        !validRoles.has(payload.role) ||
        (typeof payload.sub === "string" &&
          typeof payload.id === "string" &&
          payload.sub !== payload.id) ||
        !/^[\da-f]{24}$/i.test(userId)
      ) {
        return next(new HttpError(401, "The access token is invalid."));
      }

      const user = await db
        .collection("user")
        .findOne(
          { _id: new ObjectId(userId) },
          { projection: { email: 1, role: 1, isActive: 1 } },
        );

      if (!user || user.isActive === false) {
        return next(new HttpError(403, "This account is inactive or unavailable."));
      }

      if (
        !validRoles.has(user.role) ||
        payload.role !== user.role ||
        payload.email !== user.email
      ) {
        return next(
          new HttpError(
            403,
            "Your account permissions changed. Refresh your session and try again.",
          ),
        );
      }

      req.user = {
        id: user._id.toString(),
        email: user.email,
        role: user.role,
        isActive: user.isActive !== false,
      };

      return next();
    } catch (error) {
      if (error instanceof HttpError) {
        return next(error);
      }

      if (
        error?.code === "ERR_JWT_EXPIRED" ||
        error?.code === "ERR_JWS_SIGNATURE_VERIFICATION_FAILED" ||
        error?.code === "ERR_JWT_CLAIM_VALIDATION_FAILED" ||
        error?.code === "ERR_JWS_INVALID" ||
        error?.code === "ERR_JWT_INVALID" ||
        error?.code === "ERR_JWKS_NO_MATCHING_KEY"
      ) {
        return next(new HttpError(401, "The access token is invalid or expired."));
      }

      return next(error);
    }
  };
}
