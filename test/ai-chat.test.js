import assert from "node:assert/strict";
import test from "node:test";
import { ObjectId } from "mongodb";
import { conversationDetails, extractChatDetails } from "../src/routes/ai-chat.js";
import { startAuthServer } from "../test-support/auth-server.js";

function createChatDb({
  packageDocuments = [],
  category = null,
  user = null,
} = {}) {
  let packageFilter;
  const packageCollection = {
    find(filter) {
      packageFilter = filter;
      return {
        sort() {
          return this;
        },
        limit(limit) {
          this.maxResults = limit;
          return this;
        },
        toArray: async function toArray() {
          return packageDocuments.slice(0, this.maxResults ?? 8);
        },
      };
    },
  };
  const categoryCollection = {
    findOne: async () => category,
    find: () => ({ toArray: async () => (category ? [category] : []) }),
  };

  return {
    getPackageFilter: () => packageFilter,
    db: {
      collection(name) {
        if (name === "packages") return packageCollection;
        if (name === "categories") return categoryCollection;
        if (name === "user") {
          return {
            findOne: async ({ _id }) =>
              user && user._id.toString() === _id.toString() ? user : null,
          };
        }
        return {};
      },
    },
  };
}

async function postChat(api, messages, headers = {}) {
  return fetch(`${api.baseUrl}/api/ai/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify({ messages }),
  });
}

test("extracts budget and guest count for the recommended per-person ceiling", () => {
  const details = extractChatDetails(
    "Birthday for 80 guests, 40,000 BDT, vegetarian menu",
  );
  assert.deepEqual(details, {
    guestCount: 80,
    budget: 40_000,
    eventType: "birthday",
    foodPreferences: ["vegetarian"],
  });
  assert.equal(Math.floor(details.budget / details.guestCount), 500);
});

test("follow-up messages keep earlier guest count and budget", () => {
  const details = conversationDetails([
    { role: "user", content: "Wedding for 80 guests, 40,000 BDT" },
    { role: "assistant", content: "Here is one option." },
    { role: "user", content: "Make it 100 guests please" },
  ]);
  assert.equal(details.guestCount, 100);
  assert.equal(details.budget, 40_000);
  assert.equal(details.eventType, "wedding");
});

test("AI chat only sends eligible database packages and server-calculated totals", async (t) => {
  const categoryId = new ObjectId();
  const packageId = new ObjectId();
  const category = { _id: categoryId, name: "Birthday Catering" };
  const fixtures = createChatDb({
    category,
    packageDocuments: [
      {
        _id: packageId,
        name: "Garden Birthday Menu",
        categoryId,
        pricePerPerson: 500,
        minGuests: 30,
        menuItems: [
          {
            foodCategory: "Main Course",
            name: "Vegetarian rice bowl",
          },
        ],
      },
    ],
  });
  let modelRequest;
  const api = await startAuthServer(fixtures.db, {
    chatConfig: { model: "test-model" },
    chatGenerateContent: async (request) => {
      modelRequest = request;
      return { text: `Garden Birthday Menu (${packageId}) fits.` };
    },
  });
  t.after(api.close);

  const response = await postChat(api, [
    { role: "user", content: "Birthday for 80 guests, 40,000 BDT, vegetarian" },
  ]);
  assert.equal(response.status, 200);
  const payload = await response.json();
  const filter = fixtures.getPackageFilter();
  assert.equal(filter.status, "published");
  assert.equal(filter.availability, "available");
  assert.equal(filter.minGuests.$lte, 80);
  assert.equal(filter.pricePerPerson.$lte, 500);
  assert.equal(filter.categoryId, categoryId);
  assert.equal(filter.$and.length, 1);
  assert.equal(modelRequest.model, "test-model");
  assert.match(modelRequest.config.systemInstruction, /maxPricePerPerson":500/);
  assert.match(modelRequest.config.systemInstruction, /"estimatedTotal":40000/);
  assert.deepEqual(payload.packages, [
    {
      id: packageId.toString(),
      name: "Garden Birthday Menu",
      category: "Birthday Catering",
      pricePerPerson: 500,
      minGuests: 30,
      menuSummary: ["Main Course: Vegetarian rice bowl"],
      estimatedTotal: 40_000,
    },
  ]);
  assert.equal(payload.reply, `Garden Birthday Menu (${packageId}) fits.`);
});

test("chat works without Gemini credentials and enforces the anonymous rate limit", async (t) => {
  const userId = new ObjectId();
  const fixtures = createChatDb({
    user: {
      _id: userId,
      email: `${userId.toString()}@example.test`,
      role: "customer",
      isActive: true,
    },
  });
  const api = await startAuthServer(fixtures.db);
  t.after(api.close);
  const messages = [{ role: "user", content: "Suggest a catering package" }];

  for (let attempt = 0; attempt < 10; attempt += 1) {
    const response = await postChat(api, messages);
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.ok(payload.reply.length > 0);
    assert.deepEqual(payload.packages, []);
  }

  const limitedResponse = await postChat(api, messages);
  assert.equal(limitedResponse.status, 429);
  assert.ok(Number(limitedResponse.headers.get("retry-after")) > 0);

  const token = await api.createToken(userId.toString(), "customer");
  const authenticatedResponse = await postChat(api, messages, {
    Authorization: `Bearer ${token}`,
  });
  assert.equal(authenticatedResponse.status, 200);
});

test("provider timeouts and safety blocks return friendly replies with package data", async (t) => {
  const cases = [
    {
      name: "provider error",
      timeoutMs: 100,
      generate: async () => {
        throw new Error("provider unavailable");
      },
      expected: /live chat/i,
    },
    {
      name: "timeout",
      timeoutMs: 10,
      generate: ({ config }) =>
        new Promise((_, reject) => {
          config.abortSignal.addEventListener(
            "abort",
            () => reject(new Error("aborted")),
            { once: true },
          );
        }),
      expected: /live chat/i,
    },
    {
      name: "safety block",
      timeoutMs: 100,
      generate: async () => ({
        promptFeedback: { blockReason: "SAFETY" },
      }),
      expected: /please rephrase/i,
    },
  ];

  for (const testCase of cases) {
    const api = await startAuthServer(createChatDb().db, {
      chatConfig: { model: "test-model", timeoutMs: testCase.timeoutMs },
      chatGenerateContent: testCase.generate,
    });
    t.after(api.close);
    const response = await postChat(api, [
      { role: "user", content: "How do payments work?" },
    ]);
    assert.equal(response.status, 200, testCase.name);
    const payload = await response.json();
    assert.match(payload.reply, testCase.expected, testCase.name);
    assert.deepEqual(payload.packages, []);
  }
});
