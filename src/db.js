import { MongoClient } from "mongodb";

export async function connectDatabase(uri, databaseName) {
  const client = new MongoClient(uri);
  await client.connect();

  const db = client.db(databaseName);
  await Promise.all([
    db.collection("categories").createIndex({ slug: 1 }, { unique: true }),
    db.collection("packages").createIndex({
      managerId: 1,
      status: 1,
      updatedAt: -1,
    }),
    db.collection("bookings").createIndex({ packageId: 1 }),
    db.collection("bookings").createIndex({ "packageSnapshot.packageId": 1 }),
  ]);

  return { client, db };
}
