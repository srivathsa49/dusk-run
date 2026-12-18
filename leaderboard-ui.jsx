import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

const PAGE_SIZE = 15;
const dialog = document.getElementById("leaderboard-dialog");
const root = createRoot(document.getElementById("leaderboard-root"));

function Leaderboard() {
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    function published() {
      if (dialog.open) {
        setPage(0);
        setRevision(value => value + 1);
      }
    }
    window.addEventListener("dusk-score-published", published);
    return () => window.removeEventListener("dusk-score-published", published);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    let active = true;
    setResult(null);
    setError(false);
    async function load() {
      try {
        const url = new URL(DUSK_CONFIG.leaderboardApi);
        url.searchParams.set("offset", page * PAGE_SIZE);
        const response = await fetch(url, { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error("Leaderboard unavailable");
        const data = await response.json();
        if (!Array.isArray(data.runs) || !Number.isInteger(data.total) || data.total < 0) throw new Error("Invalid results");
        if (!active) return;
        if (page > 0 && data.runs.length === 0) setPage(Math.max(0, Math.ceil(data.total / PAGE_SIZE) - 1));
        else setResult(data);
      } catch {
        if (active) setError(true);
      } finally { clearTimeout(timeout); }
    }
    load();
    return () => { active = false; controller.abort(); clearTimeout(timeout); };
  }, [page, revision]);

  const rows = result?.runs || [];
  const total = result?.total || 0;
  const offset = page * PAGE_SIZE;
  const status = error ? "Shared leaderboard is unavailable. Try Refresh."
    : !result ? "Loading shared leaderboard…"
    : pendingFinishedScores() ? "Your latest run is awaiting server verification. This list updates when it is saved." : "";

  return <>
    <p id="leaderboard-scope">Server-verified finished runs from every player.</p>
    <button type="button" id="refresh-scores" onClick={() => setRevision(value => value + 1)}>Refresh</button>
    <ol id="leaderboard-list" start={offset + 1}>
      {rows.map((score, index) => <li key={`${offset + index}-${score.name}`}><span>{score.name}</span><strong>{score.distance} m · {score.coins} coins</strong></li>)}
    </ol>
    {result && !rows.length && <p id="leaderboard-empty">Finish a ranked run to set the first score.</p>}
    <div className="leaderboard-pages" aria-label="Leaderboard pages">
      <button type="button" id="scores-previous" disabled={!result || page === 0} onClick={() => setPage(value => Math.max(0, value - 1))}>Previous</button>
      <span id="scores-page">{rows.length ? `${offset + 1}–${offset + rows.length} of ${total}` : ""}</span>
      <button type="button" id="scores-next" disabled={!result || offset + PAGE_SIZE >= total} onClick={() => setPage(value => value + 1)}>Next</button>
    </div>
    <small role="status" id="leaderboard-status">{status}</small>
  </>;
}

let opening = 0;
window.DuskLeaderboard = {
  open() {
    if (dialog.open) return;
    root.render(<Leaderboard key={++opening} />);
    dialog.showModal();
  }
};
