{
// ───────────── 基本工具 ─────────────
const qs = new URLSearchParams(location.search);
const SESSION = (qs.get("s") || "main").replace(/[^a-zA-Z0-9_-]/g, "") || "main";
const TEACHER = qs.has("teacher");
const VIEW = qs.get("view");
// 老師觀看：?watch=組別 顯示台韓兩個畫面；?watch=組別&as=TW|KR 是其中一個（只能看，不能按）
const WATCH = qs.get("watch") && /^[1-8]$/.test(qs.get("watch")) ? qs.get("watch") : null;
const SPEC = WATCH && /^(TW|KR)$/.test(qs.get("as") || "") ? qs.get("as") : null;
const WALL = WATCH && !SPEC;
const CTL = SPEC && qs.get("ctl") === "1"; // 老師操作：可以替這組翻頁、表決
const TEACHER_PIN_HASH = "1iqao4d";
const pinHash = s => { let h = 2166136261; for (const c of "ds26:" + s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0).toString(36); };
const TAUTH_KEY = "ds-tauth";
const NEEDS_AUTH = TEACHER || WALL || !!SPEC;
let tAuthErr = false;
const tAuthed = () => !NEEDS_AUTH || lget(TAUTH_KEY, "") === TEACHER_PIN_HASH;
const NAV_ACTS = ["start", "close", "more", "next", "prev", "reveal", "wyrnext", "cd"];
const manual = r => !!(r && r.meta && r.meta.manual);
// 切換自動／手動。切回自動時，如果時間已經過了，就從現在開始顯示 30 秒決議公告
function setManual(g, meta, on) {
  const st = meta && meta.step && STEPS[meta.step - 1];
  const expired = st && !st.final && !meta.closedAt && now() > (meta.at || 0) + st.min * 60000;
  S.update(`s/${SESSION}/g/${g}/meta`, { manual: on, closedAt: !on && expired ? now() : (meta && meta.closedAt) || null });
}
const GROUPS = 8;
const app = document.getElementById("app");
const cdEl = document.getElementById("cd");
const modalEl = document.getElementById("modal");

function makeStore(s) {
  return {
    get(k, d) { try { const v = s.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v) { try { s.setItem(k, JSON.stringify(v)); } catch (e) {} },
    del(k) { try { s.removeItem(k); } catch (e) {} }
  };
}
let store = makeStore(sessionStorage);
const lget = (k, d) => { try { return localStorage.getItem(k) || d; } catch (e) { return d; } };
const lset = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };

const ME_KEY = "ds-me-" + SESSION;
let me = SPEC ? { pid: "__spec_" + SPEC, group: Number(WATCH), spec: SPEC } : null; // {pid, group}
let lang = /^(zh|ko|en)$/.test(qs.get("lang") || "") ? qs.get("lang") : lget("ds-lang", (navigator.language || "en").startsWith("ko") ? "ko" : (navigator.language || "").startsWith("zh") ? "zh" : "en");

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (s, v) => v ? String(s).replace(/\{(\w+)\}/g, (_, k) => v[k] ?? "") : s;
const L = o => o ? (o[lang] ?? o.en) : "";
const tr = (k, v) => fmt(L(T[k]), v);
const tobj = (k, v) => ({ en: fmt(T[k].en, v), zh: fmt(T[k].zh, v), ko: fmt(T[k].ko, v) });
// 主要語言 + 小字英文
const bi = o => esc(L(o)) + (lang !== "en" && o.en && o.en !== L(o) ? `<small class="en">${esc(o.en)}</small>` : "");
const biT = (k, v) => bi(tobj(k, v));
const arr = v => Array.isArray(v) ? v : (v && typeof v === "object" ? Object.values(v) : (v ? [v] : []));
const rid = () => Math.random().toString(36).slice(2, 10);

// ───────────── 同步層：Firebase 或本機試玩 ─────────────
function LocalStore() {
  const KEY = "dreamschool-db";
  const ch = "BroadcastChannel" in window ? new BroadcastChannel("dreamschool") : null;
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } };
  let tree = load();
  const subs = new Set();
  const seg = p => p.split("/").filter(Boolean);
  const get = p => { let o = tree; for (const s of seg(p)) { if (o == null || typeof o !== "object") return null; o = o[s]; } return o === undefined ? null : o; };
  const put = (p, v) => {
    const ss = seg(p); let o = tree;
    for (let i = 0; i < ss.length - 1; i++) { if (typeof o[ss[i]] !== "object" || o[ss[i]] === null) o[ss[i]] = {}; o = o[ss[i]]; }
    const last = ss[ss.length - 1];
    if (v === null || v === undefined) delete o[last]; else o[last] = JSON.parse(JSON.stringify(v));
  };
  const fire = () => { for (const s of subs) s.check(); };
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(tree)); } catch (e) {} if (ch) ch.postMessage(1); fire(); };
  addEventListener("storage", e => { if (e.key === KEY) { tree = load(); fire(); } });
  if (ch) ch.onmessage = () => { tree = load(); fire(); };
  return {
    local: true,
    now: () => Date.now(),
    sub(p, cb) {
      const s = { last: undefined, check() { const j = JSON.stringify(get(p)); if (j !== s.last) { s.last = j; cb(JSON.parse(j)); } } };
      subs.add(s); s.check(); return () => subs.delete(s);
    },
    set(p, v) { tree = load(); put(p, v); save(); },
    update(p, o) { tree = load(); for (const k in o) put(p + "/" + k, o[k]); save(); },
    remove(p) { tree = load(); put(p, null); save(); },
    tx(p, fn) {
      tree = load();
      const cur = get(p);
      const next = fn(cur === null ? null : JSON.parse(JSON.stringify(cur)));
      if (next === undefined) return;
      put(p, next);
      save();
    }
  };
}
function loadScript(src) { return new Promise((ok, no) => { const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = no; document.head.appendChild(s); }); }
async function FireStore(cfg) {
  const V = "10.12.2";
  await loadScript(`https://www.gstatic.com/firebasejs/${V}/firebase-app-compat.js`);
  await loadScript(`https://www.gstatic.com/firebasejs/${V}/firebase-database-compat.js`);
  firebase.initializeApp(cfg);
  const db = firebase.database();
  let off = 0;
  db.ref(".info/serverTimeOffset").on("value", s => { off = s.val() || 0; });
  return {
    local: false,
    now: () => Date.now() + off,
    sub(p, cb) { const r = db.ref(p); const h = s => cb(s.val()); r.on("value", h); return () => r.off("value", h); },
    set: (p, v) => db.ref(p).set(v),
    update: (p, o) => db.ref(p).update(o),
    remove: p => db.ref(p).remove(),
    tx: (p, fn) => db.ref(p).transaction(fn)
  };
}
let S;
const now = () => S.now();
const base = () => `s/${SESSION}/g/${me.group}`;

// ───────────── 成員、翻頁人、說話順序 ─────────────
let room = null, unsub = null;
function members(r) {
  return Object.entries((r && r.members) || {}).filter(([, v]) => v && v.name).map(([id, v]) => ({ id, ...v })).sort((a, b) => (a.at || 0) - (b.at || 0));
}
const online = m => m.bot || now() - (m.seen || 0) < 30000;
function interleave(list) {
  const kr = list.filter(m => m.side === "KR"), tw = list.filter(m => m.side === "TW"), out = [];
  for (let i = 0; i < Math.max(kr.length, tw.length); i++) { if (kr[i]) out.push(kr[i]); if (tw[i]) out.push(tw[i]); }
  return out;
}
function navigatorOf(r) {
  const rot = interleave(members(r)).filter(m => online(m) && !m.bot);
  if (!rot.length) return null;
  return rot[((r.meta?.step || 1) - 1) % rot.length];
}
function speakOrder(r) {
  const rot = interleave(members(r)).filter(online);
  if (!rot.length) return [];
  const k = ((r.meta?.step || 1) * 3) % rot.length;
  return rot.slice(k).concat(rot.slice(0, k));
}

// ───────────── 投票 ─────────────
const votes = (r, key) => (r && r.v && r.v[key]) || {};
const myVote = (r, key) => arr(votes(r, key)[me.pid]);
function tally(r, key) { const c = {}; for (const v of Object.values(votes(r, key))) for (const x of arr(v)) c[x] = (c[x] || 0) + 1; return c; }
function top(r, key, opts, n) {
  const c = tally(r, key);
  return opts.map((o, i) => ({ o, i, n: c[o.id] || 0 })).filter(x => x.n > 0).sort((a, b) => b.n - a.n || a.i - b.i).slice(0, n).map(x => x.o);
}
function optsFor(r, key, list) {
  const own = (r && r.own && r.own[key]) || {};
  return list.concat(Object.entries(own).filter(([, t]) => t).map(([pid, t]) => ({ id: "own_" + pid, en: String(t), zh: String(t), ko: String(t), own: true })));
}
function doVote(key, v, max) {
  let cur = myVote(room, key).slice();
  if (cur.includes(v)) cur = cur.filter(x => x !== v);
  else if (max == 1) cur = [v];
  else { cur.push(v); if (cur.length > max) cur.shift(); }
  S.set(`${base()}/v/${key}/${me.pid}`, cur.length ? cur : null);
}

// ───────────── 小元件 ─────────────
const dot = m => `<i class="dot ${m.side}" title="${esc(m.name)}">${esc((m.name || "?").trim().charAt(0).toUpperCase())}</i>`;
function chip(m, extra = "") {
  return `<span class="chip ${m.side} ${online(m) ? "" : "off"}"><b>${esc(m.name)}</b>${m.native ? `<span class="n">${esc(m.native)}</span>` : ""}${m.id === me.pid ? `<span class="n">(${esc(tr("you"))})</span>` : ""}${extra}</span>`;
}
function progress(elig, doneIds) {
  const left = elig.filter(m => !doneIds.has(m.id));
  if (!elig.length) return "";
  return `<p class="prog">${left.length ? `${esc(tr("votedN", { a: elig.length - left.length, b: elig.length }))} · ${esc(tr("waitingFor"))}: ${left.map(m => esc(m.name)).join(", ")}` : `<b class="ok">${esc(tr("everyoneDone"))}</b>`}</p>`;
}
function voteBlock(r, key, opts, max, label, o = {}) {
  const mine = myVote(r, key), vm = votes(r, key);
  const elig = o.voters || members(r).filter(online);
  const voted = new Set(elig.filter(m => arr(vm[m.id]).length).map(m => m.id));
  const who = id => members(r).filter(m => arr(vm[m.id]).includes(id));
  return `<section class="card">
    <h3>${bi(label)}</h3><p class="hint">${max > 1 ? esc(tr("pickN", { n: max })) : esc(tr("pick1"))}</p>
    <div class="opts">${opts.map(op => `<button class="opt ${mine.includes(op.id) ? "on" : ""}" data-act="vote" data-k="${key}" data-v="${esc(op.id)}" data-max="${max}">
      <span>${op.own ? esc(op.en) : bi(op)}${op.fx ? `<span class="mfx">${miniFx(op.fx)}</span>` : ""}</span><span class="dots">${who(op.id).map(dot).join("")}</span></button>`).join("")}</div>
    ${o.own ? `<div class="own"><input type="text" id="own-${key}" maxlength="40" placeholder="${esc(tr("yourOwn"))}" autocomplete="off"><button class="btn small" data-act="own" data-k="${key}" data-max="${max}">${esc(tr("add"))}</button></div>` : ""}
    ${progress(elig, voted)}
  </section>`;
}
function doneBlock(r, key, label) {
  const d = (r.done && r.done[key]) || {};
  const elig = members(r).filter(online);
  const on = !!d[me.pid];
  return `<section class="card"><button class="btn big ${on ? "yel" : ""}" data-act="done" data-k="${key}">${on ? "✓ " : ""}${esc(L(label))}</button>
    ${progress(elig, new Set(Object.keys(d).filter(k => d[k])))}</section>`;
}
const mySide = r => SPEC || ((members(r).find(m => m.id === me.pid) || {}).side) || "TW";
const isNav = r => { if (CTL) return true; const n = navigatorOf(r); return n && n.id === me.pid; };
function cdButton(r, label) {
  return isNav(r) ? `<button class="btn big yel" data-act="cd">${esc(L(label))}</button>` : "";
}

// ───────────── 決策（沒人投票時用抽籤，讓成品一定做得出來） ─────────────
let DASHG = 0;
const gseed = () => Number(DASHG || (me && me.group) || VIEW || 1);
function pick(r, key, opts, n) {
  const t = top(r, key, opts, n);
  if (t.length) return { l: t, auto: false };
  let h = 0; for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return { l: shuffle(opts.filter(o => !o.own), rng(gseed() * 131 + h)).slice(0, n), auto: true };
}
function everyPick(r, key, opts) {
  const ids = Object.keys(tally(r, key));
  const l = opts.filter(o => ids.includes(o.id));
  return l.length ? { l, auto: false } : pick(r, key, opts, 1);
}
const autoNote = p => p.auto ? `<p class="auto">${esc(tr("autoPick"))}</p>` : "";

// ───────────── 學校資料 ─────────────
const DEFAULT_COLOR = COLORS[4];
function school(r) {
  const w = pick(r, "name", optsFor(r, "name", WORDS), 2).l;
  return {
    name: { en: w.map(x => x.en).join(" ") + " " + T.schoolSuffix.en, zh: w.map(x => x.zh).join("") + T.schoolSuffix.zh, ko: w.map(x => x.ko).join(" ") + " " + T.schoolSuffix.ko },
    mascot: pick(r, "mascot", MASCOTS, 1).l[0],
    color: pick(r, "color", COLORS, 1).l[0] || DEFAULT_COLOR,
    motto: pick(r, "motto", optsFor(r, "motto", MOTTOS), 1).l[0],
    pose: pick(r, "pose", optsFor(r, "pose", POSES), 1).l[0]
  };
}
const MASCOT_SVG = {
  cat: `<path d="M84 72q14-4 6-18" stroke="#f2a65a" stroke-width="7" fill="none" stroke-linecap="round"/><ellipse cx="57" cy="70" rx="30" ry="16" fill="#f2a65a"/><path d="M19 50l3-15 9 10zM36 45l8-11 2 15z" fill="#f2a65a"/><circle cx="33" cy="58" r="16" fill="#f2a65a"/><path d="M24 58q3 3 6 0M36 58q3 3 6 0" stroke="#3a2a1a" stroke-width="2.2" fill="none" stroke-linecap="round"/><path d="M31 64l2 2 2-2" stroke="#3a2a1a" stroke-width="1.8" fill="none"/><text x="56" y="40" font-size="13" font-family="sans-serif" font-weight="700" fill="#3a2a1a">z</text><text x="66" y="28" font-size="18" font-family="sans-serif" font-weight="700" fill="#3a2a1a">Z</text>`,
  boba: `<rect x="54" y="4" width="7" height="44" rx="2" fill="#ff6b6b" transform="rotate(14 57 26)"/><path d="M28 30h44l-7 60H35z" fill="#ecd3ae" stroke="#5b3a29" stroke-width="3" stroke-linejoin="round"/><rect x="24" y="24" width="52" height="9" rx="4" fill="#5b3a29"/><g fill="#3a2418"><circle cx="42" cy="82" r="4.5"/><circle cx="51" cy="84" r="4.5"/><circle cx="60" cy="81" r="4.5"/><circle cx="46" cy="74" r="4.5"/><circle cx="56" cy="73" r="4.5"/></g><path d="M40 50q4 4 8 0M54 50q4 4 8 0" stroke="#5b3a29" stroke-width="2.2" fill="none"/>`,
  ramyeon: `<path d="M38 22q-6-7 0-14M50 22q-6-7 0-14M62 22q-6-7 0-14" stroke="#9aa" stroke-width="2.5" fill="none" stroke-linecap="round"/><path d="M66 10l18 42M72 8l18 40" stroke="#8b5a2b" stroke-width="3.5" stroke-linecap="round"/><path d="M22 50q6-10 12 0t12 0 12 0 12 0 10 0" stroke="#f4cf3a" stroke-width="6" fill="none"/><ellipse cx="62" cy="44" rx="10" ry="7" fill="#fff"/><circle cx="62" cy="44" r="4" fill="#f5a623"/><path d="M14 50h72a36 32 0 0 1-72 0z" fill="#d9372b"/><path d="M26 64h48" stroke="#fff" stroke-width="3" stroke-dasharray="6 5"/>`,
  chicken: `<g transform="rotate(-32 50 50)"><rect x="60" y="45" width="24" height="10" fill="#fff6e0" stroke="#c9b48a" stroke-width="1.5"/><circle cx="86" cy="44" r="7" fill="#fff6e0" stroke="#c9b48a" stroke-width="1.5"/><circle cx="86" cy="56" r="7" fill="#fff6e0" stroke="#c9b48a" stroke-width="1.5"/><ellipse cx="40" cy="50" rx="28" ry="22" fill="#d4892a"/><path d="M24 40q8-7 18-4M24 58q10 6 20 0M44 47q6-3 12 1" stroke="#a8641a" stroke-width="2.5" fill="none" stroke-linecap="round"/></g>`,
  tiger: `<circle cx="27" cy="27" r="11" fill="#f39c12"/><circle cx="73" cy="27" r="11" fill="#f39c12"/><circle cx="27" cy="27" r="5" fill="#ffd9a0"/><circle cx="73" cy="27" r="5" fill="#ffd9a0"/><circle cx="50" cy="55" r="33" fill="#f39c12"/><ellipse cx="50" cy="70" rx="17" ry="12" fill="#fff"/><path d="M50 22v11M39 24l3 9M61 24l-3 9M17 50h11M18 61h9M83 50H72M82 61h-9" stroke="#222" stroke-width="3.5" stroke-linecap="round"/><circle cx="38" cy="51" r="4.5" fill="#222"/><circle cx="62" cy="51" r="4.5" fill="#222"/><path d="M45 64h10l-5 6z" fill="#e05a7a"/><path d="M50 70q-4 5-8 2M50 70q4 5 8 2" stroke="#222" stroke-width="2" fill="none"/>`,
  owl: `<ellipse cx="50" cy="60" rx="32" ry="35" fill="#8d6e63"/><ellipse cx="50" cy="72" rx="19" ry="20" fill="#e3d5cf"/><circle cx="37" cy="47" r="12" fill="#fff"/><circle cx="63" cy="47" r="12" fill="#fff"/><circle cx="38" cy="48" r="5.5" fill="#222"/><circle cx="62" cy="48" r="5.5" fill="#222"/><path d="M45 57h10l-5 8z" fill="#f5a623"/><path d="M41 74q4 3 8 0M52 81q4 3 8 0M41 87q4 3 8 0" stroke="#a1887f" stroke-width="2" fill="none"/><path d="M50 4l28 10-28 10-28-10z" fill="#222"/><rect x="39" y="16" width="22" height="9" fill="#222"/><path d="M76 14v14" stroke="#f5c518" stroke-width="2.5"/><circle cx="76" cy="29" r="2.5" fill="#f5c518"/>`,
  whale: `<path d="M50 28q-2-10-8-15M50 28V10M50 28q2-10 8-15" stroke="#7cc4f5" stroke-width="3" fill="none" stroke-linecap="round"/><path d="M84 54l13-15-2 18 4 11-15-7z" fill="#4a90d9"/><path d="M8 60q0-28 42-28t40 28q0 22-41 22T8 60z" fill="#4a90d9"/><path d="M9 62q22 12 80 0q-2 20-40 20T9 62z" fill="#d3e9fb"/><circle cx="29" cy="55" r="3.5" fill="#123"/><path d="M20 65q8 5 16 0" stroke="#123" stroke-width="2" fill="none"/><circle cx="24" cy="61" r="3" fill="#f7a8b8" opacity=".7"/>`,
  pigeon: `<ellipse cx="56" cy="62" rx="29" ry="21" fill="#9aa3ad"/><path d="M46 56q20-6 32 10q-18 7-32-10z" fill="#77818c"/><path d="M80 58l14-6-6 12z" fill="#77818c"/><circle cx="33" cy="40" r="14" fill="#9aa3ad"/><path d="M24 50q9 9 20 4" stroke="#4fae96" stroke-width="6" fill="none"/><circle cx="30" cy="37" r="3.6" fill="#ff8a00"/><circle cx="30" cy="37" r="1.6" fill="#111"/><path d="M20 41l-9 3 9 3z" fill="#444"/><path d="M50 82v9M62 82v9M47 91h6M59 91h6" stroke="#e07a5f" stroke-width="3" stroke-linecap="round"/>`
};
let uidN = 0;
function badgeSVG(sc) {
  const id = "arc" + (uidN++);
  const [c1, c2] = sc.color.c;
  const nm = sc.name.en.toUpperCase();
  const fs = Math.min(17, 330 / Math.max(nm.length, 8));
  const mt = sc.motto ? sc.motto.en : "";
  const mfs = Math.min(15, 360 / Math.max(mt.length, 10));
  return `<svg viewBox="0 0 240 280" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${esc(sc.name.en)}">
  <defs><path id="${id}" d="M44 118A76 76 0 0 1 196 118"/></defs>
  <path d="M120 6L226 38V138C226 210 172 254 120 274C68 254 14 210 14 138V38Z" fill="${c1}" stroke="#141a2e" stroke-width="4"/>
  <path d="M120 20L212 48V138C212 200 165 238 120 258C75 238 28 200 28 138V48Z" fill="${c2}"/>
  <text font-family="Jua, sans-serif" font-size="${fs}" fill="${c1}" text-anchor="middle" letter-spacing="1"><textPath href="#${id}" startOffset="50%">${esc(nm)}</textPath></text>
  <circle cx="120" cy="140" r="54" fill="#fff" stroke="${c1}" stroke-width="5"/>
  <g transform="translate(74 94) scale(.92)">${sc.mascot ? MASCOT_SVG[sc.mascot.id] : `<text x="50" y="68" font-size="56" text-anchor="middle" font-family="Jua, sans-serif" fill="${c1}">?</text>`}</g>
  <path d="M4 200h232l-12 15 12 15H4l12-15z" fill="${c1}" stroke="#141a2e" stroke-width="3"/>
  <text x="120" y="${215 + mfs * 0.35}" font-family="Jua, sans-serif" font-size="${mfs}" fill="#fff" text-anchor="middle">${esc(mt || "· · ·")}</text>
  <text x="120" y="241" font-family="sans-serif" font-weight="700" font-size="9" fill="${c1}" text-anchor="middle">EST. 2026</text>
  <text x="120" y="251" font-family="sans-serif" font-weight="700" font-size="6.5" fill="${c1}" text-anchor="middle">TAIWAN × KOREA</text>
  </svg>`;
}
function rng(seed) { let s = seed >>> 0 || 1; return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296; }
function shuffle(a, rnd) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function newRules(r) { return pick(r, "newrule", optsFor(r, "newrule", NEW_RULES), 3).l; }
const built = r => FACILITIES.filter(f => r && r.build && r.build[f.id]);
function timetable(r, group) {
  const delP = everyPick(r, "delsub", SUBJECTS), delIds = delP.l.map(s => s.id);
  const inv = pick(r, "newsub", optsFor(r, "newsub", NEW_SUBJECTS), 3).l;
  const keep = SUBJECTS.filter(s => !delIds.includes(s.id));
  const rnd = rng(Number(group || 1) * 977 + 13);
  const pool = [];
  inv.forEach(s => { for (let i = 0; i < Math.max(2, Math.ceil(8 / inv.length)); i++) pool.push({ s, n: 1 }); });
  const fallback = keep.length ? keep : inv;
  const k2 = shuffle(fallback.slice(), rnd);
  for (let i = 0; pool.length < 30; i++) pool.push({ s: k2[i % k2.length], n: keep.length ? 0 : 1 });
  const st = pick(r, "start", START_TIMES, 1).l[0], ll = pick(r, "lunchlen", LUNCH_LEN, 1).l[0];
  return { slots: shuffle(pool.slice(0, 30), rnd), del: delP.l, start: st.h * 60, lunch: ll };
}
const hhmm = m => `${Math.floor(m / 60)}:${String(Math.round(m % 60)).padStart(2, "0")}`;
function lunchMenu(r) {
  const p = side => everyPick(r, "lunch" + side, LUNCH[side]).l;
  const tw = p("TW"), kr = p("KR");
  return T.days.en.map((_, i) => [tw[i % tw.length], kr[i % kr.length]]);
}
function wyrResult(r, i) {
  const c = tally(r, "wyr" + i), a = c.a || 0, b = c.b || 0;
  if (!a && !b) return null;
  return a > b || (a === b && i % 2 === 0) ? "a" : "b";
}
function policies(r) {
  const out = [];
  const inWyr = !!(r && r.meta && r.meta.step === 10 && !closedAt(r));
  const curWyr = Math.min((r && r.meta && r.meta.wyr) || 0, WYR.length - 1);
  const rev = !!(r && r.meta && r.meta.rev);
  WYR.forEach((q, i) => {
    if (inWyr && i === curWyr && !rev) return;
    const x = wyrResult(r, i);
    if (x) out.push({ i, x, p: x === "a" ? q.pa : q.pb });
  });
  if (!out.length && !inWyr) out.push({ i: curWyr, x: "a", p: WYR[curWyr].pa, auto: true });
  return out;
}
function roleOf(r, m) {
  const v = arr(votes(r, "role")[m.id])[0];
  return optsFor(r, "role", ROLES).find(o => o.id === v) || null;
}
function uniformData(r) {
  const g = k => pick(r, "u_" + k, UNI[k], 1).l[0];
  const col = g("color");
  return { top: g("top"), color: col, c: col.c || school(r).color.c[0], bottom: g("bottom"), acc: g("acc"), shoes: g("shoes") };
}

// ───────────── 數值（幸福、學力、人氣、預算） ─────────────
const STAT_KEYS = ["happy", "brains", "fame", "budget"];
const STAT_COL = ["#ff5c8d", "#3d7cf0", "#f29900", "#13a074"];
const fxOf = (cat, o, dflt) => (o && FX[cat] && FX[cat][o.own ? "own" : o.id]) || dflt || [0, 0, 0, 0];
function sumFx(list) { const s = [0, 0, 0, 0]; for (const f of list) for (let k = 0; k < 4; k++) s[k] += f[k] || 0; return s; }
const stepFx = (r, i) => (STEPS[i] && STEPS[i].fx ? STEPS[i].fx(r) : []);
function stats(r, upto) {
  const s = [50, 50, 20, 100];
  for (let i = 0; i < upto && i < STEPS.length; i++) { const f = sumFx(stepFx(r, i)); for (let k = 0; k < 4; k++) s[k] += f[k]; }
  return s;
}
function hq(r, upto, extra) {
  const sc = school(r), s = stats(r, upto);
  return `<div class="hq"><div class="hqb">${badgeSVG(sc)}</div>${extra ? `<div class="hqx">${extra}</div>` : ""}<div class="hqm"><b class="jua">${esc(L(sc.name))}</b>
    <div class="bars">${STAT_KEYS.map((k, i) => `<div class="sb"><span>${esc(tr(k))}</span><i><u style="width:${Math.max(0, Math.min(100, i === 3 ? s[i] : s[i] / 2))}%;background:${STAT_COL[i]}"></u></i><b style="color:${s[i] < 0 ? "var(--kr)" : "inherit"}">${s[i]}</b></div>`).join("")}</div></div></div>`;
}
const fxChips = f => STAT_KEYS.map((k, i) => f[i] ? `<span class="fxc" style="--c:${STAT_COL[i]}">${esc(tr(k))} ${f[i] > 0 ? "+" : ""}${f[i]}</span>` : "").join("") || `<span class="hint">±0</span>`;
const miniFx = f => f.map((v, i) => v ? `<i style="color:${STAT_COL[i]}">${esc(tr(STAT_KEYS[i]))}${v > 0 ? "+" : ""}${v}</i>` : "").join(" ");

// ───────────── 校園圖 ─────────────
const FAC_POS = { library: [6, 98], lab: [66, 98], gym: [276, 98], music: [338, 98], pool: [3, 182], naproom: [60, 182], boba: [117, 182], catcafe: [174, 182], stage: [231, 182], ramyeon: [288, 182], studycafe: [345, 182] };
function facSVG(id, x, y, on, label, lots, anim) {
  const w = 54, h = 46, cx = x + w / 2, cy = y + 24, k = "#141a2e";
  if (!on) return lots ? `<rect x="${x + 3}" y="${y + 12}" width="${w - 6}" height="${h - 14}" rx="4" fill="#fff" fill-opacity=".25" stroke="#fff" stroke-dasharray="4 3"/><text x="${cx}" y="${y + 31}" font-size="7" text-anchor="middle" fill="#1b3a1b" font-family="sans-serif">${esc(label)}</text>` : "";
  const g = b => `<g class="${anim ? "fac" : ""}">${b}<rect x="${x + 2}" y="${y + h - 11}" width="${w - 4}" height="10" rx="2" fill="#fff" stroke="${k}" stroke-width=".8"/><text x="${cx}" y="${y + h - 3.3}" font-size="6.8" text-anchor="middle" fill="${k}" font-family="sans-serif">${esc(label)}</text></g>`;
  const house = (wall, roof, icon) => `<rect x="${x + 5}" y="${y + 14}" width="${w - 10}" height="${h - 20}" fill="${wall}" stroke="${k}"/><path d="M${x + 2} ${y + 15}L${cx} ${y + 2}L${x + w - 2} ${y + 15}z" fill="${roof}" stroke="${k}"/>${icon}`;
  const shop = (wall, awn, icon) => `<rect x="${x + 5}" y="${y + 14}" width="${w - 10}" height="${h - 20}" fill="${wall}" stroke="${k}"/><path d="M${x + 3} ${y + 7}h${w - 6}l-3 8H${x + 6}z" fill="${awn}" stroke="${k}"/>${icon}`;
  switch (id) {
    case "library": return g(house("#d7b99d", "#6d4c41", `<rect x="${cx - 9}" y="${cy - 6}" width="8" height="11" fill="#e53935"/><rect x="${cx + 1}" y="${cy - 6}" width="8" height="11" fill="#1e88e5"/>`));
    case "lab": return g(house("#e0f2f1", "#26a69a", `<path d="M${cx - 3} ${cy - 8}h6v5l6 10h-18l6-10z" fill="#80deea" stroke="#00695c"/>`));
    case "gym": return g(`<rect x="${x + 4}" y="${y + 16}" width="${w - 8}" height="${h - 22}" fill="#ffe0b2" stroke="${k}"/><path d="M${x + 4} ${y + 17}Q${cx} ${y - 3} ${x + w - 4} ${y + 17}z" fill="#fb8c00" stroke="${k}"/><circle cx="${cx}" cy="${cy}" r="6" fill="#ff7043" stroke="${k}" stroke-width=".8"/>`);
    case "music": return g(house("#f3e5f5", "#8e24aa", `<path d="M${cx - 1} ${cy + 4}V${cy - 7}l8-2v10" stroke="#4a148c" stroke-width="2" fill="none"/><circle cx="${cx - 3}" cy="${cy + 4}" r="3" fill="#4a148c"/><circle cx="${cx + 5}" cy="${cy + 2}" r="3" fill="#4a148c"/>`));
    case "pool": return g(`<rect x="${x + 2}" y="${y + 10}" width="${w - 4}" height="${h - 22}" rx="6" fill="#4fc3f7" stroke="${k}"/><path d="M${x + 7} ${y + 19}q4-3 8 0t8 0 8 0 8 0 8 0" stroke="#fff" stroke-width="1.5" fill="none"/><path d="M${x + w - 10} ${y + 6}v10M${x + w - 6} ${y + 6}v10" stroke="#9e9e9e" stroke-width="1.5"/>`);
    case "naproom": return g(house("#e3f2fd", "#5c6bc0", `<text x="${cx}" y="${cy + 5}" font-size="13" text-anchor="middle" font-family="Jua,sans-serif" fill="#3949ab">Zz</text>`));
    case "boba": return g(shop("#fff3e0", "#ff8a65", `<path d="M${cx - 5} ${cy - 6}h10l-2 13h-6z" fill="#d7b98e" stroke="#5b3a29"/><circle cx="${cx - 1}" cy="${cy + 4}" r="1.5" fill="#3a2418"/><circle cx="${cx + 2}" cy="${cy + 4}" r="1.5" fill="#3a2418"/>`));
    case "catcafe": return g(`<rect x="${x + 5}" y="${y + 14}" width="${w - 10}" height="${h - 20}" fill="#fce4ec" stroke="${k}"/><path d="M${x + 5} ${y + 15}L${x + 12} ${y + 3}L${x + 20} ${y + 15}M${x + w - 20} ${y + 15}L${x + w - 12} ${y + 3}L${x + w - 5} ${y + 15}" fill="#f48fb1" stroke="${k}"/><circle cx="${cx}" cy="${cy}" r="6" fill="#ffb74d" stroke="${k}" stroke-width=".6"/><path d="M${cx - 3} ${cy - 1}h1.5M${cx + 1.5} ${cy - 1}h1.5" stroke="${k}" stroke-width="1.5"/>`);
    case "stage": return g(`<path d="M${x + 4} ${y + 4}h${w - 8}v26h-${w - 8}z" fill="#311b92" stroke="${k}"/><path d="M${x + 4} ${y + 4}q7 13 0 26M${x + w - 4} ${y + 4}q-7 13 0 26" fill="#e53935" stroke="${k}" stroke-width=".8"/><path d="M${cx} ${y + 9}l2 5h5l-4 3 2 5-5-3-5 3 2-5-4-3h5z" fill="#ffd54f"/>`);
    case "ramyeon": return g(`<rect x="${cx - 11}" y="${y + 3}" width="22" height="${h - 14}" rx="2" fill="#e53935" stroke="${k}"/><rect x="${cx - 8}" y="${y + 7}" width="16" height="13" fill="#fff"/><circle cx="${cx - 3}" cy="${y + 13.5}" r="2.5" fill="#ffb300"/><circle cx="${cx + 3}" cy="${y + 13.5}" r="2.5" fill="#ffb300"/>`);
    case "studycafe": return g(shop("#efebe9", "#43a047", `<path d="M${cx - 5} ${cy - 4}h9v6a4.5 4.5 0 0 1-9 0z" fill="#fff" stroke="#5d4037"/><path d="M${cx + 4} ${cy - 2}h3v3h-3" stroke="#5d4037" fill="none"/>`));
  }
  return "";
}
const shownFac = new Set();
function campusSVG(r, lots) {
  const sc = school(r), [c1, c2] = sc.color.c, b = new Set(built(r).map(f => f.id));
  const an = id => { const x = b.has(id) && !shownFac.has(id); return x; };
  const lbl = f => { const t = L(f); return t.length > 9 ? f.en.slice(0, 13) : t; };
  const nm = sc.name.en.toUpperCase(), nfs = Math.min(8, 150 / Math.max(nm.length, 10));
  let win = "";
  for (let j = 0; j < 2; j++) for (let i = 0; i < 4; i++) win += `<rect x="${152 + i * 26}" y="${76 + j * 24}" width="16" height="14" fill="#cdeaff" stroke="#141a2e"/>`;
  const fac = FACILITIES.filter(f => FAC_POS[f.id]).map(f => facSVG(f.id, FAC_POS[f.id][0], FAC_POS[f.id][1], b.has(f.id), lbl(f), lots, an(f.id))).join("");
  const gF = FACILITIES.find(f => f.id === "garden"), oF = FACILITIES.find(f => f.id === "observatory");
  const garden = b.has("garden") ? `<g class="${an("garden") ? "fac" : ""}"><ellipse cx="226" cy="54" rx="12" ry="7" fill="#43a047" stroke="#141a2e"/><ellipse cx="246" cy="54" rx="10" ry="6" fill="#66bb6a" stroke="#141a2e"/><circle cx="222" cy="50" r="2" fill="#ff8a80"/><circle cx="244" cy="50" r="2" fill="#fff176"/></g>` : lots ? `<rect x="214" y="44" width="44" height="12" rx="3" fill="#fff" fill-opacity=".3" stroke="#fff" stroke-dasharray="3 2"/><text x="236" y="53" font-size="6.5" text-anchor="middle" fill="#123">${esc(lbl(gF))}</text>` : "";
  const obs = b.has("observatory") ? `<g class="${an("observatory") ? "fac" : ""}"><path d="M146 56a17 17 0 0 1 34 0z" fill="#eceff1" stroke="#141a2e"/><path d="M160 40l8-6 3 4-8 6z" fill="#455a64"/></g>` : lots ? `<rect x="144" y="40" width="38" height="16" rx="3" fill="#fff" fill-opacity=".3" stroke="#fff" stroke-dasharray="3 2"/><text x="163" y="51" font-size="6.5" text-anchor="middle" fill="#123">${esc(lbl(oF))}</text>` : "";
  return `<svg viewBox="0 0 400 240" class="campus" role="img" aria-label="${esc(L(T.campus))}">
    <rect width="400" height="240" fill="#a9defc"/><circle cx="368" cy="30" r="15" fill="#ffd54f"/>
    <g fill="#fff"><ellipse cx="56" cy="30" rx="22" ry="8"/><ellipse cx="72" cy="25" rx="13" ry="8"/><ellipse cx="300" cy="24" rx="18" ry="7"/></g>
    <rect y="140" width="400" height="100" fill="#9ccc65"/><path d="M186 240l8-65h12l8 65z" fill="#e8dcc6"/>
    <path d="M200 56V18" stroke="#555" stroke-width="2"/><path d="M200 18h28l-5 7 5 7h-28z" fill="${c1}" stroke="#141a2e"/>
    <rect x="140" y="62" width="120" height="113" fill="${c2}" stroke="#141a2e" stroke-width="2"/>
    <rect x="134" y="54" width="132" height="10" fill="${c1}" stroke="#141a2e" stroke-width="2"/>${win}
    <rect x="150" y="125" width="100" height="13" rx="3" fill="#fff" stroke="#141a2e"/><text x="200" y="134.5" font-size="${nfs}" text-anchor="middle" font-family="Jua,sans-serif" fill="#141a2e">${esc(nm)}</text>
    <rect x="188" y="145" width="24" height="30" fill="${c1}" stroke="#141a2e"/>
    ${obs}${garden}${fac}</svg>`.replace(/$/, () => { shownFac.clear(); b.forEach(id => shownFac.add(id)); return ""; });
}

// ───────────── 制服圖 ─────────────
function shade(hex, f) { const n = parseInt(hex.slice(1), 16); const c = [n >> 16, (n >> 8) & 255, n & 255].map(v => Math.max(0, Math.min(255, Math.round(v * f)))); return "#" + c.map(v => v.toString(16).padStart(2, "0")).join(""); }
function uniformSVG(u) {
  const c = u.c, d = shade(c, 0.68), k = "#141a2e", skin = "#f6d3b3", hair = "#2b2320";
  const t = u.top.id, bt = u.bottom.id, sh = u.shoes.id, ac = u.acc.id;
  let s = `<svg viewBox="0 0 200 270" class="uni" role="img" aria-label="${esc(L(T.uniform))}">`;
  // 腿與下身
  const legs = y => `<rect x="80" y="${y}" width="16" height="${238 - y}" fill="${skin}" stroke="${k}"/><rect x="104" y="${y}" width="16" height="${238 - y}" fill="${skin}" stroke="${k}"/>`;
  if (bt === "pants" || bt === "trackpants") s += `<rect x="72" y="170" width="27" height="68" fill="${d}" stroke="${k}"/><rect x="101" y="170" width="27" height="68" fill="${d}" stroke="${k}"/>` + (bt === "trackpants" ? `<path d="M76 172v64M124 172v64" stroke="#fff" stroke-width="3"/>` : "");
  else if (bt === "skirt") s += legs(200) + `<path d="M64 170h72l12 38H52z" fill="${d}" stroke="${k}"/><path d="M78 172l-6 34M100 172v35M122 172l6 34" stroke="${shade(d, .75)}" stroke-width="1.5"/>`;
  else s += legs(198) + `<path d="M70 170h60l2 30h-30l-2-10-2 10H68z" fill="${d}" stroke="${k}"/>`;
  // 鞋
  if (sh === "rainboots") s += `<rect x="76" y="214" width="22" height="34" rx="3" fill="#fdd835" stroke="${k}"/><rect x="102" y="214" width="22" height="34" rx="3" fill="#fdd835" stroke="${k}"/>`;
  else if (sh === "slippers") s += `<path d="M72 240h28v6H72z" fill="#42a5f5" stroke="${k}"/><path d="M100 240h28v6h-28z" fill="#42a5f5" stroke="${k}"/>`;
  else { const sc = sh === "loafers" ? "#5d4037" : "#fff"; s += `<path d="M74 236h26v12H66q0-12 8-12z" fill="${sc}" stroke="${k}"/><path d="M100 236h26q8 0 8 12h-34z" fill="${sc}" stroke="${k}"/>` + (sh === "sneakers" ? `<path d="M76 242h18M106 242h18" stroke="${c}" stroke-width="2.5"/>` : ""); }
  // 手臂
  const short = t === "tshirt";
  s += `<rect x="44" y="100" width="20" height="${short ? 26 : 68}" rx="8" fill="${c}" stroke="${k}"/><rect x="136" y="100" width="20" height="${short ? 26 : 68}" rx="8" fill="${c}" stroke="${k}"/>`;
  if (short) s += `<rect x="47" y="124" width="14" height="44" rx="6" fill="${skin}" stroke="${k}"/><rect x="139" y="124" width="14" height="44" rx="6" fill="${skin}" stroke="${k}"/>`;
  if (t === "track") s += `<path d="M48 104v60M152 104v60" stroke="#fff" stroke-width="3"/>`;
  s += `<circle cx="54" cy="172" r="8" fill="${skin}" stroke="${k}"/><circle cx="146" cy="172" r="8" fill="${skin}" stroke="${k}"/>`;
  if (t === "hoodie") s += `<path d="M66 102q34-30 68 0" fill="${d}" stroke="${k}"/>`;
  // 上身
  s += `<path d="M64 98h72l4 76H60z" fill="${c}" stroke="${k}" stroke-width="1.5"/>`;
  if (t === "blazer" || t === "cardigan") s += `<path d="M88 98l12 34 12-34z" fill="#fff" stroke="${k}"/>`;
  if (t === "blazer") s += `<path d="M88 98l8 40M112 98l-8 40" stroke="${d}" stroke-width="3"/><circle cx="100" cy="146" r="2.5" fill="#ffd54f"/><circle cx="100" cy="158" r="2.5" fill="#ffd54f"/>`;
  if (t === "cardigan") [138, 148, 158, 168].forEach(y => s += `<circle cx="100" cy="${y}" r="2" fill="#fff"/>`);
  if (t === "hoodie") s += `<path d="M94 102v18M106 102v18" stroke="#fff" stroke-width="2"/><rect x="78" y="146" width="44" height="18" rx="4" fill="${d}" stroke="${k}"/>`;
  if (t === "tshirt") s += `<path d="M90 98q10 10 20 0" fill="none" stroke="${k}" stroke-width="1.5"/>`;
  if (t === "sailor") s += `<path d="M66 98h68l-12 28-22-12-22 12z" fill="#fff" stroke="${k}"/><path d="M70 102h60" stroke="${c}" stroke-width="2"/><path d="M100 116l-8 10h16z" fill="#e53935" stroke="${k}"/>`;
  if (t === "track") s += `<path d="M100 98v76" stroke="${k}" stroke-width="1.5"/><path d="M92 98l8 6 8-6" fill="#fff" stroke="${k}"/>`;
  // 頭
  s += `<rect x="92" y="86" width="16" height="14" fill="${skin}" stroke="${k}"/><circle cx="100" cy="56" r="36" fill="${hair}"/><circle cx="100" cy="62" r="30" fill="${skin}" stroke="${k}"/>
    <path d="M70 56q30-34 60 0q-14-10-30-8q-16-2-30 8z" fill="${hair}"/><circle cx="89" cy="64" r="3.2" fill="${k}"/><circle cx="111" cy="64" r="3.2" fill="${k}"/>
    <path d="M93 75q7 6 14 0" stroke="${k}" stroke-width="2" fill="none" stroke-linecap="round"/><circle cx="82" cy="72" r="4" fill="#ff9aa2" opacity=".6"/><circle cx="118" cy="72" r="4" fill="#ff9aa2" opacity=".6"/>`;
  // 配件
  if (ac === "tie") s += `<path d="M96 98h8l-2 6 4 26-6 8-6-8 4-26z" fill="#d32f2f" stroke="${k}" stroke-width=".8"/>`;
  if (ac === "ribbon") s += `<path d="M100 102l-12-7v14zM100 102l12-7v14z" fill="#e53935" stroke="${k}"/><circle cx="100" cy="102" r="3" fill="#b71c1c"/>`;
  if (ac === "glasses") s += `<circle cx="89" cy="64" r="8" fill="none" stroke="${k}" stroke-width="2"/><circle cx="111" cy="64" r="8" fill="none" stroke="${k}" stroke-width="2"/><path d="M97 64h6" stroke="${k}" stroke-width="2"/>`;
  if (ac === "beret") s += `<ellipse cx="106" cy="28" rx="32" ry="11" fill="${d}" stroke="${k}"/><circle cx="108" cy="17" r="3" fill="${d}"/>`;
  if (ac === "headphones") s += `<path d="M66 58a34 34 0 0 1 68 0" stroke="#333" stroke-width="6" fill="none"/><rect x="60" y="52" width="12" height="20" rx="5" fill="${c}" stroke="${k}"/><rect x="128" y="52" width="12" height="20" rx="5" fill="${c}" stroke="${k}"/>`;
  if (ac === "catears") s += `<path d="M72 36l4-24 16 14zM128 36l-4-24-16 14z" fill="${hair}" stroke="${k}"/><path d="M76 30l2-10 7 6zM124 30l-2-10-7 6z" fill="#ff9aa2"/>`;
  return s + `</svg>`;
}

// ───────────── 成品區塊 ─────────────
function packBadge(r) {
  const sc = school(r);
  return `<section class="card"><h2>${bi(T.packBadge)}</h2><div class="badgebox">${badgeSVG(sc)}
    <div><div class="sname">${esc(L(sc.name))}</div>${lang !== "en" ? `<small class="en">${esc(sc.name.en)}</small>` : ""}
    <p class="motto">“${esc(L(sc.motto))}”</p></div></div></section>`;
}
function packRules(r) {
  const del = everyPick(r, "delrule", optsFor(r, "delrule", DEL_RULES)).l, nr = newRules(r);
  return `<section class="card notice"><h3>${bi(T.packRules)}</h3><p class="hint" style="text-align:center">${esc(L(school(r).name))}</p>
    ${del.map(x => `<div class="abol"><s>${esc(L(x))}</s><span class="stamp">${esc(tr("abolished"))}</span></div>`).join("")}
    <h3 style="margin-top:14px">${bi(T.newRules)}</h3><ol class="rules">${nr.map(x => `<li>${x.own ? esc(x.en) : bi(x)}</li>`).join("")}</ol></section>`;
}
function packTT(r, group) {
  const t = timetable(r, group), days = T.days[lang] || T.days.en;
  const at = p => t.start + p * 60 + (p >= 4 ? t.lunch.m - 10 : 0);
  const row = p => `<tr><td class="time">${p + 1}<br>${hhmm(at(p))}</td>${days.map((_, d) => { const x = t.slots[d * 6 + p]; return `<td class="${x.n ? "new" : ""}">${esc(x.s.own ? x.s.en : L(x.s))}</td>`; }).join("")}</tr>`;
  return `<section class="card"><h2>${bi(T.packTT)}</h2><div class="scroll"><table class="tt"><thead><tr><th></th>${days.map(d => `<th>${esc(d)}</th>`).join("")}</tr></thead><tbody>
    ${[0, 1, 2, 3].map(row).join("")}
    <tr class="lunch"><td class="time">${hhmm(at(3) + 50)}</td><td colspan="5">${esc(tr("lunchRow"))} · ${esc(L(t.lunch))}</td></tr>
    ${[4, 5].map(row).join("")}</tbody></table></div>
    <p><b>${esc(tr("removed"))}:</b> ${t.del.map(s => `<s>${esc(L(s))}</s>`).join(" · ")}</p></section>`;
}
function packLunch(r) {
  const m = lunchMenu(r), days = T.days[lang] || T.days.en;
  return `<section class="card"><h2>${bi(T.packLunch)}</h2><div class="menu">${m.map((d, i) => `<div><b>${esc(days[i])}</b><span>${esc(L(d[0]))} + ${esc(L(d[1]))}</span></div>`).join("")}</div></section>`;
}
function packPolicy(r) {
  const ps = policies(r);
  return `<section class="card"><h2>${bi(T.packPolicy)}</h2>${ps.length ? `<ol class="rules">${ps.map(x => `<li>${bi(x.p)}</li>`).join("")}</ol>` : `<p class="hint">${esc(tr("notYet"))}</p>`}</section>`;
}
function packTeacher(r) {
  const nv = pick(r, "sleepy", optsFor(r, "sleepy", SLEEPY), 3).l, mu = pick(r, "like", optsFor(r, "like", LIKE), 3).l;
  return `<section class="card ad"><h3>${bi(T.packTeacher)}</h3><p style="text-align:center">${esc(L(school(r).name))}</p>
    <h3>${bi(T.must)}</h3><ul>${mu.map(x => `<li>${x.own ? esc(x.en) : bi(x)}</li>`).join("")}</ul>
    <h3>${bi(T.never)}</h3><ul>${nv.map(x => `<li>${x.own ? esc(x.en) : bi(x)}</li>`).join("")}</ul></section>`;
}
function packCampus(r) {
  const b = built(r);
  return `<section class="card"><h2>${bi(T.campus)}</h2>${campusSVG(r, false)}<p class="hint">${b.map(f => esc(L(f))).join(" · ")}</p></section>`;
}
function packUniform(r) {
  const u = uniformData(r), sc = school(r);
  return `<section class="card"><h2>${bi(T.uniform)}</h2><div class="unibox">${uniformSVG(u)}<div>
    <p>${[u.top, u.color, u.bottom, u.acc, u.shoes].filter(x => x.id !== "none").map(x => esc(L(x))).join(" · ")}</p>
    <p><b>${esc(tr("packPose"))}:</b> ${esc(L(sc.pose))}</p></div></div></section>`;
}
function committeeHTML(r) {
  return `<div class="ids">${members(r).map(m => { const ro = roleOf(r, m); return `<div class="idc"><div class="b"><div class="ph" style="background:${m.side === "TW" ? "var(--tw)" : "var(--kr)"}">${esc((m.name || "?").charAt(0).toUpperCase())}</div>
    <div><div class="nm">${esc(m.name)}</div>${m.native ? `<div>${esc(m.native)}</div>` : ""}<div class="meta">${esc(L(T[m.side]))}${ro ? ` · <b>${esc(ro.own ? ro.en : L(ro))}</b>` : ""}</div></div></div></div>`; }).join("")}</div>`;
}
function packIDs(r, group) {
  const sc = school(r), [c1] = sc.color.c;
  const ph = id => [...PHRASES_ZH, ...PHRASES_KO].find(p => p.id === id);
  return `<section class="card"><h2>${bi(T.packIDs)}</h2><div class="ids">${members(r).map((m, i) => {
    const learned = arr(r.learn && r.learn.zh && r.learn.zh[m.id]).concat(arr(r.learn && r.learn.ko && r.learn.ko[m.id])).map(ph).filter(Boolean);
    const st = ((r.stars && r.stars.zh && r.stars.zh[m.id]) || 0) + ((r.stars && r.stars.ko && r.stars.ko[m.id]) || 0);
    const ro = roleOf(r, m);
    return `<div class="idc"><div class="h" style="background:${c1}">${badgeSVG(sc)}<span>${esc(sc.name.en)}<br>STUDENT ID</span></div>
      <div class="b"><div class="ph" style="background:${m.side === "TW" ? "var(--tw)" : "var(--kr)"}">${esc((m.name || "?").charAt(0).toUpperCase())}</div>
      <div><div class="nm">${esc(m.name)}</div>${m.native ? `<div>${esc(m.native)}</div>` : ""}
      <div class="meta">${ro ? `<b>${esc(ro.own ? ro.en : L(ro))}</b><br>` : ""}${esc(L(T[m.side]))} · No. 2026-${String(group).padStart(2, "0")}-${String(i + 1).padStart(2, "0")}<br>
      ${learned.length ? `${esc(tr("learned"))}: ${learned.map(p => esc(p.text)).join(", ")}` : ""}${st ? ` <span class="stars">${"★".repeat(Math.min(st, 10))}</span>` : ""}</div></div></div></div>`;
  }).join("")}</div></section>`;
}
function grade(r) {
  const s = stats(r, STEPS.length), tot = s[0] + s[1] + s[2];
  const mx = Math.max(s[0], s[1], s[2]), mn = Math.min(s[0], s[1], s[2]);
  const title = mx - mn < 15 ? TITLES.balanced : s[0] === mx ? TITLES.happy : s[1] === mx ? TITLES.brains : TITLES.fame;
  const g = tot >= 330 ? "S" : tot >= 270 ? "A" : tot >= 220 ? "B" : "C";
  return { s, g, title };
}
function reportCard(r) {
  const gr = grade(r), sc = school(r);
  return `<section class="card report"><div class="rg">${esc(gr.g)}</div><div><h2>${bi(T.report)}</h2>
    <div class="sname">${esc(L(sc.name))}</div><p class="rtitle">${bi(gr.title)}</p>
    <div class="fxs">${STAT_KEYS.map((k, i) => `<span class="fxc" style="--c:${STAT_COL[i]}">${esc(tr(k))} ${gr.s[i]}</span>`).join("")}</div></div></section>`;
}
function fullPack(r, group) {
  return reportCard(r) + packCampus(r) + packBadge(r) + packUniform(r) + packRules(r) + packTT(r, group) + packLunch(r) + packPolicy(r) + packTeacher(r) + packIDs(r, group);
}

// ───────────── 語言小站 ─────────────
function langBody(r, code) {
  const list = code === "zh" ? PHRASES_ZH : PHRASES_KO;
  const teachSide = code === "zh" ? "TW" : "KR";
  const mem = members(r);
  const teacher = mySide(r) === teachSide;
  const cur = list.find(p => p.id === (r.lang && r.lang[code])) || null;
  const learners = mem.filter(m => m.side !== teachSide);
  const learned = (r.learn && r.learn[code]) || {};
  const stars = (r.stars && r.stars[code]) || {};
  const card = cur ? `<div class="phrase"><div class="big">${esc(cur.text)}</div><div class="rom">${esc(cur.rom)}</div>
     ${!teacher ? `<div class="snd">${esc(cur.sound)}</div>` : ""}<div>${bi(cur)}</div></div>` : "";
  if (teacher) {
    return `<section class="card"><h3>${bi({ en: "Pick a phrase to teach", zh: "選一句要教的話", ko: "가르칠 말을 골라요" })}</h3>
      <div class="opts">${list.map(p => `<button class="opt ${cur && cur.id === p.id ? "on" : ""}" data-act="teach" data-l="${code}" data-v="${p.id}"><span style="font-size:22px">${esc(p.text)}</span><small class="en">${esc(p.rom)} · ${esc(L(p))}</small></button>`).join("")}</div></section>` +
      (cur ? `<section class="card">${card}
      <p>${bi({ en: "Say it slowly 3 times. When a friend shows it on paper and says it well, give a star!", zh: "慢慢念三次。朋友把字寫在紙上舉起來、念得好，就給他一顆星！", ko: "천천히 세 번 말해 주세요. 친구가 종이에 써서 보여 주고 잘 말하면 별을 주세요!" })}</p>
      <div class="learners">${learners.map(m => `<div class="row">${chip(m)}<span>${arr(learned[m.id]).includes(cur.id) ? "✓" : "…"} <span class="stars">${"★".repeat(Math.min(stars[m.id] || 0, 10))}</span></span><button class="btn small yel" data-act="star" data-l="${code}" data-p="${m.id}">★ +1</button></div>`).join("")}</div></section>` : "");
  }
  return `<section class="card">${cur ? card + `<p>${bi({ en: "Write it on paper, hold it up to the camera, and say it out loud!", zh: "把它寫在紙上，舉到鏡頭前，大聲念出來！", ko: "종이에 써서 카메라에 보여 주고, 크게 말해 보세요!" })}</p>
    <button class="btn big ${arr(learned[me.pid]).includes(cur.id) ? "yel" : ""}" data-act="learned" data-l="${code}" data-v="${cur.id}">${arr(learned[me.pid]).includes(cur.id) ? "✓ " : ""}${esc(L({ en: "I wrote it and said it!", zh: "我寫好也念了！", ko: "썼고 말했어요!" }))}</button>
    <p class="hint" style="margin-top:8px">${esc(L({ en: "Your stars", zh: "你的星星", ko: "내 별" }))}: <span class="stars">${"★".repeat(Math.min(stars[me.pid] || 0, 10)) || "–"}</span></p>`
    : `<p class="jua" style="font-size:20px;text-align:center">${bi({ en: "Wait — your friends are choosing a phrase…", zh: "等一下，朋友正在選要教的話……", ko: "잠깐만요, 친구들이 가르칠 말을 고르고 있어요…" })}</p>`}</section>`;
}
function langCount(r, code) { return Object.values((r && r.learn && r.learn[code]) || {}).reduce((n, v) => n + arr(v).length, 0); }
function langReveal(r, code) {
  const list = code === "zh" ? PHRASES_ZH : PHRASES_KO, teachSide = code === "zh" ? "TW" : "KR";
  const learned = (r.learn && r.learn[code]) || {}, stars = (r.stars && r.stars[code]) || {};
  return `<div class="learners">${members(r).filter(m => m.side !== teachSide).map(m => `<div class="row">${chip(m)}<span>${arr(learned[m.id]).map(id => (list.find(p => p.id === id) || {}).text).filter(Boolean).map(esc).join(" · ") || "–"} <span class="stars">${"★".repeat(Math.min(stars[m.id] || 0, 10))}</span></span></div>`).join("")}</div>`;
}

// ───────────── 校園建設 ─────────────
function buildBody(r, upto) {
  const s = stats(r, upto), b = (r.build) || {};
  return `<section class="card"><h3>${bi({ en: "Build your campus", zh: "蓋校園", ko: "캠퍼스 짓기" })}</h3>
    <p class="budget">${esc(tr("budgetLeft", { n: s[3] }))}</p>${campusSVG(r, true)}
    <div class="facs">${FACILITIES.map(f => {
      const on = !!b[f.id], who = members(r).find(m => m.id === b[f.id]), can = on || s[3] >= f.cost;
      return `<button class="fcard ${on ? "on" : ""}" data-act="build" data-v="${f.id}" ${can ? "" : "disabled"}>
        <b>${esc(L(f))}</b><span class="cost">${esc(tr("budget"))} ${f.cost}</span><span class="mfx">${miniFx(f.fx)}</span>
        <span class="st">${on ? `✓ ${esc(tr("built"))} ${who ? dot(who) : ""}` : can ? esc(tr("build")) : esc(tr("noMoney"))}</span></button>`;
    }).join("")}</div></section>`;
}

// ───────────── 緊急議案（二選一） ─────────────
function wyrBody(r) {
  const i = Math.min(r.meta.wyr || 0, WYR.length - 1), q = WYR[i], key = "wyr" + i;
  const rev = !!r.meta.rev, vm = votes(r, key), mine = arr(vm[me.pid])[0];
  const elig = members(r).filter(online);
  const voted = new Set(elig.filter(m => arr(vm[m.id]).length).map(m => m.id));
  const side = x => members(r).filter(m => arr(vm[m.id])[0] === x);
  const A = side("a"), B = side("b"), nav = isNav(r);
  let res = "";
  if (rev) {
    const minority = A.length === B.length ? null : (A.length < B.length ? "a" : "b"), win = wyrResult(r, i);
    res = `<div class="split"><div style="background:var(--blue);flex:${A.length || 0.001}">${A.length ? "1 · " + A.length : ""}</div><div style="background:var(--kr);flex:${B.length || 0.001}">${B.length ? "2 · " + B.length : ""}</div></div>
      <p>1: ${A.map(m => chip(m)).join("") || "–"}</p><p>2: ${B.map(m => chip(m)).join("") || "–"}</p>
      ${win ? `<div class="notice" style="margin-top:8px"><span class="stamp">${esc(tr("resolved"))}</span> ${bi(win === "a" ? q.pa : q.pb)}<div class="fxs">${fxChips(FX.wyr[i][win === "a" ? 0 : 1])}</div></div>` : ""}
      <div class="minor">${minority ? bi({ en: `Minority (${minority === "a" ? 1 : 2}) explains first! Then the others answer.`, zh: `少數派（${minority === "a" ? 1 : 2}）先說理由！再換多數派回應。`, ko: `소수파(${minority === "a" ? 1 : 2})가 먼저 이유를 말해요! 그다음 다수파가 대답해요.` }) : bi({ en: "It's a tie! One person from each side: convince the others!", zh: "平手！兩邊各派一個人說服對方！", ko: "동점! 각 편에서 한 명씩 상대를 설득해 보세요!" })}</div>`;
  }
  return `<section class="card"><h3>${bi({ en: `Emergency motion ${i + 1}/${WYR.length}`, zh: `緊急議案 ${i + 1}/${WYR.length}`, ko: `긴급 안건 ${i + 1}/${WYR.length}` })}</h3>
    <p class="hint">${bi({ en: "Vote secretly. The Navigator reveals the result.", zh: "先偷偷投票，翻頁人再公布結果。", ko: "몰래 투표하고, 진행자가 결과를 공개해요." })}</p>
    <div class="wyr">${["a", "b"].map((x, k) => `<button class="opt ${mine === x ? "on" : ""}" data-act="vote" data-k="${key}" data-v="${x}" data-max="1"><span class="tag">${k + 1}</span><span>${bi(q[x])}</span><span class="mfx">${miniFx(FX.wyr[i][k])}</span></button>`).join("")}</div>
    ${rev ? res : progress(elig, voted)}
    ${nav ? `<div style="display:flex;gap:8px;margin-top:12px">${!rev ? `<button class="btn big yel" data-act="reveal">${esc(L({ en: "Reveal", zh: "公布結果", ko: "결과 공개" }))}</button>${i < WYR.length - 1 ? `<button class="btn ghost" data-act="wyrnext">${esc(L({ en: "Skip", zh: "換一題", ko: "다른 질문" }))}</button>` : ""}` : (i < WYR.length - 1 ? `<button class="btn big" data-act="wyrnext">${esc(L({ en: "Next motion", zh: "下一個議案", ko: "다음 안건" }))}</button>` : "")}</div>` : ""}
  </section>`;
}

// ───────────── 選項旁邊顯示數值影響 ─────────────
function fxBlock(r, key, opts, max, label, cat, o = {}) {
  return voteBlock(r, key, opts.map(x => Object.assign({}, x, { fx: cat ? fxOf(cat, x) : null })), max, label, o);
}

// ───────────── 十一個議案 ─────────────
const D = (en, zh, ko) => ({ en, zh, ko });
const uni = k => optsFor(null, "u_" + k, UNI[k]);
const STEPS = [
  {
    min: 4, title: D("Committee check-in", "委員報到", "위원 등록"),
    do: [D("Say your name slowly. Everyone repeats it.", "慢慢說自己的名字，大家跟著念一次。", "이름을 천천히 말하면, 모두 따라 말해요."),
      D("Pick your committee title (or write your own).", "選一個你的委員會職稱（也可以自己寫）。", "나의 위원회 직함을 골라요 (직접 써도 돼요)."),
      D("Say in one sentence why you chose it.", "用一句話說你為什麼選它。", "왜 골랐는지 한 문장으로 말해요.")],
    say: ["Hi, I'm ___. I'm the ___ of our school.", "I chose it because ___."],
    body: r => fxBlock(r, "role", optsFor(r, "role", ROLES), 1, D("Your committee title", "你的委員會職稱", "나의 직함"), null, { own: true }) + `<section class="card"><h3>${bi(T.committee)}</h3>${committeeHTML(r)}</section>`,
    reveal: r => committeeHTML(r),
    spec: () => [{ key: "role", opts: ROLES, max: 1 }]
  },
  {
    min: 5, title: D("School identity", "學校身分", "학교 정체성"),
    do: [D("Vote: 2 name words, a mascot, colors and a motto.", "表決：校名兩個字、吉祥物、顏色、校訓。", "투표: 학교 이름 단어 2개, 마스코트, 색, 교훈."),
      D("Watch the badge change as you vote.", "邊投票邊看校徽變化。", "투표하면서 교표가 바뀌는 걸 봐요."),
      D("Talk: Why this mascot? What does our motto mean?", "討論：為什麼選這個吉祥物？校訓代表什麼？", "토론: 왜 이 마스코트? 교훈은 무슨 뜻?")],
    say: ["I picked ___ because ___.", "Our motto means ___.", "How about ___?"],
    body: r => packBadge(r) + fxBlock(r, "name", optsFor(r, "name", WORDS), 2, D("School name words", "校名用字", "학교 이름 단어"), null, { own: true }) + fxBlock(r, "mascot", MASCOTS, 1, D("Mascot", "吉祥物", "마스코트")) + fxBlock(r, "color", COLORS, 1, D("School colors", "學校顏色", "학교 색")) + fxBlock(r, "motto", optsFor(r, "motto", MOTTOS), 1, D("School motto", "校訓", "교훈"), null, { own: true }),
    reveal: r => packBadge(r) + `<p class="cert">${bi({ en: `Founded in 2026 by ${members(r).length} committee members from Taiwan and Korea.`, zh: `2026 年，由台灣與韓國共 ${members(r).length} 位委員創立。`, ko: `2026년, 대만과 한국의 위원 ${members(r).length}명이 설립.` })}</p>`,
    fx: () => [[0, 0, 5, 0]],
    spec: () => [{ key: "name", opts: WORDS, max: 2 }, { key: "mascot", opts: MASCOTS, max: 1 }, { key: "color", opts: COLORS, max: 1 }, { key: "motto", opts: MOTTOS, max: 1 }]
  },
  {
    min: 6, title: D("Build the campus", "校園建設", "캠퍼스 건설"),
    do: [D("Budget is limited (later rules & events cost budget too)! Tap to build or remove.", "預算有限（後面的校規和活動也會花預算）！任何人都可以點設施來蓋或拆。", "예산은 한정(뒤의 교칙과 행사에도 예산이 들어요)! 눌러서 짓거나 없앨 수 있어요."),
      D("Agree as a team: what does a good school really need?", "一起商量：一所好學校真正需要什麼？", "함께 정해요: 좋은 학교에 정말 필요한 건?"),
      D("Talk: Which of these does your real school have?", "討論：你們真正的學校有哪些設施？", "토론: 실제 우리 학교에는 어떤 시설이 있나요?")],
    say: ["We need a ___ because ___.", "Let's remove ___. It's too expensive.", "My school has a ___."],
    body: r => buildBody(r, 3),
    reveal: r => packCampus(r),
    fx: r => built(r).map(f => [f.fx[0], f.fx[1], f.fx[2], -f.cost]),
    spec: () => [{ build: true }]
  },
  {
    min: 5, title: D("School rules", "校規", "교칙"),
    do: [D("Each person deletes ONE rule (or writes your school's real rule).", "每人刪掉一條校規（也可以寫你們學校真的有的規定）。", "각자 교칙 하나를 없애요 (실제 우리 학교 규칙을 써도 돼요)."),
      D("Vote up to 2 new rules. The top 3 become law.", "投票選最多 2 條新校規，前 3 名成為正式校規。", "새 교칙을 최대 2개 투표해요. 1~3위가 정식 교칙이 돼요."),
      D("Talk: Do you have this rule in your country?", "討論：你們國家的學校也有這條規定嗎？", "토론: 너희 나라 학교에도 이런 규칙이 있어?")],
    say: ["I want to delete ___ because ___.", "In my school, we have to ___."],
    body: r => fxBlock(r, "delrule", optsFor(r, "delrule", DEL_RULES), 1, D("Delete one rule", "刪掉一條校規", "교칙 하나 없애기"), "delrule", { own: true }) + fxBlock(r, "newrule", optsFor(r, "newrule", NEW_RULES), 2, D("New rules", "新校規", "새 교칙"), "newrule", { own: true }) + packRules(r),
    reveal: r => packRules(r),
    fx: r => everyPick(r, "delrule", optsFor(r, "delrule", DEL_RULES)).l.map(o => fxOf("delrule", o)).concat(newRules(r).map(o => fxOf("newrule", o))),
    spec: () => [{ key: "delrule", opts: DEL_RULES, max: 1 }, { key: "newrule", opts: NEW_RULES, max: 2 }]
  },
  {
    min: 4, lang: "zh", title: D("Language stop: Chinese", "語言小站：中文", "언어 정류장: 중국어"),
    do: [D("Taiwan team: pick a Chinese phrase and teach it.", "台灣組員：選一句中文來教。", "대만 친구들: 중국어 한 문장을 골라 가르쳐요."),
      D("Korea team: write it on paper, show the camera and say it!", "韓國組員：寫在紙上，舉到鏡頭前念出來！", "한국 친구들: 종이에 써서 카메라에 보여 주고 말해요!"),
      D("Every phrase learned raises the school's Happiness and Brains.", "每學會一句，學校的幸福和學力都會上升。", "한 문장 배울 때마다 학교의 행복과 학력이 올라가요.")],
    say: ["Repeat after me: ___.", "Almost! Try again.", "Perfect!"],
    body: r => langBody(r, "zh"),
    reveal: r => langReveal(r, "zh"),
    fx: r => { const n = Math.min(langCount(r, "zh"), 8); return [[n, n, 0, 0]]; },
    spec: () => [{ learn: "zh" }]
  },
  {
    min: 6, title: D("Schedule & subjects", "作息與課表", "일과와 과목"),
    do: [D("Decide: when does school start? How long is lunch?", "決定：幾點上學？午休多長？", "정해요: 몇 시에 등교? 점심시간은 얼마나?"),
      D("Each person deletes one subject. Vote a new subject (top 3 join).", "每人刪一科，再投票新科目（前 3 名加入課表）。", "각자 과목 하나를 없애고, 새 과목을 투표해요 (1~3위 추가)."),
      D("Talk: Which subject would you actually miss?", "討論：哪一科其實你會捨不得？", "토론: 사실 없어지면 아쉬운 과목은?")],
    say: ["School should start at ___ because ___.", "I don't need ___ because ___.", "Actually, I would miss ___."],
    body: r => fxBlock(r, "start", START_TIMES, 1, D("School starts at", "幾點上學", "등교 시간"), "start") + fxBlock(r, "lunchlen", LUNCH_LEN, 1, D("Lunch break", "午休長度", "점심시간"), "lunchlen") + fxBlock(r, "delsub", SUBJECTS, 1, D("Delete one subject", "刪掉一科", "과목 하나 없애기"), "delsub") + fxBlock(r, "newsub", optsFor(r, "newsub", NEW_SUBJECTS), 1, D("New subject", "新科目", "새 과목"), "newsub", { own: true }) + packTT(r, me.group),
    reveal: r => packTT(r, me.group),
    fx: r => [fxOf("start", pick(r, "start", START_TIMES, 1).l[0]), fxOf("lunchlen", pick(r, "lunchlen", LUNCH_LEN, 1).l[0])]
      .concat(everyPick(r, "delsub", SUBJECTS).l.map(o => fxOf("delsub", o)), pick(r, "newsub", optsFor(r, "newsub", NEW_SUBJECTS), 3).l.map(o => fxOf("newsub", o))),
    spec: () => [{ key: "start", opts: START_TIMES, max: 1 }, { key: "lunchlen", opts: LUNCH_LEN, max: 1 }, { key: "delsub", opts: SUBJECTS, max: 1 }, { key: "newsub", opts: NEW_SUBJECTS, max: 1 }]
  },
  {
    min: 5, title: D("Uniform & photo pose", "制服與合照姿勢", "교복과 사진 포즈"),
    do: [D("Design the uniform: top, color, bottom, accessory, shoes.", "設計制服：上衣、顏色、下身、配件、鞋子。", "교복 디자인: 상의, 색, 하의, 액세서리, 신발."),
      D("Navigator taps 3-2-1: everyone shows their usual photo pose!", "翻頁人按 3、2、1：大家擺出平常拍照的姿勢！", "진행자가 3, 2, 1을 누르면: 모두 평소 사진 포즈!"),
      D("Vote the official photo pose.", "投票選出官方合照姿勢。", "공식 사진 포즈를 투표해요.")],
    say: ["In Korea / Taiwan, students usually wear ___.", "This pose is popular because ___."],
    body: r => `<section class="card"><div class="unibox">${uniformSVG(uniformData(r))}<div><h3>${bi(T.uniform)}</h3><p class="hint">${bi(manual(r) ? T.ruleTimeM : T.ruleTime)}</p></div></div></section>` +
      fxBlock(r, "u_top", UNI.top, 1, D("Top", "上衣", "상의"), "top") + fxBlock(r, "u_color", UNI.color, 1, D("Color", "顏色", "색")) + fxBlock(r, "u_bottom", UNI.bottom, 1, D("Bottom", "下身", "하의")) + fxBlock(r, "u_acc", UNI.acc, 1, D("Accessory", "配件", "액세서리"), "acc") + fxBlock(r, "u_shoes", UNI.shoes, 1, D("Shoes", "鞋子", "신발"), "shoes") +
      cdButton(r, D("3-2-1 Pose!", "3、2、1 擺姿勢！", "3, 2, 1 포즈!")) + fxBlock(r, "pose", optsFor(r, "pose", POSES), 1, D("Official photo pose", "官方合照姿勢", "공식 사진 포즈"), null, { own: true }),
    hqx: r => uniformSVG(uniformData(r)),
    reveal: r => packUniform(r),
    fx: r => { const u = uniformData(r); return [fxOf("top", u.top), fxOf("acc", u.acc), fxOf("shoes", u.shoes)]; },
    spec: () => ["top", "color", "bottom", "acc", "shoes"].map(k => ({ key: "u_" + k, opts: UNI[k], max: 1 })).concat([{ key: "pose", opts: POSES, max: 1 }])
  },
  {
    min: 4, lang: "ko", title: D("Language stop: Korean", "語言小站：韓文", "언어 정류장: 한국어"),
    do: [D("Korea team: pick a Korean phrase and teach it.", "韓國組員：選一句韓文來教。", "한국 친구들: 한국어 한 문장을 골라 가르쳐요."),
      D("Taiwan team: write it on paper, show the camera and say it!", "台灣組員：寫在紙上，舉到鏡頭前念出來！", "대만 친구들: 종이에 써서 카메라에 보여 주고 말해요!"),
      D("Every phrase learned raises the school's Happiness and Brains.", "每學會一句，學校的幸福和學力都會上升。", "한 문장 배울 때마다 학교의 행복과 학력이 올라가요.")],
    say: ["Repeat after me: ___.", "Almost! Try again.", "Perfect!"],
    body: r => langBody(r, "ko"),
    reveal: r => langReveal(r, "ko"),
    fx: r => { const n = Math.min(langCount(r, "ko"), 8); return [[n, n, 0, 0]]; },
    spec: () => [{ learn: "ko" }]
  },
  {
    min: 5, title: D("Hire teachers & plan lunch", "聘請老師與午餐", "선생님 채용과 급식"),
    do: [D("Vote 2 things our teachers MUST do, and 2 things they must NEVER do.", "投票：老師「必須」做的 2 件事，和「絕對不可以」做的 2 件事。", "투표: 선생님이 꼭 해야 할 2가지, 절대 하면 안 되는 2가지."),
      D("Add one dish from your country to the lunch menu.", "選一道你國家的菜放進午餐。", "우리나라 음식 하나를 급식에 넣어요."),
      D("Talk: “Once, my teacher…” (no real names!)", "討論：「有一次，我的老師……」（不說真名！）", "토론: '한번은 우리 선생님이…' (실명 금지!)")],
    say: ["A good teacher should ___.", "Once, my teacher ___."],
    body: r => { const side = mySide(r);
      return fxBlock(r, "like", optsFor(r, "like", LIKE), 2, D("Teachers MUST", "老師必須", "선생님은 꼭"), "like", { own: true }) + fxBlock(r, "sleepy", optsFor(r, "sleepy", SLEEPY), 2, D("Teachers must NEVER", "老師絕對不可以", "선생님은 절대"), null, { own: true }) +
        voteBlock(r, "lunch" + side, LUNCH[side], 1, D("A dish from your country", "一道你國家的菜", "우리나라 음식"), { voters: members(r).filter(x => x.side === side && online(x)) }) + packTeacher(r) + packLunch(r); },
    reveal: r => packTeacher(r) + packLunch(r),
    fx: r => pick(r, "like", optsFor(r, "like", LIKE), 3).l.map(o => fxOf("like", o)).concat(pick(r, "sleepy", optsFor(r, "sleepy", SLEEPY), 3).l.map(() => [2, 2, 0, 0]), [[4, 0, 2, 0]]),
    spec: () => [{ key: "like", opts: LIKE, max: 2 }, { key: "sleepy", opts: SLEEPY, max: 2 }, { key: "lunchTW", opts: LUNCH.TW, max: 1, side: "TW" }, { key: "lunchKR", opts: LUNCH.KR, max: 1, side: "KR" }]
  },
  {
    min: 6, title: D("Emergency motions", "緊急議案", "긴급 안건"),
    do: [D("A tough choice appears. Everyone votes secretly.", "出現一個兩難的議案，大家先偷偷投票。", "어려운 안건이 나와요. 모두 몰래 투표해요."),
      D("Navigator reveals. The smaller side explains first.", "翻頁人公布結果，少數派先說理由。", "진행자가 공개하고, 소수파가 먼저 이유를 말해요."),
      D("Every result becomes school policy. Do as many as you can!", "每個結果都會變成學校政策，能做幾題就做幾題！", "모든 결과는 학교 정책이 돼요. 최대한 많이 해 봐요!")],
    say: ["I voted ___ because ___.", "Really? Why?", "I changed my mind!"],
    body: r => wyrBody(r) + packPolicy(r),
    reveal: r => packPolicy(r),
    fx: r => policies(r).map(x => FX.wyr[x.i][x.x === "a" ? 0 : 1]),
    spec: r => [{ key: "wyr" + Math.min(r.meta.wyr || 0, WYR.length - 1), opts: [{ id: "a" }, { id: "b" }], max: 1 }]
  },
  {
    min: 3, final: true, title: D("Grand opening!", "開校典禮！", "개교식!"),
    do: [D("Look at your school's report card and everything you built.", "一起看學校成績單，和你們建立的一切。", "학교 성적표와 우리가 만든 모든 것을 함께 봐요."),
      D("Take turns: one thing you learned about the other country.", "輪流說：今天學到關於另一個國家的一件事。", "돌아가며: 오늘 다른 나라에 대해 알게 된 것 한 가지."),
      D("Navigator taps 3-2-1: group photo with the official pose!", "翻頁人按 3、2、1：用官方姿勢拍大合照！", "진행자가 3, 2, 1: 공식 포즈로 단체 사진!")],
    say: ["Today I learned that in Taiwan / Korea, ___.", "Thank you! See you next time!"],
    body: r => cdButton(r, D("3-2-1 Group photo!", "3、2、1 拍大合照！", "3, 2, 1 단체 사진!")) + fullPack(r, me.group) + `<p class="jua" style="text-align:center;font-size:26px;margin:24px 0">${bi(T.bye)}</p>`,
    spec: () => []
  }
];

// ───────────── 畫面 ─────────────
function langSelect() {
  return `<select id="langsel" aria-label="Language">${[["zh", "中文"], ["ko", "한국어"], ["en", "English"]].map(([v, t]) => `<option value="${v}" ${lang === v ? "selected" : ""}>${t}</option>`).join("")}</select>`;
}
const localBar = () => (SPEC ? `<div class="local spec">👀 ${esc(L({ en: "Teacher view", zh: "老師觀看", ko: "교사 보기" }))} · ${esc(L(T[SPEC]))} ${esc(L({ en: "side", zh: "視角", ko: "시점" }))}</div>` : "") + (S.local && !SPEC ? `<div class="local">${esc(tr("localMode"))}</div>` : "");

let joinState = { side: null, group: null, err: false };
function viewJoin() {
  const sc = { name: { en: "Dream " + T.schoolSuffix.en, zh: "夢想" + T.schoolSuffix.zh, ko: "꿈의 " + T.schoolSuffix.ko }, mascot: MASCOTS[1], color: COLORS[1], motto: MOTTOS[3] };
  const others = ["zh", "ko", "en"].filter(l => l !== lang).map(l => T.appTitle[l]);
  const stickers = [
    ["YOUR RULES", "#ffcf33", 1, 6, -9], ["午睡 60 分鐘", "#ff9ec0", 60, 2, 7],
    ["PAJAMA FRIDAY", "#fff", 0, 80, 5], ["화이팅!", "#7ee3c8", 66, 84, -7], ["珍奶 OK", "#fff", 72, 44, 10]
  ];
  const tick = "BUILD YOUR OWN SCHOOL ✦ 新校規 ✦ 새 교칙 ✦ NEW SUBJECTS ✦ 奇怪的課表 ✦ 이상한 시간표 ✦ TAIWAN × KOREA ✦ ";
  const stk = stickers.map(([t, c, x, y, r], i) => `<span class="stk ${i > 2 ? "hm" : ""}" style="left:${x}%;top:${y}%;background:${c};--r:${r}deg;animation-delay:-${i * 0.7}s">${esc(t)}</span>`).join("");
  return `<div class="jp"><div class="cover">
    <div class="ghostt" aria-hidden="true">DREAM<br>SCHOOL</div>
    <div class="bar2"><span class="vol">VOL.03 · 2026</span><span class="bar2r"><a class="tchr" href="?${SESSION !== "main" ? "s=" + SESSION + "&" : ""}teacher">👩‍🏫 ${esc(L({ en: "Teacher", zh: "老師入口", ko: "교사용" }))}</a>${langSelect()}</span></div>
    <h1>${({ zh: ["夢想高中", "創校計畫"], ko: ["꿈의 고등학교", "만들기"], en: ["Build Our", "Dream School"] }[lang] || [tr("appTitle")]).map(esc).join("<br>")}</h1>
    <p class="subt">${others.map(esc).join(" · ")}</p>
    <div class="stage">
      <div class="stripe"></div>
      <div class="bdg">${badgeSVG(sc)}</div>
      <div class="mcir" style="left:3%;top:34%;--r:-8deg"><svg viewBox="0 0 100 100">${MASCOT_SVG.cat}</svg></div>
      <div class="mcir" style="left:78%;top:30%;--r:9deg;animation-delay:-1.2s"><svg viewBox="0 0 100 100">${MASCOT_SVG.tiger}</svg></div>
      ${stk}
    </div>
  </div>
  <div class="ticker" aria-hidden="true"><span>${esc(tick.repeat(3))}</span><span>${esc(tick.repeat(3))}</span></div>
  <div class="jside">${localBar()}<h2 class="adm">${esc(L({ en: "Admission", zh: "入學登記", ko: "입학 신청" }))}<small>${esc(["入學登記", "입학 신청", "Admission"].filter(x => x !== L({ en: "Admission", zh: "入學登記", ko: "입학 신청" })).join(" · "))}</small></h2><form class="card jform" id="joinf" autocomplete="off">
      <label>${bi(T.side)}</label>
      <div class="seg">${["TW", "KR"].map(s => `<button type="button" class="${joinState.side === s ? "on" : ""}" data-act="jside" data-v="${s}">${bi(T[s])}</button>`).join("")}</div>
      <div class="two">
        <div><label for="jn">${bi(T.nameS)}</label><input type="text" id="jn" maxlength="20" placeholder="Amy, Minjun"></div>
        <div><label for="jnat">${bi(T.nativeS)}</label><input type="text" id="jnat" maxlength="12" placeholder="王小明 / 김민준"></div>
      </div>
      <label>${bi(T.group)}</label>
      <div class="seg grp">${Array.from({ length: GROUPS }, (_, i) => i + 1).map(g => `<button type="button" class="${joinState.group === g ? "on" : ""}" data-act="jgroup" data-v="${g}">${g}</button>`).join("")}</div>
      ${joinState.err ? `<p class="err">${esc(tr("needAll"))}</p>` : ""}
      <button class="btn big go" type="submit">${esc(tr("join"))} →</button>
    </form></div></div>`;
}
function viewLobby(r) {
  const mem = members(r);
  return `${localBar()}<div class="top"><div class="in"><div class="bar"><span>${esc(tr("groupN", { n: me.group }))}</span>${langSelect()}</div>
    <h1>${esc(tr("lobbyT"))}</h1>${lang !== "en" ? `<p class="en1">${esc(T.lobbyT.en)}</p>` : ""}</div></div>
    <div class="wrap"><section class="card do"><p>${bi(T.lobbyD)}</p>
      ${["TW", "KR"].map(s => `<h3>${bi(T[s])}</h3><div>${mem.filter(m => m.side === s).map(m => chip(m)).join("") || "<span class='hint'>…</span>"}</div>`).join("")}</section>
      <button class="btn big" data-act="start">${esc(tr("start"))}</button>
      ${S.local ? `<p style="margin-top:12px"><button class="btn ghost small" data-act="bots">${esc(tr("demo"))}</button></p>` : ""}
      <div class="foot"><button data-act="leave">${esc(tr("leave"))}</button></div></div>`;
}
// ───────────── 議案階段：討論中 → 決議公告 ─────────────
const REVEAL_SEC = 30;
function closedAt(r) {
  const st = STEPS[r.meta.step - 1];
  if (!st || st.final) return null;
  if (r.meta.closedAt) return r.meta.closedAt;
  if (manual(r)) return null;
  const end = (r.meta.at || now()) + st.min * 60000;
  return now() >= end ? end : null;
}
function viewStep(r) {
  const n = r.meta.step, st = STEPS[n - 1];
  const nav = navigatorOf(r), mine = isNav(r);
  const order = speakOrder(r), ca = closedAt(r);
  const youLbl = CTL ? `👀 ${esc(L({ en: "Teacher", zh: "老師", ko: "교사" }))}` : `${esc(tr("nav"))}: ${esc(tr("you"))}`;
  const head = `${localBar()}<header class="top"><div class="in"><div class="bar"><span>${esc(tr("groupN", { n: me.group }))} · ${esc(tr("agenda", { a: n, b: STEPS.length }))}</span><span id="timer" class="timer">--:--</span>${langSelect()}</div>
    <h1>${esc(L(st.title))}</h1>${lang !== "en" ? `<p class="en1">${esc(st.title.en)}</p>` : ""}</div></header>`;
  const hqBar = n > 1 ? hq(r, n, st.hqx && !ca ? st.hqx(r) : "") : "";
  if (ca) {
    const f = sumFx(stepFx(r, n - 1));
    return head + `<main class="wrap">${hqBar}
      <section class="card resolved"><div class="rstamp ${now() - ca < 1500 ? "anim" : ""}">${esc(tr("resolved"))}<small>${esc(T.resolved.en)} · ${esc(T.resolved.ko)}</small></div>
        <h2>${esc(L(st.title))}</h2>${st.fx ? `<p class="lab">${esc(tr("effect"))}</p><div class="fxs">${fxChips(f)}</div>` : ""}</section>
      ${st.reveal ? st.reveal(r) : ""}
      <div class="foot"><button data-act="leave">${esc(tr("leave"))}</button></div></main>
      <nav class="navbar"><div class="in" style="flex-direction:column;align-items:stretch">
      <p class="msg" id="autonext" style="text-align:center"></p>
      <div style="display:flex;gap:10px;align-items:center">
      ${mine ? `<button class="btn ghost small" data-act="more">+1 min</button><span class="msg"><b>${youLbl}</b></span><button class="btn next" data-act="next">${esc(tr("nextAgenda"))} →</button>`
        : `<span class="msg">${nav ? chip(nav) : ""} ${esc(tr("waitNav", { n: nav ? nav.name : "?" }))}</span>`}
      </div></div></nav>`;
  }
  return head + `<main class="wrap">${hqBar}
      ${mine && !CTL ? `<div class="navnote">${bi(manual(r) ? T.youNavM : T.youNav)}</div>` : ""}
      <section class="card do"><h2>${bi(T.doThis)}</h2><ol>${st.do.map(d => `<li>${bi(d)}</li>`).join("")}</ol>
        ${st.final ? "" : `<p class="rule">⏱ ${bi(manual(r) ? T.ruleTimeM : T.ruleTime)}</p>`}
        <div class="order"><span class="lab">${esc(tr("order"))}:</span>${order.map((m, i) => chip(m, i === 0 ? " ①" : "")).join("")}</div>
        ${st.say ? `<div class="say"><b>${esc(tr("say"))}</b>${st.say.map(s => `<p>“${esc(s)}”</p>`).join("")}</div>` : ""}
      </section>
      ${st.body(r)}
      <div class="foot"><button data-act="leave">${esc(tr("leave"))}</button></div>
    </main>
    <nav class="navbar"><div class="in" style="flex-direction:column;align-items:stretch"><p class="tum" id="tu" hidden>⏰ ${bi(T.timeUpM)}</p><div style="display:flex;gap:10px;align-items:center;width:100%">
      ${mine ? `${n > 1 ? `<button class="btn ghost small" data-act="prev">${esc(tr("back"))}</button>` : ""}<span class="msg"><b>${youLbl}</b></span>${st.final ? "" : `<button class="btn next" data-act="close">${esc(tr("closeNow"))} ✓</button>`}`
        : `<span class="msg">${nav ? chip(nav) : ""} ${esc(tr("waitNav", { n: nav ? nav.name : "?" }))}</span>`}
    </div></div></nav>`;
}

function viewTeacherAuth() {
  const backURL = location.pathname + (SESSION !== "main" ? "?s=" + SESSION : "");
  return `${localBar()}<div class="top"><div class="in"><div class="bar"><span>${esc(tr("tTitle"))}</span>${langSelect()}</div>
    <h1>${esc(tr("tPinT"))}</h1>${lang !== "en" ? `<p class="en1">${esc(T.tPinT.en)}</p>` : ""}</div></div>
    <main class="wrap"><form class="card pinbox" id="pinf" autocomplete="off">
      <p>${bi(T.tPinD)}</p>
      <input type="password" id="tpin" inputmode="numeric" maxlength="10" placeholder="••••" autofocus>
      ${tAuthErr ? `<p class="err">${esc(tr("tPinErr"))}</p>` : ""}
      <button class="btn big" type="submit">${esc(tr("tPinGo"))}</button>
      <p class="foot" style="margin-top:16px"><a href="${esc(backURL)}">${esc(tr("tPinBack"))}</a></p>
    </form></main>`;
}

function viewDash(all) {
  all = all || {};
  const studentURL = location.origin + location.pathname + (SESSION !== "main" ? "?s=" + SESSION : "");
  const cards = Array.from({ length: GROUPS }, (_, i) => i + 1).map(g => {
    const r = all[g] || all["" + g]; DASHG = g;
    const mem = members(r);
    const step = r && r.meta && r.meta.step || 0;
    const st = STEPS[step - 1];
    const el = step ? Math.floor((now() - (r.meta.at || now())) / 1000) : 0;
    const late = st && el > st.min * 60;
    const on = mem.filter(online).length;
    return `<section class="card dcard"><h3><span>${esc(tr("groupN", { n: g }))}</span><span class="hint">${step ? `${step}/${STEPS.length}` : esc(tr("lobby"))}</span></h3>
      ${mem.length ? `<p>${esc(L(T.TW))} ${mem.filter(m => m.side === "TW").length} · ${esc(L(T.KR))} ${mem.filter(m => m.side === "KR").length} · ${esc(tr("tOnline"))} ${on}</p>
      ${st ? `<p><b>${esc(L(st.title))}</b><br><span class="${late ? "late" : "hint"}">${Math.floor(el / 60)}:${String(el % 60).padStart(2, "0")} / ${st.min}:00</span></p>` : ""}
      <p class="hint">${esc(L(school(r).name))}</p>` : `<p class="hint">${esc(tr("tEmpty"))}</p>`}
      <p><span class="wseg"><button class="${r && r.meta && r.meta.manual ? "" : "on"}" data-act="dman" data-g="${g}" data-v="0">⏱ ${esc(L({ en: "Auto", zh: "自動", ko: "자동" }))}</button><button class="${r && r.meta && r.meta.manual ? "on" : ""}" data-act="dman" data-g="${g}" data-v="1">✋ ${esc(L({ en: "Manual", zh: "手動", ko: "수동" }))}</button></span></p>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><a class="btn small yel" href="?${SESSION !== "main" ? "s=" + SESSION + "&" : ""}watch=${g}" target="_blank" rel="noopener">👀 ${esc(L({ en: "Watch both sides", zh: "看雙方畫面", ko: "양쪽 화면 보기" }))}</a><a class="btn small" href="?${SESSION !== "main" ? "s=" + SESSION + "&" : ""}view=${g}" target="_blank" rel="noopener">${esc(tr("tView"))}</a>
      <button class="btn ghost small" data-act="reset" data-v="${g}">${esc(tr("tReset"))}</button></div></section>`;
  }).join(""); DASHG = 0;
  return `${localBar()}<div class="top"><div class="in dash" style="max-width:1240px"><div class="bar"><span>Session: ${esc(SESSION)}</span><span class="bar2r"><button class="btn small ghost" data-act="tlock">🔒 ${esc(tr("tLock"))}</button>${langSelect()}</span></div><h1>${esc(tr("tTitle"))}</h1>
    <p>${esc(L({ en: "Student link", zh: "學生連結", ko: "학생 링크" }))}: <b>${esc(studentURL)}</b></p>
    <p>${esc(L({ en: "All groups", zh: "全部組別", ko: "모든 모둠" }))}： <button class="btn small" data-act="dmanall" data-v="0">⏱ ${esc(L({ en: "All auto", zh: "全部自動進行", ko: "모두 자동" }))}</button> <button class="btn small ghost" data-act="dmanall" data-v="1">✋ ${esc(L({ en: "All manual", zh: "全部手動進行", ko: "모두 수동" }))}</button></p></div></div>
    <main class="wrap dash" style="max-width:1240px"><div class="dgrid">${cards}</div></main>`;
}
let wallG = Number(WATCH) || 1, wallKo = true, wallCtl = false, wallMeta = null, wallUnsub = null, dashUnsub = null;
function wallSub() { if (wallUnsub) wallUnsub(); wallUnsub = S.sub(`s/${SESSION}/g/${wallG}/meta`, v => { wallMeta = v; render(); }); }
function viewWall() {
  const q = g => `?${SESSION !== "main" ? "s=" + SESSION + "&" : ""}watch=${g}`;
  const frame = (side, l) => `<div class="wf"><div class="wl ${side}">${esc(L(T[side]))} · ${esc(L({ en: "what students see", zh: "學生看到的畫面", ko: "학생 화면" }))}</div><iframe src="${q(wallG)}&as=${side}&lang=${l}${wallCtl ? "&ctl=1" : ""}" title="${side}"></iframe></div>`;
  const man = !!(wallMeta && wallMeta.manual);
  const seg = (act, on, a, b) => `<span class="wseg"><button class="${on ? "" : "on"}" data-act="${act}" data-v="0">${a}</button><button class="${on ? "on" : ""}" data-act="${act}" data-v="1">${b}</button></span>`;
  return `<div class="wall"><div class="wbar"><b>${esc(L({ en: "Watch a group", zh: "觀看小組", ko: "모둠 보기" }))}</b>
    ${Array.from({ length: GROUPS }, (_, i) => i + 1).map(g => `<button class="btn small ${g === wallG ? "" : "ghost"}" data-act="wg" data-v="${g}">${g}</button>`).join("")}
    ${seg("wctl", wallCtl, `👀 ${esc(tr("wViewOnly"))}`, `🖐 ${esc(tr("wTeacherCtl"))}`)}
    ${seg("wman", man, `⏱ ${esc(tr("wAuto"))}`, `✋ ${esc(tr("wManual"))}`)}
    <button class="btn small yel" data-act="wl">${esc(L(T.KR))}：${wallKo ? "한국어 → 中文" : "中文 → 한국어"}</button>
    <a class="btn small ghost" href="?${SESSION !== "main" ? "s=" + SESSION + "&" : ""}teacher">${esc(tr("tTitle"))}</a></div>
    <div class="wframes">${frame("TW", "zh")}${frame("KR", wallKo ? "ko" : "zh")}</div></div>`;
}
function viewPack(r, g) {
  return `<div class="top"><div class="in"><div class="bar"><span>${esc(tr("groupN", { n: g }))}</span>${langSelect()}</div><h1>${esc(r ? L(school(r).name) : tr("tEmpty"))}</h1></div></div>
    <main class="wrap">${r ? fullPack(r, g) : `<p class="hint">${esc(tr("tEmpty"))}</p>`}</main>`;
}

// 重畫時保留輸入框內容和焦點
let dashData = null, viewData = null, raf = 0, lastStep, lastWall, lastHtml = null, lastSig = null;
function roomSig(r) {
  if (!r) return "";
  const m = {};
  for (const [id, v] of Object.entries(r.members || {})) {
    if (!v) continue;
    m[id] = Object.assign({}, v, { seen: online(v) ? 1 : 0 });
  }
  return JSON.stringify(Object.assign({}, r, { members: m }));
}
function render() { if (!raf) raf = setTimeout(() => { raf = 0; draw(); }, 16); }
function draw() {
  uidN = 0;
  const keep = {}; document.querySelectorAll("input[id]").forEach(i => keep[i.id] = i.value);
  const ae = document.activeElement && document.activeElement.id, sel = ae && document.activeElement.selectionStart;
  const stepNow = room && room.meta && room.meta.step;
  const phaseNow = stepNow ? stepNow + (closedAt(room) ? "c" : "o") : 0;
  const y = phaseNow !== lastStep ? 0 : scrollY;
  lastStep = phaseNow;
  let html;
  if (!tAuthed()) html = viewTeacherAuth();
  else if (TEACHER) html = viewDash(dashData);
  else if (WALL) { html = viewWall(); if (html === lastWall) return; lastWall = html; lastHtml = html; app.innerHTML = html; return; }
  else if (SPEC) html = !room ? `<p class="hint" style="padding:20px">…</p>` : (!room.meta || !room.meta.step) ? viewLobby(room) : viewStep(room);
  else if (VIEW) html = viewPack(viewData, VIEW);
  else if (!me || !room || !room.members || !room.members[me.pid]) html = viewJoin();
  else if (!room.meta || !room.meta.step) html = viewLobby(room);
  else html = viewStep(room);
  if (html === lastHtml) { tick(); return; }
  lastHtml = html;
  app.innerHTML = html;
  for (const id in keep) { const el = document.getElementById(id); if (el) el.value = keep[id]; }
  if (ae) { const el = document.getElementById(ae); if (el && el.tagName === "INPUT") { el.focus(); try { el.setSelectionRange(sel, sel); } catch (e) {} } }
  scrollTo(0, y);
  tick();
}

// ───────────── 計時器、心跳、倒數 ─────────────
function tick() {
  const r = room;
  if (!r || TEACHER || VIEW || WALL || !tAuthed()) return;
  const sig = roomSig(r);
  if (lastSig !== null && sig !== lastSig) { lastSig = sig; render(); return; }
  if (!r.meta || !r.meta.step) return;
  const st = STEPS[r.meta.step - 1], el = document.getElementById("timer");
  if (!st || !el) return;
  const ca = closedAt(r), phase = r.meta.step + (ca ? "c" : "o");
  if (phase !== lastPhase) { const first = lastPhase === undefined; lastPhase = phase; if (!first) { render(); return; } }
  if (ca) {
    const left = Math.max(0, Math.ceil(REVEAL_SEC - (now() - ca) / 1000));
    el.textContent = tr("resolved"); el.classList.remove("over");
    const an = document.getElementById("autonext"); if (an) an.textContent = tr("autoNext", { s: left });
    // 決議公告時間到：翻頁人自動進下一個議案（翻頁人離線時，其他人 10 秒後代為進行）
    const late = (now() - ca) / 1000 - REVEAL_SEC;
    if (an && manual(r)) an.textContent = tr("manualNext");
    if (!SPEC && !manual(r) && late >= 0 && r.meta.step < STEPS.length && (isNav(r) || late > 10)) goStep(r.meta.step + 1);
    return;
  }
  const rem = Math.round(st.min * 60 - (now() - (r.meta.at || now())) / 1000);
  const a = Math.abs(rem), t = `${Math.floor(a / 60)}:${String(a % 60).padStart(2, "0")}`;
  el.textContent = st.final && rem < 0 ? "0:00" : rem < 0 ? `+${t} ${tr("over")}` : `${t} ${tr("left")}`;
  el.classList.toggle("over", rem < 60 && !st.final);
  const tu = document.getElementById("tu"); if (tu) tu.hidden = !(rem < 0 && manual(r) && !st.final);
}
let lastPhase;
function goStep(n) {
  if (!room || !room.meta || room.meta.step === n) return;
  const t = now();
  room.meta.step = n;
  room.meta.at = t;
  room.meta.closedAt = null;
  room.meta.rev = false;
  S.update(`${base()}/meta`, { step: n, at: t, closedAt: null, rev: false });
  scrollTo(0, 0);
}
function cdTick() {
  const r = room, cd = r && r.meta && r.meta.cd;
  if (!cd) { cdEl.hidden = true; return; }
  const e = (now() - cd) / 1000;
  if (e < 0 || e > 5) { cdEl.hidden = true; return; }
  const sc = school(r), finalStep = r.meta.step === STEPS.length;
  cdEl.hidden = false;
  cdEl.innerHTML = e < 3 ? `<div><div class="n">${3 - Math.floor(e)}</div><div class="p">${esc(finalStep && sc.pose ? L(sc.pose) : L({ en: "Your usual pose!", zh: "你平常的姿勢！", ko: "평소 포즈!" }))}</div></div>`
    : `<div><div class="n" style="font-size:min(24vw,150px)">${esc(L({ en: "POSE!", zh: "擺姿勢！", ko: "포즈!" }))}</div><div class="p">${esc(L({ en: "Take a screenshot!", zh: "快截圖！", ko: "캡처하세요!" }))}</div></div>`;
}
function heartbeat() {
  if (me && room && room.members && room.members[me.pid]) S.update(`${base()}/members/${me.pid}`, { seen: now() });
}

// ───────────── 示範玩家（只在試玩模式） ─────────────
function runBots() {
  const r = room;
  if (SPEC || WALL || !S.local || !r || !r.meta || !r.meta.step || closedAt(r)) return;
  if (document.visibilityState !== "visible") return;
  const mem = members(r);
  const bots = mem.filter(m => m.bot), st = STEPS[r.meta.step - 1];
  for (const b of bots) {
    if (Math.random() > 0.3) continue;
    for (const sp of st.spec(r)) {
      if (sp.done) { if (!(r.done && r.done[sp.done] && r.done[sp.done][b.id])) { S.set(`${base()}/done/${sp.done}/${b.id}`, true); return; } continue; }
      if (sp.learn) {
        const cur = r.lang && r.lang[sp.learn], teach = sp.learn === "zh" ? "TW" : "KR";
        const list = sp.learn === "zh" ? PHRASES_ZH : PHRASES_KO;
        if (!cur && b.side === teach) { S.set(`${base()}/lang/${sp.learn}`, shuffle(list.slice(), Math.random)[0].id); return; }
        if (cur && b.side === teach && me && arr(r.learn && r.learn[sp.learn] && r.learn[sp.learn][me.pid]).includes(cur) && !((r.stars && r.stars[sp.learn] && r.stars[sp.learn][me.pid]) || 0)) {
          S.set(`${base()}/stars/${sp.learn}/${me.pid}`, 1); return;
        }
        if (cur && b.side !== teach && !arr(r.learn && r.learn[sp.learn] && r.learn[sp.learn][b.id]).includes(cur)) { S.set(`${base()}/learn/${sp.learn}/${b.id}`, arr(r.learn && r.learn[sp.learn] && r.learn[sp.learn][b.id]).concat(cur)); return; }
        continue;
      }
      if (sp.build) {
        const bb = (r.build) || {}, mine = Object.values(bb).filter(x => x === b.id).length, money = stats(r, r.meta.step)[3];
        const f = shuffle(FACILITIES.filter(x => !bb[x.id] && x.cost <= money), Math.random)[0];
        if (!mine && f) { S.set(`${base()}/build/${f.id}`, b.id); return; }
        continue;
      }
      if (sp.side && sp.side !== b.side) continue;
      if (arr(votes(r, sp.key)[b.id]).length) continue;
      const pick = shuffle(sp.opts.map(o => o.id), Math.random).slice(0, sp.max);
      S.set(`${base()}/v/${sp.key}/${b.id}`, pick);
      return;
    }
  }
}
function addBots() {
  const names = [["Minjun", "김민준", "KR"], ["Seoyeon", "이서연", "KR"], ["Amy", "陳小美", "TW"]];
  names.forEach(([n, nat, side], i) => S.set(`${base()}/members/bot${i}`, { name: n, native: nat, side, lang: side === "KR" ? "ko" : "zh", at: now() + i, seen: now(), bot: true }));
}

// ───────────── 事件 ─────────────
function setLang(v) {
  lang = v; if (!SPEC) lset("ds-lang", v); document.documentElement.lang = v === "zh" ? "zh-Hant" : v;
  if (me && room && room.members && room.members[me.pid]) S.update(`${base()}/members/${me.pid}`, { lang: v });
  lastHtml = null;
  draw();
}
app.addEventListener("change", e => { if (e.target.id === "langsel") setLang(e.target.value); });
app.addEventListener("submit", e => {
  if (e.target.id === "pinf") {
    e.preventDefault();
    const inp = document.getElementById("tpin");
    if (inp && pinHash(inp.value.trim()) === TEACHER_PIN_HASH) {
      tAuthErr = false;
      lset(TAUTH_KEY, TEACHER_PIN_HASH);
      lastHtml = null;
      startMode();
      draw();
    } else {
      tAuthErr = true;
      lastHtml = null;
      draw();
    }
    return;
  }
  if (e.target.id !== "joinf") return;
  e.preventDefault();
  const name = document.getElementById("jn").value.trim(), native = document.getElementById("jnat").value.trim();
  if (!name || !joinState.side || !joinState.group) { joinState.err = true; draw(); return; }
  me = { pid: rid(), group: joinState.group };
  store.set(ME_KEY, me);
  S.set(`${base()}/members/${me.pid}`, { name, native, side: joinState.side, lang, at: now(), seen: now() });
  subscribeRoom();
});
app.addEventListener("keydown", e => {
  if (e.key === "Enter" && e.target.id && e.target.id.startsWith("own-")) { e.preventDefault(); const b = e.target.parentElement.querySelector("button"); if (b) b.click(); }
});
modalEl.addEventListener("click", e => {
  const b = e.target.closest("[data-act]"); if (!b) return;
  if (b.dataset.act === "resetyes" && tAuthed()) { S.remove(`s/${SESSION}/g/${b.dataset.v}`); modalEl.innerHTML = ""; }
  if (b.dataset.act === "resetno") modalEl.innerHTML = "";
});
app.addEventListener("click", e => {
  const b = e.target.closest("[data-act]"); if (!b) return;
  if (!tAuthed()) return;
  if (SPEC && !(CTL && NAV_ACTS.includes(b.dataset.act))) return;
  if (WALL) {
    const a = b.dataset.act;
    if (a === "wg") { wallG = Number(b.dataset.v); wallSub(); draw(); }
    if (a === "wl") { wallKo = !wallKo; draw(); }
    if (a === "wctl") { wallCtl = b.dataset.v === "1"; draw(); }
    if (a === "wman") setManual(wallG, wallMeta, b.dataset.v === "1");
    return;
  }
  const a = b.dataset.act, k = b.dataset.k, v = b.dataset.v;
  const r = room;
  const locked = r && r.meta && r.meta.step && closedAt(r);
  if (locked && ["vote", "own", "build", "teach", "learned", "star", "done"].includes(a)) return;
  switch (a) {
    case "jside": joinState.side = v; draw(); break;
    case "jgroup": joinState.group = Number(v); draw(); break;
    case "vote": doVote(k, v, Number(b.dataset.max)); break;
    case "own": {
      const inp = document.getElementById("own-" + k), t = inp && inp.value.trim().slice(0, 40);
      if (!t) break;
      S.set(`${base()}/own/${k}/${me.pid}`, t);
      inp.value = "";
      const id = "own_" + me.pid, max = Number(b.dataset.max);
      if (!myVote(r, k).includes(id)) doVote(k, id, max);
      break;
    }
    case "done": S.set(`${base()}/done/${k}/${me.pid}`, (r.done && r.done[k] && r.done[k][me.pid]) ? null : true); break;
    case "start": S.update(`${base()}/meta`, { step: 1, at: now(), wyr: 0, rev: false, closedAt: null }); break;
    case "close": if (isNav(r)) S.update(`${base()}/meta`, { closedAt: now() }); break;
    case "more": if (isNav(r)) { const st = STEPS[r.meta.step - 1]; S.update(`${base()}/meta`, { closedAt: null, at: now() - (st.min - 1) * 60000 }); } break;
    case "build": {
      const f = FACILITIES.find(x => x.id === v);
      if (!f) break;
      S.tx(`${base()}/build`, cur => {
        cur = cur && typeof cur === "object" ? Object.assign({}, cur) : {};
        if (cur[v]) { delete cur[v]; return Object.keys(cur).length ? cur : null; }
        const spent = FACILITIES.reduce((sum, x) => sum + (cur[x.id] ? x.cost : 0), 0);
        if (spent + f.cost > 100) return;
        cur[v] = me.pid;
        return cur;
      });
      break;
    }
    case "bots": addBots(); break;
    case "next": if (isNav(r) && r.meta.step < STEPS.length) goStep(r.meta.step + 1); break;
    case "prev": if (isNav(r) && r.meta.step > 1) goStep(r.meta.step - 1); break;
    case "cd": if (isNav(r)) S.update(`${base()}/meta`, { cd: now() + 600 }); break;
    case "teach": S.set(`${base()}/lang/${b.dataset.l}`, v); break;
    case "learned": {
      const l = b.dataset.l, cur = arr(r.learn && r.learn[l] && r.learn[l][me.pid]);
      S.set(`${base()}/learn/${l}/${me.pid}`, cur.includes(v) ? cur.filter(x => x !== v) : cur.concat(v));
      break;
    }
    case "star": { const l = b.dataset.l, p = b.dataset.p, n = (r.stars && r.stars[l] && r.stars[l][p]) || 0; S.set(`${base()}/stars/${l}/${p}`, n + 1); break; }
    case "reveal": if (isNav(r)) S.update(`${base()}/meta`, { rev: true }); break;
    case "wyrnext": if (isNav(r)) S.update(`${base()}/meta`, { wyr: Math.min((r.meta.wyr || 0) + 1, WYR.length - 1), rev: false }); break;
    case "leave": {
      if (me && r) {
        const up = {};
        up[`members/${me.pid}`] = null;
        for (const vk of Object.keys(r.v || {})) if (r.v[vk] && r.v[vk][me.pid] !== undefined) up[`v/${vk}/${me.pid}`] = null;
        for (const ok of Object.keys(r.own || {})) if (r.own[ok] && r.own[ok][me.pid] !== undefined) up[`own/${ok}/${me.pid}`] = null;
        for (const dk of Object.keys(r.done || {})) if (r.done[dk] && r.done[dk][me.pid] !== undefined) up[`done/${dk}/${me.pid}`] = null;
        for (const lk of Object.keys(r.learn || {})) if (r.learn[lk] && r.learn[lk][me.pid] !== undefined) up[`learn/${lk}/${me.pid}`] = null;
        S.update(base(), up);
      } else if (me) S.remove(`${base()}/members/${me.pid}`);
      store.del(ME_KEY); me = null; if (unsub) { unsub(); unsub = null; } room = null; lastSig = null; lastHtml = null; draw();
      break;
    }
    case "reset": {
      modalEl.innerHTML = `<div class="modal"><div class="card"><p>${esc(tr("tResetQ", { n: v }))}</p><div style="display:flex;gap:8px"><button class="btn" data-act="resetyes" data-v="${v}" style="background:var(--kr)">${esc(tr("yes"))}</button><button class="btn ghost" data-act="resetno">${esc(tr("cancel"))}</button></div></div></div>`;
      break;
    }
    case "dman": { const g = b.dataset.g, d = dashData && (dashData[g] || dashData["" + g]); setManual(g, d && d.meta, v === "1"); break; }
    case "dmanall": for (let g = 1; g <= GROUPS; g++) { const d = dashData && (dashData[g] || dashData["" + g]); setManual(g, d && d.meta, v === "1"); } break;
    case "tlock": {
      lset(TAUTH_KEY, "");
      if (dashUnsub) { dashUnsub(); dashUnsub = null; }
      if (wallUnsub) { wallUnsub(); wallUnsub = null; }
      if (unsub) { unsub(); unsub = null; }
      dashData = null; wallMeta = null; room = null; lastSig = null; lastHtml = null; lastWall = null; modalEl.innerHTML = "";
      draw();
      break;
    }
  }
});

function subscribeRoom() {
  if (unsub) unsub();
  lastSig = null;
  unsub = S.sub(base(), v => {
    room = v;
    const sig = roomSig(v);
    if (sig !== lastSig) { lastSig = sig; render(); }
  });
}

function startMode() {
  if (!tAuthed()) return;
  if (TEACHER) { if (dashUnsub) dashUnsub(); dashUnsub = S.sub(`s/${SESSION}/g`, v => { dashData = v; render(); }); }
  else if (VIEW) S.sub(`s/${SESSION}/g/${VIEW}`, v => { viewData = v; render(); });
  else if (SPEC) subscribeRoom();
  else if (WALL) wallSub();
  else if (me) subscribeRoom();
}

// ───────────── 啟動 ─────────────
(async () => {
  document.documentElement.lang = lang === "zh" ? "zh-Hant" : lang;
  try { S = window.FIREBASE_CONFIG ? await FireStore(window.FIREBASE_CONFIG) : LocalStore(); }
  catch (e) { console.error(e); S = LocalStore(); }
  store = makeStore(S.local ? sessionStorage : localStorage);
  if (!SPEC) me = store.get(ME_KEY, null);
  startMode();
  render();
  setInterval(tick, 1000);
  setInterval(cdTick, 200);
  setInterval(heartbeat, 10000);
  setInterval(runBots, 1200);
  setInterval(() => { if (TEACHER && tAuthed()) render(); }, 5000);
})();
}

