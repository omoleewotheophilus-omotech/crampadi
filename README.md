# CramPadi 📚

**20 questions a day. No data? No problem.**

A free, offline-first JAMB & WAEC practice Progressive Web App (PWA) for Nigerian
science, arts and commercial students. Installable on the home screen, works fully offline after the first
load, and needs no account, backend, API key or payment.

## Features (v1)

- Onboarding: name, exam (JAMB/WAEC), 4 subjects (Use of English + 3 from science/arts/commercial), target score, exam countdown
- **Today's 20** — 20 questions across your subjects, weighted to weak topics
- Subject practice by topic or mixed (17 subjects, filterable JAMB / WAEC / all)
- **Explain deeper** on every question (in-depth, works offline) + Pidgin version
- **Ask AI** (online only, free no-key AI services): deeper AI explanation, saved on-device for offline reading; offline/busy AI falls back to Explain deeper. Only the question text is sent, no personal data.
- Share CramPadi with friends (share sheet / WhatsApp)
- **Mistake Notebook** — wrong answers saved automatically, retry until correct
- **Mini Mock** — 40 questions, 30 minutes, CBT-style navigator + flag-for-review,
  subject breakdown and full review with explanations
- Explanations in simple English + optional Nigerian Pidgin version
- Progress: accuracy by subject/topic, weakest topics, streak calendar, XP/levels,
  estimated readiness toward target (estimate only)
- Share score via the phone share sheet / WhatsApp
- Progress saved on-device (localStorage) — survives refresh and phone restart

## Question bank

2,280 original practice questions modelled on JAMB/WAEC syllabus and past-question
topic patterns, in `data/questions-1.json` … `data/questions-5.json` (split for light downloads): Use of English, Mathematics, Biology,
Chemistry, Physics, Government, Economics, Literature in English (35 each);
Agricultural Science, Geography, Christian Religious Studies, History, Financial
Accounting, Commerce (25 each); Further Mathematics, Civic Education, Marketing
(20 each). Each is tagged `exam: "JAMB" | "WAEC" | "BOTH"`. They are **not**
official past questions — WAEC/JAMB past questions are copyrighted, so CramPadi
writes original questions to the same syllabus topics instead of copying them.
Note WAEC objective papers are only part of WAEC marks (theory/practical papers
also count); CramPadi practises the objective part.

Each question:

```json
{
  "id": "mat-001",
  "exam": "BOTH",
  "subject": "Mathematics",
  "topic": "Number bases",
  "difficulty": "easy",
  "question": "What is 1011 in base two, expressed in base ten?",
  "options": { "A": "9", "B": "10", "C": "11", "D": "13" },
  "correctAnswer": "C",
  "explanation": "…simple English…",
  "pidginExplanation": "…short Nigerian Pidgin…",
  "deepExplanation": "…in-depth step-by-step explanation, common trap, memory tip…"
}
```

To add questions: append objects to any `data/questions-*.json` part (keep IDs unique),
then bump `CACHE_VERSION` in `sw.js` so phones pick up the update.

## Run locally

Any static server works, e.g.:

```bash
python3 -m http.server 8000
# open http://localhost:8000
```

(A service worker needs http://localhost or HTTPS — opening `index.html`
directly as a file will not install or work offline.)

## Deploy (free)

Static hosting only — Vercel, Netlify or GitHub Pages. No build step, no
environment variables, no server costs.

## Notes

- Exam countdown defaults to 15 March 2027 (UTME window opening) and can be
  changed in Settings to the student's own exam-slip date.
- CramPadi is an independent study tool. Not affiliated with JAMB or WAEC.
