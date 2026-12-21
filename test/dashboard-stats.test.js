import assert from "node:assert/strict";
import test from "node:test";
import { ObjectId } from "mongodb";
import { monthlyRevenue } from "../src/routes/dashboards.js";
import { startAuthServer } from "../test-support/auth-server.js";

test("monthly revenue aggregates paid transactions and fills all 12 months", async () => {
  let pipeline;
  const db = {
    collection(name) {
      assert.equal(name, "transactions");
      return {
        aggregate(value) {
          pipeline = value;
          return {
            toArray: async () => [
              { _id: "2025-02", revenue: 920, transactions: 2 },
              { _id: "2025-11", revenue: 100, transactions: 1 },
            ],
          };
        },
      };
    },
  };
  const result = await monthlyRevenue(
    db,
    { managerId: "manager-1" },
    new Date("2025-11-15T12:00:00.000Z"),
  );

  assert.equal(pipeline[0].$match.status, "Paid");
  assert.equal(pipeline[0].$match.managerId, "manager-1");
  assert.deepEqual(pipeline[0].$match.paidAt, {
    $gte: new Date("2024-12-01T00:00:00.000Z"),
    $lt: new Date("2025-12-01T00:00:00.000Z"),
  });
  assert.deepEqual(pipeline[1].$group, {
    _id: {
      $dateToString: {
        format: "%Y-%m",
        date: "$paidAt",
        timezone: "UTC",
      },
    },
    revenue: { $sum: "$amount" },
    transactions: { $sum: 1 },
  });
  assert.equal(result.length, 12);
  assert.equal(result[0].month, "2024-12");
  assert.equal(result.at(-1).month, "2025-11");
  assert.deepEqual(result.find((month) => month.month === "2025-02"), {
    month: "2025-02",
    revenue: 920,
    transactions: 2,
  });
  assert.deepEqual(result.find((month) => month.month === "2025-03"), {
    month: "2025-03",
    revenue: 0,
    transactions: 0,
  });
});

test("customer stats endpoint returns zero-filled server data and keeps the dashboard alias", async (t) => {
  const customerId = new ObjectId();
  const db = {
    collection(name) {
      if (name === "user") {
        return {
          findOne: async () => ({
            _id: customerId,
            email: `${customerId.toString()}@example.test`,
            role: "customer",
            isActive: true,
          }),
        };
      }
      if (name === "bookings") {
        return {
          aggregate: () => ({ toArray: async () => [] }),
          find: () => ({
            sort() {
              return this;
            },
            limit() {
              return this;
            },
            toArray: async () => [],
          }),
        };
      }
      if (name === "transactions") {
        return { aggregate: () => ({ toArray: async () => [] }) };
      }
      if (["packages", "categories", "notifications", "reviews"].includes(name)) {
        return {};
      }
      throw new Error(`Unexpected collection: ${name}`);
    },
  };
  const api = await startAuthServer(db);
  t.after(api.close);
  const token = await api.createToken(customerId.toString(), "customer");
  const headers = { Authorization: `Bearer ${token}` };

  for (const endpoint of ["/api/customer/stats", "/api/customer/dashboard"]) {
    const response = await fetch(`${api.baseUrl}${endpoint}`, { headers });
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.data.role, "customer");
    assert.equal(payload.data.stats.totalBookings, 0);
    assert.equal(payload.data.monthlyPaid.length, 12);
    assert.ok(
      payload.data.monthlyPaid.every(
        (month) => month.revenue === 0 && month.transactions === 0,
      ),
    );
  }
});
