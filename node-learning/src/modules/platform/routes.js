const { hashPassword } = require("../../shared/auth");
const { parseListPagination, paginateFind } = require("../../shared/pagination");
const {
  newId,
  createUniqueSlug,
  seedSystemRolesForBusiness,
  ensureBusinessSettings,
} = require("../../db/database");
const {
  normalizeEmail,
  validateEmail,
  publicBusiness,
} = require("../auth/identity");

function registerPlatformRoutes({
  app,
  db,
  mongoClient,
  AppError,
  authenticate,
  requirePlatformAdmin,
}) {
  app.get(
    "/platform/businesses",
    authenticate,
    requirePlatformAdmin,
    async (req, res, next) => {
      try {
        const paging = parseListPagination(req.query);
        const { rows, pagination } = await paginateFind(
          db.collection("businesses"),
          {},
          { ...paging, sort: { createdAt: -1 } }
        );
        res.json({
          data: {
            businesses: rows.map((business) => publicBusiness(business, null)),
            pagination,
          },
        });
      } catch (error) {
        next(error);
      }
    }
  );

  app.post(
    "/platform/businesses",
    authenticate,
    requirePlatformAdmin,
    async (req, res, next) => {
      const session = mongoClient.startSession();
      try {
        if (typeof req.body.name !== "string" || !req.body.name.trim()) {
          throw new AppError(
            400,
            "VALIDATION_ERROR",
            "Business name is required"
          );
        }

        let business;
        await session.withTransaction(async () => {
          let owner = null;
          if (req.body.ownerUserId) {
            owner = await db.collection("users").findOne(
              {
                id: req.body.ownerUserId,
                isPlatformAdmin: false,
                status: "active",
              },
              { session }
            );
            if (!owner) {
              throw new AppError(
                400,
                "INVALID_OWNER",
                "Active non-platform owner user was not found"
              );
            }
          } else if (req.body.ownerEmail) {
            const ownerEmail = normalizeEmail(req.body.ownerEmail);
            const ownerFirstName =
              typeof req.body.ownerFirstName === "string"
                ? req.body.ownerFirstName.trim()
                : "";
            const ownerLastName =
              typeof req.body.ownerLastName === "string"
                ? req.body.ownerLastName.trim()
                : "";
            const ownerPassword = req.body.ownerPassword;

            if (!validateEmail(ownerEmail) || !ownerFirstName || !ownerLastName) {
              throw new AppError(
                400,
                "VALIDATION_ERROR",
                "ownerEmail, ownerFirstName, and ownerLastName are required"
              );
            }
            if (typeof ownerPassword !== "string" || ownerPassword.length < 8) {
              throw new AppError(
                400,
                "WEAK_PASSWORD",
                "Owner password must be at least 8 characters long"
              );
            }

            owner = await db
              .collection("users")
              .findOne({ email: ownerEmail }, { session });
            if (owner?.isPlatformAdmin) {
              throw new AppError(
                400,
                "INVALID_OWNER",
                "Platform administrators cannot own a business"
              );
            }
            if (!owner) {
              owner = {
                id: newId(),
                firstName: ownerFirstName,
                lastName: ownerLastName,
                email: ownerEmail,
                passwordHash: await hashPassword(ownerPassword),
                isPlatformAdmin: false,
                status: "active",
                createdAt: new Date(),
                updatedAt: new Date(),
              };
              await db.collection("users").insertOne(owner, { session });
            }
          }

          business = {
            id: newId(),
            name: req.body.name.trim(),
            slug: await createUniqueSlug(db, req.body.name, { session }),
            status: "active",
            ownerUserId: owner ? owner.id : null,
            createdAt: new Date(),
            updatedAt: new Date(),
          };

          await db.collection("businesses").insertOne(business, { session });
          const rolesBySlug = await seedSystemRolesForBusiness(
            db,
            business.id,
            { session }
          );
          await ensureBusinessSettings(db, business.id, { session });
          if (owner) {
            const existingMembership = await db
              .collection("business_memberships")
              .findOne(
                { userId: owner.id, businessId: business.id },
                { session }
              );
            if (!existingMembership) {
              await db.collection("business_memberships").insertOne(
                {
                  id: newId(),
                  userId: owner.id,
                  businessId: business.id,
                  roleId: rolesBySlug.business_owner.id,
                  createdAt: new Date(),
                  updatedAt: new Date(),
                },
                { session }
              );
            }
          }
        });

        res.status(201).json({ data: { business: publicBusiness(business) } });
      } catch (error) {
        next(error);
      } finally {
        await session.endSession();
      }
    }
  );

  app.patch(
    "/platform/businesses/:id",
    authenticate,
    requirePlatformAdmin,
    async (req, res, next) => {
      const session = mongoClient.startSession();
      try {
        const allowedStatuses = ["active", "suspended"];
        if (
          req.body.status !== undefined &&
          !allowedStatuses.includes(req.body.status)
        ) {
          throw new AppError(
            400,
            "INVALID_STATUS",
            `status must be one of: ${allowedStatuses.join(", ")}`
          );
        }

        let business;
        await session.withTransaction(async () => {
          business = await db
            .collection("businesses")
            .findOne({ id: req.params.id }, { session });
          if (!business) {
            throw new AppError(404, "BUSINESS_NOT_FOUND", "Business not found");
          }

          const changes = { updatedAt: new Date() };
          if (typeof req.body.name === "string" && req.body.name.trim()) {
            changes.name = req.body.name.trim();
            changes.slug = await createUniqueSlug(db, changes.name, {
              session,
              excludeId: business.id,
            });
          }
          if (req.body.status !== undefined) changes.status = req.body.status;

          if (req.body.ownerUserId !== undefined) {
            const owner = await db.collection("users").findOne(
              {
                id: req.body.ownerUserId,
                isPlatformAdmin: false,
                status: "active",
              },
              { session }
            );
            if (!owner) {
              throw new AppError(
                400,
                "INVALID_OWNER",
                "Active non-platform owner user was not found"
              );
            }
            const role = await db
              .collection("roles")
              .findOne(
                { businessId: business.id, slug: "business_owner" },
                { session }
              );
            await db.collection("business_memberships").updateOne(
              { userId: owner.id, businessId: business.id },
              {
                $setOnInsert: {
                  id: newId(),
                  userId: owner.id,
                  businessId: business.id,
                  roleId: role.id,
                  createdAt: new Date(),
                },
                $set: { roleId: role.id, updatedAt: new Date() },
              },
              { upsert: true, session }
            );
            changes.ownerUserId = owner.id;
          }

          await db
            .collection("businesses")
            .updateOne({ id: business.id }, { $set: changes }, { session });
          business = { ...business, ...changes };
        });

        res.json({ data: { business: publicBusiness(business) } });
      } catch (error) {
        next(error);
      } finally {
        await session.endSession();
      }
    }
  );
}

module.exports = { registerPlatformRoutes };
