export function LoadingState({ message = "Loading..." }) {
  return (
    <div className="page-loader" style={{ minHeight: 260, flexDirection: "column", gap: 12 }}>
      <div className="spinner" aria-hidden="true" />
      <span style={{ fontSize: 13, color: "var(--text-muted)" }}>{message}</span>
    </div>
  );
}

export function ErrorState({ message = "Failed to load data.", onRetry }) {
  return (
    <div
      role="alert"
      className="card"
      style={{
        padding: 28,
        textAlign: "center",
        borderColor: "#fecaca",
        background: "#fff5f5",
      }}
    >
      <div style={{ fontSize: 28, marginBottom: 8, color: "#dc2626" }}>
        <i className="fa fa-exclamation-triangle" aria-hidden="true" />
      </div>
      <div style={{ fontWeight: 600, fontSize: 15, color: "#991b1b", marginBottom: 6 }}>
        Unable to load data
      </div>
      <p style={{ fontSize: 13, color: "#b91c1c", marginBottom: onRetry ? 16 : 0 }}>{message}</p>
      {onRetry && (
        <button type="button" className="btn btn-outline btn-sm" onClick={onRetry}>
          <i className="fa fa-redo" aria-hidden="true" /> Retry
        </button>
      )}
    </div>
  );
}

export function FeedStatusBadge({ status }) {
  const config = {
    connected: {
      bg: "#ecfdf5",
      color: "#065f46",
      dot: "#10b981",
      label: "Simulated feed live",
    },
    connecting: {
      bg: "#fffbeb",
      color: "#92400e",
      dot: "#f59e0b",
      label: "Connecting feed…",
    },
    disconnected: {
      bg: "#f1f5f9",
      color: "#475569",
      dot: "#94a3b8",
      label: "Feed disconnected (stale)",
    },
    error: {
      bg: "#fff1f2",
      color: "#9f1239",
      dot: "#f43f5e",
      label: "Feed unavailable (stale)",
    },
  }[status] || {
    bg: "#f1f5f9",
    color: "#475569",
    dot: "#94a3b8",
    label: "Simulated feed",
  };

  return (
    <span
      title="All prices are server-simulated for educational paper trading"
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        padding: "4px 10px",
        borderRadius: 99,
        fontSize: 11,
        fontWeight: 600,
        background: config.bg,
        color: config.color,
        whiteSpace: "nowrap",
      }}
    >
      <span
        style={{
          width: 7,
          height: 7,
          borderRadius: "50%",
          background: config.dot,
        }}
      />
      {config.label}
    </span>
  );
}
