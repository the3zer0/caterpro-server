import assert from "node:assert/strict";
import test from "node:test";
import { ObjectId } from "mongodb";
import { startAuthServer } from "../test-support/auth-server.js";

const managerId = new ObjectId().toString();
const customerId = new ObjectId().toString();
const packageId = new ObjectId();

test("manager package API rejects missing/tampered tokens and enforces current role and ownership", async (t) => {
  const users = new Map([
    [
      managerId,
      {
        _id: new ObjectId(managerId),
        email: `${managerId}@example.test`,
        role: "manager",
        isActive: true,
      },
    ],
    [
      customerId,
      {
        _id: new ObjectId(customerId),
        email: `${customerId}@example.test`,
        role: "customer",
        isActive: true,
      },
    ],
  ]);
  const db = {
    collection(name) {
      if (name === "user") {
        return {
          findOne: async ({ _id }) => users.get(_id.toString()) ?? null,
        };
      }

      if (name === "packages") {
        return {
          find: () => ({
            sort: () => ({ toArray: async () => [] }),
          }),
          findOne: async () => ({
            _id: packageId,
            managerId: "another-manager",
            status: "published",
          }),
          findOneAndUpdate: async () => {
            throw new Error("Ownership guard failed to stop an update.");
          },
        };
      }

      if (name === "categories") {
        return {};
      }

      throw new Error(`Unexpected collection: ${name}`);
    },
  };
  const api = await startAuthServer(db);
  t.after(api.close);

  const managerToken = await api.createToken(managerId, "manager");
  const customerToken = await api.createToken(customerId, "customer");
  const tamperedParts = managerToken.split(".");
  const claims = JSON.parse(
    Buffer.from(tamperedParts[1], "base64url").toString("utf8"),
  );
  claims.role = "admin";
  tamperedParts[1] = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const tamperedToken = tamperedParts.join(".");

  const noTokenResponse = await fetch(`${api.baseUrl}/api/manager/packages`);
  assert.equal(noTokenResponse.status, 401);

  const tamperedResponse = await fetch(`${api.baseUrl}/api/manager/packages`, {
    headers: { Authorization: `Bearer ${tamperedToken}` },
  });
  assert.equal(tamperedResponse.status, 401);

  const customerResponse = await fetch(`${api.baseUrl}/api/manager/packages`, {
    headers: { Authorization: `Bearer ${customerToken}` },
  });
  assert.equal(customerResponse.status, 403);

  users.get(managerId).role = "customer";
  const staleRoleResponse = await fetch(
    `${api.baseUrl}/api/manager/packages`,
    {
      headers: { Authorization: `Bearer ${managerToken}` },
    },
  );
  assert.equal(staleRoleResponse.status, 403);
  users.get(managerId).role = "manager";

  const otherManagerResponse = await fetch(
    `${api.baseUrl}/api/manager/packages/${packageId.toString()}`,
    {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${managerToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ status: "hidden" }),
    },
  );
  assert.equal(otherManagerResponse.status, 403);
});
