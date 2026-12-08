<p align="center">
  <img src="https://upload.wikimedia.org/wikipedia/commons/6/6b/WhatsApp.svg" alt="WhatsApp Logo" width="100">
</p>

# WhatsApp-Pi
[![GitHub](https://img.shields.io/badge/github-repo-black.svg?style=flat-square&logo=github)](https://github.com/bamer/bamer-whatsapp-pi)

A WhatsApp integration extension for the **[Pi Coding Agent](https://pi.dev)**. 

Pi is a powerful agentic AI coding assistant that operates in your terminal. This extension lets you chat and pair-program with your Pi agent through WhatsApp, with message filtering, allowed contacts/groups, recents/history browsing, message detail/reply, group-only binding, and reliable message delivery.


## Features

- **Manual WhatsApp Connection**: QR code-based authentication with session persistence
- **Allowed Contacts**: phone numbers whose messages are displayed with their timestamp and kept for history/reports, **without triggering an assistant turn**
- **Reply-enabled Contacts**: the only contacts whose messages trigger an assistant turn and can receive automatic replies
- **Allowed Groups**: groups whose messages are displayed with their timestamp and kept for history/reports, **without triggering an assistant turn**
- **Reply-enabled Groups**: the only groups whose messages trigger an assistant turn and can receive automatic replies
- **Recents & History**: Browse recent conversations, inspect full message history, and reply from message detail view
- **Optional read receipts**: choose in `/whatsapp` → **Settings** whether incoming messages are marked as read (enabled by default); history and replies work independently of this preference
- **Reliable Messaging**: Queue-based message sending with retry logic
- **TUI Integration**: Menu-driven interface for managing connections, contacts, and recent chats
- **Group-Only Mode**: Bind the agent to a single WhatsApp group with `--whatsapp-group`
- **Media Support**: 
  - **Vision Analysis**: forwards images to Pi only for reply-enabled conversations; history-only images stay in the local transcript.
  - **Audio Transcription**: Transcribes voice notes locally with sherpa-onnx (NeMo Parakeet TDT int8); `ffmpeg` converts WhatsApp audio to 16 kHz mono WAV first.
  - **Document Handling**: Downloads and stores documents (PDF, text) for agent access; PDFs include a bounded text preview when readable.

## Prerequisites

### Pi Coding Agent

Install Pi from [pi.dev](https://pi.dev):

**Linux / macOS (recommended):**
```bash
curl -fsSL https://pi.dev/install.sh | sh
```

**Or via npm (requires Node.js 20+):**
```bash
npm install -g @earendil-works/pi-coding-agent
```

Then authenticate or set an API key before starting:
```bash
# Use /login inside Pi for subscription providers, or set an API key:
export ANTHROPIC_API_KEY=sk-ant-...
# OpenAI
export OPENAI_API_KEY=sk-...
# Google Gemini
export GEMINI_API_KEY=...
```

See the [Pi documentation](https://pi.dev/docs/latest) for full setup, providers, and model configuration details.

### Audio Transcription

Audio transcription calls [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) directly — no external transcription script and no Whisper dependency.

It expects the offline binary at `~/sherpa-onnx/build/bin/sherpa-onnx-offline` and the int8 NeMo Parakeet TDT model files under `~/.config/telepi/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/` (tokens + encoder/decoder/joiner). `ffmpeg` must be available in PATH.

Install dependencies:
```bash
npm install
```

Make sure `ffmpeg` is available in PATH.

PDF documents are parsed locally and do not require extra system utilities.
If a PDF cannot be parsed automatically, it is still saved and forwarded with a clear fallback notice.

## Quick Start

1. Install the extension:
```bash
pi install git:github.com/bamer/bamer-whatsapp-pi
```

2. Start Pi:
```bash
pi
```

3. Open `/whatsapp` and choose **Connect / Reconnect WhatsApp**.
   - QR appears only on first pair or after logoff.

4. Add chats to **Allowed Contacts / Allowed Groups** for history-only display, and to **Reply-enabled Contacts / Reply-enabled Groups** when Pi may answer.
5. Send a message from a reply-enabled chat to Pi.
   - Pi replies in the same thread.
   - Allowed-only chats remain visible with their date and time but never trigger a turn.
   - Use **Recents** only to browse history or reply manually.

After first pairing, you can start Pi with auto-connect enabled:
```bash
pi --bamer-whatsapp-pi-online
```

## Development / Testing

If you are developing or testing the extension locally, clone the repository:

1. Clone and install dependencies:
```bash
git clone https://github.com/bamer/bamer-whatsapp-pi.git
cd bamer-whatsapp-pi
npm install
```

2. Run the extension:
```bash
pi -e bamer-whatsapp-pi.ts
```

For verbose mode (shows Baileys trace logs and audio timing logs for debugging):
```bash
pi -e bamer-whatsapp-pi.ts --verbose
```

To test startup auto-connect locally after you have already paired WhatsApp:
```bash
pi -e bamer-whatsapp-pi.ts --whatsapp-pi-online
```

### Deploying / updating the extension

Install and update through Pi so dependencies are installed automatically:

```bash
pi install git:github.com/bamer/bamer-whatsapp-pi   # first install
pi update --extensions                              # later updates (reinstalls dependencies)
```

> **Warning:** never clone, copy, or `rsync` this repository into
> `~/.pi/agent/extensions/bamer-whatsapp-pi`. That folder is the extension's **data directory**
> (auth state, recents, config, logs), and Pi also auto-discovers any extension entry found
> under `~/.pi/agent/extensions/`. If a `package.json` / `bamer-whatsapp-pi.ts` is placed there,
> Pi loads it as a local extension — but Pi installs dependencies only for managed npm/git
> packages, so the copy has no `node_modules` and startup fails with
> `Cannot find module 'baileys'`. Using `rsync --delete` or `--delete-excluded` into that
> folder also destroys the extension data (WhatsApp auth, recents, config).

## How It Works

- Allowed contacts/groups are shown with `DD/MM/YYYY HH:mm` and recorded for history and the morning recap; they never trigger an assistant turn.
- Only reply-enabled contacts/groups trigger a turn and can receive automatic replies.
- **Recents** is a history browser, not a trigger.
- **Send Message** and `send_wa_message` are outbound only.

## LLM-Callable Tools

The extension registers the following tools that the Pi agent can call:

| Tool | Direction | Description |
| --- | --- | --- |
| `send_wa_message` | outbound | Send a WhatsApp message to a contact or group (or reply to the last conversation if `jid` is omitted). |
| `send_reaction` | outbound | React to a WhatsApp message with an emoji. |
| `list_wa_conversations` | read-only | List recent conversations from the local recents store. Supports `onlyIncoming`, `onlyAllowed`, and `limit`. |
| `get_wa_conversation_history` | read-only | Get the most recent messages with a given `senderNumber` (accepts `+E164`, raw digits, or a JID). Supports `limit`. |
| `check_wa_new_messages` | read-only | List conversations whose most recent message is incoming (i.e. waiting for a reply). Supports `sinceTimestamp` (ms epoch). |

The three read-only tools query the local recents store at `~/.pi/agent/extensions/bamer-whatsapp-pi/recents/recents.json`. They never touch the network and do not mark messages as read.

## WhatsApp Numbers and JIDs

- Contacts use phone format in UI: `+5511999999999`
- Internally, contacts map to JIDs like `5511999999999@s.whatsapp.net`
- Groups use JIDs like `120363012345@g.us`
- Recents may show normalized values from WhatsApp, so use **Print Contact** / **Print Group JID** and aliases to avoid confusion.

## Commands

- `/whatsapp` - Open the WhatsApp management menu

### Main Menu Options
- **Connect / Reconnect WhatsApp** - Start WhatsApp connection using saved credentials when available; QR code appears only if pairing is required
- **Disconnect WhatsApp** - Stop WhatsApp connection
- **Logoff (Delete Session)** - Remove all credentials and session data
- **Recents** - Open recent conversations, view history, and reply
- **Allowed Contacts** - Manage history-only contacts
- **Allowed Groups** - Manage history-only groups
- **Reply-enabled Contacts** - Manage contacts whose messages trigger turns and replies
- **Reply-enabled Groups** - Manage groups whose messages trigger turns and replies

### Allowed Contacts Management
- **Add Contact** - Add a new contact to the allowed contacts list (format: +5511999999999)
- **Select a contact** - Open a submenu with **History**, **Send Message**, **Print Contact**, **Add Alias**, **Remove Alias**, **Add Number**, **Remove Number**, **Remove Contact**, and **Back**
- **Back** - Return to main menu

### Allowed Groups Management
- **Add Group** - Add a WhatsApp group JID for history-only display (format: 120363012345@g.us)
- **Select a group** - Open a submenu with **History**, **Send Message**, **Print Group JID**, **Add Alias**, **Remove Alias**, **Remove Group**, and **Back**

### Reply-enabled Groups Management
- **Add Group** - Add a WhatsApp group whose messages may trigger an assistant turn and automatic replies
- **Select a group**, then **Remove from Reply-enabled Groups** to keep its history while stopping turns and replies

### Recents Management
- **History** - Open full message history for that conversation
- **Send Message** - Send a new message without Pi suffix
- **Reply** - Open message detail, then press `R` to reply
- **Allow Contact / Allow Group** - Move a recent sender into the appropriate allowed list
- **Remove Alias** - Clear saved alias for that sender
- **Back** - Return to main menu

### WhatsApp Chat Commands
Send these commands directly in WhatsApp to control the agent session:
- **`/compact`** - Compact the current Pi session context
- **`/abort`** - Abort the current Pi agent operation

## Project Structure

```
src/
├── services/        # Core services (WhatsApp, Session, Recents, Media)
└── ui/              # Menu handlers and TUI views

tests/
└── unit/            # Unit tests
```

## Development

Run tests:
```bash
npm test
```

## Notes

- `--bamer-whatsapp-pi-online` auto-connects when credentials already exist.
- `--whatsapp-group <jid>` binds Pi to one WhatsApp group.
- Media handling is local: images for vision, audio via sherpa-onnx + ffmpeg, documents stored under `.pi-data/whatsapp/documents/`.
- Recents/history live in `~/.pi/agent/extensions/bamer-whatsapp-pi/recents/recents.json`.
- The `~/.pi/agent/extensions/bamer-whatsapp-pi/` folder is **data only** (`auth/`, `recents/`, `config.json`, `contacts.json`, `whatsapp-medias/`, logs). Never place extension sources (`package.json`, `bamer-whatsapp-pi.ts`, `src/`) in it — see [Deploying / updating the extension](#deploying--updating-the-extension).
- Session state, allow lists, and startup reconnects are persisted locally.

## Saint calendar (scripts/saints.json)

Local Église catholique saint calendar, 366 days, built from French
Wikipedia raw wikitext.

- Rebuild: `python3 scripts/build-saints.py` (all days) or
  `python3 scripts/build-saints.py 12-09` (one day)
- Source: `https://fr.wikipedia.org/w/index.php?title=<D>_<mois>&action=raw`
- Why local: the usual nameday APIs (`api.abalin.net`) are unreachable, and
  Nominis blocks scripted access. The 08:00 daily run must not depend on a
  live third-party service, so the calendar is vendored as a JSON file and
  rebuilt only on demand.
- The parser matches headings by *words* (`catholique` + `orthodox`), not by
  exact title: Wikipedia word order varies through the year
  ("Catholiques et orthodoxes", "Saints des Églises catholiques et
  orthodoxes", "Saints catholiques et orthodoxes du jour").
- Wikimedia requires a descriptive User-Agent with contact info; a fake
  Chrome UA returns HTTP 429. The script sends one and paces requests.

### Daily helper

`python3 scripts/daily-context.py [YYYY-MM-DD] [--birthdays FILE] [--text]`

Prints the full date, the saint(s) of the day, the associated first names,
and — when given a birthdays JSON from the People Graph — the contact
birthdays today plus any contact whose first name matches today's names.
`--text` emits the ready-to-paste message block.
