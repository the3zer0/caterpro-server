import assert from "node:assert/strict";
import test from "node:test";
import { ObjectId } from "mongodb";
import { startAuthServer } from "../test-support/auth-server.js";

const customerId = new ObjectId().toString();
const otherCustomerId = new ObjectId().toString();
const managerId = new ObjectId().toString();
const otherManagerId = new ObjectId().toString();
const adminId = new ObjectId().toString();
const packageId = new ObjectId();
const otherPackageId = new ObjectId();

function createMockDatabase() {
  const users = new Map(
    [
      [customerId, "customer"],
      [otherCustomerId, "customer"],
      [managerId, "manager"],
      [otherManagerId, "manager"],
      [adminId, "admin"],
    ].map(([id, role]) => [
      id,
      {
        _id: new ObjectId(id),
        email: `${id}@example.test`,
        name: `User ${id.slice(-4)}`,
        role,
        isActive: true,
      },
    ]),
  );
  const packages = [
    {
      _id: packageId,
      managerId,
      name: "Garden reception",
      description: "Seasonal catering.",
      categoryId: new ObjectId(),
      images: ["https://images.example.test/garden.jpg"],
      pricePerPerson: 250,
      minGuests: 10,
      availability: "available",
      status: "published",
      extraInfo: "",
      menuItems: [],
    },
    {
      _id: otherPackageId,
      managerId: otherManagerId,
      name: "Private dinner",
      description: "A private menu.",
      categoryId: new ObjectId(),
      images: [],
      pricePerPerson: 400,
      minGuests: 2,
      availability: "available",
      status: "published",
      extraInfo: "",
      menuItems: [],
    },
  ];
  const bookingDocuments = [];
  const notificationDocuments = [];
  const reviewDocuments = [];

  function matches(document, filter) {
    return Object.entries(filter).every(([key, value]) => {
      if (key === "_id") {
        return document._id.equals(value);
      }
      const actual = key
        .split(".")
        .reduce((current, part) => current?.[part], document);
      if (value && typeof value === "object") {
        if ("$in" in value) return value.$in.includes(actual);
        if ("$ne" in value) return actual !== value.$ne;
      }
      return actual === value;
    });
  }

  function createCollection(documents) {
    return {
      find(filter) {
        let results = documents.filter((item) => matches(item, filter));
        return {
          sort(sort) {
            const [[key, direction]] = Object.entries(sort);
            results = [...results].sort(
              (a, b) => direction * (a[key] - b[key]),
            );
            return this;
          },
          skip(count) {
            results = results.slice(count);
            return this;
          },
          limit(count) {
            results = results.slice(0, count);
            return this;
          },
          async toArray() {
            return results;
          },
        };
      },
      async findOne(filter) {
        return documents.find((item) => matches(item, filter)) ?? null;
      },
      async insertOne(document) {
        const saved = { ...document, _id: new ObjectId() };
        documents.push(saved);
        return { insertedId: saved._id };
      },
      async findOneAndUpdate(filter, update) {
        const document = documents.find((item) => matches(item, filter));
        if (!document) {
          return null;
        }
        for (const [path, value] of Object.entries(update.$set)) {
          const parts = path.split(".");
          const last = parts.pop();
          const target = parts.reduce((current, part) => current[part], document);
          target[last] = value;
        }
        return document;
      },
      async countDocuments(filter) {
        return documents.filter((item) => matches(item, filter)).length;
      },
    };
  }

  return {
    users,
    reviewDocuments,
    bookingDocuments,
    notificationDocuments,
    db: {
      collection(name) {
        if (name === "user") {
          return {
            findOne: async ({ _id }) => users.get(_id.toString()) ?? null,
            find: (filter) => ({
              toArray: async () =>
                [...users.values()].filter((user) =>
                  filter._id
                    ? filter._id.$in.some((id) => id.equals(user._id))
                    : user.role === filter.role,
                ),
            }),
          };
        }
        if (name === "packages") {
          return {
            async findOne(filter) {
              return packages.find((item) => matches(item, filter)) ?? null;
            },
          };
        }
        if (name === "categories") {
          return {
            find: () => ({ sort: () => ({ toArray: async () => [] }) }),
            findOne: async () => null,
          };
        }
        if (name === "bookings") {
          return createCollection(bookingDocuments);
        }
        if (name === "reviews") {
          return createCollection(reviewDocuments);
        }
        if (name === "notifications") {
          return createCollection(notificationDocuments);
        }
        throw new Error(`Unexpected collection: ${name}`);
      },
    },
  };
}

function eventDate() {
  const tomorrow = new Date();
  tomorrow.setUTCHours(0, 0, 0, 0);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  return tomorrow.toISOString().slice(0, 10);
}

function bookingPayload(id = packageId.toString()) {
  return {
    packageId: id,
    eventType: "Wedding reception",
    eventDate: eventDate(),
    location: "12 Garden Street",
    guestCount: 20,
    specialInstructions: "Vegetarian options requested.",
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
  return {
    response,
    body: response.status === 204 ? null : await response.json(),
  };
}

test("booking creation trusts the package record and scopes customer and manager access", async (t) => {
  const mock = createMockDatabase();
  const api = await startAuthServer(mock.db);
  t.after(api.close);
  const customerToken = await api.createToken(customerId, "customer");
  const otherCustomerToken = await api.createToken(otherCustomerId, "customer");
  const managerToken = await api.createToken(managerId, "manager");
  const otherManagerToken = await api.createToken(otherManagerId, "manager");
  const url = `${api.baseUrl}/api/bookings`;
  const customerBookingsUrl = `${api.baseUrl}/api/customer/bookings`;

  assert.equal((await requestJson(url, null, { method: "POST", body: "{}" })).response.status, 401);
  assert.equal((await requestJson(url, managerToken, { method: "GET" })).response.status, 403);

  const tampered = await requestJson(url, customerToken, {
    method: "POST",
    body: JSON.stringify({ ...bookingPayload(), totalAmount: 1 }),
  });
  assert.equal(tampered.response.status, 400);

  const invalidDate = await requestJson(url, customerToken, {
    method: "POST",
    body: JSON.stringify({ ...bookingPayload(), eventDate: "2000-01-01" }),
  });
  assert.equal(invalidDate.response.status, 400);

  const tooFewGuests = await requestJson(url, customerToken, {
    method: "POST",
    body: JSON.stringify({ ...bookingPayload(), guestCount: 9 }),
  });
  assert.equal(tooFewGuests.response.status, 400);

  const created = await requestJson(url, customerToken, {
    method: "POST",
    body: JSON.stringify(bookingPayload()),
  });
  assert.equal(created.response.status, 201);
  assert.equal(created.body.data.totalAmount, 5000);
  assert.equal(created.body.data.packageSnapshot.pricePerPerson, 250);
  assert.equal(created.body.data.customerId, customerId);
  assert.equal(created.body.data.managerId, managerId);
  assert.equal(created.body.data.status, "Pending");
  assert.equal(created.body.data.paymentStatus, "Unpaid");
  const bookingId = created.body.data.id;

  assert.equal(mock.notificationDocuments.length, 1);
  assert.equal(mock.notificationDocuments[0].userId, managerId);
  assert.equal(mock.notificationDocuments[0].bookingId, bookingId);

  const customerList = await requestJson(customerBookingsUrl, customerToken);
  assert.equal(customerList.body.data.items.length, 1);
  assert.equal(customerList.body.data.total, 1);
  assert.equal((await requestJson(customerBookingsUrl, otherCustomerToken)).body.data.items.length, 0);
  assert.equal(
    (await requestJson(`${customerBookingsUrl}/${bookingId}`, otherCustomerToken)).response.status,
    403,
  );
  assert.equal(
    (await requestJson(`${api.baseUrl}/api/manager/bookings/${bookingId}`, otherManagerToken))
      .response.status,
    403,
  );
  assert.equal(
    (await requestJson(`${api.baseUrl}/api/manager/bookings`, managerToken)).body.data.items.length,
    1,
  );

  const decisionUrl = `${api.baseUrl}/api/manager/bookings/${bookingId}/decision`;
  const accepted = await requestJson(decisionUrl, managerToken, {
    method: "PATCH",
    body: JSON.stringify({ decision: "accept" }),
  });
  assert.equal(accepted.body.data.status, "Confirmed");
  assert.equal(accepted.body.data.paymentStatus, "Unpaid");
  assert.equal(
    (await requestJson(decisionUrl, managerToken, {
      method: "PATCH",
      body: JSON.stringify({ decision: "reject" }),
    })).response.status,
    409,
  );

  const progressUrl = `${api.baseUrl}/api/manager/bookings/${bookingId}/progress`;
  assert.equal(
    (await requestJson(progressUrl, managerToken, {
      method: "PATCH",
      body: JSON.stringify({ status: "Completed" }),
    })).response.status,
    409,
  );
  assert.equal(
    (await requestJson(progressUrl, managerToken, {
      method: "PATCH",
      body: JSON.stringify({ status: "Preparation", paymentStatus: "Paid" }),
    })).response.status,
    400,
  );
  assert.equal(
    (await requestJson(progressUrl, managerToken, {
      method: "PATCH",
      body: JSON.stringify({ status: "Preparation" }),
    })).body.data.status,
    "Preparation",
  );
  for (const status of ["In Progress", "Completed"]) {
    const changed = await requestJson(progressUrl, managerToken, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    });
    assert.equal(changed.body.data.status, status);
  }
  assert.ok(mock.bookingDocuments[0].completedAt instanceof Date);
  assert.equal(mock.bookingDocuments[0].paymentStatus, "Unpaid");
  assert.equal(
    (await requestJson(progressUrl, managerToken, {
      method: "PATCH",
      body: JSON.stringify({ status: "Completed" }),
    })).response.status,
    409,
  );

  const customerNotifications = await requestJson(
    `${api.baseUrl}/api/notifications`,
    customerToken,
  );
  assert.equal(customerNotifications.body.data.length, 4);
  assert.equal((await requestJson(`${api.baseUrl}/api/notifications`, otherCustomerToken)).body.data.length, 0);
  const notificationId = mock.notificationDocuments.find(
    (item) => item.userId === customerId,
  )._id.toString();
  const read = await requestJson(
    `${api.baseUrl}/api/notifications/${notificationId}/read`,
    customerToken,
    { method: "PATCH" },
  );
  assert.equal(read.body.data.read, true);
  assert.equal(
    (await requestJson(
      `${api.baseUrl}/api/notifications/${notificationId}/read`,
      otherCustomerToken,
      { method: "PATCH" },
    )).response.status,
    404,
  );
});

test("customers can cancel only their own pending bookings", async (t) => {
  const mock = createMockDatabase();
  const api = await startAuthServer(mock.db);
  t.after(api.close);
  const customerToken = await api.createToken(customerId, "customer");
  const managerToken = await api.createToken(managerId, "manager");
  const created = await requestJson(`${api.baseUrl}/api/bookings`, customerToken, {
    method: "POST",
    body: JSON.stringify(bookingPayload()),
  });
  const cancelUrl = `${api.baseUrl}/api/customer/bookings/${created.body.data.id}/cancel`;

  assert.equal(
    (await requestJson(cancelUrl, managerToken, { method: "PATCH" })).response.status,
    403,
  );
  const cancelled = await requestJson(cancelUrl, customerToken, { method: "PATCH" });
  assert.equal(cancelled.body.data.status, "Cancelled");
  assert.equal(cancelled.body.data.paymentStatus, "Unpaid");
  assert.equal(
    (await requestJson(cancelUrl, customerToken, { method: "PATCH" })).response.status,
    409,
  );
  assert.equal(mock.notificationDocuments.at(-1).userId, managerId);
});

async function createBooking(api, customerToken) {
  const created = await requestJson(`${api.baseUrl}/api/bookings`, customerToken, {
    method: "POST",
    body: JSON.stringify(bookingPayload()),
  });
  assert.equal(created.response.status, 201);
  return created.body.data.id;
}

test("managers see customer contact details and can filter events", async (t) => {
  const mock = createMockDatabase();
  const api = await startAuthServer(mock.db);
  t.after(api.close);
  const customerToken = await api.createToken(customerId, "customer");
  const managerToken = await api.createToken(managerId, "manager");
  await createBooking(api, customerToken);
  await createBooking(api, customerToken);
  mock.bookingDocuments[0].status = "Confirmed";

  const events = await requestJson(
    `${api.baseUrl}/api/manager/bookings?scope=events`,
    managerToken,
  );
  assert.equal(events.body.data.total, 1);
  assert.equal(events.body.data.items[0].customer.email, `${customerId}@example.test`);

  const pending = await requestJson(
    `${api.baseUrl}/api/manager/bookings?status=Pending`,
    managerToken,
  );
  assert.equal(pending.body.data.total, 1);

  const own = await requestJson(`${api.baseUrl}/api/customer/bookings`, customerToken);
  assert.equal("customer" in own.body.data.items[0], false);
});

test("inactive catering partners cannot be booked", async (t) => {
  const mock = createMockDatabase();
  mock.users.get(managerId).isActive = false;
  const api = await startAuthServer(mock.db);
  t.after(api.close);
  const customerToken = await api.createToken(customerId, "customer");
  const response = await requestJson(`${api.baseUrl}/api/bookings`, customerToken, {
    method: "POST",
    body: JSON.stringify(bookingPayload()),
  });
  assert.equal(response.response.status, 409);
});

test("customers review only their own completed bookings, once", async (t) => {
  const mock = createMockDatabase();
  const api = await startAuthServer(mock.db);
  t.after(api.close);
  const customerToken = await api.createToken(customerId, "customer");
  const otherToken = await api.createToken(otherCustomerId, "customer");
  const id = await createBooking(api, customerToken);
  const url = `${api.baseUrl}/api/customer/bookings/${id}/review`;
  const send = (token, body) =>
    requestJson(url, token, { method: "POST", body: JSON.stringify(body) });
  const review = { rating: 5, comment: "Wonderful food and service." };

  assert.equal((await send(customerToken, review)).response.status, 409);
  mock.bookingDocuments[0].status = "Completed";
  assert.equal((await send(otherToken, review)).response.status, 403);
  assert.equal(
    (await send(customerToken, { ...review, rating: 6 })).response.status,
    400,
  );

  const created = await send(customerToken, review);
  assert.equal(created.response.status, 201);
  assert.equal(created.body.data.review.rating, 5);
  assert.equal(mock.reviewDocuments[0].packageId, packageId.toString());
  assert.equal(mock.reviewDocuments[0].isFeatured, true);
  assert.equal((await send(customerToken, review)).response.status, 409);
  assert.equal(mock.reviewDocuments.length, 1);
});

test("admins resolve reported issues and cancel suspicious bookings", async (t) => {
  const mock = createMockDatabase();
  const api = await startAuthServer(mock.db);
  t.after(api.close);
  const customerToken = await api.createToken(customerId, "customer");
  const managerToken = await api.createToken(managerId, "manager");
  const adminToken = await api.createToken(adminId, "admin");
  const id = await createBooking(api, customerToken);
  const patch = (path, token, body) =>
    requestJson(`${api.baseUrl}/api/admin/bookings/${id}/${path}`, token, {
      method: "PATCH",
      body: JSON.stringify(body),
    });

  const reported = await requestJson(
    `${api.baseUrl}/api/customer/bookings/${id}/issue`,
    customerToken,
    {
      method: "POST",
      body: JSON.stringify({ message: "The caterer never contacted me." }),
    },
  );
  assert.equal(reported.response.status, 201);
  assert.equal(reported.body.data.issue.status, "Open");
  assert.equal(mock.notificationDocuments.at(-1).userId, adminId);

  assert.equal(
    (await patch("issue", managerToken, { resolution: "Done" })).response.status,
    403,
  );
  const resolved = await patch("issue", adminToken, {
    resolution: "We spoke to the caterer.",
  });
  assert.equal(resolved.body.data.issue.status, "Resolved");
  assert.equal(resolved.body.data.customer.id, customerId);

  assert.equal((await patch("cancel", adminToken, {})).response.status, 400);
  const cancelled = await patch("cancel", adminToken, {
    reason: "Fraudulent request.",
  });
  assert.equal(cancelled.body.data.status, "Cancelled");
  assert.equal(cancelled.body.data.cancellation.reason, "Fraudulent request.");
  assert.equal(
    (await patch("cancel", adminToken, { reason: "Again please." })).response.status,
    409,
  );
});
