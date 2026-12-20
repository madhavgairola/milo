# Milo

A voice-first AI study buddy that watches lectures with you, remembers what you've learned across all your notes, maps what you actually know, and quizzes you out loud until it sticks.

---

## Features

- **Floating Chrome Extension (Study Anywhere):** Sits quietly over YouTube lectures and web pages. Pause and ask *"What did he just say?"* or *"Add that to my Transformers notes"*—Milo captures visible-tab context and YouTube captions/audio, explains concepts out loud, and saves takeaways straight into your notes.
- **Persistent Learner Brain (`data/summary.md`):** Syncs your local notes folder, uploads (PDF/Markdown/text), and video notes into one living context file so Milo never starts from zero.
- **Living Knowledge Map:** Interactive force-directed graph linking concepts across your notes and subjects.
  - **Grey** — untested (reading a note doesn't count).
  - **Red** — missed, skipped, or flagged for revision.
  - **Green** — proven mastery through an actual session.
- **3 Active Testing Modes:**
  - **Quick Drill:** Fast voice and multiple-choice checks focused on your weak spots.
  - **Deep Dive:** Harder cross-note Socratic questions that push back on vague answers.
  - **Teach Milo:** Feynman mode on an interactive Excalidraw whiteboard where Milo inspects your diagram and flags missing concepts.
- **Anti-Spoiler Guardrails & Deterministic Scoring:** Milo refuses to hand over answers before you attempt them. Skipped or unanswered stages score `0%`, and session reports lock scores and concept buckets to actual turn telemetry—feeding gaps right back into your red dots and `data/summary.md`.

---

## Architecture

```mermaid
flowchart LR
    Web["Next.js Web App<br/>(Dashboard, Brain Map, Study Room)"] --> API["Next.js API Routes<br/>(/api/study, /api/library, /api/agora-mllm, /api/voice)"]
    Ext["Chrome Extension (MV3)<br/>(Shadow DOM Popup + Tab/Caption Capture)"] --> API
    API --> Brain["Persistent Learner Brain<br/>(data/milo.json, data/summary.md, sample-notes/)"]
    API --> Live["Agora Conversational AI + Gemini Live<br/>(Full-Duplex Voice Calls)"]
    API --> AI["Gemini / GPT / Whisper / TTS<br/>(Reasoning, Vision, Audio Transcription & Speech)"]
```

---

## Tech Stack

- **Web App:** Next.js 16 (App Router, TypeScript), React 19, Tailwind CSS, Framer Motion, Recharts, Excalidraw, Lucide Icons
- **Real-Time Voice:** Agora Conversational AI (`agora-agents`, `agora-rtc-sdk-ng`, `agora-token`) + Gemini Live
- **AI, Vision & Speech:** Google Gemini (`gemini-2.5-flash` / `gemini-3.1-flash-live-preview`), OpenAI-compatible router (Requesty) for `openai/gpt-4o-mini`, Whisper transcription, and `openai/gpt-4o-mini-tts` extension voice
- **Browser Extension:** Chrome Manifest V3 with Shadow DOM floating UI, YouTube caption capture, `tabCapture` offscreen audio, and `captureVisibleTab` vision

---

## Getting Started

### 1. Clone and install dependencies

```bash
git clone https://github.com/madhavgairola/milo.git
cd milo
npm install
```

### 2. Configure environment variables

Copy `.env.local.example` to `.env.local` and fill in your keys:

```bash
cp .env.local.example .env.local
```

| Variable | Purpose |
| --- | --- |
| `GEMINI_API_KEY` | Google Gemini API key for Gemini Live voice and default AI reasoning/vision |
| `REQUESTY_API_KEY` | Requesty router key for Whisper tab-audio transcription, `gpt-4o-mini-tts` extension voice, and fallback LLM |
| `AGORA_APP_ID` | Agora project App ID (required for live full-duplex voice calls) |
| `AGORA_APP_CERTIFICATE` | Agora App Certificate for generating RTC tokens |
| `AGORA_CUSTOMER_ID` | Agora REST API Customer ID |
| `AGORA_CUSTOMER_SECRET` | Agora REST API Customer Secret |
| `GEMINI_DIRECT_API_KEY` | *(Optional)* Override key for direct Gemini OpenAI-compatible calls |
| `OPENAI_API_KEY` | *(Optional)* Fallback OpenAI/Requesty-compatible key |

### 3. Run the web app

```bash
npm run dev
```

Or build and run production mode:

```bash
npm run build
npm start
```

Open [http://localhost:3000](http://localhost:3000). Milo loads ready-to-explore sample notes from `sample-notes/` on startup.

### 4. Load the Chrome Extension (optional)

1. Open `chrome://extensions` in Chrome.
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select the `extension/` folder.
4. Keep the Milo server running on `http://localhost:3000`, then click the **Milo** icon (or press `Alt+M`) on any YouTube lecture or web page.

---

## Project Structure

```text
milo/
├── app/
│   ├── api/                 # Study, brain, library, voice, and Agora MLLM endpoints
│   ├── pocket/              # Standalone Milo Pocket view
│   ├── report/[sessionId]/  # Post-session mastery report & radar chart
│   └── study/[sessionId]/   # Live study room (MCQ, Viva, Deep Dive, Whiteboard)
├── components/              # Dashboard UI, Brain Map graph, Milo mascot, Whiteboard, Screen Buddy
├── extension/               # Manifest V3 Chrome extension (popup, content script, offscreen audio)
├── lib/                     # AI client, Agora RTC wrapper, DB, ingestion & memory synthesizer
├── sample-notes/            # Starter Markdown notes across multiple subjects
└── types/                   # TypeScript declarations
```

---

## Notes on Privacy & Data

Runtime state (`data/milo.json`, `data/summary.md`, uploaded files) and `.env.local` are excluded via `.gitignore` so personal notes and API keys stay local.

---

## License

[MIT](./LICENSE) © 2026 Madhav Gairola
