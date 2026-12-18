require("./config/env");

const { createApp } = require("./app");
const { connectDatabase } = require("./db/connection");

async function createServerApp() {
  if (globalThis.__invoiceApp) return globalThis.__invoiceApp;
  const ctx = await connectDatabase();
  globalThis.__invoiceApp = createApp(ctx);
  return globalThis.__invoiceApp;
}

async function start() {
  const app = await createServerApp();
  const host = process.env.HOST || "0.0.0.0";
  const port = Number(process.env.PORT || 5001);
  app.listen(port, host, () => {
    console.log(`Secure multi-tenant server running on http://${host}:${port}`);
  });
}

if (require.main === module) {
  start().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

module.exports = { createServerApp, start };
