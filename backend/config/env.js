const WEAK_SECRET_PATTERNS = new Set([
  "your_super_secret_jwt_key_change_this_in_production",
  "your_super_secret_jwt_key",
  "secret",
  "changeme",
  "jwt_secret",
  "admin_setup_key_2024",
]);

function parseOrigins(raw) {
  if (!raw || typeof raw !== "string") return [];
  return raw
    .split(",")
    .map((o) => o.trim().replace(/\/+$/, ""))
    .filter(Boolean);
}

function validateEnv(env = process.env) {
  const nodeEnv = env.NODE_ENV || "development";
  const isProd = nodeEnv === "production";
  const isTest = nodeEnv === "test";

  const errors = [];

  if (!env.MONGO_URI || !String(env.MONGO_URI).trim()) {
    errors.push("MONGO_URI is required.");
  }

  const jwtSecret = env.JWT_SECRET ? String(env.JWT_SECRET).trim() : "";
  const minSecretLen = isProd ? 32 : 16;
  if (!jwtSecret) {
    errors.push("JWT_SECRET is required.");
  } else if (WEAK_SECRET_PATTERNS.has(jwtSecret.toLowerCase())) {
    errors.push("JWT_SECRET must not use a placeholder or example secret.");
  } else if (jwtSecret.length < minSecretLen) {
    errors.push(`JWT_SECRET must be at least ${minSecretLen} characters in ${nodeEnv} mode.`);
  }

  const configuredOrigins = [
    ...parseOrigins(env.FRONTEND_URL),
    ...parseOrigins(env.FRONTEND_URLS),
  ];

  const devDefaults = !isProd
    ? ["http://localhost:5173", "http://localhost:3000", "http://127.0.0.1:5173"]
    : [];

  const allowedOrigins = Array.from(new Set([...devDefaults, ...configuredOrigins]));

  if (isProd && allowedOrigins.length === 0) {
    errors.push("FRONTEND_URL (or FRONTEND_URLS) must be configured in production.");
  }

  const port = Number(env.PORT || 3002);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    errors.push("PORT must be a valid TCP port (1-65535).");
  }

  if (env.ADMIN_SETUP_KEY !== undefined && String(env.ADMIN_SETUP_KEY).trim() !== "") {
    const setupKey = String(env.ADMIN_SETUP_KEY).trim();
    if (WEAK_SECRET_PATTERNS.has(setupKey.toLowerCase()) || setupKey.length < 24) {
      errors.push("ADMIN_SETUP_KEY, when set, must be a high-entropy secret of at least 24 characters.");
    }
  }

  if (errors.length > 0) {
    const err = new Error(`Invalid environment configuration:\n- ${errors.join("\n- ")}`);
    err.code = "ENV_VALIDATION_ERROR";
    throw err;
  }

  return {
    nodeEnv,
    isProd,
    isTest,
    port,
    mongoUri: String(env.MONGO_URI).trim(),
    jwtSecret,
    allowedOrigins,
    adminSetupKey: env.ADMIN_SETUP_KEY ? String(env.ADMIN_SETUP_KEY).trim() : "",
    geminiApiKey: env.GEMINI_API_KEY ? String(env.GEMINI_API_KEY).trim() : "",
  };
}

module.exports = { validateEnv, parseOrigins };
