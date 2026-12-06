const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const User = require("../models/User");
const { verifyToken } = require("../middleware/auth");
const { authLimiter, passwordChangeLimiter } = require("../middleware/rateLimiters");
const {
  validateName,
  validateEmail,
  validatePhone,
  validatePassword,
} = require("../utils/validation");

const router = express.Router();

const DUMMY_BCRYPT_HASH = "$2a$12$C6UzMDM.H6dfI/f/IKcEeO6rV6m8aKQf5oQ9o6f2vU8pM5sV1qW2e";

function generateToken(user) {
  return jwt.sign(
    { id: String(user._id), tokenVersion: user.tokenVersion ?? 0 },
    process.env.JWT_SECRET,
    { algorithm: "HS256", expiresIn: "7d" }
  );
}

// POST /api/auth/signup
router.post("/signup", authLimiter, async (req, res, next) => {
  try {
    const { name, email, password, phone } = req.body || {};

    const errors = {};
    const nameRes = validateName(name);
    if (nameRes.error) errors.name = nameRes.error;

    const emailRes = validateEmail(email);
    if (emailRes.error) errors.email = emailRes.error;

    const phoneRes = validatePhone(phone);
    if (phoneRes.error) errors.phone = phoneRes.error;

    const pwRes = validatePassword(password, "Password");
    if (pwRes.error) errors.password = pwRes.error;

    if (Object.keys(errors).length > 0) {
      return res.status(400).json({
        message: Object.values(errors)[0],
        errors,
      });
    }

    const existing = await User.findOne({ email: emailRes.value }).select("_id");
    if (existing) {
      return res.status(409).json({
        message: "An account with this email already exists.",
        errors: { email: "An account with this email already exists." },
      });
    }

    const hashedPassword = await bcrypt.hash(pwRes.value, 12);
    const user = await User.create({
      name: nameRes.value,
      email: emailRes.value,
      password: hashedPassword,
      phone: phoneRes.value,
      role: "user",
      fundsPaise: 0,
      reservedFundsPaise: 0,
      tokenVersion: 0,
    });

    const token = generateToken(user);
    return res.status(201).json({
      message: "Account created successfully!",
      token,
      user: user.toSafeObject(),
    });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({
        message: "An account with this email already exists.",
        errors: { email: "An account with this email already exists." },
      });
    }
    return next(err);
  }
});

// POST /api/auth/login
router.post("/login", authLimiter, async (req, res, next) => {
  try {
    const { email, password } = req.body || {};
    const emailRes = validateEmail(email);

    if (emailRes.error || typeof password !== "string" || !password) {
      return res.status(400).json({ message: "Valid email and password are required." });
    }

    const user = await User.findOne({ email: emailRes.value }).select("+password");
    const hashToCompare = user ? user.password : DUMMY_BCRYPT_HASH;
    const match = await bcrypt.compare(password, hashToCompare);

    if (!user || !match) {
      return res.status(401).json({ message: "Invalid email or password." });
    }

    if (!user.isActive) {
      return res.status(403).json({
        message: "Your account has been deactivated. Contact support.",
      });
    }

    user.lastLogin = new Date();
    await user.save();

    const token = generateToken(user);
    return res.json({
      message: "Login successful!",
      token,
      user: user.toSafeObject(),
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/auth/logout — invalidates active tokens for this user
router.post("/logout", verifyToken, async (req, res, next) => {
  try {
    await User.findByIdAndUpdate(req.user._id, { $inc: { tokenVersion: 1 } });
    const disconnect = req.app.get("disconnectUserSockets");
    if (typeof disconnect === "function") disconnect(req.user._id);
    return res.json({ message: "Logged out successfully." });
  } catch (err) {
    return next(err);
  }
});

// GET /api/auth/me — get current user profile
router.get("/me", verifyToken, async (req, res) => {
  return res.json({ user: req.user.toSafeObject() });
});

// PUT /api/auth/profile — update profile (allowlisted fields only)
router.put("/profile", verifyToken, async (req, res, next) => {
  try {
    const { name, phone } = req.body || {};
    const errors = {};

    const nameRes = validateName(name);
    if (nameRes.error) errors.name = nameRes.error;

    const phoneRes = validatePhone(phone);
    if (phoneRes.error) errors.phone = phoneRes.error;

    if (Object.keys(errors).length > 0) {
      return res.status(400).json({
        message: Object.values(errors)[0],
        errors,
      });
    }

    const user = await User.findByIdAndUpdate(
      req.user._id,
      { name: nameRes.value, phone: phoneRes.value },
      { new: true, runValidators: true }
    );
    if (!user) {
      return res.status(404).json({ message: "User not found." });
    }

    return res.json({ message: "Profile updated.", user: user.toSafeObject() });
  } catch (err) {
    return next(err);
  }
});

// PUT /api/auth/change-password
router.put("/change-password", verifyToken, passwordChangeLimiter, async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    const errors = {};

    if (typeof currentPassword !== "string" || !currentPassword) {
      errors.currentPassword = "Current password is required.";
    }
    const newPwRes = validatePassword(newPassword, "New password");
    if (newPwRes.error) {
      errors.newPassword = newPwRes.error;
    }

    if (Object.keys(errors).length > 0) {
      return res.status(400).json({
        message: Object.values(errors)[0],
        errors,
      });
    }

    if (currentPassword === newPwRes.value) {
      return res.status(400).json({
        message: "New password must be different from your current password.",
        errors: { newPassword: "New password must be different from your current password." },
      });
    }

    const user = await User.findById(req.user._id).select("+password");
    if (!user) {
      return res.status(404).json({ message: "User not found." });
    }

    const match = await bcrypt.compare(currentPassword, user.password);
    if (!match) {
      return res.status(401).json({
        message: "Current password is incorrect.",
        errors: { currentPassword: "Current password is incorrect." },
      });
    }

    user.password = await bcrypt.hash(newPwRes.value, 12);
    user.tokenVersion = (user.tokenVersion ?? 0) + 1;
    await user.save();

    const disconnect = req.app.get("disconnectUserSockets");
    if (typeof disconnect === "function") disconnect(req.user._id);

    const token = generateToken(user);
    return res.json({
      message: "Password updated successfully.",
      token,
    });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
