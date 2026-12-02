const path = require("path");
const dotenv = require("dotenv");

// Loads node-learning/.env into process.env. Does not override variables
// already set by the host (Render, Railway, Vercel).
dotenv.config({
  path: path.join(__dirname, "..", "..", ".env"),
  quiet: true,
});
