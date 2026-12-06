const mongoose = require("mongoose");
const { INSTRUMENTS } = require("../data/instruments");

const instrumentSchema = new mongoose.Schema(
  {
    symbol: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    sector: {
      type: String,
      required: true,
      trim: true,
    },
    exchanges: {
      type: [String],
      enum: ["NSE", "BSE"],
      default: ["NSE", "BSE"],
    },
    primaryExchange: {
      type: String,
      enum: ["NSE", "BSE"],
      default: "NSE",
    },
    basePricePaise: {
      type: Number,
      required: true,
      min: 1,
    },
    isSimulated: {
      type: Boolean,
      default: true,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true }
);

instrumentSchema.index({ name: 1 });
instrumentSchema.index({ isActive: 1, symbol: 1 });

const Instrument = mongoose.model("Instrument", instrumentSchema);

async function syncInstruments() {
  const ops = INSTRUMENTS.map((inst) => ({
    updateOne: {
      filter: { symbol: inst.symbol },
      update: {
        $set: {
          name: inst.name,
          sector: inst.sector,
          exchanges: inst.exchanges,
          primaryExchange: inst.primaryExchange,
          basePricePaise: inst.basePricePaise,
          isSimulated: true,
          isActive: true,
        },
      },
      upsert: true,
    },
  }));
  if (ops.length > 0) {
    await Instrument.bulkWrite(ops, { ordered: false });
  }
}

module.exports = { Instrument, syncInstruments };
