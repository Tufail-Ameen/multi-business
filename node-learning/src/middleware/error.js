const { TokenError } = require("../shared/auth");
const { AppError } = require("../shared/errors");

function notFound(_req, _res, next) {
  next(new AppError(404, "ROUTE_NOT_FOUND", "Route not found"));
}

function errorHandler(error, _req, res, _next) {
  if (error instanceof TokenError) {
    res.status(401).json({
      error: { code: error.code, message: error.message, details: {} },
    });
    return;
  }
  if (error instanceof SyntaxError && error.status === 400 && "body" in error) {
    res.status(400).json({
      error: {
        code: "INVALID_JSON",
        message: "Request body contains invalid JSON",
        details: {},
      },
    });
    return;
  }

  const status = error.status || 500;
  if (status >= 500) console.error(error);
  res.status(status).json({
    error: {
      code: error.code || "INTERNAL_SERVER_ERROR",
      message:
        status >= 500 ? "An unexpected server error occurred" : error.message,
      details: error.details || {},
    },
  });
}

module.exports = { notFound, errorHandler };
