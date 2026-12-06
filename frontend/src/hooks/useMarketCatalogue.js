import { useEffect, useState, useCallback } from "react";
import api from "../utils/api";

let cachedInstruments = null;
let inflightPromise = null;

export function clearMarketCatalogueCache() {
  cachedInstruments = null;
  inflightPromise = null;
}

export async function fetchMarketCatalogue() {
  if (cachedInstruments) return cachedInstruments;
  if (!inflightPromise) {
    inflightPromise = api
      .get("/market/instruments")
      .then(({ data }) => {
        cachedInstruments = data.instruments || [];
        return cachedInstruments;
      })
      .finally(() => {
        inflightPromise = null;
      });
  }
  return inflightPromise;
}

export default function useMarketCatalogue() {
  const [instruments, setInstruments] = useState(() => cachedInstruments || []);
  const [loading, setLoading] = useState(() => !cachedInstruments);
  const [error, setError] = useState("");

  const reload = useCallback(async () => {
    setLoading(true);
    setError("");
    clearMarketCatalogueCache();
    try {
      const list = await fetchMarketCatalogue();
      setInstruments(list);
    } catch (err) {
      setError(err.response?.data?.message || "Failed to load instrument catalogue.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    if (!cachedInstruments) {
      fetchMarketCatalogue()
        .then((list) => {
          if (active) {
            setInstruments(list);
            setLoading(false);
          }
        })
        .catch((err) => {
          if (active) {
            setError(err.response?.data?.message || "Failed to load instrument catalogue.");
            setLoading(false);
          }
        });
    }
    return () => {
      active = false;
    };
  }, []);

  return { instruments, loading, error, reload };
}
