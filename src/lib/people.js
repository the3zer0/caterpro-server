import { ObjectId } from "mongodb";

/** Loads the users behind a list of string ids as a Map keyed by id. */
export async function usersById(db, ids) {
  const objectIds = [...new Set(ids)]
    .filter((id) => typeof id === "string" && /^[\da-f]{24}$/i.test(id))
    .map((id) => new ObjectId(id));
  if (!objectIds.length) return new Map();
  const users = await db
    .collection("user")
    .find({ _id: { $in: objectIds } })
    .toArray();
  return new Map(users.map((user) => [user._id.toString(), user]));
}

export function displayName(user) {
  if (!user) return "";
  return (user.role === "manager" && user.businessName) || user.name || "";
}
