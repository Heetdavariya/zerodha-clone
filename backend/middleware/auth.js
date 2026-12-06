const jwt = require("jsonwebtoken");
const User = require("../models/User");
const { isValidObjectId } = require("../utils/validation");

async function authenticateJwt(token) {
  if (!token || typeof token !== "string") {
    return { status: 401, message: "No token provided. Access denied." };
  }

  let decoded;
  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
  } catch (err) {
    return { status: 401, message: "Invalid or expired token." };
  }

  if (!decoded?.id || !isValidObjectId(String(decoded.id))) {
    return { status: 401, message: "Invalid token payload." };
  }

  const user = await User.findById(decoded.id);
  if (!user) {
    return { status: 401, message: "Session is no longer valid." };
  }
  if (!user.isActive) {
    return { status: 403, message: "Account is deactivated." };
  }
  const tokenVersion = decoded.tokenVersion ?? 0;
  if (tokenVersion !== (user.tokenVersion ?? 0)) {
    return { status: 401, message: "Session expired. Please sign in again." };
  }

  return { user };
}

const verifyToken = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ message: "No token provided. Access denied." });
    }
    const token = authHeader.slice(7).trim();
    const result = await authenticateJwt(token);
    if (result.error || !result.user) {
      return res.status(result.status || 401).json({ message: result.message });
    }
    req.user = result.user;
    return next();
  } catch (err) {
    return next(err);
  }
};

const verifyAdmin = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ message: "No token provided. Access denied." });
    }
    const token = authHeader.slice(7).trim();
    const result = await authenticateJwt(token);
    if (!result.user) {
      return res.status(result.status || 401).json({ message: result.message });
    }
    if (result.user.role !== "admin") {
      return res.status(403).json({ message: "Admin access required." });
    }
    req.user = result.user;
    return next();
  } catch (err) {
    return next(err);
  }
};

module.exports = { verifyToken, verifyAdmin, authenticateJwt };
