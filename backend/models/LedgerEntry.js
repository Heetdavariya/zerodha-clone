const mongoose = require("mongoose");
const { fromPaise } = require("../utils/money");

const ledgerEntrySchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    order: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Order",
      default: null,
    },
    type: {
      type: String,
      enum: [
        "DEPOSIT",
        "ORDER_BUY",
        "ORDER_SELL",
        "ORDER_RESERVE",
        "ORDER_RELEASE",
        "ADMIN_ADJUSTMENT",
      ],
      required: true,
    },
    symbol: {
      type: String,
      default: null,
      uppercase: true,
      trim: true,
    },
    product: {
      type: String,
      enum: ["CNC", "MIS", null],
      default: null,
    },
    amountPaise: {
      type: Number,
      required: true,
      validate: {
        validator: Number.isSafeInteger,
        message: "amountPaise must be a safe integer",
      },
    },
    balanceBeforePaise: {
      type: Number,
      required: true,
      min: 0,
      validate: {
        validator: Number.isSafeInteger,
        message: "balanceBeforePaise must be a safe integer",
      },
    },
    balanceAfterPaise: {
      type: Number,
      required: true,
      min: 0,
      validate: {
        validator: Number.isSafeInteger,
        message: "balanceAfterPaise must be a safe integer",
      },
    },
    reservedBeforePaise: {
      type: Number,
      default: 0,
      min: 0,
      validate: {
        validator: Number.isSafeInteger,
        message: "reservedBeforePaise must be a safe integer",
      },
    },
    reservedAfterPaise: {
      type: Number,
      default: 0,
      min: 0,
      validate: {
        validator: Number.isSafeInteger,
        message: "reservedAfterPaise must be a safe integer",
      },
    },
    qtyBefore: {
      type: Number,
      default: null,
    },
    qtyAfter: {
      type: Number,
      default: null,
    },
    realizedPnlPaise: {
      type: Number,
      default: 0,
      validate: {
        validator: Number.isSafeInteger,
        message: "realizedPnlPaise must be a safe integer",
      },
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
    description: {
      type: String,
      required: true,
      trim: true,
    },
  },
  { timestamps: true }
);

ledgerEntrySchema.index({ user: 1, createdAt: -1 });
ledgerEntrySchema.index({ order: 1 });
ledgerEntrySchema.index(
  { user: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } }
);

ledgerEntrySchema.methods.toDTO = function toDTO() {
  return {
    _id: String(this._id),
    order: this.order ? String(this.order) : null,
    type: this.type,
    symbol: this.symbol,
    product: this.product,
    amount: fromPaise(this.amountPaise),
    amountPaise: this.amountPaise,
    balanceBefore: fromPaise(this.balanceBeforePaise),
    balanceAfter: fromPaise(this.balanceAfterPaise),
    reservedBefore: fromPaise(this.reservedBeforePaise),
    reservedAfter: fromPaise(this.reservedAfterPaise),
    qtyBefore: this.qtyBefore,
    qtyAfter: this.qtyAfter,
    realizedPnl: fromPaise(this.realizedPnlPaise),
    realizedPnlPaise: this.realizedPnlPaise,
    description: this.description,
    createdAt: this.createdAt,
  };
};

module.exports = mongoose.model("LedgerEntry", ledgerEntrySchema);
