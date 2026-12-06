const mongoose = require("mongoose");
const { fromPaise, toPaise } = require("../utils/money");

const holdingSchema = new mongoose.Schema(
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
      min: [0, "Holding quantity cannot be negative"],
      validate: {
        validator: Number.isInteger,
        message: "Holding quantity must be an integer",
      },
    },
    reservedQty: {
      type: Number,
      default: 0,
      min: [0, "Reserved quantity cannot be negative"],
      validate: [
        {
          validator: Number.isInteger,
          message: "Reserved quantity must be an integer",
        },
        {
          validator: function reservedWithinQty(v) {
            return typeof this.qty !== "number" || v <= this.qty;
          },
          message: "Reserved quantity cannot exceed held quantity",
        },
      ],
    },
    costBasisPaise: {
      type: Number,
      default: 0,
      min: 0,
      validate: {
        validator: Number.isSafeInteger,
        message: "costBasisPaise must be a safe integer",
      },
    },
    avgPaise: {
      type: Number,
      required: true,
      min: 0,
      validate: {
        validator: Number.isSafeInteger,
        message: "avgPaise must be a safe integer",
      },
    },
    pricePaise: {
      type: Number,
      required: true,
      min: 0,
      validate: {
        validator: Number.isSafeInteger,
        message: "pricePaise must be a safe integer",
      },
    },
    avg: { type: Number, required: true, min: 0 },
    price: { type: Number, required: true, min: 0 },
  },
  { timestamps: true }
);

holdingSchema.index({ user: 1, name: 1 }, { unique: true });

holdingSchema.pre("validate", function syncHoldingPaise(next) {
  if ((this.avgPaise === undefined || this.avgPaise === null) && typeof this.avg === "number") {
    this.avgPaise = toPaise(this.avg);
  }
  if ((this.pricePaise === undefined || this.pricePaise === null) && typeof this.price === "number") {
    this.pricePaise = toPaise(this.price);
  }
  if ((this.costBasisPaise === undefined || this.costBasisPaise === null) && Number.isInteger(this.qty)) {
    this.costBasisPaise = this.qty * (this.avgPaise || 0);
  }
  if (typeof this.avgPaise === "number") this.avg = fromPaise(this.avgPaise);
  if (typeof this.pricePaise === "number") this.price = fromPaise(this.pricePaise);
  next();
});

module.exports = mongoose.model("Holding", holdingSchema);
