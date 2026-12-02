const { AppError } = require("../../shared/errors");
const { parseContact } = require("../../shared/validation");
const { nextTenantId } = require("../../db/database");
const {
  escapeRegex,
  parseListPagination,
  paginateFind,
} = require("../../shared/pagination");

function readContact(value, { required = false } = {}) {
  const parsed = parseContact(value, { required });
  if (!parsed.ok) {
    throw new AppError(400, "VALIDATION_ERROR", parsed.error);
  }
  return parsed.value;
}

function registerClientRoutes({
  app,
  db,
  AppError,
  tenantRoute,
  requirePermission,
  tenantScope,
}) {
  app.get(
    "/clients",
    ...tenantRoute,
    requirePermission("clients.view"),
    async (req, res, next) => {
      try {
        const filter = { ...tenantScope(req) };
        const q = String(req.query.q || req.query.search || "").trim();
        if (q) {
          const rx = { $regex: escapeRegex(q), $options: "i" };
          filter.$or = [
            { name: rx },
            { phone: rx },
            { area: rx },
            { address: rx },
            { city: rx },
            { country: rx },
          ];
        }
        const paging = parseListPagination(req.query, {
          defaultLimit: 50,
          maxLimit: 500,
        });
        const { rows, pagination } = await paginateFind(
          db.collection("clients"),
          filter,
          { ...paging, sort: { name: 1 } }
        );
        res.json({ clients: rows, pagination });
      } catch (error) {
        next(error);
      }
    }
  );

  app.get(
    "/clients/:id",
    ...tenantRoute,
    requirePermission("clients.view"),
    async (req, res, next) => {
      try {
        const client = await db.collection("clients").findOne({
          id: Number(req.params.id),
          ...tenantScope(req),
        });
        if (!client) {
          throw new AppError(404, "CLIENT_NOT_FOUND", "Client not found");
        }
        res.json(client);
      } catch (error) {
        next(error);
      }
    }
  );

  app.post(
    "/clients",
    ...tenantRoute,
    requirePermission("clients.create"),
    async (req, res, next) => {
      try {
        const client = {
          id: await nextTenantId(db, "clients", req.tenant.businessId),
          ...tenantScope(req),
          name: req.body.name,
          phone: readContact(req.body.phone) ?? "",
          area: req.body.area ?? "",
          address: req.body.address,
          city: req.body.city,
          country: req.body.country,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        await db.collection("clients").insertOne(client);
        res.status(201).json(client);
      } catch (error) {
        next(error);
      }
    }
  );

  app.put(
    "/clients/:id",
    ...tenantRoute,
    requirePermission("clients.update"),
    async (req, res, next) => {
      try {
        const filter = {
          id: Number(req.params.id),
          ...tenantScope(req),
        };
        const result = await db.collection("clients").updateOne(filter, {
          $set: {
            name: req.body.name,
            phone: readContact(req.body.phone) ?? "",
            area: req.body.area ?? "",
            address: req.body.address,
            city: req.body.city,
            country: req.body.country,
            updatedAt: new Date(),
          },
          $unset: { email: "", code: "" },
        });
        if (!result.matchedCount) {
          throw new AppError(404, "CLIENT_NOT_FOUND", "Client not found");
        }
        res.json(await db.collection("clients").findOne(filter));
      } catch (error) {
        next(error);
      }
    }
  );

  app.delete(
    "/clients/:id",
    ...tenantRoute,
    requirePermission("clients.delete"),
    async (req, res, next) => {
      try {
        const result = await db.collection("clients").deleteOne({
          id: Number(req.params.id),
          ...tenantScope(req),
        });
        if (!result.deletedCount) {
          throw new AppError(404, "CLIENT_NOT_FOUND", "Client not found");
        }
        res.json({ message: "Client deleted", id: Number(req.params.id) });
      } catch (error) {
        next(error);
      }
    }
  );
}

module.exports = { registerClientRoutes };
