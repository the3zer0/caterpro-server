import { randomUUID } from "node:crypto";
import { loadConfig } from "../src/config.js";
import { connectDatabase } from "../src/db.js";
import { packageCreateSchema } from "../src/schemas/package.js";

/**
 * Adds a starter catalog for one existing manager.
 * Usage: DEMO_MANAGER_EMAIL=manager@example.com npm run seed:demo
 * Safe to run again: categories match by slug, packages by manager and name.
 * Existing packages, categories, bookings and users are never overwritten.
 */
const photo = (id) =>
  `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=1200&q=80`;

const photos = {
  weddingTable: photo("1519225421980-715cb0215aed"),
  marquee: photo("1464366400600-7168b8af9bc3"),
  balloons: photo("1530103862676-de8c9debad1d"),
  biryani: photo("1589302168068-964664d93dc0"),
  spicedRice: photo("1563379091339-03b21ab4a4f8"),
  curry: photo("1585937421612-70a008356fbe"),
  masala: photo("1565557623262-b51c2513a641"),
  conference: photo("1540575467063-178a50c2df87"),
  grill: photo("1555939594-58d7cb561ad1"),
  ribs: photo("1529193591184-b1d58069ecdd"),
  longTable: photo("1511795409834-ef04bbd61622"),
  grainBowl: photo("1546069901-ba9599a7e63c"),
  salad: photo("1512621776951-a57141f2eefd"),
  cake: photo("1578985545062-69928b1d9587"),
  samosa: photo("1601050690597-df0568f70950"),
  paneer: photo("1567188040759-fb8a883dc6d8"),
  snacks: photo("1606491956689-2ea866880c84"),
  mintDrink: photo("1513558161293-cdaf765ed2fd"),
  sharedLunch: photo("1528605248644-14dd04022da1"),
};

const categories = [
  ["wedding-catering", "Wedding Catering", "Full-service menus for receptions and wedding dinners.", photos.weddingTable],
  ["birthday-parties", "Birthday Parties", "Relaxed party food, snacks, and cake tables.", photos.balloons],
  ["corporate-events", "Corporate Events", "Working lunches, seminars, and office celebrations.", photos.conference],
  ["family-gatherings", "Family Gatherings", "Home-style dishes for reunions and family days.", photos.sharedLunch],
  ["cultural-celebrations", "Cultural Celebrations", "Traditional menus for festivals and ceremonies.", photos.curry],
  ["outdoor-events", "Outdoor Events", "Grills, live stations, and food that travels well.", photos.grill],
];

const item = (foodCategory, name, description, image = "") => ({
  id: randomUUID(),
  name,
  description,
  foodCategory,
  image,
});

const extraInfo =
  "Includes buffet setup, serving staff, and clean-up. Tell us about allergies or dietary needs in the booking instructions.";

const packages = [
  {
    category: "birthday-parties",
    name: "Birthday Joy Buffet",
    description:
      "A cheerful buffet of party favourites for children and adults, finished with a chocolate cake table.",
    images: [photos.balloons, photos.cake],
    pricePerPerson: 450,
    minGuests: 40,
    menuItems: [
      item("Appetizer", "Vegetable Samosa", "Crisp pastry with spiced potato and peas.", photos.samosa),
      item("Main Course", "Chicken Fried Rice", "Wok-tossed rice with chicken and egg.", photos.spicedRice),
      item("Side", "Garden Salad", "Fresh seasonal vegetables.", photos.salad),
      item("Dessert", "Chocolate Birthday Cake", "Layered chocolate cake, cut and served.", photos.cake),
      item("Beverage", "Mint Lemonade", "Fresh lime, mint, and ice.", photos.mintDrink),
    ],
  },
  {
    category: "birthday-parties",
    name: "Mini Party Snack Table",
    description:
      "An easy snack spread for smaller birthdays at home, the office, or a rooftop.",
    images: [photos.snacks, photos.samosa],
    pricePerPerson: 320,
    minGuests: 20,
    menuItems: [
      item("Appetizer", "Vegetable Samosa", "Served hot with tamarind chutney.", photos.samosa),
      item("Main Course", "Spiced Potato Buns", "Soft vegetarian buns with a warm potato filling.", photos.snacks),
      item("Dessert", "Cupcake Selection", "Vanilla and chocolate cupcakes."),
      item("Beverage", "Fresh Lime Soda", "Sweet, salted, or plain.", photos.mintDrink),
    ],
  },
  {
    category: "wedding-catering",
    name: "Royal Wedding Feast",
    description:
      "A traditional wedding dinner with kacchi biryani, rich curries, and a full dessert course.",
    images: [photos.weddingTable, photos.biryani, photos.marquee],
    pricePerPerson: 1450,
    minGuests: 100,
    menuItems: [
      item("Appetizer", "Chicken Reshmi Kebab", "Tender chicken grilled over charcoal.", photos.grill),
      item("Main Course", "Mutton Kacchi Biryani", "Slow-cooked mutton with fragrant rice.", photos.biryani),
      item("Main Course", "Chicken Roast", "Wedding-style roast in a creamy gravy.", photos.masala),
      item("Side", "Seasonal Salad", "Cucumber, tomato, carrot, and lemon.", photos.salad),
      item("Dessert", "Shahi Firni", "Chilled rice pudding with nuts."),
      item("Beverage", "Borhani", "Spiced yoghurt drink."),
    ],
  },
  {
    category: "wedding-catering",
    name: "Garden Reception Dinner",
    description:
      "An elegant plated-style menu for garden receptions, engagement dinners, and smaller weddings.",
    images: [photos.longTable, photos.marquee],
    pricePerPerson: 1100,
    minGuests: 60,
    menuItems: [
      item("Appetizer", "Grilled Paneer Tikka", "Vegetarian paneer with peppers and herbs.", photos.paneer),
      item("Main Course", "Butter Chicken with Naan", "Creamy tomato curry with fresh bread.", photos.masala),
      item("Main Course", "Vegetable Pulao", "Vegetarian rice with whole spices.", photos.spicedRice),
      item("Dessert", "Chocolate Celebration Cake", "Rich layered cake.", photos.cake),
      item("Beverage", "Mint Cooler", "Lime, mint, and sparkling water.", photos.mintDrink),
    ],
  },
  {
    category: "corporate-events",
    name: "Executive Seminar Lunch",
    description:
      "A punctual, well-presented lunch for seminars, training days, and board meetings.",
    images: [photos.conference, photos.grainBowl],
    pricePerPerson: 680,
    minGuests: 30,
    menuItems: [
      item("Main Course", "Grilled Chicken Grain Bowl", "Lean chicken, grains, and vegetables.", photos.grainBowl),
      item("Main Course", "Roasted Vegetable Bowl", "A filling vegetarian option.", photos.salad),
      item("Side", "Bread Basket", "Assorted warm breads."),
      item("Dessert", "Fruit Cup", "Seasonal cut fruit."),
      item("Beverage", "Tea and Coffee", "Served through the session."),
    ],
  },
  {
    category: "family-gatherings",
    name: "Family Table Classics",
    description:
      "Generous home-style curries, rice, and sides made for sharing around one table.",
    images: [photos.sharedLunch, photos.curry],
    pricePerPerson: 550,
    minGuests: 15,
    menuItems: [
      item("Main Course", "Homestyle Chicken Curry", "Slow-simmered chicken with potatoes.", photos.curry),
      item("Main Course", "Mixed Vegetable Curry", "Vegetarian curry with seasonal produce.", photos.masala),
      item("Side", "Steamed Rice and Dal", "Plain rice with lentils."),
      item("Dessert", "Mishti Doi", "Sweet set yoghurt."),
    ],
  },
  {
    category: "cultural-celebrations",
    name: "Festive Heritage Platter",
    description:
      "Traditional festival dishes for Pohela Boishakh, Eid gatherings, puja, and community programmes.",
    images: [photos.biryani, photos.snacks],
    pricePerPerson: 750,
    minGuests: 50,
    menuItems: [
      item("Appetizer", "Pitha Selection", "Seasonal rice cakes, sweet and savoury."),
      item("Main Course", "Beef Tehari", "Fragrant rice with tender beef.", photos.spicedRice),
      item("Main Course", "Vegetable Khichuri", "Comforting vegetarian rice and lentils."),
      item("Dessert", "Payesh", "Rice pudding with date molasses."),
      item("Beverage", "Borhani", "Spiced yoghurt drink."),
    ],
  },
  {
    category: "outdoor-events",
    name: "Open-Air BBQ Station",
    description:
      "A live charcoal grill with meats, vegetables, and salads for picnics, rooftops, and garden parties.",
    images: [photos.grill, photos.ribs],
    pricePerPerson: 890,
    minGuests: 35,
    menuItems: [
      item("Main Course", "Charcoal Chicken Skewers", "Marinated overnight and grilled to order.", photos.grill),
      item("Main Course", "Smoky Beef Ribs", "Slow-cooked with a house glaze.", photos.ribs),
      item("Side", "Grilled Vegetables", "Vegetarian peppers, corn, and mushrooms.", photos.paneer),
      item("Side", "Fresh Salad Bowl", "Leaves, chickpeas, and avocado.", photos.salad),
      item("Beverage", "Mint Lemonade", "Served ice cold.", photos.mintDrink),
    ],
  },
];

async function seedDemo() {
  const managerEmail = process.env.DEMO_MANAGER_EMAIL?.trim().toLowerCase();
  if (!managerEmail) {
    throw new Error("Set DEMO_MANAGER_EMAIL to a registered manager's email.");
  }
  const config = loadConfig();
  const { client, db } = await connectDatabase(config.mongoUri, config.mongoDb);
  try {
    const manager = await db
      .collection("user")
      .findOne(
        { email: managerEmail, role: "manager" },
        { collation: { locale: "en", strength: 2 } },
      );
    if (!manager) {
      throw new Error("No manager account uses DEMO_MANAGER_EMAIL.");
    }

    const now = Date.now();
    const categoryIds = new Map();
    for (const [slug, name, description, image] of categories) {
      await db.collection("categories").updateOne(
        { slug },
        {
          $setOnInsert: {
            name,
            slug,
            description,
            image,
            icon: "",
            createdAt: new Date(now),
            updatedAt: new Date(now),
          },
        },
        { upsert: true },
      );
      // Fill only missing pictures on categories that already exist.
      await db
        .collection("categories")
        .updateOne({ slug, image: { $in: [null, ""] } }, { $set: { image } });
      const category = await db.collection("categories").findOne({ slug });
      categoryIds.set(slug, category._id);
    }

    let added = 0;
    for (const [index, entry] of packages.entries()) {
      const { category, ...fields } = entry;
      const categoryId = categoryIds.get(category);
      const { categoryId: _checked, ...values } = packageCreateSchema.parse({
        ...fields,
        categoryId: categoryId.toString(),
        extraInfo,
        availability: "available",
        status: "published",
      });
      const createdAt = new Date(now - index * 60_000);
      const result = await db.collection("packages").updateOne(
        { managerId: manager._id.toString(), name: fields.name },
        { $setOnInsert: { ...values, categoryId, createdAt, updatedAt: createdAt } },
        { upsert: true },
      );
      added += result.upsertedCount;
    }
    console.info(
      `Catalog ready: ${categories.length} categories checked, ${added} packages added.`,
    );
  } finally {
    await client.close();
  }
}

seedDemo().catch((error) => {
  console.error("Unable to seed the demo catalog:", error.message);
  process.exitCode = 1;
});
