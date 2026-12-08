import { collection, doc, onSnapshot } from "./firebase.js";
import { db, esc, fmtDate, requireMember, wireSignOut } from "./common.js";
import { compute, yards, feet, toParLabel, BEST_OF, SEASON_ROUNDS } from "./standings.js";

const $ = (id) => document.getElementById(id);
wireSignOut();
const { user, isAdmin } = await requireMember();
if (isAdmin) $("admin-link").classList.remove("hidden");

const state = { raw: null, fetchedAt: null, map: {}, weeks: [], open: null, got: { s: false, t: false, w: false } };

onSnapshot(doc(db, "config", "standings"), (snap) => {
  const d = snap.exists() ? snap.data() : {};
  try { state.raw = d.json ? JSON.parse(d.json) : null; } catch { state.raw = null; }
  state.fetchedAt = d.fetchedAt || null;
  state.got.s = true; render();
}, () => { state.got.s = true; render(); });
onSnapshot(doc(db, "config", "trackman"), (snap) => {
  state.map = (snap.exists() && snap.data().map) || {};
  state.got.t = true; render();
}, () => { state.got.t = true; render(); });
onSnapshot(collection(db, "weeks"), (snap) => {
  state.weeks = snap.docs.map((d) => ({ date: d.id, ...d.data() }));
  state.got.w = true; render();
}, () => { state.got.w = true; render(); });

// "Asim Mainville" -> "A. Mainville" for narrow screens, like the surnames on a real scoreboard.
const shortName = (n) => { const w = String(n).trim().split(/\s+/); return w.length > 1 ? w[0][0] + ". " + w.slice(1).join(" ") : n; };
const dateLabel = (iso, o) => fmtDate(iso, o || { weekday: "short", month: "short", day: "numeric" });

function render() {
  if (!state.got.s || !state.got.t || !state.got.w) return;
  const s = compute(state.raw, state.map, state.weeks);
  renderBoard(s);
  renderRounds(s);
  $("updated").textContent = state.fetchedAt
    ? "Scores checked with TrackMan " + new Date(state.fetchedAt).toLocaleString("en-CA", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " · " + s.finals + " of " + SEASON_ROUNDS + " rounds final." +
      (s.live.length ? " * Includes this week's scores so far (" + s.live.map((r) => r.course).join(", ") + "); they can still change until the round closes." : "")
    : "";
}

function renderBoard(s) {
  const el = $("board");
  if (!s.table.length) {
    el.innerHTML = '<p class="mboard-empty">' + (s.rounds.length
      ? "No league scores yet. They appear here as soon as matched players post a round."
      : "Scores will appear here after the first league round.") + "</p>";
    return;
  }
  el.innerHTML = '<table class="mtable"><thead><tr><th scope="col">Pos</th><th scope="col">Player</th><th scope="col" title="Points from your best ' + BEST_OF + ' rounds">Pts</th><th scope="col" title="Rounds played">Rds</th></tr></thead><tbody>' +
    s.table.map((p) => {
      const mine = p.uid === user.uid;
      const open = state.open === p.uid;
      const row = '<tr class="mrow' + (mine ? " me" : "") + '" data-uid="' + esc(p.uid) + '" tabindex="0" aria-expanded="' + open + '">' +
        '<td class="mpos">' + esc(p.label) + "</td>" +
        '<td class="mname"><span class="full">' + esc(p.name) + '</span><span class="short" aria-hidden="true">' + esc(shortName(p.name)) + "</span>" + (mine ? ' <span class="mtag">You</span>' : "") + "</td>" +
        '<td class="mpts">' + p.total + (p.provisional ? '<span class="mprov" title="Includes this week\'s round, still in progress">*</span>' : "") + "</td>" +
        '<td class="mrds">' + p.played + "</td></tr>";
      if (!open) return row;
      return row + '<tr class="mdetail"><td colspan="4"><ul>' + p.rounds.map((r) =>
        '<li class="' + (r.counts ? "counts" : "dropped") + '"><span>' + esc(dateLabel(r.date, { month: "short", day: "numeric" })) + " · " + esc(r.course) + "</span><span>" + esc(r.pos) + " · " + esc(toParLabel(r.toPar)) + " · <b>" + r.pts + " pts</b>" + (r.counts ? "" : " (not counted)") + (r.provisional ? " · in progress" : "") + "</span></li>").join("") +
        "</ul>" + (p.played > BEST_OF ? '<p class="small">Best ' + BEST_OF + " of " + p.played + " rounds count.</p>" : "") + "</td></tr>";
    }).join("") + "</tbody></table>";
  el.querySelectorAll(".mrow").forEach((tr) => {
    const toggle = () => { state.open = state.open === tr.dataset.uid ? null : tr.dataset.uid; renderBoard(s); };
    tr.addEventListener("click", toggle);
    tr.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } });
  });
}

function renderRounds(s) {
  const el = $("rounds");
  const list = s.rounds.filter((r) => r.started).sort((a, b) => b.date.localeCompare(a.date));
  if (!list.length) { el.innerHTML = '<p class="muted">Weekly results show up here once the first round starts.</p>'; return; }
  el.innerHTML = list.map((r) => {
    const closes = r.end ? new Date(r.end).toLocaleString("en-CA", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
    const chip = r.final ? '<span class="rchip final">Final</span>' : '<span class="rchip live">In progress' + (closes ? " · final " + esc(closes) : "") + "</span>";
    const rows = r.results.length
      ? '<table class="rtable"><thead><tr><th>Pos</th><th>Player</th><th>Net</th><th>Pts</th></tr></thead><tbody>' +
        r.results.map((x) => '<tr' + (x.uid === user.uid ? ' class="me"' : "") + '><td>' + esc(x.label) + "</td><td>" + esc(x.name) + '</td><td class="' + (x.toPar < 0 ? "under" : "") + '">' + esc(toParLabel(x.toPar)) + "</td><td>" + x.pts + "</td></tr>").join("") +
        "</tbody></table>"
      : '<p class="muted small" style="margin:0">No league scores yet.</p>';
    const ld = r.ld[0], ctp = r.ctp[0];
    const sides = (r.ldHoles.length || r.ctpHoles.length) ? '<div class="sides">' +
      (r.ldHoles.length ? '<div><span>Long drive · hole ' + r.ldHoles.join(", ") + "</span><b>" + (ld ? esc(ld.name) + " · " + yards(ld.m) : "No drives yet") + "</b></div>" : "") +
      (r.ctpHoles.length ? '<div><span>Closest to the pin · hole ' + r.ctpHoles.join(", ") + "</span><b>" + (ctp ? esc(ctp.name) + " · " + feet(ctp.m) : "No shots yet") + "</b></div>" : "") +
      "</div>" : "";
    return '<article class="rcard"><header><div><b>' + esc(dateLabel(r.date, { weekday: "short", month: "short", day: "numeric" })) + "</b><span>" + esc(r.course) + "</span></div>" + chip + "</header>" + rows + sides + "</article>";
  }).join("");
}
