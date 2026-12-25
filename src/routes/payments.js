import { randomBytes } from "node:crypto";
import { Router } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { HttpError } from "../lib/http-error.js";
import { displayName, usersById } from "../lib/people.js";
import { requireRole } from "../middleware/require-role.js";
import { validateBody } from "../middleware/validate-body.js";
import {
  paymentInitSchema,
  transactionPageSchema,
} from "../schemas/payment.js";
import { toBookingDTO } from "./bookings.js";

const paymentWindowMs = 15 * 60 * 1000;
const paymentCurrency = "BDT";
const sandboxBaseUrl = "https://sandbox.sslcommerz.com";
const terminalProviderStatuses = new Set([
  "FAILED",
  "CANCEL",
  "CANCELLED",
  "EXPIRED",
  "UNATTEMPTED",
]);
const validProviderStatuses = new Set(["VALID", "VALIDATED"]);
const paymentCustomerSchema = z.object({
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().email().max(254),
  phone: z.string().trim().min(6).max(30),
  address: z.string().trim().min(1).max(200).optional(),
  city: z.string().trim().min(1).max(50).optional(),
});

function isConfigured(config) {
  return Boolean(
    config?.storeId && config?.storePassword && config?.serverUrl,
  );
}

function requireGateway(config) {
  if (!isConfigured(config)) {
    throw new HttpError(
      503,
      "SSLCommerz sandbox credentials and the public server URL are not configured.",
    );
  }
}

function toTransactionDTO(transaction) {
  return {
    id: transaction._id.toString(),
    transactionId: transaction.transactionId,
    bookingId: transaction.bookingId,
    amount: transaction.amount,
    currency: transaction.currency,
    method: transaction.method,
    status: transaction.status,
    createdAt: transaction.createdAt,
    updatedAt: transaction.updatedAt,
    ...(transaction.paidAt ? { paidAt: transaction.paidAt } : {}),
  };
}

function transactionId() {
  return `CP-${Date.now()}-${randomBytes(8).toString("hex")}`;
}

function moneyInMinorUnits(value) {
  if (!Number.isFinite(value)) {
    return null;
  }
  const minorUnits = Math.round(value * 100);
  return Math.abs(value * 100 - minorUnits) < 1e-7 ? minorUnits : null;
}

function parseProviderAmount(value) {
  if (typeof value !== "string" && typeof value !== "number") {
    return null;
  }
  const amount = Number(value);
  return moneyInMinorUnits(amount);
}

function providerRecord(payload, transactionIdValue) {
  const records = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.transactions)
      ? payload.transactions
      : Array.isArray(payload?.element)
        ? payload.element
      : [payload];
  return records.find(
    (record) =>
      record &&
      (record.tran_id === transactionIdValue ||
        record.trans_id === transactionIdValue),
  );
}

function providerStatus(record) {
  return typeof record?.status === "string"
    ? record.status.trim().toUpperCase()
    : "";
}

function providerPaymentMatches(record, transaction, storeId) {
  return (
    (record?.tran_id === transaction.transactionId ||
      record?.trans_id === transaction.transactionId) &&
    // SSLCommerz omits store_id from validation responses. The lookup itself is
    // authenticated with our store credentials, so only reject a mismatch.
    (record?.store_id === undefined || record.store_id === storeId) &&
    typeof record?.currency === "string" &&
    record.currency.toUpperCase() === transaction.currency &&
    parseProviderAmount(record.amount) ===
      moneyInMinorUnits(transaction.amount)
  );
}

function paymentNotification(userId, transaction, title, message, now) {
  return {
    userId,
    type: "payment",
    title,
    message,
    bookingId: transaction.bookingId,
    transactionId: transaction.transactionId,
    read: false,
    createdAt: now,
  };
}

async function requestProviderJson(fetchImpl, url, init) {
  let response;
  try {
    response = await fetchImpl(url, {
      ...init,
      signal: AbortSignal.timeout(10_000),
    });
  } catch (error) {
    if (error?.name === "TimeoutError" || error?.name === "AbortError") {
      throw new HttpError(502, "The payment provider request timed out.");
    }
    throw new HttpError(502, "Unable to contact the payment provider.");
  }

  if (!response.ok) {
    throw new HttpError(502, "The payment provider rejected the request.");
  }

  try {
    return await response.json();
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new HttpError(502, "The payment provider returned an invalid response.");
    }
    throw error;
  }
}

async function startGatewaySession(fetchImpl, config, transaction, customer) {
  const fields = new URLSearchParams({
    store_id: config.storeId,
    store_passwd: config.storePassword,
    total_amount: transaction.amount.toFixed(2),
    currency: transaction.currency,
    tran_id: transaction.transactionId,
    success_url: new URL("/api/payments/success", config.serverUrl).toString(),
    fail_url: new URL("/api/payments/fail", config.serverUrl).toString(),
    cancel_url: new URL("/api/payments/cancel", config.serverUrl).toString(),
    ipn_url: new URL("/api/payments/ipn", config.serverUrl).toString(),
    cus_name: customer.name,
    cus_email: customer.email,
    cus_phone: customer.phone,
    cus_add1: customer.address ?? "Bangladesh",
    cus_city: customer.city ?? "Dhaka",
    cus_country: "Bangladesh",
    shipping_method: "NO",
    product_name: "CaterPro catering booking",
    product_category: "Catering",
    product_profile: "general",
    value_a: transaction.bookingId,
  });
  const response = await requestProviderJson(
    fetchImpl,
    `${sandboxBaseUrl}/gwprocess/v4/api.php`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: fields,
    },
  );
  const gatewayUrl = response?.GatewayPageURL;
  if (
    response?.status !== "SUCCESS" ||
    typeof gatewayUrl !== "string"
  ) {
    throw new HttpError(502, "SSLCommerz could not initialize this payment.");
  }

  let parsedGatewayUrl;
  try {
    parsedGatewayUrl = new URL(gatewayUrl);
  } catch (error) {
    if (error instanceof TypeError) {
      throw new HttpError(502, "SSLCommerz returned an invalid payment URL.");
    }
    throw error;
  }
  if (
    parsedGatewayUrl.protocol !== "https:" ||
    parsedGatewayUrl.hostname !== "sandbox.sslcommerz.com"
  ) {
    throw new HttpError(502, "SSLCommerz returned an untrusted payment URL.");
  }

  return gatewayUrl;
}

async function validateById(fetchImpl, config, valId) {
  const url = new URL(
    "/validator/api/validationserverAPI.php",
    sandboxBaseUrl,
  );
  url.search = new URLSearchParams({
    val_id: valId,
    store_id: config.storeId,
    store_passwd: config.storePassword,
    format: "json",
  }).toString();
  return requestProviderJson(fetchImpl, url, { method: "GET" });
}

async function queryByTransactionId(fetchImpl, config, localTransactionId) {
  const url = new URL(
    "/validator/api/merchantTransIDvalidationAPI.php",
    sandboxBaseUrl,
  );
  url.search = new URLSearchParams({
    tran_id: localTransactionId,
    store_id: config.storeId,
    store_passwd: config.storePassword,
    v: "1",
    format: "json",
  }).toString();
  return requestProviderJson(fetchImpl, url, { method: "GET" });
}

async function settleVerifiedPayment({
  db,
  mongoClient,
  transaction,
  providerDetails,
  now,
}) {
  if (!mongoClient?.startSession) {
    throw new HttpError(503, "Atomic payment settlement is unavailable.");
  }

  let result = { paid: false, changed: false };
  const session = mongoClient.startSession();
  try {
    await session.withTransaction(async () => {
      const currentTransaction = await db
        .collection("transactions")
        .findOne({ _id: transaction._id }, { session });

      if (currentTransaction?.status === "Paid") {
        const booking = await db
          .collection("bookings")
          .findOne(
            { _id: new ObjectId(transaction.bookingId) },
            { session },
          );
        if (booking?.paymentStatus !== "Paid") {
          throw new Error("Paid transaction is inconsistent with its booking.");
        }
        result = { paid: true, changed: false };
        return;
      }

      if (!currentTransaction || !["Pending", "Failed"].includes(currentTransaction.status)) {
        return;
      }

      const updatedTransaction = await db
        .collection("transactions")
        .findOneAndUpdate(
          {
            _id: transaction._id,
            status: { $in: ["Pending", "Failed"] },
          },
          {
            $set: {
              status: "Paid",
              providerValidationId: providerDetails.val_id,
              paidAt: now,
              updatedAt: now,
            },
            $unset: { failureReason: "" },
          },
          { returnDocument: "after", session },
        );
      if (!updatedTransaction) {
        return;
      }

      const updatedBooking = await db
        .collection("bookings")
        .findOneAndUpdate(
          {
            _id: new ObjectId(transaction.bookingId),
            status: "Completed",
            paymentStatus: { $ne: "Paid" },
          },
          { $set: { paymentStatus: "Paid", updatedAt: now } },
          { returnDocument: "after", session },
        );
      if (!updatedBooking) {
        throw new HttpError(
          409,
          "This booking has already been paid or is no longer payable.",
        );
      }

      await db.collection("notifications").insertMany(
        [
          paymentNotification(
            transaction.customerId,
            transaction,
            "Payment received",
            "Your payment for the completed booking was confirmed.",
            now,
          ),
          paymentNotification(
            transaction.managerId,
            transaction,
            "Booking payment received",
            "The customer payment for this completed booking was confirmed.",
            now,
          ),
        ],
        { session },
      );
      result = { paid: true, changed: true };
    });
  } finally {
    await session.endSession();
  }

  if (!result.paid) {
    const saved = await db.collection("transactions").findOne({
      _id: transaction._id,
      status: "Paid",
    });
    if (saved) {
      return { paid: true, changed: false };
    }
  }
  return result;
}

async function markTransactionFailed(db, transaction, providerStatus, now) {
  const result = await db.collection("transactions").findOneAndUpdate(
    {
      _id: transaction._id,
      status: { $in: ["Pending", "Failed"] },
    },
    {
      $set: {
        status: "Failed",
        failureReason: providerStatus.toLowerCase(),
        updatedAt: now,
      },
    },
    { returnDocument: "after" },
  );
  return result ?? db.collection("transactions").findOne({ _id: transaction._id });
}

function callbackTransactionId(body) {
  return typeof body?.tran_id === "string" &&
    body.tran_id.length > 0 &&
    body.tran_id.length <= 50
    ? body.tran_id
    : null;
}

function callbackValidationId(body) {
  return typeof body?.val_id === "string" &&
    body.val_id.length > 0 &&
    body.val_id.length <= 100
    ? body.val_id
    : null;
}

function resultRedirect(res, clientOrigin, transaction, page) {
  const resultUrl = new URL(`/payment/${page}`, clientOrigin);
  if (transaction?.transactionId) {
    resultUrl.searchParams.set("tx", transaction.transactionId);
  }
  return res.redirect(303, resultUrl.toString());
}

async function processCallback({
  db,
  mongoClient,
  config,
  fetchImpl,
  callbackType,
  body,
  now,
}) {
  requireGateway(config);
  const postedTransactionId = callbackTransactionId(body);
  if (!postedTransactionId) {
    return { transaction: null, paid: false, verified: false };
  }
  const transaction = await db.collection("transactions").findOne({
    transactionId: postedTransactionId,
  });
  if (!transaction) {
    return { transaction: null, paid: false, verified: false };
  }

  const valId = callbackValidationId(body);
  let providerPayload;
  let details;
  if (valId) {
    providerPayload = await validateById(fetchImpl, config, valId);
    details = providerRecord(providerPayload, transaction.transactionId);
  } else if (callbackType === "fail" || callbackType === "cancel") {
    providerPayload = await queryByTransactionId(
      fetchImpl,
      config,
      transaction.transactionId,
    );
    details = providerRecord(providerPayload, transaction.transactionId);
  }

  if (!details || !providerPaymentMatches(details, transaction, config.storeId)) {
    return { transaction, paid: false, verified: false };
  }

  const status = providerStatus(details);
  if (validProviderStatuses.has(status)) {
    if (!valId) {
      return { transaction, paid: false, verified: true };
    }
    try {
      const settlement = await settleVerifiedPayment({
        db,
        mongoClient,
        transaction,
        providerDetails: { val_id: valId },
        now,
      });
      return { transaction, paid: settlement.paid, verified: true };
    } catch (error) {
      if (error?.status !== 409 && error?.code !== 11000) {
        throw error;
      }
      const current = await db.collection("transactions").findOne({
        _id: transaction._id,
        status: "Paid",
      });
      return {
        transaction: current ?? transaction,
        paid: Boolean(current),
        verified: true,
      };
    }
  }

  if (terminalProviderStatuses.has(status)) {
    const updated = await markTransactionFailed(db, transaction, status, now);
    return {
      transaction: updated ?? transaction,
      paid: updated?.status === "Paid",
      verified: true,
    };
  }

  return { transaction, paid: false, verified: false };
}

function parsePaginationQuery(req) {
  const input = {
    page: req.query.page,
    limit: req.query.limit,
    status: req.query.status,
    q: req.query.q,
  };
  const parsed = transactionPageSchema.safeParse(input);
  if (!parsed.success) {
    throw new HttpError(400, "Invalid transaction filters.", z.flattenError(parsed.error));
  }
  return parsed.data;
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function toPerson(user) {
  return user ? { name: displayName(user), email: user.email ?? "" } : null;
}

async function withPeople(db, transactions) {
  const users = await usersById(
    db,
    transactions.flatMap((item) => [item.customerId, item.managerId]),
  );
  return transactions.map((item) => ({
    ...toTransactionDTO(item),
    customer: toPerson(users.get(item.customerId)),
    manager: toPerson(users.get(item.managerId)),
  }));
}

/** Matches a transaction id, or a customer by name or email. */
async function transactionSearch(db, q) {
  const regex = { $regex: escapeRegex(q), $options: "i" };
  const customers = await db
    .collection("user")
    .find({ $or: [{ name: regex }, { email: regex }] })
    .toArray();
  return {
    $or: [
      { transactionId: regex },
      { customerId: { $in: customers.map((user) => user._id.toString()) } },
    ],
  };
}

async function paginatedTransactions(db, filter, page, limit, people = false) {
  const collection = db.collection("transactions");
  const [items, total] = await Promise.all([
    collection
      .find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .toArray(),
    collection.countDocuments(filter),
  ]);
  return {
    items: people ? await withPeople(db, items) : items.map(toTransactionDTO),
    total,
    page,
    totalPages: Math.ceil(total / limit),
  };
}

async function paymentHistorySummary(db, transactionFilter, bookingFilter) {
  const [paid] = await db
    .collection("transactions")
    .aggregate([
      { $match: { ...transactionFilter, status: "Paid" } },
      {
        $group: {
          _id: null,
          received: { $sum: "$amount" },
          successfulTransactions: { $sum: 1 },
        },
      },
    ])
    .toArray();
  const awaitingFilter = {
    ...bookingFilter,
    status: "Completed",
    paymentStatus: { $ne: "Paid" },
  };
  const [awaiting] = await db
    .collection("bookings")
    .aggregate([
      { $match: awaitingFilter },
      {
        $group: {
          _id: null,
          count: { $sum: 1 },
          total: { $sum: "$totalAmount" },
        },
      },
    ])
    .toArray();
  return {
    received: paid?.received ?? 0,
    successfulTransactions: paid?.successfulTransactions ?? 0,
    awaitingCount: awaiting?.count ?? 0,
    awaitingTotal: awaiting?.total ?? 0,
  };
}

async function paginatedAwaitingBookings(db, filter, page, limit) {
  const bookingFilter = {
    ...filter,
    status: "Completed",
    paymentStatus: { $ne: "Paid" },
  };
  const collection = db.collection("bookings");
  const [items, total, [totals]] = await Promise.all([
    collection
      .find(bookingFilter)
      .sort({ completedAt: -1, createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .toArray(),
    collection.countDocuments(bookingFilter),
    collection
      .aggregate([
        { $match: bookingFilter },
        { $group: { _id: null, amount: { $sum: "$totalAmount" } } },
      ])
      .toArray(),
  ]);
  return {
    items: items.map(toBookingDTO),
    total,
    totalAmount: totals?.amount ?? 0,
    page,
    totalPages: Math.ceil(total / limit),
  };
}

async function transactionDetails(db, transaction) {
  const booking = ObjectId.isValid(transaction.bookingId)
    ? await db
        .collection("bookings")
        .findOne({ _id: new ObjectId(transaction.bookingId) })
    : null;
  const [withNames] = await withPeople(db, [transaction]);
  return { ...withNames, booking: booking ? toBookingDTO(booking) : null };
}

export function createPaymentsRouter({
  db,
  mongoClient,
  config,
  clientOrigin,
  verifyJwt,
  fetchImpl = fetch,
  clock = () => new Date(),
}) {
  const router = Router();

  router.post(
    "/init",
    verifyJwt,
    requireRole("customer"),
    validateBody(paymentInitSchema),
    async (req, res) => {
      requireGateway(config);
      const bookingId = req.validatedBody.bookingId;
      const booking = await db.collection("bookings").findOne({
        _id: new ObjectId(bookingId),
        customerId: req.user.id,
      });
      if (!booking) {
        throw new HttpError(404, "Booking not found.");
      }
      if (booking.status !== "Completed") {
        throw new HttpError(409, "Only completed bookings can be paid.");
      }
      if (booking.paymentStatus === "Paid") {
        throw new HttpError(409, "This booking has already been paid.");
      }
      if (moneyInMinorUnits(booking.totalAmount) === null) {
        throw new HttpError(
          400,
          "This booking total cannot be represented in BDT minor units.",
        );
      }

      const now = clock();
      const cutoff = new Date(now.getTime() - paymentWindowMs);
      const transactions = db.collection("transactions");
      const existing = await transactions.findOne(
        {
          bookingId,
          status: "Pending",
          createdAt: { $gte: cutoff },
        },
        { sort: { createdAt: -1 } },
      );
      if (existing?.gatewayUrl) {
        return res.json({
          success: true,
          data: { gatewayUrl: existing.gatewayUrl },
        });
      }
      if (existing) {
        throw new HttpError(409, "The payment session is still being prepared. Try again shortly.");
      }

      await transactions.updateMany(
        {
          bookingId,
          status: "Pending",
          createdAt: { $lt: cutoff },
        },
        {
          $set: {
            status: "Failed",
            failureReason: "expired",
            updatedAt: now,
          },
        },
      );

      const customer = await db.collection("user").findOne(
        { _id: new ObjectId(req.user.id) },
        { projection: { name: 1, email: 1, phone: 1, address: 1, city: 1 } },
      );
      const customerDetails = paymentCustomerSchema.safeParse({
        name: customer?.name || customer?.email,
        email: customer?.email,
        phone: customer?.phone,
        address: customer?.address || booking.location,
        city: customer?.city,
      });
      if (!customerDetails.success) {
        throw new HttpError(
          400,
          "Add a valid name, email, and phone number to your account before paying.",
          z.flattenError(customerDetails.error),
        );
      }

      const transaction = {
        bookingId,
        customerId: booking.customerId,
        managerId: booking.managerId,
        amount: booking.totalAmount,
        currency: paymentCurrency,
        method: "SSLCommerz",
        status: "Pending",
        transactionId: transactionId(),
        createdAt: now,
        updatedAt: now,
      };

      try {
        const inserted = await transactions.insertOne(transaction);
        transaction._id = inserted.insertedId;
      } catch (error) {
        if (error?.code !== 11000) {
          throw error;
        }
        const concurrent = await transactions.findOne({
          bookingId,
          status: "Pending",
          createdAt: { $gte: cutoff },
        });
        if (concurrent?.gatewayUrl) {
          return res.json({
            success: true,
            data: { gatewayUrl: concurrent.gatewayUrl },
          });
        }
        throw new HttpError(409, "A payment session is already being prepared.");
      }

      try {
        const gatewayUrl = await startGatewaySession(
          fetchImpl,
          config,
          transaction,
          customerDetails.data,
        );
        const savedSession = await transactions.updateOne(
          { _id: transaction._id, status: "Pending" },
          { $set: { gatewayUrl, updatedAt: clock() } },
        );
        if (savedSession.matchedCount !== 1) {
          throw new HttpError(409, "The payment session is no longer available.");
        }
        return res.status(201).json({
          success: true,
          data: { gatewayUrl },
        });
      } catch (error) {
        await transactions.updateOne(
          { _id: transaction._id, status: "Pending" },
          {
            $set: {
              status: "Failed",
              failureReason: "initialization_failed",
              updatedAt: clock(),
            },
          },
        );
        throw error;
      }
    },
  );

  for (const callbackType of ["success", "fail", "cancel"]) {
    router.post(`/${callbackType}`, async (req, res) => {
      const result = await processCallback({
        db,
        mongoClient,
        config,
        fetchImpl,
        callbackType,
        body: req.body,
        now: clock(),
      });
      return resultRedirect(
        res,
        clientOrigin,
        result.transaction,
        result.paid ? "success" : "failed",
      );
    });
  }

  router.post("/ipn", async (req, res) => {
    const result = await processCallback({
      db,
      mongoClient,
      config,
      fetchImpl,
      callbackType: "ipn",
      body: req.body,
      now: clock(),
    });
    if (!result.verified) {
      return res.status(400).json({
        success: false,
        message: "The payment notification could not be verified.",
      });
    }
    return res.json({
      success: true,
      data: { status: result.paid ? "Paid" : "Failed" },
    });
  });

  return router;
}

export function createCustomerPaymentsRouter({ db, verifyJwt }) {
  const router = Router();
  router.use(verifyJwt, requireRole("customer"));

  router.get("/", async (req, res) => {
    const { page, limit, status, q } = parsePaginationQuery(req);
    const filter = { customerId: req.user.id };
    if (status) filter.status = status;
    if (q) filter.transactionId = { $regex: escapeRegex(q), $options: "i" };
    res.json({
      success: true,
      data: await paginatedTransactions(db, filter, page, limit),
    });
  });

  router.get("/:transactionId", async (req, res) => {
    const transactionIdValue = req.params.transactionId;
    if (typeof transactionIdValue !== "string" || transactionIdValue.length > 50) {
      throw new HttpError(400, "Invalid transaction id.");
    }
    const transaction = await db.collection("transactions").findOne({
      transactionId: transactionIdValue,
      customerId: req.user.id,
    });
    if (!transaction) {
      throw new HttpError(404, "Payment transaction not found.");
    }
    res.json({ success: true, data: toTransactionDTO(transaction) });
  });

  return router;
}

export function createManagerPaymentsRouter({ db, verifyJwt }) {
  const router = Router();
  router.use(verifyJwt, requireRole("manager"));
  router.get("/", async (req, res) => {
    const { page, limit, status, q } = parsePaginationQuery(req);
    const filter = { managerId: req.user.id };
    if (status) filter.status = status;
    if (q) Object.assign(filter, await transactionSearch(db, q));
    res.json({
      success: true,
      data: await paginatedTransactions(db, filter, page, limit, true),
    });
  });
  router.get("/summary", async (req, res) => {
    res.json({
      success: true,
      data: await paymentHistorySummary(
        db,
        { managerId: req.user.id },
        { managerId: req.user.id },
      ),
    });
  });
  router.get("/awaiting", async (req, res) => {
    const { page, limit } = parsePaginationQuery(req);
    res.json({
      success: true,
      data: await paginatedAwaitingBookings(
        db,
        { managerId: req.user.id },
        page,
        limit,
      ),
    });
  });
  router.get("/:transactionId", async (req, res) => {
    const transactionIdValue = req.params.transactionId;
    if (typeof transactionIdValue !== "string" || transactionIdValue.length > 50) {
      throw new HttpError(400, "Invalid transaction id.");
    }
    const transaction = await db.collection("transactions").findOne({
      transactionId: transactionIdValue,
      managerId: req.user.id,
    });
    if (!transaction) throw new HttpError(404, "Payment transaction not found.");
    res.json({ success: true, data: await transactionDetails(db, transaction) });
  });
  return router;
}

export function createAdminTransactionsRouter({ db, verifyJwt }) {
  const router = Router();
  router.use(verifyJwt, requireRole("admin"));
  router.get("/summary", async (_req, res) => {
    res.json({
      success: true,
      data: await paymentHistorySummary(db, {}, {}),
    });
  });
  router.get("/awaiting", async (req, res) => {
    const { page, limit } = parsePaginationQuery(req);
    res.json({
      success: true,
      data: await paginatedAwaitingBookings(db, {}, page, limit),
    });
  });
  router.get("/:transactionId", async (req, res) => {
    const transactionIdValue = req.params.transactionId;
    if (typeof transactionIdValue !== "string" || transactionIdValue.length > 50) {
      throw new HttpError(400, "Invalid transaction id.");
    }
    const transaction = await db.collection("transactions").findOne({
      transactionId: transactionIdValue,
    });
    if (!transaction) throw new HttpError(404, "Payment transaction not found.");
    res.json({ success: true, data: await transactionDetails(db, transaction) });
  });
  router.get("/", async (req, res) => {
    const { page, limit, status, q } = parsePaginationQuery(req);
    const filter = {};
    if (status) {
      filter.status = status;
    }
    if (q) Object.assign(filter, await transactionSearch(db, q));
    res.json({
      success: true,
      data: await paginatedTransactions(db, filter, page, limit, true),
    });
  });
  return router;
}
