const crypto = require("crypto");
const express = require("express");
const bcrypt = require("bcryptjs");
const { verifyAdmin } = require("../middleware/auth");
const { adminBootstrapLimiter } = require("../middleware/rateLimiters");
const User = require("../models/User");
const Order = require("../models/Order");
const Holding = require("../models/Holding");
const Position = require("../models/Position");
const Watchlist = require("../models/Watchlist");
const LedgerEntry = require("../models/LedgerEntry");
const SystemLock = require("../models/SystemLock");
const { cancelOpenOrdersForUser } = require("../services/orderService");
const { runInTransaction } = require("../utils/dbTransaction");
const { parseStrictRupeesToPaise, fromPaise, formatINR } = require("../utils/money");
const {
  normalizeObjectId,
  escapeRegex,
  validateName,
  validateEmail,
  validatePhone,
  validatePassword,
  parsePositiveInt,
} = require("../utils/validation");

const router = express.Router();

const VALID_KYC_STATUSES = new Set(["pending", "verified", "rejected"]);
const VALID_USER_STATUSES = new Set(["active", "inactive"]);
const VALID_ORDER_MODES = new Set(["BUY", "SELL"]);
const VALID_ORDER_STATUSES = new Set(["OPEN", "EXECUTED", "CANCELLED", "REJECTED"]);

function timingSafeEqualSecret(provided, expected) {
  if (typeof provided !== "string" || typeof expected !== "string") return false;
  const hashA = crypto.createHash("sha256").update(provided).digest();
  const hashB = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

// POST /api/admin/bootstrap — database-enforced atomic one-time initial admin creation
router.post("/bootstrap", adminBootstrapLimiter, async (req, res, next) => {
  try {
    const configuredKey = process.env.ADMIN_SETUP_KEY ? String(process.env.ADMIN_SETUP_KEY).trim() : "";
    if (!configuredKey || configuredKey.length < 24) {
      return res.status(503).json({
        message: "Admin bootstrap is not configured on this server.",
      });
    }

    const { name, email, password, setupKey } = req.body || {};
    if (!timingSafeEqualSecret(setupKey, configuredKey)) {
      return res.status(403).json({ message: "Invalid setup key." });
    }

    const errors = {};
    const nameRes = validateName(name);
    if (nameRes.error) errors.name = nameRes.error;
    const emailRes = validateEmail(email);
    if (emailRes.error) errors.email = emailRes.error;
    const pwRes = validatePassword(password, "Password");
    if (pwRes.error) errors.password = pwRes.error;

    if (Object.keys(errors).length > 0) {
      return res.status(400).json({ message: Object.values(errors)[0], errors });
    }

    const hashedPassword = await bcrypt.hash(pwRes.value, 12);

    const admin = await runInTransaction(async (session) => {
      // Acquire unique DB singleton lock first so concurrent requests across any number of processes cannot both pass
      try {
        await SystemLock.create(
          [
            {
              _id: "initial_admin_bootstrap",
              completedAt: new Date(),
            },
          ],
          { session }
        );
      } catch (lockErr) {
        if (lockErr.code === 11000) {
          const err = new Error("Admin bootstrap has already been completed.");
          err.statusCode = 403;
          throw err;
        }
        throw lockErr;
      }

      const existingAdmins = await User.countDocuments({ role: "admin" }).session(session);
      if (existingAdmins > 0) {
        const err = new Error("Admin bootstrap has already been completed.");
        err.statusCode = 403;
        throw err;
      }

      const existingEmail = await User.findOne({ email: emailRes.value }).select("_id").session(session);
      if (existingEmail) {
        const err = new Error("Email already in use.");
        err.statusCode = 409;
        throw err;
      }

      const [created] = await User.create(
        [
          {
            name: nameRes.value,
            email: emailRes.value,
            password: hashedPassword,
            role: "admin",
            kycStatus: "verified",
            isActive: true,
            fundsPaise: 0,
            reservedFundsPaise: 0,
          },
        ],
        { session }
      );

      await SystemLock.updateOne(
        { _id: "initial_admin_bootstrap" },
        { $set: { adminId: created._id } },
        { session }
      );

      return created;
    });

    return res.status(201).json({
      message: "Initial admin account created.",
      user: admin.toSafeObject(),
    });
  } catch (err) {
    if (err.code === 11000) {
      if (String(err.message || "").includes("initial_admin_bootstrap")) {
        return res.status(403).json({ message: "Admin bootstrap has already been completed." });
      }
      return res.status(409).json({ message: "Email already in use." });
    }
    return next(err);
  }
});

// GET /api/admin/stats — platform overview stats (UTC day boundaries, excludes admins from user metrics)
router.get("/stats", verifyAdmin, async (_req, res, next) => {
  try {
    const now = new Date();
    const todayStartUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const sevenDaysAgoUtc = new Date(todayStartUtc);
    sevenDaysAgoUtc.setUTCDate(sevenDaysAgoUtc.getUTCDate() - 6);

    const [
      totalUsers,
      activeUsers,
      newUsersToday,
      pendingKyc,
      totalOrders,
      todayOrders,
      executedOrders,
      openOrders,
      cancelledOrders,
      rejectedOrders,
      buyOrders,
      sellOrders,
      usersByDay,
    ] = await Promise.all([
      User.countDocuments({ role: "user" }),
      User.countDocuments({ role: "user", isActive: true }),
      User.countDocuments({ role: "user", createdAt: { $gte: todayStartUtc } }),
      User.countDocuments({ role: "user", kycStatus: "pending" }),
      Order.countDocuments(),
      Order.countDocuments({ createdAt: { $gte: todayStartUtc } }),
      Order.countDocuments({ status: "EXECUTED" }),
      Order.countDocuments({ status: "OPEN" }),
      Order.countDocuments({ status: "CANCELLED" }),
      Order.countDocuments({ status: "REJECTED" }),
      Order.countDocuments({ mode: "BUY" }),
      Order.countDocuments({ mode: "SELL" }),
      User.aggregate([
        { $match: { createdAt: { $gte: sevenDaysAgoUtc }, role: "user" } },
        {
          $group: {
            _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt", timezone: "UTC" } },
            count: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
      ]),
    ]);

    return res.json({
      timezone: "UTC",
      totalUsers,
      activeUsers,
      inactiveUsers: totalUsers - activeUsers,
      totalOrders,
      todayOrders,
      executedOrders,
      openOrders,
      cancelledOrders,
      rejectedOrders,
      newUsersToday,
      pendingKyc,
      buyOrders,
      sellOrders,
      usersByDay,
    });
  } catch (err) {
    return next(err);
  }
});

// GET /api/admin/users — list traders with bounded pagination & escaped search
router.get("/users", verifyAdmin, async (req, res, next) => {
  try {
    const page = parsePositiveInt(req.query.page, 1, { min: 1, max: 1000 });
    const limit = parsePositiveInt(req.query.limit, 10, { min: 1, max: 50 });
    if (page === null || limit === null) {
      return res.status(400).json({ message: "Invalid pagination parameters." });
    }

    const query = { role: "user" };
    if (typeof req.query.search === "string" && req.query.search.trim()) {
      const safePattern = escapeRegex(req.query.search.trim().slice(0, 80));
      query.$or = [
        { name: { $regex: safePattern, $options: "i" } },
        { email: { $regex: safePattern, $options: "i" } },
      ];
    }

    if (req.query.status) {
      const st = String(req.query.status).trim().toLowerCase();
      if (!VALID_USER_STATUSES.has(st)) {
        return res.status(400).json({ message: "Invalid status filter." });
      }
      query.isActive = st === "active";
    }

    if (req.query.kyc) {
      const kyc = String(req.query.kyc).trim().toLowerCase();
      if (!VALID_KYC_STATUSES.has(kyc)) {
        return res.status(400).json({ message: "Invalid KYC filter." });
      }
      query.kycStatus = kyc;
    }

    const [total, users] = await Promise.all([
      User.countDocuments(query),
      User.find(query)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit),
    ]);

    return res.json({
      users: users.map((u) => u.toSafeObject()),
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
    });
  } catch (err) {
    return next(err);
  }
});

// GET /api/admin/users/:id — single user detail with holdings, positions, paginated orders & recent ledger
router.get("/users/:id", verifyAdmin, async (req, res, next) => {
  try {
    const targetId = normalizeObjectId(req.params.id);
    if (!targetId) {
      return res.status(400).json({ message: "Invalid user ID." });
    }

    const ordersPage = parsePositiveInt(req.query.ordersPage, 1, { min: 1, max: 1000 }) || 1;
    const ordersLimit = parsePositiveInt(req.query.ordersLimit, 20, { min: 1, max: 50 }) || 20;

    const user = await User.findById(targetId);
    if (!user) return res.status(404).json({ message: "User not found." });

    const [ordersTotal, orders, holdings, positions, ledgerEntries] = await Promise.all([
      Order.countDocuments({ user: user._id }),
      Order.find({ user: user._id })
        .sort({ createdAt: -1 })
        .skip((ordersPage - 1) * ordersLimit)
        .limit(ordersLimit),
      Holding.find({ user: user._id }).sort({ name: 1 }),
      Position.find({ user: user._id }).sort({ name: 1 }),
      LedgerEntry.find({ user: user._id }).sort({ createdAt: -1, _id: -1 }).limit(25),
    ]);

    return res.json({
      user: user.toSafeObject(),
      orders,
      ordersTotal,
      ordersPage,
      ordersPages: Math.max(1, Math.ceil(ordersTotal / ordersLimit)),
      holdings,
      positions,
      ledger: ledgerEntries.map((e) => e.toDTO()),
    });
  } catch (err) {
    return next(err);
  }
});

// PUT /api/admin/users/:id — allowlisted user update with atomic ledger entry & pending order release on deactivation
router.put("/users/:id", verifyAdmin, async (req, res, next) => {
  try {
    const targetId = normalizeObjectId(req.params.id);
    if (!targetId) {
      return res.status(400).json({ message: "Invalid user ID." });
    }
    const selfId = normalizeObjectId(String(req.user._id));

    const { isActive, kycStatus, funds, name, phone } = req.body || {};
    const update = {};
    let targetFundsPaise = null;

    if (isActive !== undefined) {
      if (typeof isActive !== "boolean") {
        return res.status(400).json({ message: "isActive must be a boolean." });
      }
      if (!isActive && selfId === targetId) {
        return res.status(400).json({ message: "You cannot deactivate your own account." });
      }
      update.isActive = isActive;
    }

    if (kycStatus !== undefined) {
      const normalizedKyc = String(kycStatus).trim().toLowerCase();
      if (!VALID_KYC_STATUSES.has(normalizedKyc)) {
        return res.status(400).json({ message: "kycStatus must be pending, verified, or rejected." });
      }
      update.kycStatus = normalizedKyc;
    }

    if (name !== undefined) {
      const nameRes = validateName(name);
      if (nameRes.error) return res.status(400).json({ message: nameRes.error });
      update.name = nameRes.value;
    }

    if (phone !== undefined) {
      const phoneRes = validatePhone(phone);
      if (phoneRes.error) return res.status(400).json({ message: phoneRes.error });
      update.phone = phoneRes.value;
    }

    if (funds !== undefined) {
      const fundsRes = parseStrictRupeesToPaise(funds, {
        minPaise: 0,
        maxPaise: 100_000_000_00, // ₹10 crore max admin balance
        field: "Funds",
      });
      if (fundsRes.error) return res.status(400).json({ message: fundsRes.error });
      targetFundsPaise = fundsRes.paise;
    }

    let wasDeactivated = false;

    const updatedUser = await runInTransaction(async (session) => {
      const existing = await User.findById(targetId).session(session);
      if (!existing) {
        const err = new Error("User not found.");
        err.statusCode = 404;
        throw err;
      }

      if (existing.role === "admin" && update.isActive === false) {
        // Serialize concurrent admin roster changes to prevent last-admin write skew
        await SystemLock.findOneAndUpdate(
          { _id: "admin_roster_lock" },
          { $inc: { seq: 1 } },
          { upsert: true, new: true, session }
        );
        const activeAdminCount = await User.countDocuments({
          role: "admin",
          isActive: true,
        }).session(session);
        if (activeAdminCount <= 1) {
          const err = new Error("Cannot deactivate the last active admin account.");
          err.statusCode = 400;
          throw err;
        }
      }

      if (update.isActive !== undefined) {
        if (existing.isActive && !update.isActive) {
          existing.tokenVersion = (existing.tokenVersion ?? 0) + 1;
          wasDeactivated = true;
        }
        existing.isActive = update.isActive;
      }
      if (update.kycStatus !== undefined) existing.kycStatus = update.kycStatus;
      if (update.name !== undefined) existing.name = update.name;
      if (update.phone !== undefined) existing.phone = update.phone;

      // Cancel pending OPEN orders and release reservations first when deactivating
      if (wasDeactivated) {
        await existing.save({ session });
        await cancelOpenOrdersForUser(
          existing._id,
          session,
          "Cancelled because account was deactivated."
        );
        const refreshed = await User.findById(existing._id).session(session);
        if (refreshed) {
          existing.fundsPaise = refreshed.fundsPaise;
          existing.reservedFundsPaise = refreshed.reservedFundsPaise;
          existing.funds = refreshed.funds;
        }
      }

      if (targetFundsPaise !== null && targetFundsPaise !== existing.fundsPaise) {
        const oldFundsPaise = existing.fundsPaise;
        const deltaPaise = targetFundsPaise - oldFundsPaise;
        existing.fundsPaise = targetFundsPaise;
        existing.funds = fromPaise(targetFundsPaise);

        await LedgerEntry.create(
          [
            {
              user: existing._id,
              type: "ADMIN_ADJUSTMENT",
              amountPaise: deltaPaise,
              balanceBeforePaise: oldFundsPaise,
              balanceAfterPaise: targetFundsPaise,
              reservedBeforePaise: existing.reservedFundsPaise,
              reservedAfterPaise: existing.reservedFundsPaise,
              realizedPnlPaise: 0,
              description: `Admin set virtual available funds to ${formatINR(targetFundsPaise)} (delta ${deltaPaise >= 0 ? "+" : "-"}${formatINR(Math.abs(deltaPaise))})`,
            },
          ],
          { session }
        );
      }

      await existing.save({ session });
      return existing;
    });

    if (update.isActive === false) {
      const disconnect = req.app.get("disconnectUserSockets");
      if (typeof disconnect === "function") disconnect(targetId);
    }

    return res.json({ message: "User updated.", user: updatedUser.toSafeObject() });
  } catch (err) {
    return next(err);
  }
});

// DELETE /api/admin/users/:id — atomically delete user and all owned records using sequential session ops
router.delete("/users/:id", verifyAdmin, async (req, res, next) => {
  try {
    const targetId = normalizeObjectId(req.params.id);
    if (!targetId) {
      return res.status(400).json({ message: "Invalid user ID." });
    }
    const selfId = normalizeObjectId(String(req.user._id));
    if (selfId === targetId) {
      return res.status(400).json({ message: "You cannot delete your own account." });
    }

    await runInTransaction(async (session) => {
      const target = await User.findById(targetId).session(session);
      if (!target) {
        const err = new Error("User not found.");
        err.statusCode = 404;
        throw err;
      }

      if (target.role === "admin") {
        // Serialize concurrent admin deletions/deactivations
        await SystemLock.findOneAndUpdate(
          { _id: "admin_roster_lock" },
          { $inc: { seq: 1 } },
          { upsert: true, new: true, session }
        );
        const adminCount = await User.countDocuments({ role: "admin", isActive: true }).session(session);
        if (adminCount <= 1) {
          const err = new Error("Cannot delete the last active admin account.");
          err.statusCode = 400;
          throw err;
        }
      }

      // Execute sequentially inside the MongoDB transaction session (never Promise.all on one session)
      await Order.deleteMany({ user: target._id }).session(session);
      await Holding.deleteMany({ user: target._id }).session(session);
      await Position.deleteMany({ user: target._id }).session(session);
      await Watchlist.deleteMany({ user: target._id }).session(session);
      await LedgerEntry.deleteMany({ user: target._id }).session(session);
      await User.deleteOne({ _id: target._id }).session(session);
    });

    const disconnect = req.app.get("disconnectUserSockets");
    if (typeof disconnect === "function") disconnect(targetId);

    return res.json({ message: "User and all associated data deleted." });
  } catch (err) {
    return next(err);
  }
});

// GET /api/admin/orders — all orders with validated filters & bounded pagination
router.get("/orders", verifyAdmin, async (req, res, next) => {
  try {
    const page = parsePositiveInt(req.query.page, 1, { min: 1, max: 1000 });
    const limit = parsePositiveInt(req.query.limit, 15, { min: 1, max: 50 });
    if (page === null || limit === null) {
      return res.status(400).json({ message: "Invalid pagination parameters." });
    }

    const query = {};
    if (req.query.mode) {
      const mode = String(req.query.mode).trim().toUpperCase();
      if (!VALID_ORDER_MODES.has(mode)) {
        return res.status(400).json({ message: "Invalid order mode filter." });
      }
      query.mode = mode;
    }

    if (req.query.status) {
      const status = String(req.query.status).trim().toUpperCase();
      if (!VALID_ORDER_STATUSES.has(status)) {
        return res.status(400).json({ message: "Invalid order status filter." });
      }
      query.status = status;
    }

    if (typeof req.query.search === "string" && req.query.search.trim()) {
      const safePattern = escapeRegex(req.query.search.trim().slice(0, 40));
      query.name = { $regex: safePattern, $options: "i" };
    }

    const [total, orders] = await Promise.all([
      Order.countDocuments(query),
      Order.find(query)
        .populate("user", "name email")
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit),
    ]);

    return res.json({
      orders,
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
    });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
