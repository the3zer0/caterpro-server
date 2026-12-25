import { Router } from "express";
import { toBookingDTO } from "./bookings.js";

const confirmedStatuses = ["Confirmed", "Preparation", "In Progress"];
const awaitingPaymentFilter = {
  status: "Completed",
  paymentStatus: { $ne: "Paid" },
};

async function bookingCounts(db, filter) {
  const [result] = await db
    .collection("bookings")
    .aggregate([
      { $match: filter },
      {
        $group: {
          _id: null,
          totalBookings: { $sum: 1 },
          pendingBookings: {
            $sum: { $cond: [{ $eq: ["$status", "Pending"] }, 1, 0] },
          },
          confirmedBookings: {
            $sum: { $cond: [{ $in: ["$status", confirmedStatuses] }, 1, 0] },
          },
          completedBookings: {
            $sum: { $cond: [{ $eq: ["$status", "Completed"] }, 1, 0] },
          },
        },
      },
    ])
    .toArray();
  return (
    result ?? {
      totalBookings: 0,
      pendingBookings: 0,
      confirmedBookings: 0,
      completedBookings: 0,
    }
  );
}

async function paidTransactionTotals(db, filter) {
  const [result] = await db
    .collection("transactions")
    .aggregate([
      { $match: { ...filter, status: "Paid" } },
      {
        $group: {
          _id: null,
          revenue: { $sum: "$amount" },
          successfulTransactions: { $sum: 1 },
        },
      },
    ])
    .toArray();
  return result ?? { revenue: 0, successfulTransactions: 0 };
}

export async function monthlyRevenue(db, filter, now) {
  const firstMonth = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1),
  );
  const nextMonth = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1),
  );
  const rows = await db
    .collection("transactions")
    .aggregate([
      {
        $match: {
          ...filter,
          status: "Paid",
          paidAt: { $gte: firstMonth, $lt: nextMonth },
        },
      },
      {
        $group: {
          _id: {
            $dateToString: {
              format: "%Y-%m",
              date: "$paidAt",
              timezone: "UTC",
            },
          },
          revenue: { $sum: "$amount" },
          transactions: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ])
    .toArray();
  const revenueByMonth = new Map(
    rows.map(({ _id, ...row }) => [_id, row]),
  );
  return Array.from({ length: 12 }, (_, index) => {
    const date = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11 + index, 1),
    );
    const month = date.toISOString().slice(0, 7);
    const row = revenueByMonth.get(month);
    return {
      month,
      revenue: row?.revenue ?? 0,
      transactions: row?.transactions ?? 0,
    };
  });
}

async function bookingDistribution(db, filter) {
  const rows = await db
    .collection("bookings")
    .aggregate([
      { $match: filter },
      { $group: { _id: "$status", bookings: { $sum: 1 } } },
      { $sort: { bookings: -1, _id: 1 } },
    ])
    .toArray();
  return rows.map(({ _id, bookings }) => ({ status: _id, bookings }));
}

async function popularPackages(db, filter) {
  const rows = await db
    .collection("bookings")
    .aggregate([
      { $match: filter },
      {
        $group: {
          _id: "$packageSnapshot.packageId",
          name: { $first: "$packageSnapshot.name" },
          bookings: { $sum: 1 },
        },
      },
      { $sort: { bookings: -1, name: 1 } },
      { $limit: 5 },
    ])
    .toArray();
  return rows.map(({ _id, ...row }) => ({ packageId: _id, ...row }));
}

async function sumBookingAmounts(db, filter) {
  const [result] = await db
    .collection("bookings")
    .aggregate([
      { $match: filter },
      { $group: { _id: null, amount: { $sum: "$totalAmount" }, count: { $sum: 1 } } },
    ])
    .toArray();
  return result ?? { amount: 0, count: 0 };
}

async function countDocumentsByAggregation(collection, filter) {
  const [result] = await collection
    .aggregate([{ $match: filter }, { $count: "total" }])
    .toArray();
  return result?.total ?? 0;
}

async function recentBookings(db, filter, limit = 5) {
  const items = await db
    .collection("bookings")
    .find(filter)
    .sort({ createdAt: -1 })
    .limit(limit)
    .toArray();
  return items.map(toBookingDTO);
}

async function awaitingPaymentBookings(db, filter, limit = 5) {
  const [result] = await db
    .collection("bookings")
    .aggregate([
      { $match: { ...filter, ...awaitingPaymentFilter } },
      {
        $facet: {
          items: [{ $sort: { createdAt: -1 } }, { $limit: limit }],
          summary: [
            {
              $group: {
                _id: null,
                amount: { $sum: "$totalAmount" },
                count: { $sum: 1 },
              },
            },
          ],
        },
      },
    ])
    .toArray();
  const summary = result?.summary?.[0] ?? { amount: 0, count: 0 };
  return {
    ...summary,
    items: (result?.items ?? []).map(toBookingDTO),
  };
}

async function bookingsPerManager(db) {
  return db
    .collection("bookings")
    .aggregate([
      { $match: { managerId: { $exists: true, $ne: null } } },
      { $group: { _id: "$managerId", bookings: { $sum: 1 } } },
      { $sort: { bookings: -1, _id: 1 } },
      {
        $lookup: {
          from: "user",
          let: { managerId: { $toString: "$_id" } },
          pipeline: [
            {
              $addFields: {
                stringId: { $toString: "$_id" },
              },
            },
            {
              $match: {
                $expr: { $eq: ["$stringId", "$$managerId"] },
              },
            },
            {
              $project: {
                _id: 0,
                name: 1,
                businessName: 1,
              },
            },
          ],
          as: "manager",
        },
      },
      {
        $unwind: {
          path: "$manager",
          preserveNullAndEmptyArrays: true,
        },
      },
      {
        $project: {
          _id: 0,
          managerId: { $toString: "$_id" },
          managerName: {
            $cond: [
              { $gt: ["$manager.businessName", ""] },
              "$manager.businessName",
              { $ifNull: ["$manager.name", "Unknown manager"] },
            ],
          },
          bookings: 1,
        },
      },
    ])
    .toArray();
}

export function createCustomerDashboardRouter(db) {
  const router = Router();
  router.get("/", async (req, res) => {
    const filter = { customerId: req.user.id };
    const [bookings, paid, monthly, distribution, recent] = await Promise.all([
      bookingCounts(db, filter),
      paidTransactionTotals(db, { customerId: req.user.id }),
      monthlyRevenue(db, { customerId: req.user.id }, new Date()),
      bookingDistribution(db, filter),
      recentBookings(db, filter),
    ]);
    res.json({
      success: true,
      data: {
        role: "customer",
        stats: {
          totalBookings: bookings.totalBookings,
          pendingBookings: bookings.pendingBookings,
          confirmedBookings: bookings.confirmedBookings,
          completedBookings: bookings.completedBookings,
          totalPaid: paid.revenue,
        },
        bookingDistribution: distribution,
        monthlyPaid: monthly,
        recentBookings: recent,
      },
    });
  });
  return router;
}

export function createManagerDashboardRouter(db) {
  const router = Router();
  router.get("/", async (req, res) => {
    const userId = req.user.id;
    const bookingFilter = { managerId: userId };
    const [bookings, packageCount, paid, completedValue, monthly, distribution, popular, recent, awaiting] =
      await Promise.all([
        bookingCounts(db, bookingFilter),
        countDocumentsByAggregation(db.collection("packages"), {
          managerId: userId,
          status: { $ne: "archived" },
        }),
        paidTransactionTotals(db, { managerId: userId }),
        sumBookingAmounts(db, { managerId: userId, status: "Completed" }),
        monthlyRevenue(db, { managerId: userId }, new Date()),
        bookingDistribution(db, bookingFilter),
        popularPackages(db, bookingFilter),
        recentBookings(db, bookingFilter),
        awaitingPaymentBookings(db, { managerId: userId }),
      ]);
    res.json({
      success: true,
      data: {
        role: "manager",
        stats: {
          totalPackages: packageCount,
          totalBookings: bookings.totalBookings,
          bookingRequests: bookings.pendingBookings,
          confirmedBookings: bookings.confirmedBookings,
          completedBookings: bookings.completedBookings,
          totalRevenue: paid.revenue,
          revenueReceived: paid.revenue,
          successfulTransactions: paid.successfulTransactions,
          completedValue: completedValue.amount,
          completedAwaitingPayment: awaiting.count,
          awaitingPaymentTotal: awaiting.amount,
        },
        monthlyRevenue: monthly,
        bookingDistribution: distribution,
        popularPackages: popular,
        recentBookings: recent,
        awaitingPaymentBookings: awaiting.items,
      },
    });
  });
  return router;
}

export function createAdminDashboardRouter(db) {
  const router = Router();
  router.get("/", async (_req, res) => {
    const [userCounts, packageCount, bookings, paid, completedValue, monthly, distribution, popular, recent, awaiting, managerBookings] =
      await Promise.all([
        db
          .collection("user")
          .aggregate([
            {
              $group: {
                _id: "$role",
                users: { $sum: 1 },
              },
            },
          ])
          .toArray(),
        countDocumentsByAggregation(db.collection("packages"), {
          status: { $ne: "archived" },
        }),
        bookingCounts(db, {}),
        paidTransactionTotals(db, {}),
        sumBookingAmounts(db, { status: "Completed" }),
        monthlyRevenue(db, {}, new Date()),
        bookingDistribution(db, {}),
        popularPackages(db, {}),
        recentBookings(db, {}),
        awaitingPaymentBookings(db, {}),
        bookingsPerManager(db),
      ]);
    const usersByRole = new Map(userCounts.map((item) => [item._id, item.users]));
    res.json({
      success: true,
      data: {
        role: "admin",
        stats: {
          customers: usersByRole.get("customer") ?? 0,
          managers: usersByRole.get("manager") ?? 0,
          packages: packageCount,
          bookings: bookings.totalBookings,
          completedEvents: bookings.completedBookings,
          totalRevenue: paid.revenue,
          successfulTransactions: paid.successfulTransactions,
          completedValue: completedValue.amount,
          completedAwaitingPayment: awaiting.count,
          awaitingPaymentTotal: awaiting.amount,
        },
        monthlyRevenue: monthly,
        bookingDistribution: distribution,
        bookingsPerManager: managerBookings,
        popularPackages: popular,
        recentBookings: recent,
        awaitingPaymentBookings: awaiting.items,
      },
    });
  });
  return router;
}
