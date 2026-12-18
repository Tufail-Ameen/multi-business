const { MongoClient } = require("mongodb");
const { runMigrations } = require("./database");
const {
  syncDiskProductImagesToMongo,
} = require("../modules/catalog/productImage");

async function connectDatabase() {
  if (globalThis.__invoiceDb) return globalThis.__invoiceDb;

  const uri = process.env.MONGODB_URI;
  if (!uri || uri.includes("<db_password>")) {
    throw new Error("Set a valid MONGODB_URI");
  }

  const mongoClient = new MongoClient(uri);
  console.log("Connecting to MongoDB...");
  await mongoClient.connect();
  const db = mongoClient.db(process.env.MONGODB_DB || "InvoiceApp");
  await runMigrations(db, mongoClient);
  try {
    const synced = await syncDiskProductImagesToMongo(db);
    if (synced > 0) {
      console.log(`Synced ${synced} product image(s) from disk into MongoDB`);
    }
  } catch (error) {
    console.warn("Product image disk sync skipped:", error.message);
  }
  globalThis.__invoiceDb = { db, mongoClient };
  return globalThis.__invoiceDb;
}

module.exports = { connectDatabase };
