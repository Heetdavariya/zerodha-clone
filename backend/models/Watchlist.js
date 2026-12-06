const mongoose = require("mongoose");

const watchlistSchema = new mongoose.Schema(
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
    exchange: {
      type: String,
      enum: ["NSE", "BSE"],
      default: "NSE",
    },
  },
  { timestamps: true }
);

watchlistSchema.index({ user: 1, name: 1 }, { unique: true });

module.exports = mongoose.model("Watchlist", watchlistSchema);
