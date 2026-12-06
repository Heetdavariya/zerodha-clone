const { toPaise } = require("../utils/money");

// Canonical simulated Indian equity instruments used across search, markets, watchlist, and order validation.
// All prices are simulated reference values in INR (converted to integer paise).
const RAW_INSTRUMENTS = [
  { symbol: "RELIANCE", name: "Reliance Industries Ltd", sector: "Energy", basePrice: 2450.75 },
  { symbol: "TCS", name: "Tata Consultancy Services Ltd", sector: "IT", basePrice: 3820.50 },
  { symbol: "INFY", name: "Infosys Ltd", sector: "IT", basePrice: 1540.30 },
  { symbol: "HDFCBANK", name: "HDFC Bank Ltd", sector: "Banking", basePrice: 1623.40 },
  { symbol: "ICICIBANK", name: "ICICI Bank Ltd", sector: "Banking", basePrice: 985.20 },
  { symbol: "HINDUNILVR", name: "Hindustan Unilever Ltd", sector: "FMCG", basePrice: 2480.60 },
  { symbol: "SBIN", name: "State Bank of India", sector: "Banking", basePrice: 625.80 },
  { symbol: "BAJFINANCE", name: "Bajaj Finance Ltd", sector: "Financial Services", basePrice: 7120.90 },
  { symbol: "BAJAJFINSV", name: "Bajaj Finserv Ltd", sector: "Financial Services", basePrice: 1567.30 },
  { symbol: "BHARTIARTL", name: "Bharti Airtel Ltd", sector: "Telecom", basePrice: 875.45 },
  { symbol: "KOTAKBANK", name: "Kotak Mahindra Bank Ltd", sector: "Banking", basePrice: 1756.30 },
  { symbol: "WIPRO", name: "Wipro Ltd", sector: "IT", basePrice: 445.20 },
  { symbol: "HCLTECH", name: "HCL Technologies Ltd", sector: "IT", basePrice: 1230.80 },
  { symbol: "ASIANPAINT", name: "Asian Paints Ltd", sector: "Consumer Durables", basePrice: 3150.40 },
  { symbol: "MARUTI", name: "Maruti Suzuki India Ltd", sector: "Auto", basePrice: 10250.60 },
  { symbol: "TITAN", name: "Titan Company Ltd", sector: "Consumer Durables", basePrice: 3420.75 },
  { symbol: "SUNPHARMA", name: "Sun Pharmaceutical Industries Ltd", sector: "Pharma", basePrice: 1180.50 },
  { symbol: "ULTRACEMCO", name: "UltraTech Cement Ltd", sector: "Materials", basePrice: 8920.30 },
  { symbol: "NESTLEIND", name: "Nestle India Ltd", sector: "FMCG", basePrice: 22450.80 },
  { symbol: "BRITANNIA", name: "Britannia Industries Ltd", sector: "FMCG", basePrice: 4567.80 },
  { symbol: "POWERGRID", name: "Power Grid Corporation of India Ltd", sector: "Utilities", basePrice: 245.60 },
  { symbol: "NTPC", name: "NTPC Ltd", sector: "Utilities", basePrice: 310.40 },
  { symbol: "ONGC", name: "Oil and Natural Gas Corporation Ltd", sector: "Energy", basePrice: 185.20 },
  { symbol: "TATASTEEL", name: "Tata Steel Ltd", sector: "Metals", basePrice: 130.45 },
  { symbol: "JSWSTEEL", name: "JSW Steel Ltd", sector: "Metals", basePrice: 780.30 },
  { symbol: "ADANIENT", name: "Adani Enterprises Ltd", sector: "Conglomerate", basePrice: 2580.70 },
  { symbol: "ADANIPORTS", name: "Adani Ports and SEZ Ltd", sector: "Infrastructure", basePrice: 1230.40 },
  { symbol: "COALINDIA", name: "Coal India Ltd", sector: "Metals & Mining", basePrice: 445.80 },
  { symbol: "BPCL", name: "Bharat Petroleum Corporation Ltd", sector: "Energy", basePrice: 580.30 },
  { symbol: "DIVISLAB", name: "Divi's Laboratories Ltd", sector: "Pharma", basePrice: 3580.40 },
  { symbol: "DRREDDY", name: "Dr. Reddy's Laboratories Ltd", sector: "Pharma", basePrice: 5480.90 },
  { symbol: "CIPLA", name: "Cipla Ltd", sector: "Pharma", basePrice: 1280.60 },
  { symbol: "EICHERMOT", name: "Eicher Motors Ltd", sector: "Auto", basePrice: 4250.80 },
  { symbol: "HEROMOTOCO", name: "Hero MotoCorp Ltd", sector: "Auto", basePrice: 3890.40 },
  { symbol: "BAJAJ-AUTO", name: "Bajaj Auto Ltd", sector: "Auto", basePrice: 7650.30 },
  { symbol: "TECHM", name: "Tech Mahindra Ltd", sector: "IT", basePrice: 1350.60 },
  { symbol: "LT", name: "Larsen & Toubro Ltd", sector: "Infrastructure", basePrice: 3456.70 },
  { symbol: "LTIM", name: "LTIMindtree Ltd", sector: "IT", basePrice: 5420.80 },
  { symbol: "MPHASIS", name: "Mphasis Ltd", sector: "IT", basePrice: 2680.40 },
  { symbol: "AXISBANK", name: "Axis Bank Ltd", sector: "Banking", basePrice: 1045.30 },
  { symbol: "INDUSINDBK", name: "IndusInd Bank Ltd", sector: "Banking", basePrice: 1380.20 },
  { symbol: "FEDERALBNK", name: "Federal Bank Ltd", sector: "Banking", basePrice: 168.40 },
  { symbol: "BANKBARODA", name: "Bank of Baroda", sector: "Banking", basePrice: 230.60 },
  { symbol: "PNB", name: "Punjab National Bank", sector: "Banking", basePrice: 98.40 },
  { symbol: "CANBK", name: "Canara Bank", sector: "Banking", basePrice: 105.80 },
  { symbol: "TATAMOTORS", name: "Tata Motors Ltd", sector: "Auto", basePrice: 890.30 },
  { symbol: "M&M", name: "Mahindra & Mahindra Ltd", sector: "Auto", basePrice: 1650.40 },
  { symbol: "APOLLOHOSP", name: "Apollo Hospitals Enterprise Ltd", sector: "Healthcare", basePrice: 6780.50 },
  { symbol: "GRASIM", name: "Grasim Industries Ltd", sector: "Materials", basePrice: 2180.60 },
  { symbol: "SHREECEM", name: "Shree Cement Ltd", sector: "Materials", basePrice: 25480.30 },
  { symbol: "ACC", name: "ACC Ltd", sector: "Materials", basePrice: 2380.40 },
  { symbol: "AMBUJACEM", name: "Ambuja Cements Ltd", sector: "Materials", basePrice: 620.80 },
  { symbol: "DABUR", name: "Dabur India Ltd", sector: "FMCG", basePrice: 545.30 },
  { symbol: "MARICO", name: "Marico Ltd", sector: "FMCG", basePrice: 590.20 },
  { symbol: "COLPAL", name: "Colgate-Palmolive (India) Ltd", sector: "FMCG", basePrice: 2780.50 },
  { symbol: "PIDILITIND", name: "Pidilite Industries Ltd", sector: "Chemicals", basePrice: 2880.30 },
  { symbol: "BERGEPAINT", name: "Berger Paints India Ltd", sector: "Consumer Durables", basePrice: 545.60 },
  { symbol: "HAVELLS", name: "Havells India Ltd", sector: "Consumer Durables", basePrice: 1580.40 },
  { symbol: "VOLTAS", name: "Voltas Ltd", sector: "Consumer Durables", basePrice: 1180.30 },
  { symbol: "WHIRLPOOL", name: "Whirlpool of India Ltd", sector: "Consumer Durables", basePrice: 1380.50 },
  { symbol: "ITC", name: "ITC Ltd", sector: "FMCG", basePrice: 480.30 },
  { symbol: "HINDPETRO", name: "Hindustan Petroleum Corporation Ltd", sector: "Energy", basePrice: 380.40 },
  { symbol: "IOC", name: "Indian Oil Corporation Ltd", sector: "Energy", basePrice: 168.30 },
  { symbol: "VEDL", name: "Vedanta Ltd", sector: "Metals", basePrice: 380.50 },
  { symbol: "HINDZINC", name: "Hindustan Zinc Ltd", sector: "Metals", basePrice: 290.40 },
  { symbol: "NMDC", name: "NMDC Ltd", sector: "Metals & Mining", basePrice: 230.60 },
  { symbol: "SAIL", name: "Steel Authority of India Ltd", sector: "Metals", basePrice: 98.40 },
  { symbol: "NATIONALUM", name: "National Aluminium Company Ltd", sector: "Metals", basePrice: 168.30 },
  { symbol: "MOIL", name: "MOIL Ltd", sector: "Metals & Mining", basePrice: 380.40 },
  { symbol: "RECLTD", name: "REC Ltd", sector: "Financial Services", basePrice: 480.60 },
  { symbol: "PFC", name: "Power Finance Corporation Ltd", sector: "Financial Services", basePrice: 448.30 },
  { symbol: "IRFC", name: "Indian Railway Finance Corporation Ltd", sector: "Financial Services", basePrice: 168.40 },
  { symbol: "CESC", name: "CESC Ltd", sector: "Utilities", basePrice: 145.60 },
  { symbol: "TATAPOWER", name: "Tata Power Company Ltd", sector: "Utilities", basePrice: 380.50 },
  { symbol: "ADANIGREEN", name: "Adani Green Energy Ltd", sector: "Utilities", basePrice: 1580.30 },
  { symbol: "ZOMATO", name: "Zomato Ltd", sector: "Consumer Tech", basePrice: 180.40 },
  { symbol: "NYKAA", name: "FSN E-Commerce Ventures Ltd", sector: "Consumer Tech", basePrice: 180.30 },
  { symbol: "PAYTM", name: "One 97 Communications Ltd", sector: "Fintech", basePrice: 680.50 },
  { symbol: "DELHIVERY", name: "Delhivery Ltd", sector: "Logistics", basePrice: 380.30 },
  { symbol: "IRCTC", name: "Indian Railway Catering and Tourism Corp Ltd", sector: "Travel & Hospitality", basePrice: 780.40 },
  { symbol: "MUTHOOTFIN", name: "Muthoot Finance Ltd", sector: "Financial Services", basePrice: 1580.60 },
  { symbol: "CHOLAFIN", name: "Cholamandalam Investment and Finance Co Ltd", sector: "Financial Services", basePrice: 1180.30 },
  { symbol: "BAJAJHLDNG", name: "Bajaj Holdings & Investment Ltd", sector: "Financial Services", basePrice: 8950.40 },
  { symbol: "SBILIFE", name: "SBI Life Insurance Company Ltd", sector: "Insurance", basePrice: 1380.50 },
  { symbol: "HDFCLIFE", name: "HDFC Life Insurance Company Ltd", sector: "Insurance", basePrice: 680.30 },
  { symbol: "ICICIGI", name: "ICICI Lombard General Insurance Co Ltd", sector: "Insurance", basePrice: 1780.40 },
  { symbol: "SBICARD", name: "SBI Cards and Payment Services Ltd", sector: "Financial Services", basePrice: 780.50 },
];

const INSTRUMENTS = RAW_INSTRUMENTS.map((item) => ({
  symbol: item.symbol,
  name: item.name,
  sector: item.sector,
  exchanges: ["NSE", "BSE"],
  primaryExchange: "NSE",
  basePrice: item.basePrice,
  basePricePaise: toPaise(item.basePrice),
  isSimulated: true,
}));

const INSTRUMENT_MAP = new Map(INSTRUMENTS.map((item) => [item.symbol, item]));

const LEGACY_SYMBOL_ALIASES = {
  M_M: "M&M",
  BAJAJ_AUTO: "BAJAJ-AUTO",
};

function normalizeSymbol(rawSymbol) {
  if (typeof rawSymbol !== "string") return "";
  return rawSymbol.trim().toUpperCase();
}

function getCanonicalInstrument(rawSymbol) {
  const normalized = normalizeSymbol(rawSymbol);
  if (!normalized) return null;
  return INSTRUMENT_MAP.get(normalized) || null;
}

module.exports = {
  INSTRUMENTS,
  INSTRUMENT_MAP,
  LEGACY_SYMBOL_ALIASES,
  normalizeSymbol,
  getCanonicalInstrument,
};
