import assert from "node:assert/strict";
import test from "node:test";
import { ObjectId } from "mongodb";
import { startAuthServer } from "../test-support/auth-server.js";

const categoryId = new ObjectId();
const managerId = new ObjectId();
const packageId = new ObjectId();

function createPublicDatabase({ emptyPackages = false, emptyReviews = false } = {}) {
  const packageDocument = {
    _id: packageId,
    name: "Wedding table",
    description: "Seasonal dishes for a gathering.",
    categoryId,
    images: ["https://images.unsplash.com/catering"],
    pricePerPerson: 900,
    minGuests: 12,
    availability: "available",
    extraInfo: "",
    menuItems: [],
    status: "published",
    managerId: managerId.toString(),
    createdAt: new Date("2025-01-01T00:00:00.000Z"),
  };
  const featuredReview = {
    _id: new ObjectId(),
    name: "A guest",
    image: "",
    rating: 5,
    comment: "The service was thoughtful.",
    status: "approved",
    isFeatured: true,
    email: "private@example.test",
    createdAt: new Date("2025-01-02T00:00:00.000Z"),
  };
  let lastPackageFilter;
  let lastSort;
  let lastSkip;
  let lastLimit;

  const packages = {
    find(filter) {
      lastPackageFilter = filter;
      return {
        sort(sort) {
          lastSort = sort;
          return {
            skip(skip) {
              lastSkip = skip;
              return {
                limit(limit) {
                  lastLimit = limit;
                  return {
                    toArray: async () =>
                      emptyPackages ? [] : [packageDocument],
                  };
                },
              };
            },
            limit(limit) {
              lastLimit = limit;
              return {
                toArray: async () =>
                  emptyPackages ? [] : [packageDocument],
              };
            },
          };
        },
      };
    },
    countDocuments: async () => (emptyPackages ? 0 : 11),
    findOne: async (filter) =>
      !emptyPackages &&
      filter._id.equals(packageId) &&
      filter.status === "published"
        ? packageDocument
        : null,
  };

  return {
    getQueryState() {
      return {
        filter: lastPackageFilter,
        sort: lastSort,
        skip: lastSkip,
        limit: lastLimit,
      };
    },
    db: {
      collection(name) {
        if (name === "categories") {
          return {
            find: () => ({
              sort: () => ({ toArray: async () => [] }),
              toArray: async () => [{ _id: categoryId, name: "Celebrations" }],
            }),
            findOne: async (filter) => {
              if (filter.slug === "celebrations" || filter._id?.equals(categoryId)) {
                return {
                  _id: categoryId,
                  name: "Celebrations",
                  slug: "celebrations",
                  image: "https://images.unsplash.com/category",
                  icon: "Sparkles",
                };
              }
              return null;
            },
          };
        }
        if (name === "packages") {
          return packages;
        }
        if (name === "user") {
          return {
            findOne: async ({ _id }) =>
              _id.equals(managerId)
                ? {
                    _id: managerId,
                    name: "Business owner",
                    image: "",
                    businessName: "Gather & Co.",
                    businessDescription: "Local catering team.",
                    businessImage: "",
                    email: "private@example.test",
                    role: "manager",
                  }
                : null,
          };
        }
        if (name === "reviews") {
          return {
            find: (filter) => ({
              sort: () => ({
                limit: () => ({
                  toArray: async () =>
                  !emptyReviews &&
                  filter.status === "approved" &&
                  filter.isFeatured
                      ? [
                          featuredReview,
                          {
                            ...featuredReview,
                            _id: new ObjectId(),
                            rating: 7,
                          },
                        ]
                      : [],
                }),
              }),
            }),
          };
        }
        throw new Error(`Unexpected collection: ${name}`);
      },
    },
  };
}

async function requestJson(url) {
  const response = await fetch(url);
  return { response, body: await response.json() };
}

test("public catalog validates filters and exposes only live package fields", async (t) => {
  const mock = createPublicDatabase();
  const api = await startAuthServer(mock.db);
  t.after(api.close);

  const response = await requestJson(
    `${api.baseUrl}/api/packages?q=${encodeURIComponent("[wedding]")}&category=celebrations&minPrice=500&maxPrice=1200&sort=price_asc&page=2&limit=5`,
  );
  assert.equal(response.response.status, 200);
  assert.deepEqual(Object.keys(response.body).sort(), [
    "items",
    "page",
    "total",
    "totalPages",
  ]);
  assert.equal(response.body.total, 11);
  assert.equal(response.body.page, 2);
  assert.equal(response.body.totalPages, 3);
  assert.equal(response.body.items[0].id, packageId.toString());
  assert.equal("managerId" in response.body.items[0], false);
  assert.equal("status" in response.body.items[0], false);

  const query = mock.getQueryState();
  assert.equal(query.filter.status, "published");
  assert.equal(query.filter.availability, "available");
  assert.ok(query.filter.categoryId.equals(categoryId));
  assert.equal(query.filter.pricePerPerson.$gte, 500);
  assert.equal(query.filter.pricePerPerson.$lte, 1200);
  assert.equal(query.filter.name.$regex.source, "\\[wedding\\]");
  assert.equal(response.body.items[0].categoryName, "Celebrations");
  assert.deepEqual(query.sort, { pricePerPerson: 1, createdAt: -1 });
  assert.equal(query.skip, 5);
  assert.equal(query.limit, 5);

  const invalid = await requestJson(
    `${api.baseUrl}/api/packages?minPrice=1000&maxPrice=500`,
  );
  assert.equal(invalid.response.status, 400);
  assert.equal(invalid.body.success, false);
  assert.equal(typeof invalid.body.message, "string");
});

test("public package details and featured reviews omit private fields", async (t) => {
  const mock = createPublicDatabase();
  const api = await startAuthServer(mock.db);
  t.after(api.close);

  const detail = await requestJson(
    `${api.baseUrl}/api/packages/${packageId.toString()}`,
  );
  assert.equal(detail.response.status, 200);
  assert.equal(detail.body.data.category.name, "Celebrations");
  assert.equal(detail.body.data.manager.name, "Gather & Co.");
  assert.equal("email" in detail.body.data.manager, false);
  assert.equal("managerId" in detail.body.data, false);

  const reviews = await requestJson(`${api.baseUrl}/api/reviews/featured`);
  assert.equal(reviews.response.status, 200);
  assert.equal(reviews.body.data.length, 1);
  assert.equal(reviews.body.data[0].rating, 5);
  assert.equal("email" in reviews.body.data[0], false);
});

test("empty catalog and review collections return real empty responses", async (t) => {
  const mock = createPublicDatabase({
    emptyPackages: true,
    emptyReviews: true,
  });
  const api = await startAuthServer(mock.db);
  t.after(api.close);

  const packages = await requestJson(`${api.baseUrl}/api/packages`);
  assert.equal(packages.response.status, 200);
  assert.deepEqual(packages.body, {
    items: [],
    total: 0,
    page: 1,
    totalPages: 0,
  });

  const reviews = await requestJson(`${api.baseUrl}/api/reviews/featured`);
  assert.equal(reviews.response.status, 200);
  assert.deepEqual(reviews.body, { success: true, data: [] });
});
