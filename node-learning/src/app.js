const express = require("express");
const cors = require("cors");
const { AppError } = require("./shared/errors");
const {
  getJwtSecrets,
  buildUserResponse,
  getMembershipContext,
  normalizeEmail,
  validateEmail,
} = require("./modules/auth/identity");
const { createTenantMiddleware } = require("./middleware/tenant");
const { notFound, errorHandler } = require("./middleware/error");
const { registerAuthRoutes } = require("./modules/auth/routes");
const { registerPlatformRoutes } = require("./modules/platform/routes");
const { registerClientRoutes } = require("./modules/clients/routes");
const { registerCatalogRoutes } = require("./modules/catalog/routes");
const { registerPurchaseRoutes } = require("./modules/purchases/routes");
const { registerInvoiceRoutes } = require("./modules/invoices/routes");
const { registerRateListRoutes } = require("./modules/rate-lists/routes");
const { registerOrderRoutes } = require("./modules/orders/routes");
const { registerTeamRoutes } = require("./modules/team/routes");
const { registerProductImageRoutes } = require("./modules/catalog/productImage");

function createApp({ db, mongoClient, jwtSecrets } = {}) {
  if (!db || !mongoClient) {
    throw new Error("createApp requires db and mongoClient");
  }

  const secrets = getJwtSecrets(jwtSecrets);
  const app = express();
  const allowedOrigins = (process.env.CORS_ORIGIN || "http://localhost:3000")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
  app.use(
    cors({
      origin:
        allowedOrigins.length <= 1
          ? allowedOrigins[0]
          : (origin, callback) => {
              if (!origin || allowedOrigins.includes(origin)) {
                callback(null, true);
                return;
              }
              callback(new Error("Not allowed by CORS"));
            },
      allowedHeaders: ["Content-Type", "Authorization", "X-Business-Id"],
    })
  );
  app.get("/health", (_req, res) => {
    res.json({ ok: true });
  });
  app.use((req, res, next) => {
    const isProductImage =
      req.method === "POST" && /\/products\/[^/]+\/image\/?$/.test(req.path);
    express.json({ limit: isProductImage ? "2mb" : "100kb" })(req, res, next);
  });
  registerProductImageRoutes(app, db);
  const {
    authenticate,
    requirePermission,
    requirePlatformAdmin,
    tenantScope,
    tenantRoute,
  } = createTenantMiddleware({ db, secrets, AppError });

  registerAuthRoutes({
    app,
    db,
    mongoClient,
    secrets,
    AppError,
    authenticate,
  });
  registerPlatformRoutes({
    app,
    db,
    mongoClient,
    AppError,
    authenticate,
    requirePlatformAdmin,
  });
  registerClientRoutes({
    app,
    db,
    AppError,
    tenantRoute,
    requirePermission,
    tenantScope,
  });

  registerCatalogRoutes({
    app,
    db,
    mongoClient,
    AppError,
    tenantRoute,
    requirePermission,
    tenantScope,
  });

  registerPurchaseRoutes({
    app,
    db,
    mongoClient,
    AppError,
    tenantRoute,
    requirePermission,
    tenantScope,
  });

  registerInvoiceRoutes({
    app,
    db,
    mongoClient,
    AppError,
    tenantRoute,
    requirePermission,
    tenantScope,
  });

  registerRateListRoutes({
    app,
    db,
    AppError,
    tenantRoute,
    requirePermission,
    tenantScope,
  });

  registerOrderRoutes({
    app,
    db,
    mongoClient,
    AppError,
    tenantRoute,
    requirePermission,
    tenantScope,
  });

  registerTeamRoutes({
    app,
    db,
    AppError,
    tenantRoute,
    requirePermission,
    normalizeEmail,
    validateEmail,
  });

  app.use(notFound);
  app.use(errorHandler);
  return app;
}

module.exports = {
  AppError,
  createApp,
  buildUserResponse,
  getMembershipContext,
};
