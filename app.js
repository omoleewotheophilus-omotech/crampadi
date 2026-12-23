"use strict";
/* CramPadi v1 — offline-first JAMB practice. No backend, no account.
   All progress lives in localStorage on the student's phone. */

const SUBJECTS = [
  { name: "Use of English", icon: "🗣️", stream: "Compulsory" },
  { name: "Mathematics", icon: "➗", stream: "Science" },
  { name: "Further Mathematics", icon: "∑", stream: "Science" },
  { name: "Biology", icon: "🧬", stream: "Science" },
  { name: "Chemistry", icon: "🧪", stream: "Science" },
  { name: "Physics", icon: "⚛️", stream: "Science" },
  { name: "Agricultural Science", icon: "🌱", stream: "Science" },
  { name: "Geography", icon: "🌍", stream: "Science" },
  { name: "Literature in English", icon: "📖", stream: "Arts" },
  { name: "Government", icon: "🏛️", stream: "Arts" },
  { name: "Christian Religious Studies", icon: "✝️", stream: "Arts" },
  { name: "History", icon: "🏺", stream: "Arts" },
  { name: "Civic Education", icon: "🇳🇬", stream: "Arts" },
  { name: "Economics", icon: "📊", stream: "Commercial" },
  { name: "Financial Accounting", icon: "🧾", stream: "Commercial" },
  { name: "Commerce", icon: "🛒", stream: "Commercial" },
  { name: "Marketing", icon: "📣", stream: "Commercial" }
];
const STREAMS = ["Science", "Arts", "Commercial"];
const ENGLISH = "Use of English";
const DEFAULT_EXAM_DATE = "2027-03-15"; // UTME window opens; editable in Settings
const STORE_KEY = "crampadi_v1";
const LETTERS = ["A", "B", "C", "D"];

let QUESTIONS = [];
let byId = {};
let deferredInstall = null;
let quizTimer = null;
let mockTimer = null;

function defaultState() {
  return {
    profile: {
      name: "", onboarded: false, exam: "JAMB",
      subjects: [ENGLISH, "Mathematics", "Biology", "Chemistry"],
      target: 250, course: "", examDate: DEFAULT_EXAM_DATE
    },
    xp: 0,
    streak: { count: 0, lastDate: null, days: [] },
    stats: {},        // "Subject|Topic" -> {answered, correct}
    subjectStats: {}, // Subject -> {answered, correct}
    seen: {},         // questionId -> times answered
    mistakes: {},     // questionId -> {count, lastWrong}
    daily: {},        // yyyy-mm-dd -> {answered, correct, today20: {score,total}|null}
    mocks: [],        // {date, score, total, breakdown}
    bestMock: null,   // {score,total}
    totalAnswered: 0,
    aiCache: {},      // questionId -> AI explanation (saved for offline reading)
    session: null,    // resumable practice session
    mockSession: null // resumable mock
  };
}
let S = loadState();

function loadState() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return defaultState();
    const parsed = JSON.parse(raw);
    const base = defaultState();
    return Object.assign(base, parsed, {
      profile: Object.assign(base.profile, parsed.profile || {}),
      streak: Object.assign(base.streak, parsed.streak || {})
    });
  } catch (e) { return defaultState(); }
}
function save() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(S)); } catch (e) { /* storage full/blocked */ }
  updateChrome();
}

/* ---------- helpers ---------- */
const $ = (sel, el) => (el || document).querySelector(sel);
const app = () => $("#app");
function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function todayKey(d) {
  const x = d || new Date();
  return x.getFullYear() + "-" + String(x.getMonth() + 1).padStart(2, "0") + "-" + String(x.getDate()).padStart(2, "0");
}
function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function level() { return Math.floor(Math.sqrt(S.xp / 100)) + 1; }
function levelProgress() {
  const l = level();
  const cur = Math.pow(l - 1, 2) * 100, next = Math.pow(l, 2) * 100;
  return Math.min(100, Math.round(((S.xp - cur) / (next - cur)) * 100));
}
function daysToExam() {
  const target = new Date(S.profile.examDate + "T08:00:00");
  const now = new Date();
  return Math.ceil((target - now) / 86400000);
}
function examDateLabel() {
  const d = new Date(S.profile.examDate + "T08:00:00");
  return d.toLocaleDateString("en-NG", { day: "numeric", month: "long", year: "numeric" });
}
function accuracy(answered, correct) {
  return answered ? Math.round((correct / answered) * 100) : null;
}
function subjectIcon(name) {
  const s = SUBJECTS.find((x) => x.name === name);
  return s ? s.icon : "📚";
}
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(t._h);
  t._h = setTimeout(() => { t.hidden = true; }, 3200);
}
function isStandalone() {
  return window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
}
function weakestTopics(limit) {
  return Object.keys(S.stats)
    .map((k) => {
      const [subject, topic] = k.split("|");
      const st = S.stats[k];
      return { subject, topic, answered: st.answered, correct: st.correct, pct: accuracy(st.answered, st.correct) };
    })
    .filter((t) => t.answered >= 2)
    .sort((a, b) => a.pct - b.pct || b.answered - a.answered)
    .slice(0, limit || 5);
}
function updateChrome() {
  $("#headerStreak").textContent = "🔥 " + S.streak.count;
  const n = Object.keys(S.mistakes).length;
  const badge = $("#mistakeBadge");
  badge.hidden = n === 0;
  badge.textContent = n > 99 ? "99+" : n;
}
function setActiveNav(name) {
  document.querySelectorAll("#bottomNav button").forEach((b) =>
    b.classList.toggle("active", b.dataset.nav === name));
}
function stopTimers() {
  if (quizTimer) { clearInterval(quizTimer); quizTimer = null; }
  if (mockTimer) { clearInterval(mockTimer); mockTimer = null; }
}

/* ---------- recording answers ---------- */
function touchStreak() {
  const today = todayKey();
  if (S.streak.lastDate === today) return;
  const yesterday = todayKey(new Date(Date.now() - 86400000));
  S.streak.count = S.streak.lastDate === yesterday ? S.streak.count + 1 : 1;
  S.streak.lastDate = today;
  if (!S.streak.days.includes(today)) S.streak.days.push(today);
  if (S.streak.days.length > 400) S.streak.days = S.streak.days.slice(-400);
}
function recordAnswer(q, chosen) {
  const correct = chosen === q.correctAnswer;
  touchStreak();
  S.totalAnswered++;
  S.seen[q.id] = (S.seen[q.id] || 0) + 1;
  const key = q.subject + "|" + q.topic;
  S.stats[key] = S.stats[key] || { answered: 0, correct: 0 };
  S.stats[key].answered++; if (correct) S.stats[key].correct++;
  S.subjectStats[q.subject] = S.subjectStats[q.subject] || { answered: 0, correct: 0 };
  S.subjectStats[q.subject].answered++; if (correct) S.subjectStats[q.subject].correct++;
  const day = todayKey();
  S.daily[day] = S.daily[day] || { answered: 0, correct: 0, today20: null };
  S.daily[day].answered++; if (correct) S.daily[day].correct++;
  if (correct) {
    delete S.mistakes[q.id];
    S.xp += 10;
  } else {
    const m = S.mistakes[q.id] || { count: 0, lastWrong: null };
    m.count++; m.lastWrong = day;
    S.mistakes[q.id] = m;
    S.xp += 2;
  }
  save();
  return correct;
}

/* ---------- question selection ---------- */
function questionWeight(q) {
  let w = Math.random() * 2;
  if (S.mistakes[q.id]) w += 6;
  if (!S.seen[q.id]) w += 2.5;
  const st = S.stats[q.subject + "|" + q.topic];
  if (st && st.answered >= 2) {
    const pct = st.correct / st.answered;
    if (pct < 0.6) w += 3.5; else if (pct < 0.8) w += 1.5;
  }
  return w;
}
function pickWeighted(pool, n) {
  return pool
    .map((q) => ({ q, w: questionWeight(q) }))
    .sort((a, b) => b.w - a.w)
    .slice(0, n)
    .map((x) => x.q);
}
function examMatches(q, exam) {
  return !exam || exam === "ALL" || !q.exam || q.exam === "BOTH" || q.exam === exam;
}
function subjectPool(subject, exam) {
  const pool = QUESTIONS.filter((q) => q.subject === subject && examMatches(q, exam || S.profile.exam));
  return pool.length >= 5 ? pool : QUESTIONS.filter((q) => q.subject === subject);
}
function buildMixedSet(subjects, perSubject) {
  let set = [];
  subjects.forEach((sub) => {
    const pool = subjectPool(sub);
    set = set.concat(pickWeighted(pool, Math.min(perSubject, pool.length)));
  });
  return shuffle(set);
}

/* ---------- install + share ---------- */
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredInstall = e;
  const btn = $("#installBtn");
  if (btn) btn.hidden = false;
});
window.addEventListener("appinstalled", () => {
  deferredInstall = null;
  toast("CramPadi installed 🎉 Find it on your home screen.");
  render(currentScreen);
});
async function installApp() {
  if (deferredInstall) {
    deferredInstall.prompt();
    const choice = await deferredInstall.userChoice.catch(() => null);
    if (choice && choice.outcome === "accepted") deferredInstall = null;
    return;
  }
  showModal(`
    <h2>Install CramPadi 📲</h2>
    <p>Put CramPadi on your home screen so it opens like a real app — and works with no data.</p>
    <p><strong>Android (Chrome):</strong> tap the <strong>⋮</strong> menu at the top-right, then tap <strong>“Add to Home screen”</strong> or <strong>“Install app”</strong>.</p>
    <p><strong>iPhone (Safari):</strong> tap the Share button, then <strong>“Add to Home Screen”</strong>.</p>
    <button class="btn btn-primary" data-action="close-modal">Got it</button>`);
}
async function shareScore(text) {
  if (navigator.share) {
    try { await navigator.share({ title: "CramPadi", text }); return; }
    catch (e) { if (e && e.name === "AbortError") return; }
  }
  try {
    await navigator.clipboard.writeText(text);
    toast("Score copied — paste it anywhere 📋");
  } catch (e) {
    showModal(`<h2>Share my score</h2><p>${esc(text)}</p>
      <a class="btn btn-primary" target="_blank" rel="noopener"
         href="https://wa.me/?text=${encodeURIComponent(text)}">Share on WhatsApp</a>
      <button class="btn btn-ghost" data-action="close-modal">Close</button>`);
  }
}
function showModal(html) {
  closeModal();
  const wrap = document.createElement("div");
  wrap.className = "modal-backdrop"; wrap.id = "modalBackdrop";
  wrap.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}</div>`;
  wrap.addEventListener("click", (e) => { if (e.target === wrap) closeModal(); });
  document.body.appendChild(wrap);
}
function closeModal() {
  const m = $("#modalBackdrop");
  if (m) m.remove();
}
function installButtonHtml() {
  if (isStandalone()) return "";
  return `<button class="btn btn-amber" id="installBtn" data-action="install">📲 Install CramPadi — use am offline</button>`;
}

/* ---------- onboarding ---------- */
let obSubjects = null, obTarget = 250, obExam = "JAMB";
function subjectChipsHtml(selected, action) {
  let html = `<div class="chip-row"><button class="chip locked" disabled>✓ ${ENGLISH} (compulsory)</button></div>`;
  STREAMS.forEach((stream) => {
    html += `<p class="stream-title">${stream}</p><div class="chip-row">` +
      SUBJECTS.filter((x) => x.stream === stream).map((x) =>
        `<button class="chip ${selected.includes(x.name) ? "selected" : ""}"
           data-action="${action}" data-subject="${esc(x.name)}">${x.icon} ${esc(x.name)}</button>`).join("") +
      `</div>`;
  });
  return html;
}
function screenOnboarding() {
  setActiveNav("home");
  obSubjects = S.profile.subjects.filter((x) => x !== ENGLISH);
  obTarget = S.profile.target;
  obExam = S.profile.exam || "JAMB";
  const days = daysToExam();
  app().innerHTML = `
    <section class="hero">
      <p class="tagline">20 questions a day. No data? No wahala.</p>
      <h1>Welcome to CramPadi 👋</h1>
      <p class="muted">Free JAMB &amp; WAEC practice for science, arts and commercial students.
      Works offline after this first load. ${days > 0 ? `JAMB starts in <strong>${days} days</strong>.` : ""}</p>
    </section>
    <div class="card">
      <div class="field">
        <label for="obName">Your first name</label>
        <input type="text" id="obName" placeholder="e.g. Adaeze" autocomplete="given-name"
               value="${esc(S.profile.name)}" maxlength="30">
      </div>
      <h3>Which exam you dey prepare for?</h3>
      <div class="chip-row" id="obExamChips">
        ${["JAMB", "WAEC"].map((x) =>
          `<button class="chip ${obExam === x ? "selected" : ""}" data-action="ob-exam" data-exam="${x}">${x}</button>`).join("")}
      </div>
      <h3>Pick 3 subjects (English don join already)</h3>
      <div id="obSubjectChips">${subjectChipsHtml(obSubjects, "ob-subject")}</div>
      <p class="small muted" id="obSubjectHint"></p>
      <h3>Your own JAMB target — everybody target different 🎯</h3>
      <p class="small muted">Pick the score YOU need for your course. CramPadi go build your daily plan around am.</p>
      <div class="chip-row" id="obTargetChips">
        ${[180, 200, 220, 250, 280, 300, 320].map((t) =>
          `<button class="chip ${obTarget === t ? "selected" : ""}" data-action="ob-target" data-target="${t}">${t}</button>`).join("")}
      </div>
      <div class="field">
        <label for="obTargetRange">Or slide to your exact target: <strong id="obTargetVal">${obTarget}</strong>/400</label>
        <input type="range" id="obTargetRange" min="140" max="380" step="5" value="${obTarget}" style="width:100%">
      </div>
      <div class="field">
        <label for="obCourse">Course / school you dey target (optional)</label>
        <input type="text" id="obCourse" placeholder="e.g. Medicine, UNILAG" maxlength="60" value="${esc(S.profile.course || "")}">
      </div>
      <button class="btn btn-primary" data-action="ob-start">Start practising</button>
      <button class="btn btn-soft" data-action="ob-skip">Skip for now</button>
      <p class="small muted center">No sign-up. No payment. No ads. Your progress stays on this phone.</p>
    </div>
    ${installButtonHtml()}`;
  updateObHint();
}
function updateObHint() {
  const hint = $("#obSubjectHint");
  if (!hint) return;
  const left = 3 - obSubjects.length;
  hint.textContent = left === 0 ? "✅ 4 subjects complete." :
    left > 0 ? `Pick ${left} more subject${left > 1 ? "s" : ""}.` : "Too many — remove one.";
  const start = $('[data-action="ob-start"]');
  if (start) start.disabled = obSubjects.length !== 3;
}
function finishOnboarding(skip) {
  if (!skip) {
    S.profile.name = ($("#obName").value || "").trim().slice(0, 30);
    S.profile.subjects = [ENGLISH].concat(obSubjects);
    S.profile.target = obTarget;
    S.profile.course = (($("#obCourse") || {}).value || "").trim().slice(0, 60);
    S.profile.exam = obExam;
  }
  S.profile.onboarded = true;
  save();
  render("home");
  toast(skip ? "No wahala — you can set am later in Settings." :
    `Welcome${S.profile.name ? ", " + S.profile.name : ""}! Let's cram 💪`);
}

/* ---------- home ---------- */
function screenHome() {
  setActiveNav("home");
  const name = S.profile.name;
  const days = daysToExam();
  const today = S.daily[todayKey()] || { answered: 0, correct: 0, today20: null };
  const weak = weakestTopics(1)[0];
  const mistakeCount = Object.keys(S.mistakes).length;
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  app().innerHTML = `
    <section class="hero">
      <h1>${greeting}${name ? ", " + esc(name) : ""} 👋</h1>
      <p class="muted">${esc(S.profile.exam || "JAMB")} · ${S.profile.subjects.map(esc).join(" · ")}
      · 🔥 ${S.streak.count}-day streak · ⭐ Level ${level()}</p>
    </section>
    <div class="countdown">
      <span><span class="days">${days > 0 ? days : 0}</span> <span class="lbl">days to JAMB<br>${esc(examDateLabel())}</span></span>
      <span class="lbl" style="text-align:right">Target<br><strong style="font-size:1.1rem">${S.profile.target}/400${S.profile.course ? "<br>" + esc(S.profile.course) : ""}</strong></span>
    </div>
    <div class="card">
      <p style="margin:.2rem 0"><strong>🎯 Your ${S.profile.target} plan${S.profile.course ? " for " + esc(S.profile.course) : ""}:</strong>
      aim about <strong>${Math.ceil(S.profile.target / 4)} marks per subject</strong> across your 4 subjects.
      ${days > 0 ? `With ${days} days left, Today's 20 daily + fix your mistakes = ${days * 20} questions before exam.` : ""}</p>
      <button class="btn btn-soft" data-action="nav" data-screen="settings">Change my target</button>
    </div>
    <button class="btn btn-amber" data-action="nav" data-screen="coach">🤖 AI Coach — will I meet my target?</button>
    <button class="btn btn-primary" data-action="nav" data-screen="novel">📖 Wounds to Wings — JAMB novel: full story + questions</button>
    ${today.today20
      ? `<div class="card center">
           <p style="font-weight:900;font-size:1.05rem">✅ Today's 20 done: ${today.today20.score}/${today.today20.total}</p>
           <button class="btn btn-amber" data-action="share-today">Share my score</button>
           <button class="btn btn-soft" data-action="today20-again">Do another 20</button>
         </div>`
      : `<button class="btn btn-amber" data-action="today20" style="font-size:1.15rem;padding:1.05rem">
           Today's 20${today.answered ? ` · ${today.answered} answered today` : ""}
         </button>
         <p class="center muted small">20 questions across your 4 subjects, weighted to your weak topics.</p>`}
    ${S.session ? `<button class="btn btn-primary" data-action="resume-session">
        Continue — ${esc(S.session.title)} (${S.session.index + 1}/${S.session.ids.length})
      </button>` : ""}
    ${mistakeCount ? `<button class="btn btn-ghost" data-action="nav" data-screen="mistakes">
        Mistake Notebook — ${mistakeCount} to fix
      </button>` : ""}
    ${weak ? `<div class="card">
        <p><strong>Weakest topic:</strong> ${esc(weak.topic)} (${esc(weak.subject)}) — ${weak.pct}% correct.</p>
        <button class="btn btn-soft" data-action="practice-topic"
          data-subject="${esc(weak.subject)}" data-topic="${esc(weak.topic)}">Practise ${esc(weak.topic)}</button>
      </div>` : ""}
    <div class="stat-row">
      <div class="stat"><div class="num">${S.totalAnswered}</div><div class="lbl">Answered</div></div>
      <div class="stat"><div class="num">${S.bestMock ? S.bestMock.score + "/" + S.bestMock.total : "—"}</div><div class="lbl">Best mock</div></div>
      <div class="stat"><div class="num">${QUESTIONS.length}</div><div class="lbl">Questions offline</div></div>
    </div>
    <button class="btn btn-primary" data-action="nav" data-screen="years">📅 Past questions by year (2001–2026)</button>
    <button class="btn btn-soft" data-action="nav" data-screen="repeated">🔁 Repeated Classics</button>
    <button class="btn btn-ghost" data-action="nav" data-screen="past">Real JAMB/WAEC past questions (official, online)</button>
    <button class="btn btn-soft" data-action="share-app">Share CramPadi with friends — free</button>
    ${installButtonHtml()}`;
}
/* ---------- practice picker ---------- */
let practiceExam = null;
function screenPractice() {
  setActiveNav("practice");
  if (!practiceExam) practiceExam = S.profile.exam || "JAMB";
  const row = (sub) => {
    const count = QUESTIONS.filter((q) => q.subject === sub.name && examMatches(q, practiceExam)).length;
    const st = S.subjectStats[sub.name];
    const pct = st ? accuracy(st.answered, st.correct) : null;
    return `<button class="subject-row" data-action="subject" data-subject="${esc(sub.name)}">
      <span class="icon" aria-hidden="true">${sub.icon}</span>
      <span class="grow"><span class="name">${esc(sub.name)} ${S.profile.subjects.includes(sub.name) ? "⭐" : ""}</span>
      <span class="meta">${count} questions${pct !== null ? ` · ${pct}% correct` : ""}</span></span>
      <span class="chev">›</span></button>`;
  };
  app().innerHTML = `
    <h1>Practice</h1>
    <div class="chip-row">
      ${["ALL", "JAMB", "WAEC"].map((x) =>
        `<button class="chip ${practiceExam === x ? "selected" : ""}" data-action="practice-exam" data-exam="${x}">${x === "ALL" ? "All exams" : x}</button>`).join("")}
    </div>
    <p class="stream-title">Compulsory</p>
    <div class="subject-list">${row(SUBJECTS[0])}</div>
    ${STREAMS.map((stream) => `
      <p class="stream-title">${stream}</p>
      <div class="subject-list">${SUBJECTS.filter((x) => x.stream === stream).map(row).join("")}</div>`).join("")}
    <p class="small muted">⭐ = your 4 chosen subjects. You fit practise any subject, any stream.</p>`;
}
function screenSubject(subject) {
  setActiveNav("practice");
  const pool = subjectPool(subject, practiceExam || S.profile.exam);
  const topics = [...new Set(pool.map((q) => q.topic))].sort();
  app().innerHTML = `
    <button class="pidgin-toggle" data-action="nav" data-screen="practice">← All subjects</button>
    <h1>${subjectIcon(subject)} ${esc(subject)}</h1>
    <button class="btn btn-primary" data-action="practice-mixed" data-subject="${esc(subject)}">
      🔀 Mixed practice (10 questions)
    </button>
    <h2>Practise by topic</h2>
    <div class="card">
      ${topics.map((t) => {
        const st = S.stats[subject + "|" + t];
        const pct = st ? accuracy(st.answered, st.correct) : null;
        const n = pool.filter((q) => q.topic === t).length;
        return `<div class="list-row">
          <span><strong>${esc(t)}</strong><br><span class="small muted">${n} question${n > 1 ? "s" : ""}${pct !== null ? ` · ${pct}% correct` : ""}</span></span>
          <button class="chip" data-action="practice-topic" data-subject="${esc(subject)}" data-topic="${esc(t)}">Start</button>
        </div>`;
      }).join("")}
    </div>`;
}


/* ---------- explanations: deep (offline) + Pidgin + Ask AI (online) ---------- */
function explainButtonsHtml(q) {
  return `<div class="explain-btns">
      ${q.deepExplanation ? `<button data-action="toggle-explain" data-kind="deep">Explain deeper</button>` : ""}
      <button data-action="toggle-explain" data-kind="pidgin">Explain am for Pidgin</button>
      <button data-action="ask-ai" data-qid="${esc(q.id)}">🤖 Ask AI</button>
    </div>
    ${q.deepExplanation ? `<div class="explain-box" data-box="deep" hidden>${esc(q.deepExplanation)}</div>` : ""}
    <div class="explain-box pidgin" data-box="pidgin" hidden>${esc(q.pidginExplanation)}</div>
    <div class="explain-box ai" data-box="ai" hidden></div>`;
}
async function aiFetch(url, options, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, Object.assign({}, options, { signal: ctrl.signal }));
    const text = await res.text();
    if (!res.ok) throw new Error("ai " + res.status);
    return text;
  } finally { clearTimeout(timer); }
}
async function askAI(q, box, btn) {
  box.hidden = false;
  if (S.aiCache[q.id]) {
    box.textContent = "🤖 AI explanation (saved on your phone):\n\n" + S.aiCache[q.id];
    return;
  }
  if (!navigator.onLine) {
    box.textContent = "🤖 Ask AI needs small data — you dey offline now. No wahala: tap \"Explain deeper\" above, e dey work offline.";
    return;
  }
  btn.disabled = true;
  box.textContent = "🤖 AI dey think… (question text only, no personal info)";
  const prompt =
    "You are a friendly tutor for a Nigerian secondary school student preparing for JAMB/WAEC. " +
    "Explain this " + q.subject + " question (" + q.topic + ") in depth but in simple English: " +
    "step by step why the correct answer is right, why each other option is wrong, the common trap, " +
    "and one memory tip. Under 220 words. Plain text, no markdown headings. The correct answer given is final — do not dispute it.\n\n" +
    "Question: " + q.question + "\n" +
    LETTERS.map((L) => L + ". " + q.options[L]).join("\n") +
    "\nCorrect answer: " + q.correctAnswer + ". " + q.options[q.correctAnswer];
  const attempts = [
    // Free, no-key AI services, tried in order. Any failure falls back to
    // the bundled offline "Explain deeper" text.
    async () => {
      const raw = await aiFetch("https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/chat/completions", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: "Meta-Llama-3_3-70B-Instruct", max_tokens: 600,
          messages: [{ role: "user", content: prompt }] })
      }, 25000);
      return (JSON.parse(raw).choices[0].message.content || "").trim();
    },
    async () => {
      const raw = await aiFetch("https://text.pollinations.ai/", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: "openai", messages: [{ role: "user", content: prompt }] })
      }, 25000);
      try { return (JSON.parse(raw).choices[0].message.content || "").trim(); }
      catch (e) { return raw.trim(); }
    }
  ];
  let text = "";
  for (const attempt of attempts) {
    try {
      text = await attempt();
      if (text && !/free limit reached|api key|rate limit/i.test(text)) break;
      text = "";
    } catch (e) { text = ""; }
  }
  if (text) {
    text = text.replace(/\*\*/g, "").replace(/^#+\s*/gm, "");
    S.aiCache[q.id] = text;
    save();
    box.textContent = "🤖 AI explanation (saved — you fit read am offline later). AI fit make mistake, so cross-check with \"Explain deeper\":\n\n" + text;
  } else {
    box.textContent = "🤖 AI no fit answer right now (free AI busy or network weak). " +
      "Tap \"Explain deeper\" above for the full offline explanation, or try Ask AI again later.";
  }
  btn.disabled = false;
}

/* ---------- quiz engine (Today's 20 / practice / mistakes) ---------- */
function startSession(mode, title, questions) {
  if (!questions.length) { toast("No questions here yet."); return; }
  S.session = {
    mode, title,
    ids: questions.map((q) => q.id),
    index: 0, answers: {}, startedAt: Date.now()
  };
  save();
  render("quiz");
}
function screenQuiz() {
  const sess = S.session;
  if (!sess) { render("home"); return; }
  setActiveNav(sess.mode === "mistakes" ? "mistakes" : sess.mode === "today20" ? "home" : "practice");
  const q = byId[sess.ids[sess.index]];
  if (!q) { S.session = null; save(); render("home"); return; }
  const chosen = sess.answers[q.id];
  const answered = chosen !== undefined;
  const correct = answered && chosen === q.correctAnswer;
  const pctDone = Math.round(((sess.index + (answered ? 1 : 0)) / sess.ids.length) * 100);
  app().innerHTML = `
    <div class="quiz-top">
      <span>${esc(sess.title)}</span>
      <span>Question ${sess.index + 1} of ${sess.ids.length}</span>
      <span class="timer" id="quizTimer">0:00</span>
    </div>
    <div class="progress-track"><div class="progress-fill" style="width:${pctDone}%"></div></div>
    <div class="q-meta">
      <span class="tag">${subjectIcon(q.subject)} ${esc(q.subject)}</span>
      <span class="tag">${esc(q.topic)}</span>
      <span class="tag amber">${esc(q.difficulty)}</span>
    </div>
    <p class="question-text">${esc(q.question)}</p>
    <div class="options" role="group" aria-label="Options">
      ${LETTERS.map((L) => {
        let cls = "option";
        if (answered && L === q.correctAnswer) cls += " correct";
        else if (answered && L === chosen) cls += " wrong";
        return `<button class="${cls}" data-action="answer" data-letter="${L}" ${answered ? "disabled" : ""}>
          <span class="letter">${L}</span><span>${esc(q.options[L])}</span>
          ${answered && L === q.correctAnswer ? "<span aria-label='correct'>✅</span>" : ""}
          ${answered && L === chosen && !correct ? "<span aria-label='your answer, wrong'>❌</span>" : ""}
        </button>`;
      }).join("")}
    </div>
    ${answered ? `
      <div class="feedback ${correct ? "good" : "bad"}">
        <p class="verdict">${correct ? "✅ Correct! Na so!" : `❌ Not quite — answer na ${q.correctAnswer}.`}</p>
        <p>${esc(q.explanation)}</p>
        ${explainButtonsHtml(q)}
        ${!correct ? `<p class="small">📓 Saved to your Mistake Notebook — you go retry am later.</p>` : ""}
      </div>
      <button class="btn btn-primary" data-action="next-question">
        ${sess.index + 1 >= sess.ids.length ? "See my result 🎉" : "Next question →"}
      </button>` : ""}
    <button class="btn btn-soft" data-action="quit-session">Pause &amp; come back later</button>`;
  const started = sess.startedAt || Date.now();
  const tick = () => {
    const el = $("#quizTimer");
    if (!el) return;
    const s = Math.floor((Date.now() - started) / 1000);
    el.textContent = Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  };
  tick();
  quizTimer = setInterval(tick, 1000);
}
function answerQuestion(letter) {
  const sess = S.session;
  if (!sess) return;
  const q = byId[sess.ids[sess.index]];
  if (!q || sess.answers[q.id] !== undefined) return;
  sess.answers[q.id] = letter;
  recordAnswer(q, letter);
  save();
  render("quiz");
}
function nextQuestion() {
  const sess = S.session;
  if (!sess) return;
  if (sess.index + 1 < sess.ids.length) {
    sess.index++;
    save();
    render("quiz");
    window.scrollTo(0, 0);
  } else {
    finishSession();
  }
}
function sessionScore(sess) {
  let score = 0;
  sess.ids.forEach((id) => { if (sess.answers[id] === byId[id].correctAnswer) score++; });
  return score;
}
function finishSession() {
  const sess = S.session;
  const score = sessionScore(sess);
  const total = sess.ids.length;
  let bonus = "";
  if (sess.mode === "today20") {
    const day = todayKey();
    S.daily[day] = S.daily[day] || { answered: 0, correct: 0, today20: null };
    if (!S.daily[day].today20) {
      S.daily[day].today20 = { score, total };
      S.xp += 20;
      bonus = `<p>⭐ +20 XP bonus for finishing Today's 20!</p>`;
    }
  }
  const wrongIds = sess.ids.filter((id) => sess.answers[id] !== byId[id].correctAnswer);
  S.session = null;
  save();
  setActiveNav("home");
  const pct = Math.round((score / total) * 100);
  const msg = pct >= 80 ? "Omo, you dey hot! 🔥" : pct >= 60 ? "Good work — keep pushing!" :
    pct >= 40 ? "No wahala, na practice dey build am." : "Every expert start somewhere. Retry your mistakes!";
  app().innerHTML = `
    <div class="card center">
      <p class="muted" style="font-weight:700">${esc(sess.title)} — complete</p>
      <p class="score-big">${score}/${total}</p>
      <p><strong>${msg}</strong></p>
      <p class="muted">🔥 ${S.streak.count}-day streak · ⭐ Level ${level()} (${S.xp} XP)</p>
      ${bonus}
      <button class="btn btn-amber" data-action="share-session" data-score="${score}" data-total="${total}">📤 Share my score</button>
      ${wrongIds.length ? `<button class="btn btn-ghost" data-action="nav" data-screen="mistakes">
        📓 Fix my ${wrongIds.length} mistake${wrongIds.length > 1 ? "s" : ""}</button>` : ""}
      <button class="btn btn-primary" data-action="nav" data-screen="home">Back home</button>
    </div>
    ${installButtonHtml()}`;
  window.scrollTo(0, 0);
}


/* ---------- real past questions (official sources, online) ---------- */
function screenPast() {
  setActiveNav("practice");
  app().innerHTML = `
    <h1>Real past questions</h1>
    <p class="muted">CramPadi questions are written in past-question style from the official
    syllabus topics JAMB and WAEC repeat every year, so they work offline.
    The real past papers themselves belong to JAMB/WAEC — read them free from the
    official sources below (needs data):</p>
    <div class="subject-list">
      <a class="subject-row" href="https://www.waeconline.org.ng/e-Learning/index.htm" target="_blank" rel="noopener" style="text-decoration:none;color:inherit">
        <span class="icon">📘</span>
        <span class="grow"><span class="name">WAEC e-Learning (official)</span>
        <span class="meta">Real WAEC past questions + Chief Examiners' comments, by subject. Free.</span></span>
        <span class="chev">›</span></a>
      <a class="subject-row" href="https://waec.estudy.ng" target="_blank" rel="noopener" style="text-decoration:none;color:inherit">
        <span class="icon">🎓</span>
        <span class="grow"><span class="name">WAEC eStudy (official)</span>
        <span class="meta">WAEC's own study platform with past questions and marking schemes.</span></span>
        <span class="chev">›</span></a>
      <a class="subject-row" href="https://ibass.jamb.gov.ng/e-syllabus" target="_blank" rel="noopener" style="text-decoration:none;color:inherit">
        <span class="icon">📗</span>
        <span class="grow"><span class="name">JAMB e-Syllabus (official IBASS)</span>
        <span class="meta">The exact topics JAMB sets questions from, for all 25 subjects. Free.</span></span>
        <span class="chev">›</span></a>
      <a class="subject-row" href="https://jamb.gov.ng/" target="_blank" rel="noopener" style="text-decoration:none;color:inherit">
        <span class="icon">🖥️</span>
        <span class="grow"><span class="name">JAMB official site</span>
        <span class="meta">CBT practice software downloads and UTME information.</span></span>
        <span class="chev">›</span></a>
    </div>
    <div class="card">
      <p><strong>How to use both:</strong> read a real past paper online, note the topics
      wey repeat, then come back here and drill those topics offline with Today's 20,
      subject practice and your Mistake Notebook. Na so top scorers dey do am.</p>
      <button class="btn btn-primary" data-action="nav" data-screen="practice">Drill past-question topics offline</button>
    </div>`;
}


/* ---------- Wounds to Wings (JAMB novel) ---------- */
let NOVEL = null;
async function loadNovel() {
  if (NOVEL) return NOVEL;
  const res = await fetch("data/novel-story.json");
  NOVEL = await res.json();
  return NOVEL;
}
function screenNovel() {
  setActiveNav("practice");
  app().innerHTML = `<h1>📖 Wounds to Wings</h1><p class="muted">Loading the story…</p>`;
  loadNovel().then((nv) => {
    const qs = QUESTIONS.filter((q) => q.topic.startsWith("Wounds to Wings"));
    app().innerHTML = `
      <h1>📖 ${esc(nv.title)}</h1>
      <p class="muted"><em>${esc(nv.subtitle)}</em> by ${esc(nv.author)}</p>
      <div class="card"><p>${esc(nv.about)}</p>
        <button class="btn btn-amber" data-action="novel-quiz" data-count="20">▶️ Novel quiz — 20 questions</button>
        <button class="btn btn-soft" data-action="novel-quiz" data-count="60">Full novel test — ${qs.length} questions</button>
      </div>
      <h2>The full story, chapter by chapter</h2>
      ${nv.chapters.map((c) => `
        <details class="card">
          <summary style="font-weight:800;cursor:pointer">Chapter ${c.n}: ${esc(c.title)} <span class="muted small">(pp. ${esc(c.pages)})</span></summary>
          <p>${esc(c.summary)}</p>
          <p class="small"><strong>Exam key points:</strong> ${esc(c.key)}</p>
          <button class="btn btn-soft" data-action="novel-chapter" data-chapter="${c.n}">Practise Chapter ${c.n} questions</button>
        </details>`).join("")}
      <h2>Characters</h2>
      <div class="card">${nv.characters.map((c) => `<p style="margin:.35rem 0"><strong>${esc(c[0])}</strong> — ${esc(c[1])}</p>`).join("")}</div>
      <h2>Themes & lessons</h2>
      <div class="card">${nv.themes.map((t) => `<p style="margin:.35rem 0"><strong>${esc(t[0])}:</strong> ${esc(t[1])}</p>`).join("")}</div>
      <button class="btn btn-amber" data-action="novel-quiz" data-count="20">▶️ Now test yourself — 20 novel questions</button>
      <p class="small muted">Summary by CramPadi for revision. Still read the book itself — JAMB fit ask small details.</p>`;
  }).catch(() => { app().innerHTML = `<div class="card"><p>Story never download yet — open CramPadi once with data, then e go work offline.</p></div>`; });
}


/* ---------- AI Coach: target + course advice ---------- */
const COURSE_GUIDE = [
  [/medicine|surgery|mbbs|doctor/i, "Medicine & Surgery", 280, ["Nursing", "Pharmacy", "Medical Lab Science", "Physiology", "Anatomy"]],
  [/law/i, "Law", 260, ["English Language", "Mass Communication", "Political Science", "History", "Criminology"]],
  [/pharmacy/i, "Pharmacy", 260, ["Biochemistry", "Microbiology", "Pharmacology", "Chemistry"]],
  [/nursing/i, "Nursing", 240, ["Public Health", "Anatomy", "Physiology", "Health Education"]],
  [/engineer/i, "Engineering", 240, ["Computer Science", "Physics", "Mathematics", "Building Technology"]],
  [/computer|software|data/i, "Computer Science", 230, ["Statistics", "Mathematics", "Information Technology", "Cyber Security (where offered)"]],
  [/account/i, "Accounting", 220, ["Business Administration", "Banking & Finance", "Economics", "Marketing"]],
  [/mass comm|journal/i, "Mass Communication", 220, ["English Language", "Theatre Arts", "Political Science"]],
  [/econom/i, "Economics", 210, ["Business Administration", "Statistics", "Marketing"]],
  [/english/i, "English Language", 190, ["Education (English)", "Linguistics", "Theatre Arts"]],
  [/education|teacher/i, "Education", 170, ["Guidance & Counselling", "Library Science"]],
];
function coachData() {
  const subs = S.profile.subjects;
  let answered = 0, correct = 0;
  const per = subs.map((sub) => {
    const st = S.subjectStats[sub] || { answered: 0, correct: 0 };
    answered += st.answered; correct += st.correct;
    return { sub, answered: st.answered, pct: st.answered ? Math.round((st.correct / st.answered) * 100) : null };
  });
  const estimate = answered >= 20 ? Math.round((correct / answered) * 400) : null;
  const bestMock = S.mocks.length ? Math.max(...S.mocks.map((m) => Math.round((m.score / m.total) * 400))) : null;
  const projected = estimate !== null && bestMock !== null ? Math.round((estimate + bestMock) / 2) : (estimate ?? bestMock);
  const days = daysToExam();
  const monthKey = todayKey().slice(0, 7);
  let mAnswered = 0, mCorrect = 0, mDays = 0;
  Object.keys(S.daily).forEach((k) => { if (k.startsWith(monthKey)) { mAnswered += S.daily[k].answered || 0; mCorrect += S.daily[k].correct || 0; if ((S.daily[k].answered || 0) > 0) mDays++; } });
  return { per, answered, correct, estimate, bestMock, projected, days, month: { answered: mAnswered, correct: mCorrect, days: mDays } };
}
function screenCoach() {
  setActiveNav("home");
  const d = coachData();
  const target = S.profile.target;
  const courseText = S.profile.course || "";
  const guide = COURSE_GUIDE.find((g) => g[0].test(courseText));
  const need = guide ? Math.max(target, guide[2]) : target;
  let verdict, verdictClass;
  if (d.projected === null) { verdict = "I need small data first: answer at least 20 questions (Today's 20) make I fit judge your level."; verdictClass = ""; }
  else if (d.projected >= need + 15) { verdict = `🔥 You don exceed am! At your current rate you dey around ${d.projected}/400 — above your ${target} target${guide ? " and the usual " + guide[1] + " range (~" + guide[2] + "+)" : ""}. No relax: keep streak, do mocks, and you fit even aim higher.`; verdictClass = "good"; }
  else if (d.projected >= need - 20) { verdict = `✅ You dey on track. Current rate about ${d.projected}/400 against ${need} needed. Small push — fix mistakes, weak topics, one mock every week — go carry you enter.`; verdictClass = "good"; }
  else if (d.projected >= need - 60) { verdict = `⚠️ E go hard like this. Current rate about ${d.projected}/400, you need ${need}. Gap na ${need - d.projected} marks. With ${d.days} days left e still possible IF you do Today's 20 daily, clear Mistake Notebook, and attack your weakest subject first. No be time to dey do only subject wey you like.`; verdictClass = "warn"; }
  else { verdict = `🚨 Truth talk: at this rate (${d.projected}/400) you no go meet ${need}${guide ? " for " + guide[1] : ""}. No waste money yet. Two options: (1) serious daily work for the next ${d.days} days to close ${need - d.projected} marks gap, or (2) choose course wey your current level fit carry — see advice below. Better adjust now than pay form money wey go waste.`; verdictClass = "bad"; }
  const weakest = d.per.filter((p) => p.pct !== null).sort((a, b) => a.pct - b.pct)[0];
  const perDay = d.days > 0 ? Math.max(20, Math.ceil(((need - (d.projected || 0)) > 40 ? 40 : 20))) : 20;
  app().innerHTML = `
    <h1>🤖 AI Coach</h1>
    <p class="muted">Your target: <strong>${target}/400</strong>${courseText ? " · " + esc(courseText) : ""} · ${d.days} days to JAMB</p>
    <div class="card">
      <p style="font-size:1.02rem">${verdict}</p>
      ${d.projected !== null ? `<div class="progress-track"><div class="progress-fill" style="width:${Math.min(100, Math.round((d.projected / need) * 100))}%"></div></div>
      <p class="small muted">Projected ${d.projected}/400 · needed ${need} · practice accuracy ${d.answered ? Math.round((d.correct / d.answered) * 100) : 0}% over ${d.answered} questions${d.bestMock ? " · best mock ≈ " + d.bestMock + "/400" : ""}. Estimate only, no be guarantee.</p>` : ""}
    </div>
    <div class="card">
      <h3>Your subjects</h3>
      ${d.per.map((p) => `<div class="list-row"><span>${subjectIcon(p.sub)} ${esc(p.sub)}</span><span>${p.pct === null ? "never start" : p.pct + "% · " + p.answered + " answered"}</span></div>`).join("")}
      ${weakest ? `<p><strong>Biggest leak:</strong> ${esc(weakest.sub)} (${weakest.pct}%). Na there marks dey hide.</p>
      <button class="btn btn-soft" data-action="practice-mixed" data-subject="${esc(weakest.sub)}">Drill ${esc(weakest.sub)} now</button>` : ""}
    </div>
    <div class="card">
      <h3>Course advice</h3>
      ${guide ? `<p>${esc(guide[1])} usually need around <strong>${guide[2]}+</strong> for competitive schools (cut-offs vary by school/year — always check your school). ${d.projected !== null && d.projected < guide[2] - 40
        ? `At ${d.projected} projected, consider also: <strong>${guide[3].join(", ")}</strong>. Dem still respect, and admission chance higher. No let one course name waste your year and money.`
        : `Your current level fit compete if you keep working. Still get backup course for mind.`}</p>`
      : `<p>Add your course for Settings (e.g. Law, Medicine, Accounting) make Coach fit compare your level with wetin that course usually need, and suggest backup courses if gap too big.</p>
      <button class="btn btn-soft" data-action="nav" data-screen="settings">Add my course</button>`}
    </div>
    <div class="card">
      <h3>Daily plan to ${need}</h3>
      <p>• ${perDay} questions daily (Today's 20${perDay > 20 ? " + 20 extra weak-topic" : ""})<br>
      • Clear Mistake Notebook every 2 days<br>
      • One Mini Mock every week, review every wrong answer<br>
      • Wounds to Wings quiz twice a week — na free marks for English</p>
      <button class="btn btn-amber" data-action="today20">Start Today's 20</button>
    </div>
    <div class="card">
      <h3>🏆 Month-end challenge</h3>
      <p>This month: <strong>${d.month.answered} questions</strong> · ${d.month.correct} correct · ${d.month.days} active days · 🔥 ${S.streak.count}-day streak.</p>
      <p class="small muted">Top students for month-end reward: keep streak alive, answer daily, then share your month score to enter. Reward rules go announce by CramPadi team.</p>
      <button class="btn btn-soft" data-action="share-month">Share my month score</button>
    </div>
    <div class="card">
      <h3>Ask AI Coach (online)</h3>
      <p class="small muted">Online AI go read your summary (no name, no personal info) and advise you. If network/AI busy, the Coach analysis above still stand — na the same numbers.</p>
      <button class="btn btn-primary" data-action="ask-coach">🤖 Ask AI Coach</button>
      <div class="explain-box ai" data-box="coach" hidden></div>
    </div>`;
}
async function askCoach(box, btn) {
  box.hidden = false;
  const d = coachData();
  const summary = `Target ${S.profile.target}/400, course ${S.profile.course || "not set"}, subjects ${S.profile.subjects.join(", ")}, projected score ${d.projected ?? "unknown"}, practice accuracy ${d.answered ? Math.round((d.correct / d.answered) * 100) : 0}% over ${d.answered} questions, best mock ${d.bestMock ?? "none"}, streak ${S.streak.count} days, ${d.days} days to exam. Per subject: ${d.per.map((p) => p.sub + " " + (p.pct ?? "?") + "%").join(", ")}.`;
  if (!navigator.onLine) { box.textContent = "🤖 You dey offline. Coach analysis above na your answer — e dey work without data."; return; }
  btn.disabled = true; box.textContent = "🤖 AI Coach dey think…";
  const prompt = "You are CramPadi AI Coach for a Nigerian JAMB student. Be honest, kind, direct, small Pidgin flavour. Based on this summary, say: (1) will they meet their target/course at this rate, (2) exact daily plan, (3) backup course advice if gap is big so they don't waste money. Under 200 words, plain text. Summary: " + summary;
  const attempts = [
    async () => { const raw = await aiFetch("https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/chat/completions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model: "Meta-Llama-3_3-70B-Instruct", max_tokens: 500, messages: [{ role: "user", content: prompt }] }) }, 25000); return (JSON.parse(raw).choices[0].message.content || "").trim(); },
    async () => { const raw = await aiFetch("https://text.pollinations.ai/", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model: "openai", messages: [{ role: "user", content: prompt }] }) }, 25000); try { return (JSON.parse(raw).choices[0].message.content || "").trim(); } catch (e) { return raw.trim(); } }
  ];
  let text = "";
  for (const a of attempts) { try { text = await a(); if (text && !/free limit|rate limit|api key/i.test(text)) break; text = ""; } catch (e) { text = ""; } }
  btn.disabled = false;
  box.textContent = text ? "🤖 AI Coach:\n\n" + text.replace(/\*\*/g, "") :
    "🤖 Online AI busy right now (free AI dey rate-limit). No wahala — the Coach verdict above use your real numbers and e stand. Try Ask AI again later.";
}


/* ---------- Past questions by year + Repeated classics ---------- */
let yearExam = "JAMB", yearPick = 2026, yearSubject = "Use of English";
function seededShuffle(arr, seed) {
  const a = arr.slice(); let x = seed || 1;
  const rnd = () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; };
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function screenYears() {
  setActiveNav("practice");
  const years = []; for (let y = 2026; y >= 2001; y--) years.push(y);
  app().innerHTML = `
    <h1>📅 Past questions by year</h1>
    <p class="muted">Pick exam, subject and year (2001–2026). CramPadi go give you a full set
    in that year's past-question style — the topics and question types wey examiners repeat.
    Na practice sets modelled on past papers, no be the actual paper (JAMB/WAEC own those;
    official links dey for Real past questions page).</p>
    <div class="card">
      <h3>Exam</h3>
      <div class="chip-row">${["JAMB", "WAEC"].map((x) => `<button class="chip ${yearExam === x ? "selected" : ""}" data-action="year-exam" data-exam="${x}">${x}</button>`).join("")}</div>
      <h3>Subject</h3>
      <div class="chip-row">${SUBJECTS.map((x) => `<button class="chip ${yearSubject === x.name ? "selected" : ""}" data-action="year-subject" data-subject="${esc(x.name)}">${x.icon} ${esc(x.name)}</button>`).join("")}</div>
      <h3>Year</h3>
      <div class="chip-row">${years.map((y) => `<button class="chip ${yearPick === y ? "selected" : ""}" data-action="year-pick" data-year="${y}">${y}</button>`).join("")}</div>
      <button class="btn btn-amber" data-action="year-start" data-count="25">▶️ Start ${yearExam} ${yearPick} set — 25 questions</button>
      <button class="btn btn-soft" data-action="year-start" data-count="40">Full paper style — 40 questions</button>
      <p class="small muted">Same year + subject always give the same set, like real paper. Finish am, then try another year.</p>
    </div>
    <button class="btn btn-primary" data-action="nav" data-screen="repeated">🔁 Repeated Classics — questions wey repeat every year</button>
    <button class="btn btn-primary" data-action="nav" data-screen="years">📅 Past questions by year (2001–2026)</button>
    <button class="btn btn-soft" data-action="nav" data-screen="repeated">🔁 Repeated Classics</button>
    <button class="btn btn-ghost" data-action="nav" data-screen="past">Real past papers (official links, online)</button>`;
}
function screenRepeated() {
  setActiveNav("practice");
  const pool = QUESTIONS.filter((q) => q.topic.startsWith("Repeated classic"));
  const bySub = {};
  pool.forEach((q) => { bySub[q.subject] = (bySub[q.subject] || 0) + 1; });
  app().innerHTML = `
    <h1>🔁 Repeated Classics</h1>
    <p class="muted">${pool.length} questions of the exact types JAMB/WAEC repeat almost every year
    from 2001 till today — reworded with new numbers/names. Master these, you don collect free marks.</p>
    <button class="btn btn-amber" data-action="repeated-start" data-subject="">▶️ Mixed Repeated Classics — 20 questions</button>
    <div class="subject-list">
      ${Object.keys(bySub).sort().map((sub) => `
        <button class="subject-row" data-action="repeated-start" data-subject="${esc(sub)}">
          <span class="icon">${subjectIcon(sub)}</span>
          <span class="grow"><span class="name">${esc(sub)}</span>
          <span class="meta">${bySub[sub]} repeated-classic questions</span></span>
          <span class="chev">›</span></button>`).join("")}
    </div>`;
}

/* ---------- Mistake Notebook ---------- */
function screenMistakes() {
  setActiveNav("mistakes");
  const ids = Object.keys(S.mistakes).filter((id) => byId[id]);
  if (!ids.length) {
    app().innerHTML = `
      <h1>📓 Mistake Notebook</h1>
      <div class="card center">
        <p style="font-size:2.4rem;margin:0">🎉</p>
        <p><strong>Notebook empty — clean sheet!</strong></p>
        <p class="muted">Every question you get wrong lands here automatically.
        Retry them until you get them right, and they clear out.</p>
        <button class="btn btn-primary" data-action="today20">Do Today's 20</button>
      </div>`;
    return;
  }
  const bySubject = {};
  ids.forEach((id) => { bySubject[byId[id].subject] = (bySubject[byId[id].subject] || 0) + 1; });
  app().innerHTML = `
    <h1>📓 Mistake Notebook</h1>
    <p class="muted"><strong>${ids.length}</strong> question${ids.length > 1 ? "s" : ""} waiting.
    Get one right and it leaves the notebook. This na where score dey grow fastest.</p>
    <button class="btn btn-amber" data-action="retry-mistakes" style="font-size:1.1rem">
      🔁 Retry my mistakes (${Math.min(ids.length, 20)} questions)
    </button>
    <div class="card">
      ${Object.keys(bySubject).sort().map((sub) =>
        `<div class="list-row"><span>${subjectIcon(sub)} <strong>${esc(sub)}</strong></span>
         <span class="tag amber">${bySubject[sub]} to fix</span></div>`).join("")}
    </div>
    <h2>Waiting for you</h2>
    <div class="card">
      ${ids.slice(0, 30).map((id) => {
        const q = byId[id];
        return `<div class="list-row">
          <span><strong>${esc(q.topic)}</strong> <span class="muted small">(${esc(q.subject)})</span><br>
          <span class="small muted">${esc(q.question.slice(0, 90))}${q.question.length > 90 ? "…" : ""}</span></span>
          <span class="tag">✗ ${S.mistakes[id].count}</span>
        </div>`;
      }).join("")}
      ${ids.length > 30 ? `<p class="small muted">…and ${ids.length - 30} more.</p>` : ""}
    </div>`;
}

/* ---------- Mini Mock ---------- */
const MOCK_QUESTIONS = 40, MOCK_MINUTES = 30;
function screenMockIntro() {
  setActiveNav("mock");
  if (S.mockSession) { screenMockExam(); return; }
  app().innerHTML = `
    <h1>⏱️ Mini Mock</h1>
    <div class="card">
      <p><strong>${MOCK_QUESTIONS} questions · ${MOCK_MINUTES} minutes</strong> ${esc(S.profile.exam || "JAMB")} style, across your 4 subjects
      (${S.profile.subjects.map(esc).join(", ")}).</p>
      <p class="muted">CBT style: move between questions, flag 🚩 the hard ones for review,
      then submit to see your score, subject breakdown and full explanations.
      The timer keeps running even if you close the app — just like real CBT.</p>
      ${S.bestMock ? `<p>🏆 Your best: <strong>${S.bestMock.score}/${S.bestMock.total}</strong></p>` : ""}
      <button class="btn btn-primary" data-action="start-mock" style="font-size:1.1rem">Start Mini Mock 🚀</button>
    </div>
    ${S.mocks.length ? `<h2>Past mocks</h2><div class="card">
      ${S.mocks.slice(-5).reverse().map((m) =>
        `<div class="list-row"><span>${esc(m.date)}</span><strong>${m.score}/${m.total}</strong></div>`).join("")}
    </div>` : ""}`;
}
function startMock() {
  const set = buildMixedSet(S.profile.subjects, MOCK_QUESTIONS / 4);
  S.mockSession = {
    ids: set.map((q) => q.id), answers: {}, flags: {},
    index: 0, endsAt: Date.now() + MOCK_MINUTES * 60000, showNav: false
  };
  save();
  render("mock");
}
function mockTimeLeft() {
  return Math.max(0, Math.floor((S.mockSession.endsAt - Date.now()) / 1000));
}
function screenMockExam() {
  setActiveNav("mock");
  const m = S.mockSession;
  if (!m) { screenMockIntro(); return; }
  if (mockTimeLeft() <= 0) { submitMock(true); return; }
  const q = byId[m.ids[m.index]];
  const answeredCount = Object.keys(m.answers).length;
  app().innerHTML = `
    <div class="quiz-top">
      <span>⏱️ Mini Mock</span>
      <span class="timer" id="mockTimer">--:--</span>
      <span>${answeredCount}/${m.ids.length} answered</span>
    </div>
    <div class="progress-track"><div class="progress-fill amber"
      style="width:${Math.round((answeredCount / m.ids.length) * 100)}%"></div></div>
    <div class="btn-row">
      <button class="btn btn-soft" data-action="mock-toggle-nav">${m.showNav ? "Hide" : "Show"} question list</button>
      <button class="btn ${m.flags[q.id] ? "btn-amber" : "btn-soft"}" data-action="mock-flag">
        ${m.flags[q.id] ? "🚩 Flagged" : "🏳️ Flag for review"}</button>
    </div>
    ${m.showNav ? `<div class="nav-grid">
      ${m.ids.map((id, i) => `<button data-action="mock-goto" data-index="${i}"
        class="${m.answers[id] ? "answered" : ""} ${i === m.index ? "current" : ""} ${m.flags[id] ? "flagged" : ""}"
        aria-label="Question ${i + 1}${m.answers[id] ? ", answered" : ""}${m.flags[id] ? ", flagged" : ""}">${i + 1}</button>`).join("")}
    </div>` : ""}
    <div class="q-meta">
      <span class="tag">Question ${m.index + 1} of ${m.ids.length}</span>
      <span class="tag">${subjectIcon(q.subject)} ${esc(q.subject)}</span>
      <span class="tag">${esc(q.topic)}</span>
    </div>
    <p class="question-text">${esc(q.question)}</p>
    <div class="options">
      ${LETTERS.map((L) => `<button class="option ${m.answers[q.id] === L ? "selected" : ""}"
          data-action="mock-answer" data-letter="${L}">
          <span class="letter">${L}</span><span>${esc(q.options[L])}</span></button>`).join("")}
    </div>
    <div class="btn-row">
      <button class="btn btn-ghost" data-action="mock-prev" ${m.index === 0 ? "disabled" : ""}>← Previous</button>
      <button class="btn btn-ghost" data-action="mock-next" ${m.index + 1 >= m.ids.length ? "disabled" : ""}>Next →</button>
    </div>
    <button class="btn btn-primary" data-action="mock-submit">Submit mock ✅</button>
    <p class="center muted small">No explanations until you submit — like real CBT.</p>`;
  const tick = () => {
    const el = $("#mockTimer");
    if (!el || !S.mockSession) return;
    const s = mockTimeLeft();
    el.textContent = Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
    el.classList.toggle("low", s <= 300);
    if (s <= 0) submitMock(true);
  };
  tick();
  mockTimer = setInterval(tick, 1000);
}
function submitMock(auto) {
  const m = S.mockSession;
  if (!m) return;
  const unanswered = m.ids.length - Object.keys(m.answers).length;
  if (!auto && unanswered > 0) {
    showModal(`<h2>Submit now?</h2>
      <p>You still get <strong>${unanswered} unanswered</strong> question${unanswered > 1 ? "s" : ""}.
      Unanswered questions score zero.</p>
      <button class="btn btn-primary" data-action="mock-submit-confirm">Yes, submit</button>
      <button class="btn btn-ghost" data-action="close-modal">Go back and finish</button>`);
    return;
  }
  closeModal();
  let score = 0;
  const breakdown = {};
  const review = m.ids.map((id) => {
    const q = byId[id];
    const chosen = m.answers[id] || null;
    breakdown[q.subject] = breakdown[q.subject] || { correct: 0, total: 0 };
    breakdown[q.subject].total++;
    if (chosen === q.correctAnswer) { score++; breakdown[q.subject].correct++; }
    if (chosen) recordAnswer(q, chosen);
    else if (!S.mistakes[q.id]) {
      S.mistakes[q.id] = { count: 1, lastWrong: todayKey() };
    }
    return { id, chosen };
  });
  S.mocks.push({ date: todayKey(), score, total: m.ids.length, breakdown });
  if (!S.bestMock || score / m.ids.length > S.bestMock.score / S.bestMock.total) {
    S.bestMock = { score, total: m.ids.length };
  }
  S.xp += 30;
  S.mockSession = null;
  save();
  screenMockResult(score, m.ids.length, breakdown, review, auto);
}
function screenMockResult(score, total, breakdown, review, auto) {
  setActiveNav("mock");
  const pct = Math.round((score / total) * 100);
  const scaled = Math.round((score / total) * 400);
  app().innerHTML = `
    <div class="card center">
      <p class="muted" style="font-weight:700">Mini Mock result ${auto ? "(time up ⏰)" : ""}</p>
      <p class="score-big">${score}/${total}</p>
      <p><strong>${pct}%</strong> · roughly <strong>${scaled}/400</strong> at this rate
      <span class="muted">(estimate only — not a guarantee)</span></p>
      <p class="muted">⭐ +30 XP · 🔥 ${S.streak.count}-day streak · Wrong answers don enter your Mistake Notebook.</p>
      <button class="btn btn-amber" data-action="share-mock" data-score="${score}" data-total="${total}">📤 Share my score</button>
      <button class="btn btn-soft" data-action="nav" data-screen="mistakes">📓 Fix my mistakes</button>
      <button class="btn btn-primary" data-action="nav" data-screen="home">Back home</button>
    </div>
    <h2>Subject breakdown</h2>
    <div class="card">
      ${Object.keys(breakdown).map((sub) => {
        const b = breakdown[sub];
        const p = Math.round((b.correct / b.total) * 100);
        return `<div class="bar-row"><span>${subjectIcon(sub)} ${esc(sub.replace("Use of ", "").replace(" in English", ""))}</span>
          <span class="track"><span class="fill ${p < 50 ? "low" : ""}" style="display:block;width:${p}%"></span></span>
          <span class="pct">${b.correct}/${b.total}</span></div>`;
      }).join("")}
    </div>
    <h2>Review every answer</h2>
    <div class="card">
      ${review.map((r, i) => {
        const q = byId[r.id];
        const ok = r.chosen === q.correctAnswer;
        return `<div class="review-item">
          <p><strong>${i + 1}. ${ok ? "✅" : "❌"} ${esc(q.subject)} · ${esc(q.topic)}</strong></p>
          <p>${esc(q.question)}</p>
          <p class="small">Your answer: <strong>${r.chosen ? r.chosen + ". " + esc(q.options[r.chosen]) : "— no answer"}</strong><br>
          Correct answer: <strong>${q.correctAnswer}. ${esc(q.options[q.correctAnswer])}</strong></p>
          <p class="small muted">${esc(q.explanation)}</p>
          ${explainButtonsHtml(q)}
        </div>`;
      }).join("")}
    </div>`;
  window.scrollTo(0, 0);
}

/* ---------- progress ---------- */
function screenProgress() {
  setActiveNav("progress");
  const weak = weakestTopics(5);
  const totalCorrect = Object.values(S.subjectStats).reduce((a, s) => a + s.correct, 0);
  const overallPct = accuracy(S.totalAnswered, totalCorrect);
  // Readiness estimate: blend overall accuracy with best mock rate.
  let readiness = null;
  if (S.totalAnswered >= 20) {
    let rate = totalCorrect / S.totalAnswered;
    if (S.bestMock) rate = rate * 0.6 + (S.bestMock.score / S.bestMock.total) * 0.4;
    readiness = Math.round(rate * 400);
  }
  const days = [];
  for (let i = 27; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000);
    days.push({ key: todayKey(d), label: d.getDate(), done: S.streak.days.includes(todayKey(d)), today: i === 0 });
  }
  app().innerHTML = `
    <h1>Your progress 📈</h1>
    <div class="stat-row">
      <div class="stat"><div class="num">🔥 ${S.streak.count}</div><div class="lbl">Day streak</div></div>
      <div class="stat"><div class="num">${S.totalAnswered}</div><div class="lbl">Answered</div></div>
      <div class="stat"><div class="num">${overallPct !== null ? overallPct + "%" : "—"}</div><div class="lbl">Overall accuracy</div></div>
    </div>
    <div class="card">
      <h3>⭐ Level ${level()} · ${S.xp} XP</h3>
      <div class="progress-track"><div class="progress-fill amber" style="width:${levelProgress()}%"></div></div>
      <p class="small muted">Best Mini Mock: <strong>${S.bestMock ? S.bestMock.score + "/" + S.bestMock.total : "never try yet"}</strong>
      · Target: <strong>${S.profile.target}/400</strong>
      · ${daysToExam() > 0 ? daysToExam() + " days to JAMB" : "Exam window don open"}</p>
      ${readiness !== null
        ? `<p>🎯 Estimated readiness: <strong>about ${readiness}/400</strong> based on your practice so far.
           <span class="muted">Na estimate, no be guarantee — more practice, better estimate.</span></p>
           <div class="progress-track"><div class="progress-fill" style="width:${Math.min(100, Math.round((readiness / S.profile.target) * 100))}%"></div></div>
           <p class="small muted">${Math.min(100, Math.round((readiness / S.profile.target) * 100))}% of the way to your ${S.profile.target} target.</p>`
        : `<p class="muted">Answer at least 20 questions and CramPadi go estimate your readiness toward your target.</p>`}
    </div>
    <h2>Accuracy by subject</h2>
    <div class="card">
      ${SUBJECTS.map((s) => {
        const st = S.subjectStats[s.name];
        const p = st ? accuracy(st.answered, st.correct) : null;
        return `<div class="bar-row"><span>${s.icon} ${esc(s.name.replace("Use of ", "").replace(" in English", ""))}</span>
          <span class="track"><span class="fill ${p !== null && p < 50 ? "low" : ""}" style="display:block;width:${p || 0}%"></span></span>
          <span class="pct">${p !== null ? p + "%" : "—"}</span></div>`;
      }).join("")}
    </div>
    <h2>Weakest topics</h2>
    <div class="card">
      ${weak.length ? weak.map((t) => `<div class="list-row">
          <span><strong>${esc(t.topic)}</strong><br><span class="small muted">${esc(t.subject)} · ${t.correct}/${t.answered} correct</span></span>
          <span><span class="tag amber">${t.pct}%</span>
          <button class="chip" data-action="practice-topic" data-subject="${esc(t.subject)}" data-topic="${esc(t.topic)}">Practise</button></span>
        </div>`).join("")
        : `<p class="muted">Answer more questions and your weak topics go show here, so you fit attack them.</p>`}
    </div>
    <h2>Streak calendar (last 28 days)</h2>
    <div class="card"><div class="calendar">
      ${days.map((d) => `<div class="day ${d.done ? "done" : ""} ${d.today ? "today" : ""}" title="${d.key}">${d.done ? "🔥" : d.label}</div>`).join("")}
    </div></div>`;
}

/* ---------- settings ---------- */
let setSubjects = null, setTarget = 250, setExam = "JAMB";
function screenSettings() {
  setActiveNav("home");
  setSubjects = S.profile.subjects.filter((s) => s !== ENGLISH);
  setTarget = S.profile.target;
  setExam = S.profile.exam || "JAMB";
  const offlineReady = !!(navigator.serviceWorker && navigator.serviceWorker.controller);
  app().innerHTML = `
    <h1>Settings ⚙️</h1>
    <div class="card">
      <div class="field">
        <label for="setName">Your first name</label>
        <input type="text" id="setName" value="${esc(S.profile.name)}" maxlength="30" placeholder="e.g. Adaeze">
      </div>
      <h3>Exam</h3>
      <div class="chip-row" id="setExamChips">
        ${["JAMB", "WAEC"].map((x) =>
          `<button class="chip ${setExam === x ? "selected" : ""}" data-action="set-exam" data-exam="${x}">${x}</button>`).join("")}
      </div>
      <h3>Your 4 subjects</h3>
      ${subjectChipsHtml(setSubjects, "set-subject")}
      <p class="small muted" id="setSubjectHint"></p>
      <h3>Your own JAMB target 🎯</h3>
      <div class="chip-row">
        ${[180, 200, 220, 250, 280, 300, 320].map((t) =>
          `<button class="chip ${setTarget === t ? "selected" : ""}" data-action="set-target" data-target="${t}">${t}</button>`).join("")}
      </div>
      <div class="field">
        <label for="setTargetRange">Exact target: <strong id="setTargetVal">${setTarget}</strong>/400</label>
        <input type="range" id="setTargetRange" min="140" max="380" step="5" value="${setTarget}" style="width:100%">
      </div>
      <div class="field">
        <label for="setCourse">Course / school you dey target (optional)</label>
        <input type="text" id="setCourse" maxlength="60" placeholder="e.g. Law, OAU" value="${esc(S.profile.course || "")}">
      </div>
      <div class="field">
        <label for="setExamDate">JAMB exam date (countdown target)</label>
        <input type="date" id="setExamDate" value="${esc(S.profile.examDate)}">
        <p class="small muted">Default na when the UTME window opens. Change am to your own exam-slip date when you get am.</p>
      </div>
      <button class="btn btn-primary" data-action="save-settings">Save settings</button>
    </div>
    <div class="card">
      <h3>📴 Offline &amp; storage</h3>
      <p>Questions downloaded: <strong>${QUESTIONS.length ? "Yes — " + QUESTIONS.length + " questions, works offline ✅" : "Not yet"}</strong></p>
      <p>Offline mode: <strong>${offlineReady ? "Active — airplane mode no fit stop you" : "Activates after first load; keep this page open a few seconds"}</strong></p>
      <p>Installed as app: <strong>${isStandalone() ? "Yes ✅" : "Not yet"}</strong></p>
      <p class="small muted">Progress, streak and Mistake Notebook dey saved on this phone only. No account, no server.</p>
      ${installButtonHtml()}
    </div>
    <div class="card">
      <h3>Start afresh</h3>
      <p class="muted">Reset go clear your streak, XP, mistakes and progress for this phone. E no fit undo.</p>
      <button class="btn btn-danger" data-action="reset-progress">Reset all progress</button>
    </div>`;
  updateSetHint();
}
function updateSetHint() {
  const hint = $("#setSubjectHint");
  if (!hint) return;
  const left = 3 - setSubjects.length;
  hint.textContent = left === 0 ? "✅ 4 subjects complete." :
    left > 0 ? `Pick ${left} more subject${left > 1 ? "s" : ""}.` : "Too many — remove one.";
  const saveBtn = $('[data-action="save-settings"]');
  if (saveBtn) saveBtn.disabled = setSubjects.length !== 3;
}

/* ---------- router + actions ---------- */
let currentScreen = "home";
function render(screen) {
  stopTimers();
  currentScreen = screen;
  if (!S.profile.onboarded && screen !== "onboarding") screen = "onboarding";
  ({ onboarding: screenOnboarding, home: screenHome, practice: screenPractice,
     mistakes: screenMistakes, mock: screenMockIntro, past: screenPast, novel: screenNovel, coach: screenCoach, years: screenYears, repeated: screenRepeated, progress: screenProgress,
     settings: screenSettings, quiz: screenQuiz }[screen] || screenHome)();
  updateChrome();
}
document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-action]");
  if (!el) return;
  const a = el.dataset.action;
  if (a === "nav") render(el.dataset.screen);
  else if (a === "year-exam") { yearExam = el.dataset.exam; screenYears(); }
  else if (a === "year-subject") { yearSubject = el.dataset.subject; screenYears(); }
  else if (a === "year-pick") { yearPick = Number(el.dataset.year); screenYears(); }
  else if (a === "year-start") {
    let pool = QUESTIONS.filter((q) => q.subject === yearSubject && (q.exam === yearExam || q.exam === "BOTH"));
    if (pool.length < 10) pool = QUESTIONS.filter((q) => q.subject === yearSubject);
    const seed = yearPick * 1000 + yearSubject.length * 37 + (yearExam === "JAMB" ? 11 : 77);
    startSession("practice", `${yearExam} ${yearPick} · ${yearSubject}`, seededShuffle(pool, seed).slice(0, Number(el.dataset.count) || 25));
  }
  else if (a === "repeated-start") {
    let pool = QUESTIONS.filter((q) => q.topic.startsWith("Repeated classic") && (!el.dataset.subject || q.subject === el.dataset.subject));
    startSession("practice", "Repeated Classics" + (el.dataset.subject ? " · " + el.dataset.subject : ""), shuffle(pool).slice(0, 20));
  }
  else if (a === "ask-coach") { const box = document.querySelector('[data-box="coach"]'); if (box) askCoach(box, el); }
  else if (a === "share-month") { const d = coachData(); shareScore(`🏆 My CramPadi month: ${d.month.answered} questions, ${d.month.correct} correct, ${d.month.days} active days, ${S.streak.count}-day streak 🔥 Target ${S.profile.target}${S.profile.course ? " for " + S.profile.course : ""}. Join free: ` + location.origin + location.pathname); }
  else if (a === "novel-quiz") {
    const pool = shuffle(QUESTIONS.filter((q) => q.topic.startsWith("Wounds to Wings")));
    startSession("practice", "Wounds to Wings quiz", pool.slice(0, Number(el.dataset.count) || 20));
  }
  else if (a === "novel-chapter") {
    const pool = shuffle(QUESTIONS.filter((q) => q.topic === "Wounds to Wings Ch." + el.dataset.chapter));
    if (pool.length) startSession("practice", "Wounds to Wings Ch." + el.dataset.chapter, pool);
    else toast("No questions for this chapter yet.");
  }
  else if (a === "install") installApp();
  else if (a === "close-modal") closeModal();
  else if (a === "toggle-explain") {
    const wrap = el.closest(".feedback, .review-item") || document;
    const box = wrap.querySelector(`[data-box="${el.dataset.kind}"]`);
    if (box) box.hidden = !box.hidden;
  }
  else if (a === "ask-ai") {
    const q = byId[el.dataset.qid];
    const wrap = el.closest(".feedback, .review-item") || document;
    const box = wrap.querySelector('[data-box="ai"]');
    if (q && box) askAI(q, box, el);
  }
  else if (a === "share-app") {
    shareScore("CramPadi — free JAMB & WAEC practice wey dey work offline 📚 20 questions a day. No data? No wahala. Try am: " + location.origin + location.pathname);
  }
  else if (a === "toggle-pidgin") {
    const box = el.parentElement.querySelector(".pidgin-box");
    if (box) { box.hidden = !box.hidden; el.setAttribute("aria-expanded", String(!box.hidden)); }
  }
  else if (a === "ob-subject") {
    const sub = el.dataset.subject;
    obSubjects = obSubjects.includes(sub) ? obSubjects.filter((s) => s !== sub)
      : obSubjects.length < 3 ? obSubjects.concat(sub) : obSubjects;
    el.classList.toggle("selected", obSubjects.includes(sub));
    updateObHint();
  }
  else if (a === "ob-exam") {
    obExam = el.dataset.exam;
    document.querySelectorAll("#obExamChips .chip").forEach((c) =>
      c.classList.toggle("selected", c.dataset.exam === obExam));
  }
  else if (a === "ob-target") {
    obTarget = Number(el.dataset.target);
    document.querySelectorAll("#obTargetChips .chip").forEach((c) =>
      c.classList.toggle("selected", Number(c.dataset.target) === obTarget));
  }
  else if (a === "ob-start") finishOnboarding(false);
  else if (a === "ob-skip") finishOnboarding(true);
  else if (a === "today20" || a === "today20-again") {
    startSession("today20", "Today's 20", buildMixedSet(S.profile.subjects, 5));
  }
  else if (a === "resume-session") render("quiz");
  else if (a === "quit-session") { save(); render("home"); toast("Saved — continue anytime ▶️"); }
  else if (a === "practice-exam") { practiceExam = el.dataset.exam; screenPractice(); }
  else if (a === "subject") screenSubject(el.dataset.subject);
  else if (a === "practice-mixed") {
    const pool = subjectPool(el.dataset.subject, practiceExam || S.profile.exam);
    startSession("practice", el.dataset.subject + " · Mixed", pickWeighted(pool, Math.min(10, pool.length)));
  }
  else if (a === "practice-topic") {
    const pool = QUESTIONS.filter((q) => q.subject === el.dataset.subject && q.topic === el.dataset.topic && examMatches(q, practiceExam || S.profile.exam));
    const usePool = pool.length ? pool : QUESTIONS.filter((q) => q.subject === el.dataset.subject && q.topic === el.dataset.topic);
    startSession("practice", el.dataset.topic, shuffle(usePool).slice(0, 10));
  }
  else if (a === "retry-mistakes") {
    const ids = shuffle(Object.keys(S.mistakes).filter((id) => byId[id])).slice(0, 20);
    startSession("mistakes", "Mistake Notebook", ids.map((id) => byId[id]));
  }
  else if (a === "answer") answerQuestion(el.dataset.letter);
  else if (a === "next-question") nextQuestion();
  else if (a === "share-today") {
    const t = (S.daily[todayKey()] || {}).today20;
    if (t) shareScore(`I scored ${t.score}/${t.total} on CramPadi today 🔥 Day ${S.streak.count} streak. JAMB no go shame us!`);
  }
  else if (a === "share-session") {
    shareScore(`I scored ${el.dataset.score}/${el.dataset.total} on CramPadi today 🔥 Day ${S.streak.count} streak. JAMB no go shame us!`);
  }
  else if (a === "share-mock") {
    shareScore(`I scored ${el.dataset.score}/${el.dataset.total} on my CramPadi Mini Mock 🔥 Day ${S.streak.count} streak. JAMB no go shame us!`);
  }
  else if (a === "start-mock") startMock();
  else if (a === "mock-answer") {
    const m = S.mockSession; if (!m) return;
    m.answers[m.ids[m.index]] = el.dataset.letter;
    save(); screenMockExam();
  }
  else if (a === "mock-prev") { S.mockSession.index--; save(); screenMockExam(); }
  else if (a === "mock-next") { S.mockSession.index++; save(); screenMockExam(); }
  else if (a === "mock-goto") { S.mockSession.index = Number(el.dataset.index); save(); screenMockExam(); window.scrollTo(0, 0); }
  else if (a === "mock-flag") {
    const m = S.mockSession; const id = m.ids[m.index];
    if (m.flags[id]) delete m.flags[id]; else m.flags[id] = true;
    save(); screenMockExam();
  }
  else if (a === "mock-toggle-nav") { S.mockSession.showNav = !S.mockSession.showNav; save(); screenMockExam(); }
  else if (a === "mock-submit") submitMock(false);
  else if (a === "mock-submit-confirm") submitMock(true);
  else if (a === "set-subject") {
    const sub = el.dataset.subject;
    setSubjects = setSubjects.includes(sub) ? setSubjects.filter((s) => s !== sub)
      : setSubjects.length < 3 ? setSubjects.concat(sub) : setSubjects;
    el.classList.toggle("selected", setSubjects.includes(sub));
    updateSetHint();
  }
  else if (a === "set-exam") {
    setExam = el.dataset.exam;
    document.querySelectorAll("#setExamChips .chip").forEach((c) =>
      c.classList.toggle("selected", c.dataset.exam === setExam));
  }
  else if (a === "set-target") {
    setTarget = Number(el.dataset.target);
    document.querySelectorAll('[data-action="set-target"]').forEach((c) =>
      c.classList.toggle("selected", Number(c.dataset.target) === setTarget));
  }
  else if (a === "save-settings") {
    S.profile.name = ($("#setName").value || "").trim().slice(0, 30);
    S.profile.subjects = [ENGLISH].concat(setSubjects);
    S.profile.target = setTarget;
    S.profile.course = (($("#setCourse") || {}).value || "").trim().slice(0, 60);
    S.profile.exam = setExam;
    practiceExam = setExam;
    const d = $("#setExamDate").value;
    if (d) S.profile.examDate = d;
    save(); render("home"); toast("Settings saved ✅");
  }
  else if (a === "reset-progress") {
    showModal(`<h2>Reset everything?</h2>
      <p>Streak, XP, Mistake Notebook and all progress for this phone go clear. E no fit undo.</p>
      <button class="btn btn-danger" data-action="reset-confirm">Yes, reset am</button>
      <button class="btn btn-ghost" data-action="close-modal">Keep my progress</button>`);
  }
  else if (a === "reset-confirm") {
    const profile = S.profile;
    S = defaultState();
    S.profile = profile;
    save(); closeModal(); render("home"); toast("Fresh start 🌱 You fit do am!");
  }
});
document.querySelectorAll("#bottomNav button").forEach((b) =>
  b.addEventListener("click", () => render(b.dataset.nav)));
$("#brandBtn").addEventListener("click", () => render("home"));
$("#settingsBtn").addEventListener("click", () => render("settings"));

function updateOfflineBar() { $("#offlineBar").hidden = navigator.onLine; }
document.addEventListener("input", (e) => {
  if (e.target.id === "obTargetRange") { obTarget = Number(e.target.value); const v = $("#obTargetVal"); if (v) v.textContent = obTarget; }
  if (e.target.id === "setTargetRange") { setTarget = Number(e.target.value); const v = $("#setTargetVal"); if (v) v.textContent = setTarget; }
});
window.addEventListener("online", () => { updateOfflineBar(); toast("Back online 🌐"); });
window.addEventListener("offline", updateOfflineBar);

/* ---------- boot ---------- */
async function boot() {
  updateOfflineBar();
  updateChrome();
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(() => { /* offline still works for this session */ });
  }
  try {
    const parts = await Promise.all([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(async (n) => {
      const res = await fetch("data/questions-" + n + ".json");
      if (!res.ok) throw new Error("questions " + res.status);
      return res.json();
    }));
    QUESTIONS = parts.flat();
    try { const nr = await fetch("data/novel-questions.json"); if (nr.ok) QUESTIONS = QUESTIONS.concat(await nr.json()); } catch (e) {}
    for (const rn of [1, 2]) { try { const rr = await fetch("data/repeated-" + rn + ".json"); if (rr.ok) QUESTIONS = QUESTIONS.concat(await rr.json()); } catch (e) {} }
  } catch (e) {
    app().innerHTML = `<div class="card center">
      <p style="font-size:2.2rem;margin:0">📴</p>
      <h2>Questions never download yet</h2>
      <p class="muted">CramPadi needs small data the first time to download your questions.
      After that, everything works offline — no data, no wahala.</p>
      <button class="btn btn-primary" onclick="location.reload()">Try again</button></div>`;
    return;
  }
  QUESTIONS.forEach((q) => { byId[q.id] = q; });
  render(S.profile.onboarded ? "home" : "onboarding");
}
boot();
