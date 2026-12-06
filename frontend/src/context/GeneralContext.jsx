import { createContext, useState, useCallback } from "react";

const GeneralContext = createContext(null);

export const GeneralProvider = ({ children }) => {
  const [isBuyWindowOpen, setIsBuyWindowOpen] = useState(false);
  const [isSellWindowOpen, setIsSellWindowOpen] = useState(false);
  const [selectedStock, setSelectedStock] = useState("");
  const [selectedProduct, setSelectedProduct] = useState("CNC");
  const [refreshCount, setRefreshCount] = useState(0);

  const triggerRefresh = useCallback(() => {
    setRefreshCount((c) => c + 1);
  }, []);

  const openBuyWindow = useCallback((stockName = "", product = "CNC") => {
    setSelectedStock(stockName || "");
    setSelectedProduct(product === "MIS" ? "MIS" : "CNC");
    setIsBuyWindowOpen(true);
    setIsSellWindowOpen(false);
  }, []);

  const openSellWindow = useCallback((stockName = "", product = "CNC") => {
    setSelectedStock(stockName || "");
    setSelectedProduct(product === "MIS" ? "MIS" : "CNC");
    setIsSellWindowOpen(true);
    setIsBuyWindowOpen(false);
  }, []);

  const closeBuyWindow = useCallback(
    (didTrade = false) => {
      setIsBuyWindowOpen(false);
      if (didTrade) triggerRefresh();
    },
    [triggerRefresh]
  );

  const closeSellWindow = useCallback(
    (didTrade = false) => {
      setIsSellWindowOpen(false);
      if (didTrade) triggerRefresh();
    },
    [triggerRefresh]
  );

  return (
    <GeneralContext.Provider
      value={{
        isBuyWindowOpen,
        isSellWindowOpen,
        selectedStock,
        selectedProduct,
        openBuyWindow,
        openSellWindow,
        closeBuyWindow,
        closeSellWindow,
        refreshCount,
        triggerRefresh,
      }}
    >
      {children}
    </GeneralContext.Provider>
  );
};

export default GeneralContext;
