/**
 * Deterministic non-production seed script.
 * Always syncs the canonical instrument catalogue.
 * Optionally creates a demo trader account if SEED_DEMO_EMAIL and SEED_DEMO_PASSWORD are provided.
 */
require("dotenv").config();
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const User = require("../models/User");
const LedgerEntry = require("../models/LedgerEntry");
const { syncInstruments } = require("../models/Instrument");
const { validateEmail, validateName, validatePassword } = require("../utils/validation");
const { toPaise, formatINR } = require("../utils/money");
const { runInTransaction } = require("../utils/dbTransaction");

async function main() {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Refusing to run seed script in production mode.");
  }
  if (!process.env.MONGO_URI) {
    throw new Error("MONGO_URI is required.");
  }

  await mongoose.connect(process.env.MONGO_URI);
  await syncInstruments();
  console.log("Canonical instrument catalogue synced.");

  if (process.env.SEED_DEMO_EMAIL && process.env.SEED_DEMO_PASSWORD) {
    const emailRes = validateEmail(process.env.SEED_DEMO_EMAIL);
    if (emailRes.error) throw new Error(`SEED_DEMO_EMAIL: ${emailRes.error}`);
    const pwRes = validatePassword(process.env.SEED_DEMO_PASSWORD, "SEED_DEMO_PASSWORD");
    if (pwRes.error) throw new Error(`SEED_DEMO_PASSWORD: ${pwRes.error}`);
    const nameRes = validateName(process.env.SEED_DEMO_NAME || "Demo Trader");
    if (nameRes.error) throw new Error(`SEED_DEMO_NAME: ${nameRes.error}`);

    const existing = await User.findOne({ email: emailRes.value });
    if (!existing) {
      const initialFundsPaise = toPaise(Number(process.env.SEED_DEMO_FUNDS || 100000));
      const hashedPassword = await bcrypt.hash(pwRes.value, 12);
      await runInTransaction(async (session) => {
        const [user] = await User.create(
          [
            {
              name: nameRes.value,
              email: emailRes.value,
              password: hashedPassword,
              role: "user",
              isActive: true,
              kycStatus: "verified",
              fundsPaise: initialFundsPaise,
              reservedFundsPaise: 0,
            },
          ],
          { session }
        );
        if (initialFundsPaise > 0) {
          await LedgerEntry.create(
            [
              {
                user: user._id,
                type: "DEPOSIT",
                amountPaise: initialFundsPaise,
                balanceBeforePaise: 0,
                balanceAfterPaise: initialFundsPaise,
                reservedBeforePaise: 0,
                reservedAfterPaise: 0,
                description: `Seeded ${formatINR(initialFundsPaise)} virtual funds`,
              },
            ],
            { session }
          );
        }
      });
      console.log(`Seeded demo trader account: ${emailRes.value}`);
    } else {
      console.log(`Demo trader account already exists: ${emailRes.value}`);
    }
  } else {
    console.log("Skipped demo user seeding (set SEED_DEMO_EMAIL and SEED_DEMO_PASSWORD to seed a demo trader).");
  }

  await mongoose.connection.close();
}

main().catch((err) => {
  console.error("Seed script failed:", err.message);
  process.exit(1);
});
