import assert from "node:assert/strict";
import test from "node:test";
import { ObjectId } from "mongodb";
import { loadConfig } from "../src/config.js";
import { startAuthServer } from "../test-support/auth-server.js";

const customerId = new ObjectId();
const otherCustomerId = new ObjectId();
const managerId = new ObjectId();
const adminId = new ObjectId();
const bookingId = new ObjectId();
const amount = 5_000;

test("payment configuration is optional but requires paired credentials and HTTPS callbacks", () => {
  const baseConfig = {
    CLIENT_ORIGIN: "https://client.caterpro.example",
    MONGODB_URI: "mongodb://db.example.test",
    MONGODB_DB: "caterpro",
    BETTER_AUTH_URL: "https://auth.caterpro.example",
    BETTER_AUTH_AUDIENCE: "caterpro-api",
  };
  assert.equal(loadConfig(baseConfig).paymentConfig, null);
  assert.throws(() =>
    loadConfig({ ...baseConfig, SSLCOMMERZ_STORE_ID: "sandbox-store" }),
  );
  assert.throws(() =>
    loadConfig({
      ...baseConfig,
      SSLCOMMERZ_STORE_ID: "sandbox-store",
      SSLCOMMERZ_STORE_PASSWORD: "sandbox-password",
      SERVER_PUBLIC_URL: "http://api.caterpro.example",
    }),
  );
  assert.deepEqual(
    loadConfig({
      ...baseConfig,
      SSLCOMMERZ_STORE_ID: "sandbox-store",
      SSLCOMMERZ_STORE_PASSWORD: "sandbox-password",
      SERVER_PUBLIC_URL: "https://api.caterpro.example/",
    }).paymentConfig,
    {
      storeId: "sandbox-store",
      storePassword: "sandbox-password",
      serverUrl: "https://api.caterpro.example",
    },
  );
});

function clone(value) {
  if (value instanceof ObjectId) return new ObjectId(value.toHexString());
  if (value instanceof Date) return new Date(value);
  if (Array.isArray(value)) return value.map(clone);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clone(item)]));
  }
  return value;
}

function compare(actual, condition) {
  if (condition instanceof ObjectId) {
    return actual instanceof ObjectId && actual.equals(condition);
  }
  if (condition instanceof RegExp) {
    return condition.test(String(actual ?? ""));
  }
  if (condition && typeof condition === "object" && !(condition instanceof Date)) {
    return Object.entries(condition).every(([operator, value]) => {
      if (operator === "$gte") return actual >= value;
      if (operator === "$gt") return actual > value;
      if (operator === "$lt") return actual < value;
      if (operator === "$lte") return actual <= value;
      if (operator === "$ne") return actual !== value;
      if (operator === "$in") {
        return value.some((item) => String(item) === String(actual));
      }
      if (operator === "$regex") {
        return new RegExp(value, condition.$options ?? "").test(String(actual ?? ""));
      }
      if (operator === "$options") return true;
      return false;
    });
  }
  if (actual instanceof ObjectId && condition instanceof ObjectId) {
    return actual.equals(condition);
  }
  return actual === condition;
}

function matches(document, filter) {
  return Object.entries(filter).every(([key, value]) =>
    key === "$or"
      ? value.some((branch) => matches(document, branch))
      : compare(document[key], value),
  );
}

function createPaymentDatabase() {
  const users = [
    {
      _id: customerId,
      email: `${customerId}@example.test`,
      name: "Test Customer",
      phone: "+8801712345678",
      address: "12 Garden Street",
      role: "customer",
      isActive: true,
    },
    {
      _id: otherCustomerId,
      email: `${otherCustomerId}@example.test`,
      name: "Other Customer",
      phone: "+8801712345679",
      role: "customer",
      isActive: true,
    },
    {
      _id: managerId,
      email: `${managerId}@example.test`,
      role: "manager",
      isActive: true,
    },
    {
      _id: adminId,
      email: `${adminId}@example.test`,
      role: "admin",
      isActive: true,
    },
  ];
  const bookingDocuments = [
    {
      _id: bookingId,
      customerId: customerId.toString(),
      managerId: managerId.toString(),
      status: "Completed",
      paymentStatus: "Unpaid",
      totalAmount: amount,
      location: "12 Garden Street",
      updatedAt: new Date(),
    },
  ];
  const transactionDocuments = [];
  const notificationDocuments = [];
  const collections = {
    user: users,
    bookings: bookingDocuments,
    transactions: transactionDocuments,
    notifications: notificationDocuments,
  };

  function collection(name) {
    const documents = collections[name];
    return {
      find(filter) {
        let results = documents.filter((item) => matches(item, filter));
        const cursor = {
          sort(sortOptions) {
            const [[key, direction]] = Object.entries(sortOptions);
            results = [...results].sort(
              (left, right) =>
                direction *
                (new Date(left[key]).getTime() - new Date(right[key]).getTime()),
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
      async findOne(filter, options = {}) {
        let results = documents.filter((item) => matches(item, filter));
        if (options.sort) {
          const [[key, direction]] = Object.entries(options.sort);
          results = [...results].sort(
            (left, right) =>
              direction *
              (new Date(left[key]).getTime() - new Date(right[key]).getTime()),
          );
        }
        return results[0] ?? null;
      },
      async insertOne(document) {
        if (
          name === "transactions" &&
          documents.some(
            (item) =>
              item.transactionId === document.transactionId ||
              (item.bookingId === document.bookingId &&
                ["Pending", "Paid"].includes(item.status) &&
                item.status === document.status),
          )
        ) {
          const error = new Error("Duplicate transaction.");
          error.code = 11000;
          throw error;
        }
        const saved = { ...document, _id: document._id ?? new ObjectId() };
        documents.push(saved);
        return { insertedId: saved._id };
      },
      async insertMany(items) {
        const insertedIds = {};
        items.forEach((item, index) => {
          const saved = { ...item, _id: item._id ?? new ObjectId() };
          documents.push(saved);
          insertedIds[index] = saved._id;
        });
        return { insertedCount: items.length, insertedIds };
      },
      async findOneAndUpdate(filter, update) {
        const document = documents.find((item) => matches(item, filter));
        if (!document) return null;
        Object.assign(document, clone(update.$set ?? {}));
        for (const key of Object.keys(update.$unset ?? {})) {
          delete document[key];
        }
        return document;
      },
      async updateOne(filter, update) {
        const document = documents.find((item) => matches(item, filter));
        if (!document) return { matchedCount: 0, modifiedCount: 0 };
        Object.assign(document, clone(update.$set ?? {}));
        return { matchedCount: 1, modifiedCount: 1 };
      },
      async updateMany(filter, update) {
        const updated = documents.filter((item) => matches(item, filter));
        updated.forEach((document) =>
          Object.assign(document, clone(update.$set ?? {})),
        );
        return { matchedCount: updated.length, modifiedCount: updated.length };
      },
      async countDocuments(filter) {
        return documents.filter((item) => matches(item, filter)).length;
      },
    };
  }

  const db = {
    collection,
  };
  const mongoClient = {
    startSession() {
      return {
        async withTransaction(callback) {
          const snapshots = Object.fromEntries(
            Object.entries(collections).map(([name, documents]) => [
              name,
              documents.map(clone),
            ]),
          );
          try {
            return await callback();
          } catch (error) {
            Object.entries(snapshots).forEach(([name, snapshot]) => {
              collections[name].splice(0, collections[name].length, ...snapshot);
            });
            throw error;
          }
        },
        async endSession() {},
      };
    },
  };

  return { db, mongoClient, bookingDocuments, transactionDocuments, notificationDocuments };
}

function jsonResponse(data) {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function createProviderFetch() {
  let validationResponse = null;
  let queryResponse = null;
  let initFields = null;
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(String(input));
    if (url.pathname === "/gwprocess/v4/api.php") {
      initFields = new URLSearchParams(init.body);
      return jsonResponse({
        status: "SUCCESS",
        GatewayPageURL:
          "https://sandbox.sslcommerz.com/gwprocess/v4/gw.php?Q=SESSION",
      });
    }
    if (url.pathname.endsWith("/validationserverAPI.php")) {
      return jsonResponse(validationResponse);
    }
    if (url.pathname.endsWith("/merchantTransIDvalidationAPI.php")) {
      return jsonResponse(queryResponse);
    }
    throw new Error(`Unexpected provider URL ${url.pathname}`);
  };
  return {
    fetchImpl,
    getInitFields: () => initFields,
    setValidationResponse(value) {
      validationResponse = value;
    },
    setQueryResponse(value) {
      queryResponse = value;
    },
  };
}

async function requestJson(url, token, options = {}) {
  const response = await fetch(url, {
    ...options,
    redirect: "manual",
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    },
  });
  return {
    response,
    body: response.headers.get("content-type")?.includes("application/json")
      ? await response.json()
      : null,
  };
}

async function requestCallback(url, fields) {
  return fetch(url, {
    method: "POST",
    redirect: "manual",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      // The browser sends the gateway's origin when it returns the customer.
      Origin: "https://sandbox.sslcommerz.com",
    },
    body: new URLSearchParams(fields),
  });
}

async function initializePayment(api, customerToken) {
  return requestJson(`${api.baseUrl}/api/payments/init`, customerToken, {
    method: "POST",
    body: JSON.stringify({ bookingId: bookingId.toString() }),
  });
}

test("payment initialization uses completed booking totals and reuses a fresh session", async (t) => {
  const mock = createPaymentDatabase();
  const provider = createProviderFetch();
  const api = await startAuthServer(mock.db, {
    mongoClient: mock.mongoClient,
    paymentConfig: {
      storeId: "sandbox-store",
      storePassword: "sandbox-password",
      serverUrl: "https://api.caterpro.example",
    },
    paymentFetch: provider.fetchImpl,
  });
  t.after(api.close);
  const customerToken = await api.createToken(customerId.toString(), "customer");
  const managerToken = await api.createToken(managerId.toString(), "manager");

  assert.equal(
    (await initializePayment(api, null)).response.status,
    401,
  );
  assert.equal(
    (await initializePayment(api, managerToken)).response.status,
    403,
  );

  mock.bookingDocuments[0].status = "In Progress";
  assert.equal(
    (await initializePayment(api, customerToken)).response.status,
    409,
  );
  mock.bookingDocuments[0].status = "Completed";

  const tampered = await requestJson(`${api.baseUrl}/api/payments/init`, customerToken, {
    method: "POST",
    body: JSON.stringify({ bookingId: bookingId.toString(), amount: 1 }),
  });
  assert.equal(tampered.response.status, 400);

  const initialized = await initializePayment(api, customerToken);
  assert.equal(initialized.response.status, 201);
  assert.equal(
    initialized.body.data.gatewayUrl,
    "https://sandbox.sslcommerz.com/gwprocess/v4/gw.php?Q=SESSION",
  );
  assert.equal(provider.getInitFields().get("total_amount"), "5000.00");
  assert.equal(provider.getInitFields().get("currency"), "BDT");
  assert.equal(provider.getInitFields().get("success_url"), "https://api.caterpro.example/api/payments/success");
  assert.equal(mock.transactionDocuments.length, 1);
  assert.equal(mock.transactionDocuments[0].amount, amount);
  assert.equal(mock.transactionDocuments[0].customerId, customerId.toString());
  assert.equal(mock.transactionDocuments[0].managerId, managerId.toString());

  const reused = await initializePayment(api, customerToken);
  assert.equal(reused.response.status, 200);
  assert.equal(reused.body.data.gatewayUrl, initialized.body.data.gatewayUrl);
  assert.equal(mock.transactionDocuments.length, 1);
});

test("payment callback validates the provider, atomically marks paid, and is idempotent", async (t) => {
  const mock = createPaymentDatabase();
  const provider = createProviderFetch();
  const api = await startAuthServer(mock.db, {
    mongoClient: mock.mongoClient,
    paymentConfig: {
      storeId: "sandbox-store",
      storePassword: "sandbox-password",
      serverUrl: "https://api.caterpro.example",
    },
    paymentFetch: provider.fetchImpl,
  });
  t.after(api.close);
  const customerToken = await api.createToken(customerId.toString(), "customer");
  const otherCustomerToken = await api.createToken(otherCustomerId.toString(), "customer");
  const initialized = await initializePayment(api, customerToken);
  const transaction = mock.transactionDocuments[0];
  const verifiedProviderRecord = {
    status: "VALID",
    tran_id: transaction.transactionId,
    val_id: "VALIDATION-1",
    amount: "5000.00",
    currency: "BDT",
  };
  provider.setValidationResponse(verifiedProviderRecord);

  const forged = await requestCallback(
    `${api.baseUrl}/api/payments/success`,
    {
      tran_id: transaction.transactionId,
      val_id: "VALIDATION-1",
      status: "FAILED",
      amount: "1.00",
    },
  );
  assert.equal(forged.status, 303);
  assert.match(forged.headers.get("location"), /\/payment\/success\?tx=/);
  assert.equal(mock.transactionDocuments[0].status, "Paid");
  assert.equal(mock.bookingDocuments[0].paymentStatus, "Paid");
  assert.equal(mock.notificationDocuments.length, 2);
  assert.deepEqual(
    mock.notificationDocuments.map((item) => item.userId).sort(),
    [customerId.toString(), managerId.toString()].sort(),
  );

  const duplicate = await requestCallback(
    `${api.baseUrl}/api/payments/ipn`,
    {
      tran_id: transaction.transactionId,
      val_id: "VALIDATION-1",
      status: "FAILED",
      amount: "1.00",
    },
  );
  assert.equal(duplicate.status, 200);
  assert.equal((await duplicate.json()).data.status, "Paid");
  assert.equal(mock.notificationDocuments.length, 2);

  assert.equal(
    (await initializePayment(api, customerToken)).response.status,
    409,
  );
  const ownPayment = await requestJson(
    `${api.baseUrl}/api/customer/payments/${encodeURIComponent(transaction.transactionId)}`,
    customerToken,
  );
  assert.equal(ownPayment.body.data.status, "Paid");
  assert.equal(
    (
      await requestJson(
        `${api.baseUrl}/api/customer/payments/${encodeURIComponent(transaction.transactionId)}`,
        otherCustomerToken,
      )
    ).response.status,
    404,
  );
  assert.equal(initialized.response.status, 201);
});

test("callback amount mismatch is ignored and verified provider failures mark only the transaction failed", async (t) => {
  const mock = createPaymentDatabase();
  const provider = createProviderFetch();
  const api = await startAuthServer(mock.db, {
    mongoClient: mock.mongoClient,
    paymentConfig: {
      storeId: "sandbox-store",
      storePassword: "sandbox-password",
      serverUrl: "https://api.caterpro.example",
    },
    paymentFetch: provider.fetchImpl,
  });
  t.after(api.close);
  const customerToken = await api.createToken(customerId.toString(), "customer");
  await initializePayment(api, customerToken);
  const transaction = mock.transactionDocuments[0];

  provider.setValidationResponse({
    status: "VALID",
    tran_id: transaction.transactionId,
    val_id: "VALIDATION-BAD-AMOUNT",
    amount: "1.00",
    currency: "BDT",
    store_id: "sandbox-store",
  });
  const invalidSuccess = await requestCallback(
    `${api.baseUrl}/api/payments/success`,
    { tran_id: transaction.transactionId, val_id: "VALIDATION-BAD-AMOUNT" },
  );
  assert.equal(invalidSuccess.status, 303);
  assert.equal(mock.transactionDocuments[0].status, "Pending");
  assert.equal(mock.bookingDocuments[0].paymentStatus, "Unpaid");

  provider.setQueryResponse({
    status: "FAILED",
    tran_id: transaction.transactionId,
    amount: "5000.00",
    currency: "BDT",
    store_id: "sandbox-store",
  });
  const failed = await requestCallback(
    `${api.baseUrl}/api/payments/fail`,
    {
      tran_id: transaction.transactionId,
      status: "VALID",
      amount: "5000.00",
    },
  );
  assert.equal(failed.status, 303);
  assert.equal(mock.transactionDocuments[0].status, "Failed");
  assert.equal(mock.bookingDocuments[0].paymentStatus, "Unpaid");
});

test("payment histories are role-scoped and admin filters paginate", async (t) => {
  const mock = createPaymentDatabase();
  const provider = createProviderFetch();
  const api = await startAuthServer(mock.db, {
    mongoClient: mock.mongoClient,
    paymentConfig: {
      storeId: "sandbox-store",
      storePassword: "sandbox-password",
      serverUrl: "https://api.caterpro.example",
    },
    paymentFetch: provider.fetchImpl,
  });
  t.after(api.close);
  const customerToken = await api.createToken(customerId.toString(), "customer");
  const managerToken = await api.createToken(managerId.toString(), "manager");
  const adminToken = await api.createToken(adminId.toString(), "admin");
  mock.transactionDocuments.push(
    {
      _id: new ObjectId(),
      transactionId: "CP-PAID-1",
      bookingId: bookingId.toString(),
      customerId: customerId.toString(),
      managerId: managerId.toString(),
      amount,
      currency: "BDT",
      method: "SSLCommerz",
      status: "Paid",
      createdAt: new Date(),
      updatedAt: new Date(),
      paidAt: new Date(),
    },
    {
      _id: new ObjectId(),
      transactionId: "CP-FAILED-2",
      bookingId: new ObjectId().toString(),
      customerId: otherCustomerId.toString(),
      managerId: managerId.toString(),
      amount: 1_000,
      currency: "BDT",
      method: "SSLCommerz",
      status: "Failed",
      createdAt: new Date(Date.now() - 1_000),
      updatedAt: new Date(),
    },
  );

  assert.equal(
    (await requestJson(`${api.baseUrl}/api/manager/payments`, customerToken)).response.status,
    403,
  );
  assert.equal(
    (await requestJson(`${api.baseUrl}/api/admin/transactions`, managerToken)).response.status,
    403,
  );
  assert.equal(
    (await requestJson(`${api.baseUrl}/api/admin/transactions/summary`, managerToken)).response.status,
    403,
  );
  assert.equal(
    (await requestJson(`${api.baseUrl}/api/admin/transactions/awaiting`, managerToken)).response.status,
    403,
  );
  assert.equal(
    (await requestJson(`${api.baseUrl}/api/manager/payments/summary`, customerToken)).response.status,
    403,
  );
  assert.equal(
    (await requestJson(`${api.baseUrl}/api/manager/payments/awaiting`, customerToken)).response.status,
    403,
  );
  const customerPayments = await requestJson(
    `${api.baseUrl}/api/customer/payments`,
    customerToken,
  );
  assert.equal(customerPayments.body.data.items.length, 1);
  assert.equal(customerPayments.body.data.total, 1);
  const managerPayments = await requestJson(
    `${api.baseUrl}/api/manager/payments`,
    managerToken,
  );
  assert.equal(managerPayments.body.data.items.length, 2);
  assert.equal(managerPayments.body.data.total, 2);
  const adminPayments = await requestJson(
    `${api.baseUrl}/api/admin/transactions?status=Failed&page=1&limit=1&q=FAILED`,
    adminToken,
  );
  assert.equal(adminPayments.body.data.total, 1);
  assert.equal(adminPayments.body.data.items[0].transactionId, "CP-FAILED-2");
  assert.equal(adminPayments.body.data.items[0].customer.name, "Other Customer");
  assert.equal("email" in adminPayments.body.data.items[0].manager, true);

  const byCustomerName = await requestJson(
    `${api.baseUrl}/api/admin/transactions?q=${encodeURIComponent("test cust")}`,
    adminToken,
  );
  assert.deepEqual(
    byCustomerName.body.data.items.map((item) => item.transactionId),
    ["CP-PAID-1"],
  );
  assert.equal(
    (await requestJson(`${api.baseUrl}/api/admin/transactions?status=Refunded`, adminToken))
      .body.data.total,
    0,
  );
});

test("only payment returns accept other origins, and another store's payment is refused", async (t) => {
  const mock = createPaymentDatabase();
  const provider = createProviderFetch();
  const api = await startAuthServer(mock.db, {
    mongoClient: mock.mongoClient,
    paymentConfig: {
      storeId: "sandbox-store",
      storePassword: "sandbox-password",
      serverUrl: "https://api.caterpro.example",
    },
    paymentFetch: provider.fetchImpl,
  });
  t.after(api.close);
  const customerToken = await api.createToken(customerId.toString(), "customer");
  await initializePayment(api, customerToken);
  const transaction = mock.transactionDocuments[0];
  const gatewayOrigin = { Origin: "https://sandbox.sslcommerz.com" };

  const blockedInit = await requestJson(
    `${api.baseUrl}/api/payments/init`,
    customerToken,
    {
      method: "POST",
      headers: gatewayOrigin,
      body: JSON.stringify({ bookingId: bookingId.toString() }),
    },
  );
  assert.equal(blockedInit.response.status, 403);
  const blockedRead = await requestJson(
    `${api.baseUrl}/api/categories`,
    null,
    { headers: gatewayOrigin },
  );
  assert.equal(blockedRead.response.status, 403);

  provider.setValidationResponse({
    status: "VALID",
    tran_id: transaction.transactionId,
    val_id: "VALIDATION-OTHER-STORE",
    amount: "5000.00",
    currency: "BDT",
    store_id: "another-store",
  });
  const otherStore = await requestCallback(
    `${api.baseUrl}/api/payments/success`,
    { tran_id: transaction.transactionId, val_id: "VALIDATION-OTHER-STORE" },
  );
  assert.equal(otherStore.status, 303);
  assert.equal(otherStore.headers.get("access-control-allow-origin"), null);
  assert.match(otherStore.headers.get("location"), /\/payment\/failed/);
  assert.equal(mock.transactionDocuments[0].status, "Pending");
  assert.equal(mock.bookingDocuments[0].paymentStatus, "Unpaid");
});
