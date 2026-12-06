const MAX_PAISE = 1_000_000_000_00; // ₹1000 crore safety cap per amount

function toPaise(rupees) {
  if (typeof rupees !== "number" || !Number.isFinite(rupees)) {
    throw new Error("Amount must be a finite number.");
  }
  const paise = Math.round(rupees * 100);
  if (!Number.isSafeInteger(paise)) {
    throw new Error("Amount exceeds safe numeric precision.");
  }
  return paise;
}

function parseStrictRupeesToPaise(value, { minPaise = 1, maxPaise = MAX_PAISE, field = "amount" } = {}) {
  if (value === null || value === undefined || value === "" || typeof value === "boolean") {
    return { error: `${field} is required.` };
  }
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) {
    return { error: `${field} must be a valid finite number.` };
  }
  // Ensure at most 2 decimal places
  const rounded = Math.round(num * 100);
  if (Math.abs(num * 100 - rounded) > 1e-6) {
    return { error: `${field} must have at most 2 decimal places.` };
  }
  if (!Number.isSafeInteger(rounded) || rounded < minPaise || rounded > maxPaise) {
    return {
      error: `${field} must be between ₹${(minPaise / 100).toFixed(2)} and ₹${(maxPaise / 100).toLocaleString("en-IN")}.`,
    };
  }
  return { paise: rounded };
}

function fromPaise(paise) {
  if (typeof paise !== "number" || !Number.isFinite(paise)) return 0;
  return Number((paise / 100).toFixed(2));
}

function formatINR(paise) {
  const value = fromPaise(paise);
  return `₹${value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

module.exports = {
  MAX_PAISE,
  toPaise,
  parseStrictRupeesToPaise,
  fromPaise,
  formatINR,
};
