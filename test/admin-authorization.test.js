import assert from "node:assert/strict";
import test from "node:test";
import { ObjectId } from "mongodb";
import { startAuthServer } from "../test-support/auth-server.js";

const customerId = new ObjectId();
const managerId = new ObjectId();

test("admin management and dashboard APIs reject missing tokens and non-admin roles", async (t) => {
  const users = new Map([
    [customerId.toString(), { _id: customerId, role: "customer", isActive: true }],
    [managerId.toString(), { _id: managerId, role: "manager", isActive: true }],
  ]);
  const db = {
    collection(name) {
      if (name === "user") {
        return {
          findOne: async ({ _id }) => users.get(_id.toString()) ?? null,
        };
      }
      if (["packages", "categories", "notifications"].includes(name)) {
        return {};
      }
      throw new Error(`Unexpected collection: ${name}`);
    },
  };
  const api = await startAuthServer(db);
  t.after(api.close);
  const customerToken = await api.createToken(customerId.toString(), "customer");
  const managerToken = await api.createToken(managerId.toString(), "manager");
  const protectedPaths = [
    "/api/admin/managers",
    "/api/admin/customers",
    "/api/admin/packages",
    "/api/admin/bookings",
    "/api/admin/dashboard",
    "/api/admin/stats",
    "/api/admin/transactions",
    "/api/admin/transactions/summary",
    "/api/admin/transactions/awaiting",
  ];

  for (const path of protectedPaths) {
    assert.equal((await fetch(`${api.baseUrl}${path}`)).status, 401, path);
    assert.equal(
      (
        await fetch(`${api.baseUrl}${path}`, {
          headers: { Authorization: `Bearer ${customerToken}` },
        })
      ).status,
      403,
      `${path} should reject customers`,
    );
    assert.equal(
      (
        await fetch(`${api.baseUrl}${path}`, {
          headers: { Authorization: `Bearer ${managerToken}` },
        })
      ).status,
      403,
      `${path} should reject managers`,
    );
  }

  for (const [path, token] of [
    ["/api/customer/stats", managerToken],
    ["/api/manager/stats", customerToken],
  ]) {
    assert.equal((await fetch(`${api.baseUrl}${path}`)).status, 401, path);
    assert.equal(
      (
        await fetch(`${api.baseUrl}${path}`, {
          headers: { Authorization: `Bearer ${token}` },
        })
      ).status,
      403,
      `${path} should reject the other role`,
    );
  }
});
