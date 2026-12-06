const mongoose = require("mongoose");
const { fromPaise, toPaise } = require("../utils/money");

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Name is required"],
      trim: true,
      minlength: [2, "Name must be at least 2 characters"],
      maxlength: [80, "Name must be at most 80 characters"],
    },
    email: {
      type: String,
      required: [true, "Email is required"],
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/, "Please enter a valid email"],
    },
    password: {
      type: String,
      required: [true, "Password is required"],
      select: false,
    },
    phone: {
      type: String,
      trim: true,
      default: "",
      maxlength: [20, "Phone number is too long"],
    },
    role: {
      type: String,
      enum: ["user", "admin"],
      default: "user",
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    kycStatus: {
      type: String,
      enum: ["pending", "verified", "rejected"],
      default: "pending",
    },
    fundsPaise: {
      type: Number,
      default: 0,
      min: [0, "Available funds cannot be negative"],
      validate: {
        validator: Number.isSafeInteger,
        message: "fundsPaise must be a safe integer",
      },
    },
    reservedFundsPaise: {
      type: Number,
      default: 0,
      min: [0, "Reserved funds cannot be negative"],
      validate: {
        validator: Number.isSafeInteger,
        message: "reservedFundsPaise must be a safe integer",
      },
    },
    // Synchronized rupee mirror for readability; fundsPaise is authoritative
    funds: {
      type: Number,
      default: 0,
      min: [0, "Funds cannot be negative"],
    },
    tokenVersion: {
      type: Number,
      default: 0,
      min: 0,
    },
    avatar: {
      type: String,
      default: "",
    },
    lastLogin: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

userSchema.index({ role: 1, createdAt: -1 });
userSchema.index({ role: 1, isActive: 1, kycStatus: 1 });

userSchema.pre("validate", function syncFunds(next) {
  if (this.fundsPaise === undefined || this.fundsPaise === null) {
    if (typeof this.funds === "number" && Number.isFinite(this.funds) && this.funds >= 0) {
      this.fundsPaise = toPaise(this.funds);
    } else {
      this.fundsPaise = 0;
    }
  }
  if (this.reservedFundsPaise === undefined || this.reservedFundsPaise === null) {
    this.reservedFundsPaise = 0;
  }
  this.funds = fromPaise(this.fundsPaise);
  next();
});

userSchema.methods.toSafeObject = function toSafeObject() {
  const fundsPaise = typeof this.fundsPaise === "number" ? this.fundsPaise : toPaise(this.funds || 0);
  const reservedFundsPaise = typeof this.reservedFundsPaise === "number" ? this.reservedFundsPaise : 0;
  return {
    id: String(this._id),
    _id: String(this._id),
    name: this.name,
    email: this.email,
    phone: this.phone || "",
    role: this.role,
    isActive: this.isActive,
    kycStatus: this.kycStatus,
    funds: fromPaise(fundsPaise),
    reservedFunds: fromPaise(reservedFundsPaise),
    totalFunds: fromPaise(fundsPaise + reservedFundsPaise),
    fundsPaise,
    reservedFundsPaise,
    lastLogin: this.lastLogin,
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

module.exports = mongoose.model("User", userSchema);
