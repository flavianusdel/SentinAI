@"
# SentinAI Test

An AI-powered test management tool that uses a **dual-model architecture**—one model to plan and reason about test scenarios, and another to execute and validate them—packaged as a lightweight single-file web app.

## Key Features

- **Dual-Model AI Architecture**
  - **Thinking Model:** Analyzes prompts, breaks down test scenarios, and generates reasoning (defaults to `Gemini 3.5 Flash-Lite` with minimal thinking).
  - **Execution Model:** Executes the planned steps and validates outcomes (defaults to `Gemini 3.8 Flash` with medium thinking).
  - **Flexible API Support:** Connect via **Gemini**, **Claude**, or **GPT** API keys in Settings (stored locally in your browser's `localStorage`).
- **Agent Task Workspace** — Prompt test scenarios interactively, answer clarifying questions, inspect the Thinking → Execution trace, and save passing tests directly to the Test module.
- **Test Management** — Organize **Test Cases**, **Test Suites**, and scheduled **Automation** jobs.
- **Projects & Spaces + QA To-Do List** — Separate test workspaces by project and track per-project QA tasks with priority and category filters.
- **Local-First Storage** — Reads and saves test data locally via the File System Access API (`sentinai-data.json`), with JSON Import/Export fallback.
- **Dashboard & Analytics** — Track execution progress, success rates, and summary statistics with interactive charts.
- **Built-in Documentation** — Explains the app architecture and why AI prompt-based testing reduces maintenance compared to code-based UI automation.

## Getting Started

### Run Locally
1. Clone the repository:
   \`\`\`bash
   git clone https://github.com/flavianusdel/SentinAI.git
   cd SentinAI
   \`\`\`
2. Open `index.html` in a modern Chromium-based browser (recommended for local folder sync via the File System Access API).
3. When prompted, select a local folder for saving and reading `sentinai-data.json` (or use **Import/Export JSON**).
4. Open **AI Model Settings** to configure your API provider and keys.

### Deploy to Vercel
- Connect this repository to Vercel with default static settings (**Framework Preset:** Other, **Build Command:** blank, **Output Directory:** `.`).
- Pushing to `main` automatically triggers a production deployment.

> **Security Note:** Never commit
