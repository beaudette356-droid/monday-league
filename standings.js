// League scoring for the TrackMan leaderboard.
// Raw results come from config/standings (copied hourly from TrackMan by the email script).
// Name matches live in config/trackman.map: TrackMan player id -> { uid, name } or { ignore: true }.
//
// Rules: only players matched to a league player count. Each round is ranked by net score
// (to par, lower is better) among league players who finished it; ties share the position
// and its points. Points: 15, 12, 10, 9, 8 … 1 (13th and below get 0). A round counts as soon
// as scores come in (provisional while TrackMan still has it open, final once it closes).
// Each player's best 12 rounds make up their total.

export const POINTS = [15, 12, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1];
export const BEST_OF = 12;
export const SEASON_ROUNDS = 20;

export const pointsFor = (pos) => POINTS[pos - 1] || 0;
const M_TO_YD = 1.0936133;
const M_TO_FT = 3.2808399;

export function yards(m) { return (m * M_TO_YD).toFixed(1) + " yds"; }
export function feet(m) {
  const inches = Math.round(m * M_TO_FT * 12);
  const ft = Math.floor(inches / 12), inch = inches % 12;
  return ft ? ft + " ft " + inch + " in" : inch + " in";
}
export function toParLabel(n) { return n === 0 ? "E" : n > 0 ? "+" + n : String(n); }

// Rank items by key (lower is better unless desc). Ties share the position.
function rank(items, key, desc) {
  const sorted = [...items].sort((a, b) => desc ? b[key] - a[key] : a[key] - b[key]);
  return sorted.map((it) => ({ ...it, pos: 1 + sorted.filter((o) => desc ? o[key] > it[key] : o[key] < it[key]).length }));
}
function labels(list) {
  return list.map((it) => ({ ...it, label: (list.filter((o) => o.pos === it.pos).length > 1 ? "T" : "") + it.pos }));
}

// Find the league Monday a TrackMan round belongs to: the week with the same course, else the
// Monday on or before the round's start.
function weekFor(round, weeks) {
  const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const start = String(round.start || "").slice(0, 10), end = String(round.end || "").slice(0, 10);
  const byCourse = weeks.filter((w) => w.course && norm(w.course) === norm(round.course));
  const inside = byCourse.find((w) => w.date >= addDays(start, -7) && w.date <= end) || byCourse[0];
  if (inside) return inside;
  return [...weeks].filter((w) => w.date >= addDays(start, -6) && w.date <= end)[0] || null;
}
function addDays(iso, n) {
  if (!iso) return "";
  const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function compute(raw, map = {}, weeks = []) {
  const who = (pid) => { const m = map[pid]; return m && m.uid && !m.ignore ? m : null; };
  const rounds = (raw && raw.rounds ? raw.rounds : []).map((r, i) => {
    // One score per league player (if two TrackMan accounts are matched to the same person, keep the better).
    const best = new Map();
    for (const x of r.results || []) {
      const m = who(x.pid);
      if (!m || x.state !== "PLAYED" || typeof x.toPar !== "number") continue;
      const prev = best.get(m.uid);
      if (!prev || x.toPar < prev.toPar) best.set(m.uid, { uid: m.uid, name: m.name, toPar: x.toPar });
    }
    const results = labels(rank([...best.values()], "toPar")).map((x) => ({ ...x, pts: pointsFor(x.pos) }));
    const side = (list, desc) => {
      const seen = new Map();
      for (const x of list || []) {
        const m = who(x.pid); if (!m) continue;
        const prev = seen.get(m.uid);
        if (!prev || (desc ? x.m > prev.m : x.m < prev.m)) seen.set(m.uid, { uid: m.uid, name: m.name, m: x.m, hole: x.hole });
      }
      return labels(rank([...seen.values()], "m", desc));
    };
    const week = weekFor(r, weeks);
    return {
      key: (r.tid || "") + ":" + r.n, idx: i, n: r.n, course: r.course, start: r.start, end: r.end,
      date: week ? week.date : String(r.start || "").slice(0, 10),
      final: r.state === "COMPLETED", started: r.state === "STARTED" || r.state === "COMPLETED",
      results, ld: side(r.ld, true), ctp: side(r.ctp, false),
      ldHoles: r.ldHoles || [], ctpHoles: r.ctpHoles || []
    };
  });

  const finals = rounds.filter((r) => r.final);
  const counted = rounds.filter((r) => r.started && r.results.length);
  const people = new Map();
  counted.forEach((r) => r.results.forEach((x) => {
    if (!people.has(x.uid)) people.set(x.uid, { uid: x.uid, name: x.name, rounds: [] });
    people.get(x.uid).rounds.push({ key: r.key, date: r.date, course: r.course, pos: x.label, toPar: x.toPar, pts: x.pts, provisional: !r.final });
  }));
  const table = [...people.values()].map((p) => {
    const order = [...p.rounds].sort((a, b) => b.pts - a.pts || a.toPar - b.toPar);
    const counted = new Set(order.slice(0, BEST_OF).map((x) => x.key));
    p.rounds.forEach((x) => { x.counts = counted.has(x.key); });
    p.rounds.sort((a, b) => a.date.localeCompare(b.date));
    return { ...p, total: order.slice(0, BEST_OF).reduce((s, x) => s + x.pts, 0), played: p.rounds.length,
      provisional: p.rounds.some((x) => x.provisional && x.counts) };
  });
  const ranked = labels(rank(table, "total", true)).sort((a, b) => a.pos - b.pos || a.name.localeCompare(b.name));

  const unmatched = Object.entries((raw && raw.players) || {})
    .filter(([pid]) => !map[pid])
    .map(([pid, p]) => ({ pid, name: p.name }));
  const live = counted.filter((r) => !r.final);
  return { table: ranked, rounds, finals: finals.length, live, unmatched };
}
