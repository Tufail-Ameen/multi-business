const {
  PLATFORM_MANAGE_BUSINESSES,
  hashPassword,
  verifyPassword,
  verifyJwt,
  hashToken,
  issueTokens,
} = require("../../shared/auth");
const {
  newId,
  createUniqueSlug,
  seedSystemRolesForBusiness,
  ensureBusinessSettings,
} = require("../../db/database");
const {
  normalizeEmail,
  validateEmail,
  buildUserResponse,
  getActiveOwnerContext,
  getPlatformRole,
  getMembershipContext,
} = require("./identity");

function registerAuthRoutes({ app, db, mongoClient, secrets, AppError, authenticate }) {
  app.post("/register", async (req, res, next) => {
    const session = mongoClient.startSession();
    try {
      const { firstName, lastName, businessName, password } = req.body;
      const email = normalizeEmail(req.body.email);
      const missingFields = ["firstName", "lastName", "businessName", "password"]
        .filter(
          (field) =>
            typeof req.body[field] !== "string" || !req.body[field].trim()
        );
      if (!email) missingFields.push("email");

      if (missingFields.length) {
        throw new AppError(400, "VALIDATION_ERROR", "All fields are required", {
          missingFields,
        });
      }
      if (!validateEmail(email)) {
        throw new AppError(
          400,
          "INVALID_EMAIL",
          "A valid email address is required"
        );
      }
      if (password.length < 8) {
        throw new AppError(
          400,
          "WEAK_PASSWORD",
          "Password must be at least 8 characters long"
        );
      }

      let user;
      let business;
      let role;
      let tokens;

      await session.withTransaction(async () => {
        const existingUser = await db
          .collection("users")
          .findOne({ email }, { session });
        if (existingUser) {
          throw new AppError(
            409,
            "EMAIL_ALREADY_REGISTERED",
            "Email is already registered"
          );
        }

        user = {
          id: newId(),
          firstName: firstName.trim(),
          lastName: lastName.trim(),
          email,
          passwordHash: await hashPassword(password),
          isPlatformAdmin: false,
          status: "active",
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        business = {
          id: newId(),
          name: businessName.trim(),
          slug: await createUniqueSlug(db, businessName, { session }),
          status: "active",
          ownerUserId: user.id,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        await db.collection("users").insertOne(user, { session });
        await db.collection("businesses").insertOne(business, { session });
        const rolesBySlug = await seedSystemRolesForBusiness(db, business.id, {
          session,
        });
        role = rolesBySlug.business_owner;
        const membership = {
          id: newId(),
          userId: user.id,
          businessId: business.id,
          roleId: role.id,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        await db
          .collection("business_memberships")
          .insertOne(membership, { session });
        await ensureBusinessSettings(db, business.id, { session });
        tokens = await issueTokens({
          db,
          user,
          activeBusinessId: business.id,
          accessSecret: secrets.accessSecret,
          refreshSecret: secrets.refreshSecret,
          session,
        });
      });

      const responseUser = await buildUserResponse(db, user, business.id);
      res.status(201).json({ data: { user: responseUser, tokens } });
    } catch (error) {
      if (error.code === 11000) {
        next(
          new AppError(
            409,
            "DUPLICATE_VALUE",
            "Email or business slug is already in use"
          )
        );
      } else {
        next(error);
      }
    } finally {
      await session.endSession();
    }
  });

  app.post("/login", async (req, res, next) => {
    try {
      const email = normalizeEmail(req.body.email);
      const password = req.body.password;
      if (!email || typeof password !== "string" || !password) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          "Email and password are required"
        );
      }

      const user = await db.collection("users").findOne({ email });
      if (!user || !(await verifyPassword(password, user.passwordHash))) {
        throw new AppError(
          401,
          "INVALID_CREDENTIALS",
          "Invalid email or password"
        );
      }
      if (user.status !== "active") {
        throw new AppError(403, "USER_SUSPENDED", "User account is suspended");
      }

      let activeBusinessId = null;
      if (!user.isPlatformAdmin) {
        const context = await getActiveOwnerContext(db, user.id);
        if (!context) {
          throw new AppError(
            403,
            "BUSINESS_SUSPENDED",
            "No active business is available for this user"
          );
        }
        activeBusinessId = context.business.id;
      } else {
        const platformRole = await getPlatformRole(db, user);
        if (
          !platformRole ||
          !platformRole.permissions.includes(PLATFORM_MANAGE_BUSINESSES)
        ) {
          throw new AppError(
            403,
            "PLATFORM_ACCESS_DENIED",
            "Platform administrator permission is missing"
          );
        }
      }

      const tokens = await issueTokens({
        db,
        user,
        activeBusinessId,
        accessSecret: secrets.accessSecret,
        refreshSecret: secrets.refreshSecret,
      });
      const responseUser = await buildUserResponse(db, user, activeBusinessId);
      res.json({ data: { user: responseUser, tokens } });
    } catch (error) {
      next(error);
    }
  });

  app.get("/auth/me", authenticate, async (req, res, next) => {
    try {
      if (req.auth.activeBusinessId) {
        const business = await db
          .collection("businesses")
          .findOne({ id: req.auth.activeBusinessId });
        if (!business || business.status !== "active") {
          throw new AppError(
            403,
            "BUSINESS_SUSPENDED",
            "Active business is unavailable"
          );
        }
      }

      const user = await buildUserResponse(
        db,
        req.auth.user,
        req.auth.activeBusinessId
      );
      res.json({ data: { user } });
    } catch (error) {
      next(error);
    }
  });

  app.post("/auth/refresh", async (req, res, next) => {
    const session = mongoClient.startSession();
    try {
      const refreshToken = req.body.refreshToken;
      if (!refreshToken) {
        throw new AppError(
          400,
          "REFRESH_TOKEN_REQUIRED",
          "refreshToken is required"
        );
      }

      const payload = verifyJwt(
        refreshToken,
        secrets.refreshSecret,
        "refresh"
      );
      let user;
      let tokens;

      await session.withTransaction(async () => {
        const storedToken = await db.collection("refresh_tokens").findOne(
          {
            id: payload.jti,
            userId: payload.userId,
            tokenHash: hashToken(refreshToken),
            revokedAt: null,
            expiresAt: { $gt: new Date() },
          },
          { session }
        );
        if (!storedToken) {
          throw new AppError(
            401,
            "INVALID_REFRESH_TOKEN",
            "Refresh token is invalid or has been revoked"
          );
        }

        user = await db
          .collection("users")
          .findOne({ id: payload.userId }, { session });
        if (!user || user.status !== "active") {
          throw new AppError(
            403,
            "USER_SUSPENDED",
            "User account is unavailable"
          );
        }

        if (payload.activeBusinessId) {
          const business = await db.collection("businesses").findOne(
            { id: payload.activeBusinessId, status: "active" },
            { session }
          );
          if (!business) {
            throw new AppError(
              403,
              "BUSINESS_SUSPENDED",
              "Active business is unavailable"
            );
          }
          if (
            !user.isPlatformAdmin &&
            !(await db.collection("business_memberships").findOne(
              { userId: user.id, businessId: business.id },
              { session }
            ))
          ) {
            throw new AppError(
              403,
              "BUSINESS_ACCESS_DENIED",
              "Business membership is required"
            );
          }
        }

        await db
          .collection("refresh_tokens")
          .updateOne(
            { id: storedToken.id, revokedAt: null },
            { $set: { revokedAt: new Date() } },
            { session }
          );
        tokens = await issueTokens({
          db,
          user,
          activeBusinessId: payload.activeBusinessId,
          accessSecret: secrets.accessSecret,
          refreshSecret: secrets.refreshSecret,
          session,
        });
      });

      const responseUser = await buildUserResponse(
        db,
        user,
        payload.activeBusinessId
      );
      res.json({ data: { user: responseUser, tokens } });
    } catch (error) {
      next(error);
    } finally {
      await session.endSession();
    }
  });

  app.post("/auth/logout", authenticate, async (req, res, next) => {
    try {
      const refreshToken = req.body.refreshToken;
      if (refreshToken) {
        const payload = verifyJwt(
          refreshToken,
          secrets.refreshSecret,
          "refresh"
        );
        if (payload.userId !== req.auth.user.id) {
          throw new AppError(
            403,
            "TOKEN_OWNER_MISMATCH",
            "Refresh token belongs to another user"
          );
        }
        await db.collection("refresh_tokens").updateOne(
          {
            id: payload.jti,
            userId: req.auth.user.id,
            tokenHash: hashToken(refreshToken),
          },
          { $set: { revokedAt: new Date() } }
        );
      } else {
        await db.collection("refresh_tokens").updateMany(
          { userId: req.auth.user.id, revokedAt: null },
          { $set: { revokedAt: new Date() } }
        );
      }

      res.json({ data: { message: "Logged out successfully" } });
    } catch (error) {
      next(error);
    }
  });

  app.post("/auth/switch-business", authenticate, async (req, res, next) => {
    try {
      const businessId = req.body.businessId;
      if (typeof businessId !== "string" || !businessId) {
        throw new AppError(
          400,
          "BUSINESS_ID_REQUIRED",
          "businessId is required"
        );
      }

      const business = await db
        .collection("businesses")
        .findOne({ id: businessId });
      if (!business) {
        throw new AppError(404, "BUSINESS_NOT_FOUND", "Business not found");
      }
      if (business.status !== "active") {
        throw new AppError(403, "BUSINESS_SUSPENDED", "Business is suspended");
      }
      if (
        !req.auth.user.isPlatformAdmin &&
        !(await getMembershipContext(db, req.auth.user.id, businessId))
      ) {
        throw new AppError(
          403,
          "BUSINESS_ACCESS_DENIED",
          "You do not have access to this business"
        );
      }
      if (req.auth.user.isPlatformAdmin) {
        const platformRole = await getPlatformRole(db, req.auth.user);
        if (
          !platformRole ||
          !platformRole.permissions.includes(PLATFORM_MANAGE_BUSINESSES)
        ) {
          throw new AppError(
            403,
            "PLATFORM_ACCESS_DENIED",
            "Explicit platform.manage_businesses permission is required"
          );
        }
      }

      const tokens = await issueTokens({
        db,
        user: req.auth.user,
        activeBusinessId: businessId,
        accessSecret: secrets.accessSecret,
        refreshSecret: secrets.refreshSecret,
      });
      const user = await buildUserResponse(db, req.auth.user, businessId);
      res.json({ data: { user, tokens } });
    } catch (error) {
      next(error);
    }
  });
}

module.exports = { registerAuthRoutes };
