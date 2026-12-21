import assert from "node:assert/strict";
import test from "node:test";
import { ObjectId } from "mongodb";
import { startAuthServer } from "../test-support/auth-server.js";

const adminId = new ObjectId().toString();
const customerId = new ObjectId().toString();

function createCategoryDatabase() {
  const users = new Map([
    ["admin", {
      _id: new ObjectId(adminId),
      email: `${adminId}@example.test`,
      role: "admin",
      isActive: true,
    }],
    ["customer", {
      _id: new ObjectId(customerId),
      email: `${customerId}@example.test`,
      role: "customer",
      isActive: true,
    }],
  ]);
  const categories = [];
  let packageUsesCategory = false;

  return {
    setPackageUsesCategory(value) {
      packageUsesCategory = value;
    },
    db: {
      collection(name) {
        if (name === "user") {
          return {
            findOne: async ({ _id }) => {
              if (_id.toString() === adminId) {
                return users.get("admin");
              }
              if (_id.toString() === customerId) {
                return users.get("customer");
              }
              return null;
            },
          };
        }
        if (name === "categories") {
          let results = categories;
          const cursor = {
            sort() {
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
          return {
            find: () => cursor,
            countDocuments: async () => categories.length,
            async insertOne(category) {
              const saved = { ...category, _id: new ObjectId() };
              categories.push(saved);
              return { insertedId: saved._id };
            },
            async findOneAndUpdate({ _id }, update) {
              const category = categories.find((item) => item._id.equals(_id));
              if (category) {
                Object.assign(category, update.$set);
              }
              return category ?? null;
            },
            async findOne({ _id }) {
              return categories.find((item) => item._id.equals(_id)) ?? null;
            },
            async deleteOne({ _id }) {
              const index = categories.findIndex((item) =>
                item._id.equals(_id),
              );
              if (index >= 0) {
                categories.splice(index, 1);
              }
              return { deletedCount: index >= 0 ? 1 : 0 };
            },
          };
        }
        if (name === "packages") {
          return {
            findOne: async () =>
              packageUsesCategory ? { _id: new ObjectId() } : null,
          };
        }
        throw new Error(`Unexpected collection: ${name}`);
      },
    },
  };
}

async function requestJson(url, token, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    },
  });
  return { response, body: await response.json() };
}

test("category routes are public for reads and admin-only for mutations", async (t) => {
  const mock = createCategoryDatabase();
  const api = await startAuthServer(mock.db);
  t.after(api.close);
  const adminToken = await api.createToken(adminId, "admin");
  const customerToken = await api.createToken(customerId, "customer");

  const publicList = await requestJson(`${api.baseUrl}/api/categories`);
  assert.equal(publicList.response.status, 200);
  assert.deepEqual(publicList.body.data, []);

  const unauthorizedCreate = await requestJson(
    `${api.baseUrl}/api/admin/categories`,
    null,
    {
      method: "POST",
      body: JSON.stringify({ name: "Buffet", slug: "buffet", description: "" }),
    },
  );
  assert.equal(unauthorizedCreate.response.status, 401);

  const customerCreate = await requestJson(
    `${api.baseUrl}/api/admin/categories`,
    customerToken,
    {
      method: "POST",
      body: JSON.stringify({ name: "Buffet", slug: "buffet", description: "" }),
    },
  );
  assert.equal(customerCreate.response.status, 403);

  const strictCreate = await requestJson(
    `${api.baseUrl}/api/admin/categories`,
    adminToken,
    {
      method: "POST",
      body: JSON.stringify({
        name: "Buffet",
        slug: "buffet",
        description: "",
        managerId: adminId,
      }),
    },
  );
  assert.equal(strictCreate.response.status, 400);

  const create = await requestJson(
    `${api.baseUrl}/api/admin/categories`,
    adminToken,
    {
      method: "POST",
      body: JSON.stringify({
        name: "Buffet",
        slug: "buffet",
        description: "Buffet catering options.",
        icon: "Utensils",
      }),
    },
  );
  assert.equal(create.response.status, 201);
  const categoryId = create.body.data.id;
  const categoryList = await requestJson(
    `${api.baseUrl}/api/admin/categories?page=1&limit=1`,
    adminToken,
  );
  assert.equal(categoryList.body.data.total, 1);
  assert.equal(categoryList.body.data.items[0].id, categoryId);

  const update = await requestJson(
    `${api.baseUrl}/api/admin/categories/${categoryId}`,
    adminToken,
    {
      method: "PUT",
      body: JSON.stringify({ name: "Buffet service" }),
    },
  );
  assert.equal(update.response.status, 200);
  assert.equal(update.body.data.name, "Buffet service");

  mock.setPackageUsesCategory(true);
  const protectedDelete = await requestJson(
    `${api.baseUrl}/api/admin/categories/${categoryId}`,
    adminToken,
    { method: "DELETE" },
  );
  assert.equal(protectedDelete.response.status, 409);

  mock.setPackageUsesCategory(false);
  const deleteCategory = await requestJson(
    `${api.baseUrl}/api/admin/categories/${categoryId}`,
    adminToken,
    { method: "DELETE" },
  );
  assert.equal(deleteCategory.response.status, 200);
});
