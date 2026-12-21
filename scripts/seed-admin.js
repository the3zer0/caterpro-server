import { loadConfig } from "../src/config.js";
import { connectDatabase } from "../src/db.js";

async function seedAdmin() {
  const config = loadConfig();
  if (!config.adminEmail) {
    throw new Error("Set ADMIN_EMAIL to the registered user's email.");
  }

  const { client, db } = await connectDatabase(
    config.mongoUri,
    config.mongoDb,
  );
  try {
    const result = await db.collection("user").updateOne(
      { email: config.adminEmail },
      { $set: { role: "admin", isActive: true } },
      { collation: { locale: "en", strength: 2 } },
    );
    if (result.matchedCount !== 1) {
      throw new Error(
        `No registered user was found for ADMIN_EMAIL=${config.adminEmail}.`,
      );
    }
    console.info(`Promoted ${config.adminEmail} to admin.`);
  } finally {
    await client.close();
  }
}

seedAdmin().catch((error) => {
  console.error("Unable to seed the first admin:", error);
  process.exitCode = 1;
});
