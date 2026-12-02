const crypto = require("crypto");
const { PLATFORM_MANAGE_BUSINESSES } = require("../../shared/permissions");

function getJwtSecrets(overrides = {}) {
  const accessSecret =
    overrides.accessSecret ||
    process.env.JWT_ACCESS_SECRET ||
    process.env.JWT_SECRET;
  const refreshSecret =
    overrides.refreshSecret ||
    process.env.JWT_REFRESH_SECRET ||
    process.env.JWT_SECRET;

  if ((!accessSecret || !refreshSecret) && process.env.NODE_ENV === "production") {
    throw new Error(
      "JWT_ACCESS_SECRET and JWT_REFRESH_SECRET are required in production"
    );
  }

  if (!accessSecret || !refreshSecret) {
    const temporarySecret = crypto.randomBytes(32).toString("hex");
    console.warn(
      "JWT secrets are not set. Tokens will become invalid when the server restarts."
    );
    return {
      accessSecret: accessSecret || temporarySecret,
      refreshSecret: refreshSecret || temporarySecret,
    };
  }

  return { accessSecret, refreshSecret };
}

function normalizeEmail(value) {
  return String(value || "").trim().toLowerCase();
}

function validateEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function publicBusiness(business, role) {
  return {
    id: business.id,
    name: business.name,
    slug: business.slug,
    status: business.status,
    role: role
      ? {
          id: role.id,
          name: role.name,
          slug: role.slug,
        }
      : null,
  };
}

async function getPlatformRole(db, user) {
  if (!user.isPlatformAdmin) return null;

  if (user.platformRoleId) {
    const role = await db.collection("roles").findOne({
      id: user.platformRoleId,
      businessId: null,
    });
    if (role) return role;
  }

  return db.collection("roles").findOne({
    businessId: null,
    permissions: PLATFORM_MANAGE_BUSINESSES,
  });
}

async function getMembershipContext(db, userId, businessId) {
  const membership = await db
    .collection("business_memberships")
    .findOne({ userId, businessId });
  if (!membership) return null;

  const [business, role] = await Promise.all([
    db.collection("businesses").findOne({ id: businessId }),
    db.collection("roles").findOne({
      id: membership.roleId,
      businessId,
    }),
  ]);

  if (!business || !role) return null;
  return { membership, business, role };
}

async function getActiveOwnerContext(db, userId) {
  const memberships = await db
    .collection("business_memberships")
    .find({ userId })
    .toArray();

  for (const membership of memberships) {
    const context = await getMembershipContext(
      db,
      userId,
      membership.businessId
    );
    if (context && context.business.status === "active") return context;
  }

  return null;
}

async function buildUserResponse(db, user, activeBusinessId) {
  if (user.isPlatformAdmin) {
    const role = await getPlatformRole(db, user);
    const business = activeBusinessId
      ? await db.collection("businesses").findOne({ id: activeBusinessId })
      : null;

    return {
      id: user.id,
      firstName: user.firstName,
      lastName: user.lastName,
      fullName: `${user.firstName} ${user.lastName}`.trim(),
      email: user.email,
      status: user.status,
      isPlatformAdmin: true,
      permissions: role ? role.permissions : [],
      role: role
        ? { id: role.id, name: role.name, slug: role.slug }
        : null,
      activeBusinessId: activeBusinessId || null,
      businesses: business ? [publicBusiness(business, role)] : [],
    };
  }

  const memberships = await db
    .collection("business_memberships")
    .find({ userId: user.id })
    .toArray();
  const businesses = [];
  let activeRole = null;

  for (const membership of memberships) {
    const [business, role] = await Promise.all([
      db.collection("businesses").findOne({ id: membership.businessId }),
      db.collection("roles").findOne({
        id: membership.roleId,
        businessId: membership.businessId,
      }),
    ]);
    if (!business || !role) continue;
    businesses.push(publicBusiness(business, role));
    if (business.id === activeBusinessId) activeRole = role;
  }

  return {
    id: user.id,
    firstName: user.firstName,
    lastName: user.lastName,
    fullName: `${user.firstName} ${user.lastName}`.trim(),
    email: user.email,
    status: user.status,
    isPlatformAdmin: false,
    permissions: activeRole ? activeRole.permissions : [],
    role: activeRole
      ? {
          id: activeRole.id,
          name: activeRole.name,
          slug: activeRole.slug,
        }
      : null,
    activeBusinessId: activeBusinessId || null,
    businesses,
  };
}

module.exports = {
  getJwtSecrets,
  normalizeEmail,
  validateEmail,
  publicBusiness,
  getPlatformRole,
  getMembershipContext,
  getActiveOwnerContext,
  buildUserResponse,
};
