const { verifyJwt } = require("../shared/auth");
const {
  PLATFORM_MANAGE_BUSINESSES,
  hasBusinessPermission,
} = require("../shared/permissions");
const {
  getPlatformRole,
  getMembershipContext,
} = require("../modules/auth/identity");

function createTenantMiddleware({ db, secrets, AppError }) {
  const authenticate = async (req, _res, next) => {
    try {
      const authorization = req.headers.authorization;
      if (!authorization || !authorization.startsWith("Bearer ")) {
        throw new AppError(
          401,
          "AUTHENTICATION_REQUIRED",
          "A valid Bearer access token is required"
        );
      }

      const payload = verifyJwt(
        authorization.slice(7),
        secrets.accessSecret,
        "access"
      );
      const user = await db
        .collection("users")
        .findOne({ id: payload.userId });

      if (!user) {
        throw new AppError(401, "INVALID_TOKEN", "Authentication token is invalid");
      }
      if (user.status !== "active") {
        throw new AppError(403, "USER_SUSPENDED", "User account is suspended");
      }
      if (user.isPlatformAdmin !== (payload.isPlatformAdmin === true)) {
        throw new AppError(401, "INVALID_TOKEN", "Authentication token is invalid");
      }

      req.auth = {
        user,
        activeBusinessId: payload.activeBusinessId || null,
        token: payload,
      };
      next();
    } catch (error) {
      next(error);
    }
  };

  const resolveTenant = async (req, _res, next) => {
    try {
      const requestedBusinessId =
        req.headers["x-business-id"] || req.auth.activeBusinessId;

      if (!requestedBusinessId) {
        throw new AppError(
          400,
          "BUSINESS_CONTEXT_REQUIRED",
          "X-Business-Id is required"
        );
      }
      if (requestedBusinessId !== req.auth.activeBusinessId) {
        throw new AppError(
          403,
          "BUSINESS_ACCESS_DENIED",
          "Switch to this business before accessing its data"
        );
      }

      const business = await db
        .collection("businesses")
        .findOne({ id: requestedBusinessId });
      if (!business) {
        throw new AppError(404, "BUSINESS_NOT_FOUND", "Business not found");
      }
      if (business.status !== "active") {
        throw new AppError(403, "BUSINESS_SUSPENDED", "Business is suspended");
      }

      let role = null;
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
      } else {
        const context = await getMembershipContext(
          db,
          req.auth.user.id,
          requestedBusinessId
        );
        if (!context) {
          throw new AppError(
            403,
            "BUSINESS_ACCESS_DENIED",
            "You do not have access to this business"
          );
        }
        role = context.role;
      }

      req.tenant = { business, businessId: business.id, role };
      next();
    } catch (error) {
      next(error);
    }
  };

  const requirePermission = (permission) => (req, _res, next) => {
    if (permission === PLATFORM_MANAGE_BUSINESSES) {
      next(
        new AppError(
          403,
          "PLATFORM_ACCESS_DENIED",
          "Platform administrator access is required"
        )
      );
      return;
    }

    // Platform admins may read tenant data after switch; writes still need membership role.
    if (req.auth.user.isPlatformAdmin && permission.endsWith(".view")) {
      next();
      return;
    }

    const permissions = req.tenant.role ? req.tenant.role.permissions : [];
    if (!hasBusinessPermission(permissions, permission)) {
      next(
        new AppError(
          403,
          "PERMISSION_DENIED",
          `Permission '${permission}' is required`
        )
      );
      return;
    }
    next();
  };

  /** Always scope tenant queries to the verified business — never trust body.businessId. */
  const tenantScope = (req) => ({ businessId: req.tenant.businessId });

  const requirePlatformAdmin = async (req, _res, next) => {
    try {
      if (!req.auth.user.isPlatformAdmin) {
        throw new AppError(
          403,
          "PLATFORM_ACCESS_DENIED",
          "Platform administrator access is required"
        );
      }

      const role = await getPlatformRole(db, req.auth.user);
      if (
        !role ||
        !Array.isArray(role.permissions) ||
        !role.permissions.includes(PLATFORM_MANAGE_BUSINESSES)
      ) {
        throw new AppError(
          403,
          "PLATFORM_ACCESS_DENIED",
          "Explicit platform.manage_businesses permission is required"
        );
      }

      req.auth.platformRole = role;
      next();
    } catch (error) {
      next(error);
    }
  };

  const tenantRoute = [authenticate, resolveTenant];

  return {
    authenticate,
    resolveTenant,
    requirePermission,
    requirePlatformAdmin,
    tenantScope,
    tenantRoute,
  };
}

module.exports = { createTenantMiddleware };
