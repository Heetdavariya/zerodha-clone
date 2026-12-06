const mongoose = require("mongoose");
const { fromPaise, toPaise } = require("../utils/money");

const orderSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    name: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
    },
    qty: {
      type: Number,
      required: true,
      min: [1, "Quantity must be at least 1"],
      validate: {
        validator: Number.isInteger,
        message: "Quantity must be a whole integer",
      },
    },
    price: {
      type: Number,
      required: true,
      min: [0.01, "Price must be positive"],
    },
    pricePaise: {
      type: Number,
      required: true,
      min: [1, "pricePaise must be at least 1"],
      validate: {
        validator: Number.isSafeInteger,
        message: "pricePaise must be a safe integer",
      },
    },
    limitPricePaise: {
      type: Number,
      default: null,
      validate: {
        validator: (v) => v === null || (Number.isSafeInteger(v) && v >= 1),
        message: "limitPricePaise must be null or a positive integer",
      },
    },
    executedPricePaise: {
      type: Number,
      default: null,
      validate: {
        validator: (v) => v === null || (Number.isSafeInteger(v) && v >= 1),
        message: "executedPricePaise must be null or a positive integer",
      },
    },
    totalPaise: {
      type: Number,
      required: true,
      min: [1, "totalPaise must be at least 1"],
      validate: {
        validator: Number.isSafeInteger,
        message: "totalPaise must be a safe integer",
      },
    },
    realizedPnlPaise: {
      type: Number,
      default: 0,
      validate: {
        validator: Number.isSafeInteger,
        message: "realizedPnlPaise must be a safe integer",
      },
    },
    mode: {
      type: String,
      enum: ["BUY", "SELL"],
      required: true,
    },
    status: {
      type: String,
      enum: ["OPEN", "EXECUTED", "CANCELLED", "REJECTED"],
      default: "OPEN",
    },
    orderType: {
      type: String,
      enum: ["MARKET", "LIMIT"],
      default: "MARKET",
    },
    product: {
      type: String,
      enum: ["CNC", "MIS"],
      default: "CNC",
    },
    exchange: {
      type: String,
      enum: ["NSE", "BSE"],
      default: "NSE",
    },
    idempotencyKey: {
      type: String,
      default: undefined,
      trim: true,
    },
    idempotencyFingerprint: {
      type: String,
      default: null,
    },
    createdAtSeq: {
      type: Number,
      default: null,
    },
    rejectionReason: {
      type: String,
      default: "",
    },
    executedAt: {
      type: Date,
      default: null,
    },
    cancelledAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

orderSchema.index({ user: 1, createdAt: -1 });
orderSchema.index({ status: 1, orderType: 1, name: 1 });
orderSchema.index({ createdAt: -1 });
orderSchema.index(
  { user: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } }
);

orderSchema.pre("validate", function syncOrderAmounts(next) {
  if ((this.pricePaise === undefined || this.pricePaise === null) && typeof this.price === "number") {
    this.pricePaise = toPaise(this.price);
  }
  if (typeof this.pricePaise === "number") {
    this.price = fromPaise(this.pricePaise);
    if ((this.totalPaise === undefined || this.totalPaise === null) && Number.isInteger(this.qty)) {
      this.totalPaise = this.qty * this.pricePaise;
    }
  }
  next();
});

module.exports = mongoose.model("Order", orderSchema);
