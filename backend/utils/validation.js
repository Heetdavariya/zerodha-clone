const mongoose = require("mongoose");

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_REGEX = /^\+?[0-9\s-]{7,15}$/;
const OBJECT_ID_HEX_REGEX = /^[0-9a-fA-F]{24}$/;

const PASSWORD_POLICY_MESSAGE =
  "Password must be 8–128 characters and include at least 1 uppercase letter, 1 lowercase letter, and 1 number.";

function isValidObjectId(id) {
  if (!id || typeof id !== "string") return false;
  return OBJECT_ID_HEX_REGEX.test(id) && mongoose.Types.ObjectId.isValid(id);
}

function normalizeObjectId(id) {
  if (!isValidObjectId(id)) return null;
  return id.toLowerCase();
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function validateName(rawName) {
  if (typeof rawName !== "string") return { error: "Name must be a text value." };
  const name = rawName.trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 80) {
    return { error: "Name must be between 2 and 80 characters." };
  }
  return { value: name };
}

function validateEmail(rawEmail) {
  if (typeof rawEmail !== "string") return { error: "Email must be a text value." };
  const email = rawEmail.trim().toLowerCase();
  if (!email || email.length > 254 || !EMAIL_REGEX.test(email)) {
    return { error: "Please enter a valid email address." };
  }
  return { value: email };
}

function validatePhone(rawPhone) {
  if (rawPhone === undefined || rawPhone === null || rawPhone === "") {
    return { value: "" };
  }
  if (typeof rawPhone !== "string") return { error: "Phone must be a text value." };
  const phone = rawPhone.trim();
  if (!phone) return { value: "" };
  if (!PHONE_REGEX.test(phone)) {
    return { error: "Please enter a valid phone number (7–15 digits)." };
  }
  return { value: phone };
}

function validatePassword(rawPassword, fieldLabel = "Password") {
  if (typeof rawPassword !== "string" || !rawPassword) {
    return { error: `${fieldLabel} is required.` };
  }
  if (rawPassword.length < 8 || rawPassword.length > 128) {
    return { error: PASSWORD_POLICY_MESSAGE };
  }
  if (!/[A-Z]/.test(rawPassword) || !/[a-z]/.test(rawPassword) || !/[0-9]/.test(rawPassword)) {
    return { error: PASSWORD_POLICY_MESSAGE };
  }
  return { value: rawPassword };
}

function parsePositiveInt(raw, fallback, { min = 1, max = 100 } = {}) {
  if (raw === undefined || raw === null || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n)) return null;
  if (n < min || n > max) return Math.min(max, Math.max(min, n));
  return n;
}

module.exports = {
  PASSWORD_POLICY_MESSAGE,
  isValidObjectId,
  normalizeObjectId,
  escapeRegex,
  validateName,
  validateEmail,
  validatePhone,
  validatePassword,
  parsePositiveInt,
};
