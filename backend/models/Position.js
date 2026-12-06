const mongoose = require("mongoose");
const { fromPaise, toPaise } = require("../utils/money");

const positionSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    product: {
      type: String,
      enum: ["MIS"],
      default: "MIS",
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
      min: [0, "Position quantity cannot be negative"],
      validate: {
        validator: Number.isInteger,
        message: "Position quantity must be an integer",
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
          message: "Reserved quantity cannot exceed position quantity",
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

positionSchema.index({ user: 1, name: 1, product: 1 }, { unique: true });

positionSchema.pre("validate", function syncPositionPaise(next) {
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

module.exports = mongoose.model("Position", positionSchema);
