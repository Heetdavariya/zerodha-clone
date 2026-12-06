const rateLimit = require("express-rate-limit");

function createLimiter({ windowMs, max, message }) {
  return rateLimit({
    windowMs,
    max: process.env.NODE_ENV === "test" ? Number(process.env.TEST_RATE_LIMIT_MAX || max) : max,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message },
    skip: () => process.env.DISABLE_RATE_LIMIT === "true",
  });
}

const authLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 25,
  message: "Too many authentication attempts. Please try again later.",
});

const passwordChangeLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: "Too many password change attempts. Please try again later.",
});

const adminBootstrapLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: "Too many admin setup attempts. Please try again later.",
});

const aiLimiter = createLimiter({
  windowMs: 60 * 1000,
  max: 20,
  message: "Too many AI requests. Please wait a minute before trying again.",
});

module.exports = {
  authLimiter,
  passwordChangeLimiter,
  adminBootstrapLimiter,
  aiLimiter,
};
