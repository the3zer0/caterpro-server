import { MongoClient } from "mongodb";

const connections = new Map();

async function openConnection(uri, databaseName, key) {
  const client = new MongoClient(uri);
  try {
    await client.connect();

    const db = client.db(databaseName);
    await Promise.all([
      db.collection("categories").createIndex({ slug: 1 }, { unique: true }),
      db.collection("packages").createIndex({
        managerId: 1,
        status: 1,
        updatedAt: -1,
      }),
      db.collection("packages").createIndex({
        status: 1,
        availability: 1,
        createdAt: -1,
      }),
      db.collection("packages").createIndex({
        status: 1,
        availability: 1,
        categoryId: 1,
        pricePerPerson: 1,
        createdAt: -1,
      }),
      db.collection("bookings").createIndex({ packageId: 1 }),
      db.collection("bookings").createIndex({ "packageSnapshot.packageId": 1 }),
      db.collection("bookings").createIndex({ customerId: 1, createdAt: -1 }),
      db.collection("bookings").createIndex({
        managerId: 1,
        createdAt: -1,
        status: 1,
      }),
      db.collection("notifications").createIndex({ userId: 1, createdAt: -1 }),
      db.collection("transactions").createIndex(
        { transactionId: 1 },
        { unique: true },
      ),
      db.collection("transactions").createIndex(
        { bookingId: 1 },
        {
          name: "booking_pending_unique",
          unique: true,
          partialFilterExpression: { status: "Pending" },
        },
      ),
      db.collection("transactions").createIndex(
        { bookingId: 1 },
        {
          name: "booking_paid_unique",
          unique: true,
          partialFilterExpression: { status: "Paid" },
        },
      ),
      db.collection("transactions").createIndex({ customerId: 1, createdAt: -1 }),
      db.collection("transactions").createIndex({ managerId: 1, createdAt: -1 }),
      db.collection("reviews").createIndex(
        { bookingId: 1 },
        {
          name: "review_booking_unique",
          unique: true,
          partialFilterExpression: { bookingId: { $type: "string" } },
        },
      ),
      db.collection("reviews").createIndex({ packageId: 1, createdAt: -1 }),
      db.collection("newsletterSubscribers").createIndex(
        { email: 1 },
        { unique: true },
      ),
      db.collection("reviews").createIndex({
        status: 1,
        isFeatured: 1,
        createdAt: -1,
      }),
    ]);

    return { client, db };
  } catch (error) {
    connections.delete(key);
    await client.close();
    throw error;
  }
}

export function connectDatabase(uri, databaseName) {
  const key = `${uri}\u0000${databaseName}`;
  let connection = connections.get(key);
  if (!connection) {
    connection = openConnection(uri, databaseName, key);
    connections.set(key, connection);
  }
  return connection;
}
