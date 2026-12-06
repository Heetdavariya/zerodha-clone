/**
 * Operator script to create or reset an administrator password explicitly via environment variables.
 * Never hardcodes default credentials.
 *
 * Usage:
 *   ADMIN_EMAIL=admin@example.com ADMIN_PASSWORD="StrongPassword1" ADMIN_NAME="Admin User" node scripts/bootstrap-admin.js
 */
require("dotenv").config();
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const User = require("../models/User");
const SystemLock = require("../models/SystemLock");
const { validateEmail, validateName, validatePassword } = require("../utils/validation");

async function main() {
  if (!process.env.MONGO_URI) {
    throw new Error("MONGO_URI is required.");
  }

  const emailRes = validateEmail(process.env.ADMIN_EMAIL);
  if (emailRes.error) throw new Error(`ADMIN_EMAIL: ${emailRes.error}`);

  const pwRes = validatePassword(process.env.ADMIN_PASSWORD, "ADMIN_PASSWORD");
  if (pwRes.error) throw new Error(`ADMIN_PASSWORD: ${pwRes.error}`);

  const nameRes = validateName(process.env.ADMIN_NAME || "Platform Admin");
  if (nameRes.error) throw new Error(`ADMIN_NAME: ${nameRes.error}`);

  await mongoose.connect(process.env.MONGO_URI);

  const hashedPassword = await bcrypt.hash(pwRes.value, 12);
  const existing = await User.findOne({ email: emailRes.value });

  if (existing) {
    existing.password = hashedPassword;
    existing.role = "admin";
    existing.isActive = true;
    existing.kycStatus = "verified";
    existing.tokenVersion = (existing.tokenVersion ?? 0) + 1;
    await existing.save();
    console.log(`Updated existing admin account: ${existing.email}`);
  } else {
    const admin = await User.create({
      name: nameRes.value,
      email: emailRes.value,
      password: hashedPassword,
      role: "admin",
      isActive: true,
      kycStatus: "verified",
      fundsPaise: 0,
      reservedFundsPaise: 0,
    });
    await SystemLock.updateOne(
      { _id: "initial_admin_bootstrap" },
      { $setOnInsert: { adminId: admin._id, completedAt: new Date() } },
      { upsert: true }
    );
    console.log(`Created new admin account: ${admin.email}`);
  }

  await mongoose.connection.close();
}

main().catch((err) => {
  console.error("Admin bootstrap script failed:", err.message);
  process.exit(1);
});
