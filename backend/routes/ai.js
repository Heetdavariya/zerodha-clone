const express = require("express");
const { verifyToken } = require("../middleware/auth");
const { aiLimiter } = require("../middleware/rateLimiters");
const Holding = require("../models/Holding");
const Position = require("../models/Position");
const Order = require("../models/Order");
const Watchlist = require("../models/Watchlist");
const User = require("../models/User");
const { marketEngine } = require("../services/marketEngine");
const { fromPaise } = require("../utils/money");

const router = express.Router();

const MAX_MESSAGE_CHARS = 1000;
const MAX_HISTORY_ITEMS = 10;
const MAX_HISTORY_ITEM_CHARS = 4000;
const AI_TIMEOUT_MS = 15_000;

function validateHistory(rawHistory) {
  if (rawHistory === undefined) return { history: [] };
  if (!Array.isArray(rawHistory)) {
    return { error: "history must be an array." };
  }
  if (rawHistory.length > MAX_HISTORY_ITEMS) {
    return { error: `history cannot exceed ${MAX_HISTORY_ITEMS} messages.` };
  }

  const sanitized = [];
  for (const item of rawHistory) {
    if (!item || typeof item !== "object") {
      return { error: "Each history item must be an object." };
    }
    if (item.role !== "user" && item.role !== "assistant") {
      return { error: "History item role must be 'user' or 'assistant'." };
    }
    if (typeof item.content !== "string" || !item.content.trim()) {
      return { error: "History item content must be a non-empty string." };
    }
    if (item.content.length > MAX_HISTORY_ITEM_CHARS) {
      return { error: `History message exceeds ${MAX_HISTORY_ITEM_CHARS} characters.` };
    }
    sanitized.push({
      role: item.role === "assistant" ? "model" : "user",
      parts: [{ text: item.content.trim() }],
    });
  }
  return { history: sanitized };
}

// GET /api/ai/status — report whether AI assistant is configured
router.get("/status", verifyToken, (_req, res) => {
  const configured = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim());
  res.json({
    configured,
    provider: configured ? "Google Gemini" : null,
    disclosure:
      "When you chat with PaperKite AI, your simulated cash balance, holdings, positions, watchlist, and recent simulated orders are sent to Google Gemini to answer your question. Output is educational only and not financial advice.",
  });
});

// POST /api/ai/chat
router.post("/chat", verifyToken, aiLimiter, async (req, res, next) => {
  try {
    const apiKey = process.env.GEMINI_API_KEY ? process.env.GEMINI_API_KEY.trim() : "";
    if (!apiKey) {
      return res.status(503).json({
        message: "AI assistant is not configured on this server.",
      });
    }

    const { message, history, consentAccepted } = req.body || {};
    if (consentAccepted !== true) {
      return res.status(400).json({
        message:
          "Explicit consent is required before sharing your simulated portfolio data with the external AI provider.",
      });
    }

    if (typeof message !== "string" || !message.trim()) {
      return res.status(400).json({ message: "Message is required." });
    }
    const cleanMessage = message.trim();
    if (cleanMessage.length > MAX_MESSAGE_CHARS) {
      return res.status(400).json({
        message: `Message cannot exceed ${MAX_MESSAGE_CHARS} characters.`,
      });
    }

    const historyRes = validateHistory(history);
    if (historyRes.error) {
      return res.status(400).json({ message: historyRes.error });
    }

    const [user, holdings, positions, recentOrders, watchlist] = await Promise.all([
      User.findById(req.user._id).select("fundsPaise reservedFundsPaise"),
      Holding.find({ user: req.user._id }),
      Position.find({ user: req.user._id }),
      Order.find({ user: req.user._id }).sort({ createdAt: -1 }).limit(10),
      Watchlist.find({ user: req.user._id }),
    ]);

    if (!user) return res.status(404).json({ message: "User not found." });

    let totalInvestedPaise = 0;
    let totalCurrentPaise = 0;

    const holdingsSummary = holdings.length
      ? holdings
          .map((h) => {
            const quote = marketEngine.getQuote(h.name);
            const livePrice = quote ? quote.price : h.price;
            const livePaise = quote ? quote.pricePaise : h.pricePaise;
            const investedPaise = h.costBasisPaise ?? h.qty * h.avgPaise;
            const currentPaise = h.qty * livePaise;
            totalInvestedPaise += investedPaise;
            totalCurrentPaise += currentPaise;
            return `  - ${h.name}: ${h.qty} shares, avg ₹${h.avg.toFixed(2)}, simulated LTP ₹${livePrice.toFixed(2)}, P&L ₹${fromPaise(currentPaise - investedPaise).toFixed(2)}`;
          })
          .join("\n")
      : "  None";

    const positionsSummary = positions.length
      ? positions
          .map((p) => {
            const quote = marketEngine.getQuote(p.name);
            const livePrice = quote ? quote.price : p.price;
            const livePaise = quote ? quote.pricePaise : p.pricePaise;
            const pnl = fromPaise(p.qty * livePaise - (p.costBasisPaise ?? p.qty * p.avgPaise));
            return `  - ${p.name} (${p.product}): ${p.qty} shares, avg ₹${p.avg.toFixed(2)}, simulated LTP ₹${livePrice.toFixed(2)}, P&L ₹${pnl.toFixed(2)}`;
          })
          .join("\n")
      : "  None";

    const ordersSummary = recentOrders.length
      ? recentOrders
          .map((o) => `  - ${o.mode} ${o.qty} ${o.name} @ ₹${o.price.toFixed(2)} (${o.product}, ${o.orderType}, ${o.status})`)
          .join("\n")
      : "  None";

    const watchlistSummary = watchlist.length
      ? watchlist
          .map((w) => {
            const quote = marketEngine.getQuote(w.name);
            return `  - ${w.name} @ ₹${quote ? quote.price.toFixed(2) : "N/A"}`;
          })
          .join("\n")
      : "  None";

    const systemPrompt = `You are PaperKite AI, an educational assistant inside an Indian equity paper-trading simulator.
All balances and prices are simulated/virtual (not real money or real exchange feeds).
Be concise, friendly, and educational. Use INR context. Clearly remind the user when relevant that outputs are educational only and not financial advice. Do not give direct buy/sell instructions. Redirect off-topic questions to market education.
Simulated Available Funds: ₹${fromPaise(user.fundsPaise).toFixed(2)}
Simulated Reserved Funds: ₹${fromPaise(user.reservedFundsPaise).toFixed(2)}
Simulated Holdings Invested: ₹${fromPaise(totalInvestedPaise).toFixed(2)}
Simulated Holdings Current: ₹${fromPaise(totalCurrentPaise).toFixed(2)}
HOLDINGS:\n${holdingsSummary}
POSITIONS:\n${positionsSummary}
WATCHLIST:\n${watchlistSummary}
RECENT ORDERS:\n${ordersSummary}`;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), AI_TIMEOUT_MS);

    let geminiRes;
    try {
      geminiRes = await fetch(
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
          signal: controller.signal,
          body: JSON.stringify({
            system_instruction: { parts: [{ text: systemPrompt }] },
            contents: [...historyRes.history, { role: "user", parts: [{ text: cleanMessage }] }],
            generationConfig: { temperature: 0.6, maxOutputTokens: 500, topP: 0.9 },
          }),
        }
      );
    } catch (err) {
      if (err.name === "AbortError") {
        return res.status(504).json({ message: "AI request timed out. Please try again." });
      }
      return res.status(502).json({ message: "AI service temporarily unavailable." });
    } finally {
      clearTimeout(timeoutId);
    }

    if (!geminiRes.ok) {
      if (process.env.NODE_ENV !== "test") {
        console.error("Gemini API error status:", geminiRes.status);
      }
      return res.status(502).json({ message: "AI service temporarily unavailable." });
    }

    const geminiData = await geminiRes.json();
    const reply = geminiData?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!reply) {
      return res.status(502).json({ message: "AI provider returned an empty response." });
    }

    return res.json({ reply });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
