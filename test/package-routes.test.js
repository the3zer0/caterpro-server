import assert from "node:assert/strict";
import test from "node:test";
import { ObjectId } from "mongodb";
import { startAuthServer } from "../test-support/auth-server.js";

const managerId = new ObjectId().toString();
const otherManagerId = new ObjectId().toString();
const categoryId = new ObjectId();

function createMockDatabase() {
  const users = new Map(
    [managerId, otherManagerId].map((id) => [
      id,
      {
        _id: new ObjectId(id),
        email: `${id}@example.test`,
        role: "manager",
        isActive: true,
      },
    ]),
  );
  const packageDocuments = [];
  let bookingExists = false;

  const packages = {
    find(filter) {
      let results = packageDocuments.filter(
        (item) =>
          item.managerId === filter.managerId &&
          (filter.status?.$ne
            ? item.status !== filter.status.$ne
            : !filter.status || item.status === filter.status),
      );
      const cursor = {
        sort() {
          results = [...results].sort(
            (left, right) => right.updatedAt - left.updatedAt,
          );
          return cursor;
        },
        skip(count) {
          results = results.slice(count);
          return cursor;
        },
        limit(count) {
          results = results.slice(0, count);
          return cursor;
        },
        async toArray() {
          return results;
        },
      };
      return cursor;
    },
    async countDocuments(filter) {
      return packageDocuments.filter(
        (item) =>
          item.managerId === filter.managerId &&
          (filter.status?.$ne
            ? item.status !== filter.status.$ne
            : !filter.status || item.status === filter.status),
      ).length;
    },
    async insertOne(document) {
      const saved = { ...document, _id: new ObjectId() };
      packageDocuments.push(saved);
      return { insertedId: saved._id };
    },
    async findOne(filter) {
      return (
        packageDocuments.find(
          (item) =>
            item._id.equals(filter._id) &&
            (!filter.managerId || item.managerId === filter.managerId),
        ) ?? null
      );
    },
    async findOneAndUpdate(filter, update) {
      const item = await this.findOne(filter);
      if (!item) {
        return null;
      }

      Object.assign(item, update.$set);
      return item;
    },
    async updateOne(filter, update) {
      const item = await this.findOne(filter);
      if (item) {
        Object.assign(item, update.$set);
      }
      return { modifiedCount: item ? 1 : 0 };
    },
    async deleteOne(filter) {
      const index = packageDocuments.findIndex(
        (item) =>
          item._id.equals(filter._id) && item.managerId === filter.managerId,
      );
      if (index >= 0) {
        packageDocuments.splice(index, 1);
      }
      return { deletedCount: index >= 0 ? 1 : 0 };
    },
  };

  return {
    packageDocuments,
    setBookingExists(value) {
      bookingExists = value;
    },
    db: {
      collection(name) {
        if (name === "user") {
          return {
            findOne: async ({ _id }) => users.get(_id.toString()) ?? null,
          };
        }
        if (name === "categories") {
          return {
            findOne: async ({ _id }) =>
              _id.equals(categoryId) ? { _id: categoryId } : null,
          };
        }
        if (name === "packages") {
          return packages;
        }
        if (name === "bookings") {
          return {
            findOne: async () => (bookingExists ? { _id: new ObjectId() } : null),
          };
        }
        throw new Error(`Unexpected collection: ${name}`);
      },
    },
  };
}

function packagePayload(name) {
  return {
    name,
    description: "Seasonal dishes made with fresh ingredients.",
    categoryId: categoryId.toString(),
    images: ["https://images.example.test/catering.jpg"],
    pricePerPerson: 750,
    minGuests: 12,
    availability: "available",
    extraInfo: "",
    menuItems: [
      {
        id: "starter-1",
        name: "Garden salad",
        description: "Greens with citrus dressing.",
        foodCategory: "Appetizer",
      },
    ],
    status: "published",
  };
}

async function requestJson(url, token, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    },
  });
  return { response, body: await response.json() };
}

test("manager package CRUD scopes ownership and archives packages with bookings", async (t) => {
  const mock = createMockDatabase();
  const api = await startAuthServer(mock.db);
  t.after(api.close);
  const managerToken = await api.createToken(managerId, "manager");
  const otherManagerToken = await api.createToken(otherManagerId, "manager");

  const invalidCreate = await requestJson(
    `${api.baseUrl}/api/manager/packages`,
    managerToken,
    {
      method: "POST",
      body: JSON.stringify({
        ...packagePayload("Untrusted package"),
        managerId: otherManagerId,
      }),
    },
  );
  assert.equal(invalidCreate.response.status, 400);

  const create = await requestJson(
    `${api.baseUrl}/api/manager/packages`,
    managerToken,
    {
      method: "POST",
      body: JSON.stringify(packagePayload("Autumn gathering")),
    },
  );
  assert.equal(create.response.status, 201);
  assert.equal(create.body.data.managerId, managerId);
  const packageId = create.body.data.id;

  const otherManagerUpdate = await requestJson(
    `${api.baseUrl}/api/manager/packages/${packageId}`,
    otherManagerToken,
    {
      method: "PUT",
      body: JSON.stringify({ status: "hidden" }),
    },
  );
  assert.equal(otherManagerUpdate.response.status, 403);

  const update = await requestJson(
    `${api.baseUrl}/api/manager/packages/${packageId}`,
    managerToken,
    {
      method: "PUT",
      body: JSON.stringify({ status: "hidden" }),
    },
  );
  assert.equal(update.response.status, 200);
  assert.equal(update.body.data.status, "hidden");

  const ownList = await requestJson(
    `${api.baseUrl}/api/manager/packages`,
    managerToken,
  );
  assert.equal(ownList.body.data.items.length, 1);
  assert.equal(ownList.body.data.total, 1);
  assert.equal(ownList.body.data.items[0].status, "hidden");

  mock.setBookingExists(true);
  const softDelete = await requestJson(
    `${api.baseUrl}/api/manager/packages/${packageId}`,
    managerToken,
    { method: "DELETE" },
  );
  assert.equal(softDelete.response.status, 200);
  assert.equal(softDelete.body.data.softDeleted, true);
  assert.equal(mock.packageDocuments[0].status, "archived");

  mock.setBookingExists(false);
  const secondCreate = await requestJson(
    `${api.baseUrl}/api/manager/packages`,
    managerToken,
    {
      method: "POST",
      body: JSON.stringify(packagePayload("Small reception")),
    },
  );
  const hardDelete = await requestJson(
    `${api.baseUrl}/api/manager/packages/${secondCreate.body.data.id}`,
    managerToken,
    { method: "DELETE" },
  );
  assert.equal(hardDelete.response.status, 200);
  assert.equal(hardDelete.body.data.softDeleted, false);
  assert.equal(mock.packageDocuments.length, 1);
});
