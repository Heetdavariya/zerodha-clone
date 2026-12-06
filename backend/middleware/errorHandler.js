function notFoundHandler(req, res) {
  res.status(404).json({ message: "Route not found." });
}

function errorHandler(err, req, res, _next) {
  if (res.headersSent) return;

  if (err.type === "entity.parse.failed") {
    return res.status(400).json({ message: "Malformed JSON request body." });
  }

  if (err.type === "entity.too.large") {
    return res.status(413).json({ message: "Request payload too large." });
  }

  if (err.name === "ValidationError") {
    const errors = {};
    for (const [field, detail] of Object.entries(err.errors || {})) {
      errors[field] = detail.message;
    }
    return res.status(400).json({
      message: Object.values(errors)[0] || "Validation failed.",
      errors,
    });
  }

  if (err.name === "CastError") {
    return res.status(400).json({ message: "Invalid identifier format." });
  }

  if (err.code === 11000) {
    return res.status(409).json({ message: "Duplicate record already exists." });
  }

  if (err.statusCode && err.statusCode >= 400 && err.statusCode < 500) {
    return res.status(err.statusCode).json({ message: err.message });
  }

  if (process.env.NODE_ENV !== "test") {
    console.error(`[${new Date().toISOString()}] Unhandled error on ${req.method} ${req.originalUrl}:`, err.message);
  }

  return res.status(500).json({ message: "Internal server error." });
}

module.exports = { notFoundHandler, errorHandler };
