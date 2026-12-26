# Changelog

## [1.18.16] - 2026-12-26

### Added

- **Honest coverage is above 98% on every metric**: 1032 tests (821 → 1032) now cover 99.88% statements, 99.9% lines, 99.47% branches and 100% functions. New suites drive the incoming-message handler end to end (media indicators, sender identity, device/LID labels, language tags, echo rules, commands), the detached-socket adoption/rebind flow, watchdog and reconnect edges, group-metadata caches, send-tool fire-and-forget chains, recents-store normalization, menu identity/toggle branches and the console filter.
- **Coverage thresholds now gate all four metrics at 98%** (`vitest.config.ts`): lines, statements, branches and functions must each stay above the rule; the report remains scoped to production code.

### Changed

- **Dead no-op defaults removed**: the WhatsApp service base hooks and the SessionManager auth-state stubs are `abstract` (every subclass already overrode them), and the wrapping-select theme adapter shares its closures — 11 unreachable functions are gone, so function coverage reads 100% honestly instead of being padded by stubs that never run.

## [1.18.15] - 2026-12-26

### Added

- **Coverage is back above the 98% rule and gated in CI**: 225 new tests (596 → 821) cover the extracted extension modules (daily/weather/pin-up/saying/profile/recents tools, footer, shutdown, events, session start, renderers, JID helpers), the socket-health/dedupe helpers, the group-metadata and sent-message bookkeeping, the SessionManager settings/languages/reply-group branches and the config parser, plus the menu branches that had never been driven (contact languages, group photo/alias, reply groups, contact filters, settings footer mode and log retention, recents pagination, root-menu connect/disconnect).
- **`npm run coverage` now fails below the rule**: `vitest.config.ts` sets thresholds of 98% lines and statements, 85% branches and 90% functions, and scopes the report to production code (`src/**` + the entry point) so test doubles no longer dilute it. Current: 98.21% statements, 98.73% lines, 89.85% branches, 94.81% functions.

### Fixed

- **Baileys 7.3.1 no longer silently escapes the test mocks**: the ESM release is loaded natively by Vitest, so `vi.mock('baileys')` never reached the service modules and 111 tests failed on real sockets. `vitest.config.ts` now inlines `baileys` (`server.deps.inline`), which restores the doubles.

## [1.18.14] - 2026-12-26

### Changed

- **Every file now stays under 350 lines** (the project rule): the 2025-line `bamer-whatsapp-pi.ts` entry point is now a thin wiring file plus `src/extension/` modules (session start, incoming handler, footer, shutdown, tools and events), `whatsapp.service.ts` (1523) is split into `whatsapp.service.base/connection/events/groups/incoming` plus `whatsapp.service.types.ts`, `whatsapp.socket-health.ts` and `whatsapp.delivery-dedupe.ts`, `session.manager.ts` (1006) into `session-manager.base/lists/config/validation`, `i18n.ts` (1071) into `src/i18n/` per-locale files, and the oversized test files into focused files sharing `tests/unit/helpers/` doubles. No behaviour change: the same 597 tests pass.
- **Coverage now measures production code only**: `vitest.config.ts` restricts the v8 report to `src/**` and the entry point, so test doubles no longer dilute the number, and `npm run coverage` runs it.

## [1.18.13] - 2026-12-25

### Fixed

- **A media message sent from the phone no longer triggers two assistant turns**: the 1.18.7 dedupe required the two WhatsApp deliveries of one photo to carry the exact same `messageTimestamp` and `participant`. Today's log showed the two copies (63 KB and 295 KB) arriving ~900 ms apart with the same caption, both slipping through. Dedupe now compares timestamps with a 10 s tolerance and ignores the unstable `participant` field for own (`fromMe`) messages, so the second copy is dropped while a genuinely repeated caption sent well apart is still delivered.

## [1.18.12] - 2026-12-15

### Fixed

- **Signal sender-key distribution is recognised as protocol metadata instead of "Unsupported Message Type"**: Baileys already processes `senderKeyDistributionMessage` to establish the sender key used for subsequent group messages. The incoming resolver now labels it `[Sender key distribution — group encryption key update]`, after all real content handlers so a packet carrying both a key and a photo still resolves as a photo. Baileys 7.2.2 support is used as-is; no decryption or display of key material is added.

## [1.18.11] - 2026-12-14

### Fixed

- **Media sent with `send_wa_media` now appears in the recents store**: only text messages were recorded, so every photo, video or document the extension sent was visible in `bamer-whatsapp-pi.log` but invisible in `recents.json` — the conversation list and the daily summary built on it simply did not know they had happened. The `send_wa_media` tool now records the send as an outgoing message, labelled `[Image]` / `[Video]` / `[Document]` plus the caption when there is one. The label is mandatory: `recordMessage` drops messages whose text is empty once emoji are stripped, so a media send with no caption would still have vanished.
- **The media path resolves its recipient like the text path**: `sendMediaMessage` never called `resolveOutboundRecipientJid`, while `sendMessage` does. A bare number therefore went straight to Baileys, and a contact configured with a `sendNumber` alias was ignored. The tool now resolves the JID once and uses it for both the send and the recents entry, so media and text always land on the same recipient.

## [1.18.10] - 2026-12-09

### Added

- **The daily context reads the contact birthdays from a vendored file**: `scripts/birthdays.json` lists Ben's contacts with the birth dates actually known (Emilio 2021-01-20, Odette 1934-04-03, David 1976-06-30) and, for the others, an explicit null plus a note where only a partial fact exists (Raphael: 1974, exact date unknown). A null birth date is skipped rather than defaulted, so no false 1-January birthday can ever fire. `daily-context.py` reads it with `--birthdays scripts/birthdays.json` and also flags contacts whose first name matches the saint of the day.

### Changed

- **Claude joins the known-contacts list** in `scripts/birthdays.json`.

## [1.18.9] - 2026-12-09

### Fixed

- **A name day no longer requires a birth date**: the name-day check ran inside the birthday loop and skipped every contact without a `birth_date`, so a contact with only a first name never surfaced on their saint's day — Anne Pernet was missed on 09/12 for exactly that reason. Name days and birthdays are separate checks; a first name is enough.

## [1.18.8] - 2026-12-08

### Added

- **Daily info now carries the full date, the saint of the day and contact birthdays** (Ben's request, for tomorrow's edition onwards). Two scripts, no live-API dependency at 08:00:
  - `scripts/saints.json` — a vendored 366-day French saint calendar with the associated first names, so a name day can be flagged even when the name is not a saint's own name.
  - `scripts/build-saints.py` — rebuilds that calendar from French Wikipedia raw wikitext. Heading matching is by *words* (`catholique` + `orthodox`), because Wikipedia's word order changes through the year ("Catholiques et orthodoxes", "Saints des Églises catholiques et orthodoxes", "Saints catholiques et orthodoxes du jour"); an exact-title match silently produced empty saint lists for most of the year. Sends the descriptive User-Agent Wikimedia requires (a fake Chrome UA gets HTTP 429), paces requests, and never overwrites a good calendar with a failed run.
  - `scripts/daily-context.py` — prints the long date ("mercredi 9 décembre 2026"), the saint(s), the first names to wish, and — given a birthdays file from the People Graph — today's contact birthdays with the age they turn, plus any contact whose first name matches today's names. `--text` emits a ready-to-paste block.

## [1.18.7] - 2026-12-07

### Fixed

- **One WhatsApp message no longer triggers two assistant turns**: WhatsApp delivers a single message twice — a downscaled copy and a full-resolution copy — under **two different message IDs** but with an identical timestamp, caption and author. The handler deduplicated on the message ID alone, so both copies passed, `onMessage` fired twice, and every photo Ben sent from his phone started two parallel turns (visible as duplicated answers in the group). Deliveries are now deduplicated on the coordinates that stay identical across the two copies — chat, direction, author, timestamp and text — with a 120 s TTL so the cache stays bounded.
- **The dedupe never poisons the cache**: the signature is only recorded once the message is actually dispatched. A delivery rejected by the allow list is not remembered, so a legitimate later re-send of the same text is still delivered. Previously a blocked copy would have swallowed the allowed one.
- **`messages.upsert` carries a `type` again**: Baileys sends `type: 'notify'` for live deliveries and `'append'` for replayed ones. The field was declared away in the local interface, which is what made the two deliveries indistinguishable; the skip reason is now logged as `Skipped: duplicate delivery (type=..., id=...)`.

## [1.18.6] - 2026-12-06

### Fixed

- **A connection that silently died no longer looks healthy**: WhatsApp can drop the underlying WebSocket without a `connection.update(close)` ever reaching Baileys. The service kept its socket object, the persisted status stayed `connected`, the footer said "connected", and every send failed with `Connection Closed` — for hours, with nothing in the log. Three independent guards now cover that gap:
  - **Handshake timeout**: a `start()` that has not reached `open` after 20 s is declared failed (`Handshake timeout after 20000ms — <socket state>`), the dead socket is torn down, the status is set to `disconnected` and the backoff loop takes over. Previously `start()` returned as soon as the socket *object* existed, so a stuck handshake looked like success forever.
  - **Transport watchdog**: while the service believes it is connected, the transport is probed every 30 s. A dead WebSocket triggers `[watchdog] dead transport detected (strike N) — <socket state>` and a reconnect instead of silent failure.
  - **Send path checks the transport**: `waitIfOffline()` used to trust the persisted `status` field only. It now also requires `isTransportHealthy()`, so an obviously dead transport fails fast instead of burning three retries that were never going to work.
- **`isSocketUsable()` no longer assumes an unknown transport is usable**: a socket with no `ws`, or a `ws` exposing no `readyState`, used to return `true` — which also made `start()` skip a needed reconnect. It now prefers Baileys' `isOpen` getter, treats an unknown transport as unusable, and logs `[socket-health]` when it has to guess.
- **Every silently swallowed error is now journaled**: nine `catch {}` blocks in `whatsapp.service.ts` (`reconnect-attempt`, `start-createSocket`, `cleanup-end`, `sync-group-alias`, `write-connection-lock`, `remove-connection-lock`, `discard-dead-detached-socket`, `qr-welcome-send`) log through `logSwallowed()`, producing greppable `[swallowed:<scope>] <ErrorName>: <message>` lines. Failing to persist credentials on shutdown is now always logged too, not just in verbose mode — losing creds forces a re-pair.
- **Reconnect decisions are visible**: every schedule logs `Reconnect scheduled: attempt=N, delay=Xms`, and suppressed or abandoned reconnects log why. A retry loop can no longer be mistaken for a healthy connection.

## [1.18.5] - 2026-12-05

### Changed

- **Release bump so every deployed pi instance can pick the fixes up through the normal channel**: the previous entries (1.18.1 config-authoritative state, 1.18.2 Stream Errored 500 retry, 1.18.3 removal tombstones, 1.18.4 reload ctx-crash) are now published as a single versioned release. Update on each machine with `pi update --extensions` — nothing needs to be applied to a local install by hand.

## [1.18.4] - 2026-12-05

### Fixed

- **Reload no longer crashes pi with "This extension ctx is stale after session replacement or reload"**: `detachRuntimeOnly()` parks the live Baileys socket on `globalThis` across a reload, but the socket's listeners had already captured the previous runtime's callbacks — and those closed over the extension ctx, which pi invalidates the moment the session is replaced. The first status update from the parked socket therefore called `ctx.ui.setStatus()` on a revoked ctx and pi threw. The parked payload no longer carries ctx-bound callbacks (only connection state plus the pending status), and `adoptDetachedSocket()` now re-binds the socket's `messages.upsert` / `connection.update` listeners to the adopting runtime before returning.
- **A parked socket is only adopted while it is still alive**: a socket can die while no runtime is watching it. Adoption used to accept it unconditionally, leaving the service thinking it was connected while every send failed. A dead parked socket is now ended and discarded, so a fresh connect happens instead.

## [1.18.3] - 2026-12-05

### Fixed

- **Removing a contact actually removes it now**: `saveConfig()` merges the on-disk allow list back in so concurrent pi sessions never lose each other's additions — but that merge also resurrected anything just deleted, so `removeNumber()` / `removeAllowedGroup()` silently did nothing and the entry reappeared on the very next write. Removals are now recorded as tombstones and filtered out after the merge; re-adding the same contact in the same session clears the tombstone.

## [1.18.2] - 2026-12-04

### Fixed

- **A transient stream error no longer kills the connection for good**: `DisconnectReason.badSession` is numerically **500**, and WhatsApp also uses 500 for `Stream Errored` — a routine network hiccup. The service classified every 500 as a definitive auth rejection, so after one stream error it stopped reconnecting and left the socket dead (`Session rejected [500] - clearing auth state and starting pairing`), while the auth files were still perfectly valid. Only `400`, `401`/`loggedOut` and an explicit `bad-request` / `logged out` / `invalid session` message are treated as definitive now; every other code retries with backoff and logs `Transient disconnect [<code>] — retrying`.
- **Reconnect can no longer become a silent no-op**: `start()` skipped whenever `this.socket` was set, even if that socket was already closed. It now skips only for a *live* socket (`isSocketUsable()`), so a retry after a failed attempt really dials again.

## [1.18.1] - 2026-12-04

### Fixed

- **Removed contacts no longer come back on restart**: the saved `whatsapp-state` session entry was replayed over `config.json` on every `session_start`, re-adding every allow-list and reply-group entry it had ever recorded. A contact removed from the menu (or a stale fixture) reappeared at each restart. The on-disk config is now authoritative whenever it exists; the session entry is only used on a truly fresh install.

## [1.18.0] - 2026-12-04

### Fixed

- **The log file can no longer grow unbounded**: three call sites (`storage-path.fileLog`, `message.sender`, `whatsapp.service`) appended to `whatsapp-pi.log` with no rotation, while `WhatsAppPiLogger` rotated an unrelated `whatsapp-pi-<timestamp>.log` family. The configured `logMaxSizeMB` therefore had no effect and the active file reached 1.3 GB. All writers now share one size-capped sink (`src/services/log-sink.ts`) that rotates the active file, keeps at most 10 archives and honours both `logMaxSizeMB` and `logRetentionDays`.
- **Connection drops are no longer silent**: `connection open`, `connection close` (with status code and reason), `sessionRejected`, `badMacDetected` and `connectionReplaced` were logged only in verbose mode. A socket that died overnight left no trace at all. They are now always journaled.
- **A reload no longer tears down a healthy WhatsApp connection**: `session_shutdown` called `stop()` for every reason, including `reload`, `new`, `resume` and `fork`, where only the extension runtime is torn down and the process keeps running. Non-`quit` reasons now detach (the live socket is parked on `globalThis` and adopted by the next runtime) instead of disconnecting.
- **`start()` no longer kills a live socket**: a second/re-entrant `start()` called `cleanupSocket()` unconditionally, dropping a healthy connection.

### Changed

- **Renamed to `bamer-whatsapp-pi`**: package name, entry point (`bamer-whatsapp-pi.ts`), logger module and the log file. Storage now lives in `~/.pi/agent/extensions/bamer-whatsapp-pi/`; the old `whatsapp-pi` location is migrated automatically and the previous paths stay in the legacy list so existing installs keep their `config.json` and `auth/` (no re-pairing).
- **Flags renamed with back-compat**: `--bamer-whatsapp-pi-online` (the old `--whatsapp-pi-online` still works), and `--bamer-whatsapp-pi-locale` accepts the legacy `--whatsapp-pi-locale`.
- **Legacy data migration is scoped to the default root**: a custom storage root (tests, alternate installs) no longer pulls in another installation's data.

### Tests

- New `tests/unit/log-sink.test.ts` (rotation ceiling, archive cap, retention, single shared file).
- New adoption/detach coverage in the extension flow tests.
- `new SessionManager()` in tests now always receives a throwaway temp root (`tests/unit/temp-storage.ts`); previously such tests wrote fixtures straight into the live `config.json`.

## [1.17.3] - 2026-12-03

### Fixed

- **`encReactionMessage` no longer shows as "Unsupported Message Type"**: reactions sent by other participants in LID mode (e.g. Mimie in LFIV APE) arrive encrypted and WhatsApp does not expose the emoji to linked devices. They now display a clean localized label — `[Reaction]` (EN) / `[Reação]` (pt-BR) / `[Reacción]` (es) — instead of the raw type name.

### Changed

- **Version bump after the connection-status fix**: releases the v1.17.2 spectator-session fix (restore via `markStatusUnowned()`, owner-only `status` writes via `statusDirty`, `everConnected` guard in `stop()`) as a clean versioned package.

## [1.17.2] - 2026-12-03

### Fixed

- **Spectator sessions no longer kill the live connection status**: every new pi session restored its saved WhatsApp status through `setStatus()`, flagging it dirty and writing it back to `config.json`. A session started while another pi instance held the connection wrote `disconnected` over the owner's live `connected` status — every later `send_wa_message` from any session failed with `WhatsApp not connected` until a manual reconnect. Now:
  - the session-start restore uses the new `markStatusUnowned()` (display only, never persisted);
  - `config.json`'s `status` is written only by sessions that own the connection (`statusDirty`, same pattern as `markIncomingAsRead`);
  - `stop()` on a session that never reached `connection open` leaves the shared status untouched (`everConnected` guard).

## [1.17.1] - 2026-11-30

### Changed

- **sherpa-onnx integrated directly**: audio transcription no longer shells out to `~/.pi/agent/voice-transcription/transcribe.sh`. The extension invokes `sherpa-onnx-offline` itself (`~/sherpa-onnx/build/bin/`, NeMo Parakeet TDT int8 models under `~/.config/telepi/`), so the Telegram-specific instant-reply logic in that script is bypassed for WhatsApp audio.

### Removed

- **Whisper entirely**: the dead `whisper-cpp-node` dependency, the orphan `whisper-cpp-audio.transcriber.ts` module, the legacy `whisper` CLI fallback, and related i18n entries. When the sherpa-onnx binary is missing, a clear error string is shown instead of a whisper attempt.
- Leftover `src/services/audio.service.ts.bak` backup file.

# Changelog

## [1.17.0] - 2026-11-30

### Added

- **Read-receipt preference**: `/whatsapp` → **Settings** now exposes **Mark incoming messages as read: Yes/No**. Enabled by default to preserve existing behavior; when disabled, incoming messages are still displayed and recorded but never marked as read by the extension. The preference persists across restarts and is protected against stale concurrent-session writes.

## [1.16.0] - 2026-11-22

### Added

- **Separate history and reply permissions for groups**: `allowedGroups` now means display + history only. The new `replyGroups` list controls which groups may trigger an assistant turn and receive automatic replies. On first load, existing groups are migrated into `replyGroups` **except FAMILLE**, which stays history-only.
- **Reply-enabled Groups menu**: add/remove groups from `/whatsapp` → **Reply-enabled Groups (Carl can reply)**.
- **Timestamp on incoming display**: incoming messages are prefixed with `DD/MM/YYYY HH:mm`, including history-only entries.

### Changed

- **Allowed Contacts and Allowed Groups never trigger an assistant turn**: their messages are still recorded and displayed, but use muted local entries instead of `sendUserMessage`. History-only images use the local `whatsapp-photo` renderer and are not sent to the model.
- **Automatic replies follow the same rule**: `message_end`, `agent_start` presence and `send_wa_message` only target the operator, Reply-enabled Contacts or Reply-enabled Groups. History-only conversations no longer show a typing indicator.

## [1.15.3] - 2026-11-16

### Added

- **Reactions keep their emoji and their target**: a received reaction is now stored with its **emoji** (`reactionEmoji`), the **id of the message it points to** (`reactionTargetId`) and the **chat** it belongs to (`reactionTargetSender`). Before, the emoji was stripped by the preview sanitizer and the target was never stored, so the history only showed a bare "Reacted to message" and it was impossible to tell which message was reacted to.
- **Reaction emoji in the conversation preview**: the recents list now shows "🤭 Reacted to message" instead of "Reacted to message". `get_wa_conversation_history` returns the new fields as well.

## [1.15.2] - 2026-11-16

### Fixed

- **No more "[Unsupported Message Type: unknown]"**: a message whose content could not be named now gets a precise label instead of a generic "unknown". The resolver unwraps every WhatsApp container (view-once v2 and extension, document-with-caption, group-mentioned, bot-feedback, business) and recognizes the message types that were missing: **stickers, polls** (creation and update), **voice/video calls**, kept-in-chat, pinned messages, payment notifications and requests, events, newsletters, placeholders, message stubs, interactive/template/buttons messages. A message with genuinely empty content is now labelled **"[Message received — content unavailable]"**.
- **Unclassifiable messages stay diagnosable**: the detected type name, the content keys and the raw payload are written to `whatsapp-pi.log`, so the next occurrence can be fixed instead of guessed.

### Added

- **Caption of a document sent with a caption is kept**: `documentWithCaptionMessage.caption` was silently lost while unwrapping the container.

## [1.15.1] - 2026-11-12

### Fixed

- **Own group messages no longer displayed twice**: Ben's phone messages to an allowed group were shown once as an echo entry AND once as the assistant prompt — two identical lines in the transcript. The echo entry is now only used for display-only messages (DMs, extension echoes); group prompts render once, as the prompt itself.

## [1.15.0] - 2026-11-12

### Changed

- **Clearer list names (English)**: "Update Targets" is now **"Reply-enabled Contacts (Carl can reply)"** everywhere (root menu, list title, confirmations) and "Allowed Contacts" is now **"Allowed Contacts (history only — no replies)"**. Both list menus open with a one-line explanation of what each list does: Allowed = recorded for history/reports but never replied to; Reply-enabled = Carl can reply (auto-replies + `send_wa_message`).

### Added

- **Quick toggle from the allowed-contact menu**: a contact detail now shows **"Add to Reply-enabled Contacts (allow Carl to reply)"**, or **"Remove from Reply-enabled Contacts (stop replies)"** when the contact is already reply-enabled — no more digging into the second list.

## [1.14.1] - 2026-11-12

### Fixed

- **`config.json` no longer wiped by concurrent pi sessions**: several pi sessions share one config file, and any session saving its stale in-memory allow-list erased entries/fields added by another session (observed: the whole allow-list emptied, then the new `languages` field dropped). `saveConfig()` now re-reads the on-disk config and merges: disk-only contacts survive, and per-entry fields (`name`, `sendNumber`, `languages`) fall back to the disk value when the saving session does not have one. Explicit clears persist as empty-string sentinels, so removals still win over the merge.

## [1.14.0] - 2026-11-12

### Added

- **Per-contact language hint (the "spoken language" field)**: a `languages` field (comma-separated ISO codes in priority order, e.g. `lo,en`) on every allowed contact AND allowed group. Editable from the menu (Allowed Contacts → contact → **Set Languages** / **Clear Languages**; shows the current value). Injected into every message header as `[speaks: Lao, English]` (DMs) and `[group language: …]` (groups) so the assistant answers in the right language.
- **Automatic script detection as fallback**: when no hint is stored, the language is detected from the message text via Unicode ranges (Lao, Thai, Arabic, Cyrillic, Chinese, Japanese, Korean — Latin scripts are ambiguous and skipped). New `language.helper.ts` module.

## [1.13.2] - 2026-11-11

### Added

- **GPS coordinates from location messages**: shared locations (pin or live) are no longer a bare "[Location]". The extension now extracts latitude, longitude, place name and address, builds a Google Maps link (`https://maps.google.com/?q=lat,lon`) and shows everything to the assistant AND in the conversation history (recents). Live locations are flagged `[live]`. Location messages without usable coordinates keep the bare label.

## [1.13.1] - 2026-11-01

### Fixed

- **Photo display no longer corrupts the TUI**: photos were rendered in a custom overlay — the kitty/iTerm2 escape sequences printed over the editor and broke the layout. Photos are now displayed **in the transcript** via a `whatsapp-photo` entry renderer, the same rendering path pi uses for tool-result images. Sessions keep only the file path; the image is read from disk.
- **No feedback while fetching**: the profile-picture query can take several seconds and the menu looked frozen. A status (`Fetching photo of X…`) is now shown while waiting and cleared afterwards.

## [1.13.0] - 2026-10-31

### Fixed

- **Own messages stored as incoming ("Christophe replying to himself")**: messages sent from the operator's phone arrive on the extension's own WhatsApp account with `fromMe=true`. They were recorded in the recents store as *incoming* under the contact, using the operator's push name ("Ben") as the conversation name — so a contact looked like he was answering himself. Own messages are now stored as **outgoing** and keep the contact's name; groups keep their subject. The attribution rules live in `attributeIncomingMessage()`.
- **Duplicated outgoing messages**: the echo of a message sent by this extension was recorded a second time (as incoming) next to the original. Extension-sent echoes are now skipped in `handleIncomingMessages()` before they reach the recorder, the prompt handler or the recents store.

### Added

- **Real contact and group photos**: the "Fetch profile photo" action (contact detail) and the new "Show Group Photo" action (allowed group) now download the avatar and display the **actual image** in the terminal instead of only printing a URL. The picture is saved under `whatsapp-medias/photos/<jid>.<ext>` so it can be re-sent later.
- **`get_wa_photo` tool**: fetch the WhatsApp avatar of a contact or a group by `jid` or by `name`; returns the saved file path and the image itself (so it can be attached to a reply).

### Fixed (data)

- **Polluted `imgUrl`**: WhatsApp stores `changed`/`removed` in the contact `imgUrl` field (71 entries). Only real `http(s)` URLs are kept now; the others are dropped on load and on socket events.

## [1.12.9] - 2026-10-28

### Fixed

- **Infinite `prepare` recursion on install/update**: the `prepare` script ran `pnpm install`, and `pnpm install` itself runs `prepare` — an infinite loop that ate RAM/CPU during `pi update` and failed with `ERR_PNPM_EXECUTOR_LIFECYCLE_SCRIPT_FAILED` after ~7 min. The script now runs `pnpm install --ignore-scripts` (no recursion).
- **pnpm 12 build-script approval**: pnpm 12 no longer reads `pnpm.onlyBuiltDependencies` from package.json; build scripts of `esbuild`, `protobufjs`, `baileys` and `@google/genai` are now approved via `allowBuilds` in `pnpm-workspace.yaml` (fixes `ERR_PNPM_IGNORED_BUILDS`).
- **Daily info script**: pin-up query now rotates by day-of-year (`queries[doy % 10]`), extraction covers ALL `cdni.pornpics.com` image URLs (not just `href`), `/460/` upgraded to `/1280/`, JPEG verified via `file`, anti-reuse journal (`~/emu-work/pinup-sent.log`), search page re-fetched when older than 6 h, `curl -L` (some queries answer with a 301 redirect) and fallback to the next queries when one returns nothing.

## [1.12.8] - 2026-10-02

### Fixed

- **Personal contact list pollution**: contacts are now classified by JID type. Only real phone-number users (`@s.whatsapp.net`) can be personal (`addressbook`) contacts. WhatsApp channels/newsletters (`@newsletter`), LID contacts (`@lid`, Baileys v7 internal addressing) and broadcast lists are tagged `other` and never appear in the personal contact list. On load, previously mis-tagged non-personal JIDs are automatically demoted. The "Re-classify contacts" action also no longer upgrades LID contacts to personal.

## [1.12.7] - 2026-10-02

### Added

- **Instance connection lock**: a new pi session no longer steals the WhatsApp connection from a running instance. On connect, the extension writes `connection.lock` (PID) in its storage root; on startup, auto-connect is skipped if another live pi instance holds the lock (stale locks with dead PIDs are ignored). Lock is released on graceful stop. Fixes the recurring "connection moves to the new session and never comes back" issue when opening small-task pi sessions.

## [1.12.6] - 2026-09-23

### Fixed

- **Extension loader warning**: moved `@earendil-works/pi-tui` and `@sinclair/typebox` from `dependencies` to `peerDependencies` ("*" range), as required for host-provided extension packages. Removes the "must be declared in peerDependencies" warning on every load and avoids duplicate runtime modules.

## [1.12.5] - 2026-09-22

### Added

- **Compact footer mode**: new `footerMode` setting (Settings → Footer: Full/Compact). Compact mode shows `💬 ⚡` (connected), `💬 🔴` (disconnected) or `💬 ⠋` animated braille spinner (connecting/reconnecting) instead of the full text footer. Persisted in `config.json`.

## [1.12.4] - 2026-09-14

### Fixed

- **No self-trigger on extension-sent messages**: messages sent by this extension (tools, cron) no longer trigger an assistant turn when the outgoing echo arrives. `sendMessage()` records the sent message IDs; the message handler skips the turn for those (echo stays display-only, for DMs and groups). Messages Ben writes from his phone to an allowed group still trigger a turn.
- **Assistant label**: extension-sent echoes now read `Carl [assistant (extension)] sent to ...` instead of `Carl [you] sent to ...` — the assistant is not the operator.

## [1.12.3] - 2026-09-13

### Fixed

- **Explicit DM vs group in message headers**: incoming DMs now read "Direct message from X" (was "Message from X") and outgoing DMs carry a "(DM)" marker, so group vs direct context is never ambiguous for the assistant.

## [1.12.2] - 2026-09-12

### Fixed

- **Group display name**: the header now shows the real WhatsApp group name (`groupMetadata.subject`), not a stale local alias. Previously a group allowed via Recents inherited the last message's `pushName` as its "name" — hence "Ben sent to Ben (group)" instead of "My py group".
- **Group rename sync**: new `groups.upsert` / `groups.update` / `group-participants.update` listeners keep the group metadata cache (sender keys) and stored aliases in sync with WhatsApp, per Baileys v7 recommended setup. Names are also synced from `groupFetchAllParticipating()` on every connect.
- **"Waiting for this message"**: `makeWASocket` now wires the linked-device reliability options recommended by Baileys 7 — `getMessage` (outgoing message store for retries), `msgRetryCounterCache`, `placeholderResendCache`, `enableAutoSessionRecreation`, `enableRecentMessageCache`, `markOnlineOnConnect: false`. Undecryptable messages now trigger automatic session recreation instead of staying stuck.
  - **Note**: after upgrading Baileys to v7 (LID addressing), a one-time re-pairing (Disconnect → Connect → scan QR) is still required to rebuild pre-v7 sessions.
- **Assistant replies in allowed groups**: own (`fromMe`) messages sent to an allowed group now trigger an assistant turn again (they were muted since 1.12.1). 1:1 `fromMe` messages remain passive echoes; operator self-chat `/compact` and `/abort` still work.

### Changed

- **Sender identification via JIDs** (Baileys v7 LID-aware): message headers now resolve who/what sent a message:
  - own messages: `Ben [you, from your phone] sent to My py group (group):` / `[you, from your linked device #N]` / `[you, from this assistant (extension)]`
  - other participants: `Message from Sebastian (+33612345678 · device #2) in group My py group (group):` — the phone number is resolved from the LID via `participantAlt` when available, otherwise the `@lid` JID is shown.
- Recents: group conversations no longer store a participant's `pushName` as the group name; allowing a group from Recents fetches the real subject from WhatsApp.

## [1.12.1] - 2026-09-11

### Fixed

- **Outgoing echo sender name**: extension-sent messages now fall back to `assistantName` ("Carl") instead of "WhatsApp User".
- **Group target clarity**: outgoing messages to a group now show the group name + `(group)` marker instead of the raw JID.
- **No auto-reply to own replies**: `fromMe` echoes (Ben replying from his phone) are now rendered as passive muted echoes and no longer trigger an assistant turn. Operator self-chat `/compact` and `/abort` commands still work.

## [1.12.0] - 2026-08-22

### Tests

- **Coverage: 92.6% -> 95.9% statements** (96.5% lines, 85.6% branches), 494 tests green across 40 files.
- recents.menu: allow/update-list/alias/history branches for DMs and groups, unknown-selection fallback
- incoming-media: video mp4/webm download + failure fallback, document download failure, PDF empty-text notice and short preview
- session.manager: log setters, duplicate-number validation warnings, escaped-quote JSON parsing, group-migration alias backfill
- recents.service: number normalization matrix, 80-char preview truncation, seconds-to-ms timestamps, recency tie-breaking, hasRecentConversations
- message.sender: offline TIMEOUT path (fake timers), non-retryable break, media without socket, group media session prep
- i18n: all three CLI locale-override forms
- facade: dispatch of all six root menu entries
- whatsapp.service: verbose-mode lifecycle logging, QR callback routing, reconnect-in-flight and intentional-stop guards, sendMenuMessage failure reporting

## [1.11.0] - 2026-08-22

### Changed

- **MenuHandler split into domain modules**: the 1450-line god module is now a thin facade (129 lines) dispatching to `src/ui/menu/`: allow-list.menu.ts, groups.menu.ts, update-targets.menu.ts, contacts.menu.ts, recents.menu.ts, settings.menu.ts + shared.helpers.ts and a typed MenuEnv (services + openRootMenu callback). Public API unchanged (`new MenuHandler(whatsappService, sessionManager, recentsService)`).

### Tests

- **Coverage: 78% -> 92.6%** statements (93.2% lines), 439 tests green.
- Menu modules fully covered (~93% avg): every action of each submenu (add/remove/alias/send/print), confirmations, error branches.
- Pagination Next/Previous tested for both the recents list and conversation history.
- Facade root dispatch covered: connect (pairing vs reconnect message), disconnect, logoff confirmation flow.
- Shared helpers exported and tested directly (`getRecentsGroupKey`, `formatGroupedRecentOption`...).

## [1.10.0] - 2026-08-22

### Fixed

- **Settings menu dead options**: "Agent Signature", "Max Log Size" and "Log Retention" were displayed in the settings menu but had no handlers — clicking them silently bounced back to the main menu. All three are now wired (signature: empty = none, cancel = keep; log size clamped 0-20 MB; retention clamped 0-365 days).
- **Truncated reconnect condition**: `shouldTreatAsLoggedOut` in `handleConnectionClosed` was accidentally truncated to `isBadMac`, losing `|| isAuthRejected`. Auth-rejected disconnects (400/401) now land in the logged-out branch again: session files are PRESERVED, status goes to `disconnected`, the user sees "Session Preserved (Reconnect Failed)" instead of an endless reconnect loop. `deleteAuthState` remains explicit-only.
- **Contact list Enter key**: `SearchableContactList` never forwarded its `onSelect`/`onCancel` callbacks to the inner `SelectList` — selection could be lost depending on entry path.

### Changed

- **MenuHandler split into domain modules**: the 1450-line god module is now a thin facade (129 lines) over `src/ui/menu/`: allow-list, groups, update-targets, contacts, recents, settings + shared helpers and a typed `MenuEnv`. Public API unchanged (`new MenuHandler(...)`).
- **French translations completed**: all settings-menu strings now have FR translations (previously fell back to English).
- Removed dead code (`getAgentJidCandidates`, `normalizeJidIdentity`).

### Tests

- **Blueprint completed: coverage driven from 63% to 92.6%** (439 tests, was 170 with 48 failing)
- Menu domain modules fully covered: allow-list, groups, update-targets, contacts, recents (pagination Next/Previous), settings, shared helpers, facade root dispatch
- Extension tools covered: send_wa_message (updateList filter, operator bypass, fire-and-forget proof via deferred promise), send_reaction, send_wa_media, group participants, list_wa_conversations filters
- Message callback covered: DM/fromMe/operator/group headers, media indicators, image blocks, /compact and /abort commands
- Session lifecycle covered: incoming recorder wiring, saved-state restore (allowList/groups/status), auto-connect downgrade, footer status with chat counts
- Test suite overhauled: **335 tests green** (was 122 passing / 48 failing). Stale mocks updated to the v1.9.x codebase (SessionManager class API, LiteParse PDF parser, sherpa-onnx audio pipeline, file-based logger with rotation, storage-path consolidation).
- Coverage raised from **63% to 78%** overall; whatsapp.service.ts 93%, session.manager.ts 96%, contacts.service/searchable-list/audio/logger/storage-path ~100%.
- New suites: socket lifecycle (reconnect backoff, auth-rejection handling), incoming message flows (fromMe/LID/groups), sendMenuMessage, prepareGroupSession cache, group participants, media sending.

## [1.9.6] - 2025-08-12

### Fixed

- **Contact list search now works**: The search in the contact list now filters by name, phone number, LID, AND the display label. Previously it only matched on the internal JID value which users couldn't know.
- **Enter to open contact detail**: Pressing Enter on a contact in the searchable list now opens the contact detail menu (fetch photo, back). The onSelect callback is now properly wired.

## [1.9.5] - 2025-08-10

### Fixed

- **Logoff when socket disconnected**: Previously, clicking "Logoff & Delete Session" while the socket was already closed threw "Connection Closed" and prevented the auth state from being deleted. Now the socket logout is wrapped in try/catch, and the auth state is always deleted so the user can re-pair with a fresh QR code.

## [1.9.4] - 2025-08-07

### Added

- **Media indicator for outgoing messages**: When Ben sends a photo, video, audio, document, contact, location, or reaction, the header now includes an emoji indicator (📷 Photo, 🎥 Video, 🎤 Audio, 📄 Document, 👤 Contact, 📍 Location, ❤️ Reaction). Previously, outgoing media messages were displayed without any indication of the media type.

## [1.9.3] - 2025-08-03

### Fixed

- **Outgoing message display**: For messages sent by Ben (fromMe=true), the header now shows `Ben sent to Patrice:` instead of `→ Sent to Ben (157831491797218)`. The recipient name is looked up from the contacts service and config lists, not from `msg.pushName` (which is the sender's name, not the recipient's).

## [1.9.2] - 2025-08-03

### Fixed

- **Message direction display**: Outgoing messages (fromMe=true) now show as `→ Sent to` instead of `Message from`, making it clear whether a message was sent or received. Previously, a message Ben sent to Yves appeared as "Message from Ben (79895686287380)" which looked like a message from Yves' number.

## [1.9.1] - 2025-08-01

### Fixed

- **Personal contacts now detected**: `contacts.upsert`/`update` events upgrade a contact's source to `addressbook` when a `name` or `notify` field is present — group participants only have `id`+`phoneNumber`, so named contacts are correctly classified as personal
- **`messaging-history.set` handler**: Fixed `existing` type cast (was `{}` → now `SyncedContact | undefined`)

### Added

- **"Re-classify contacts" settings option**: Scans all contacts and upgrades any with a `name`/`notify` to `addressbook` (personal). Useful after `fetchContactsFromGroups` populated everything as `group`.
- **`ContactsService.reclassifyContacts()`**: Returns `{ upgraded, total }` count

### Note

- For linked devices, WhatsApp does NOT sync the phone's address book via `messaging-history.set`. Personal contacts are detected by the presence of a `name`/`notify` field in `contacts.upsert`/`update` events (which fire for contacts the bot interacts with).

## [1.9.0] - 2025-08-01

### Added

- **Contact source separation**: Contacts are now tagged as `addressbook` (personal) or `group` (group participants), with a filter menu (Personal / Group participants / All) in the Contact List
- **Searchable contact list**: Type to fuzzy-filter contacts in real-time (arrows to navigate, Enter to select, Esc to cancel) — built with `ctx.ui.custom()` + `SelectList.setFilter()` + `Input`
- **`messaging-history.set` event listener**: Syncs the personal address book contacts on connection (not just group participants), tagged as `source: 'addressbook'`
- **`getContactsBySource()` / `getCountBySource()`**: New `ContactsService` methods for filtering by source

### Changed

- Contact List now opens with a filter selection (Personal / Group / All) before showing the searchable list
- `fetchContactsFromGroups` tags contacts with `source: 'group'` instead of mixing them with personal contacts

## [1.8.0] - 2025-08-01

### Added

- **Fetch contacts from groups**: New settings option that manually fetches all contacts from group participants via `groupFetchAllParticipating()` — useful for linked devices that don't receive the full contact list via `contacts.upsert` events
- **`onWhatsApp` API**: Added to `WhatsAppSocketLike` interface for phone number validation
- **`fetchContactsFromGroups` method**: New `ContactsService` method that iterates all groups, stores participants as contacts (with LID + phone number), and returns a summary

### Fixed

- **All `console.log`/`error`/`warn` replaced with `fileLog`**: No more TUI rendering interference — all extension output now goes to `whatsapp-pi.log` via `fileLog()` or `ctx.ui.notify()` per Pi extension API docs
- **`whatsapp-pi.logger.ts`**: Removed `console.error`/`warn` calls that were firing even in non-verbose mode

## [1.7.0] - 2025-08-01

### Added

- **Contact List menu**: New menu entry that syncs WhatsApp contacts in the background via `contacts.upsert`/`contacts.update` events, stores them in `contacts.json`, and fetches profile photos on demand via `sock.profilePictureUrl(jid, 'image')`
- **ContactsService**: New service that listens to contact events, stores contacts in a separate JSON file (debounced save every 2s), and exposes `getAllContacts`/`getContact`/`getProfilePictureUrl`
- **Contact detail view**: Paginated list (20/page) with per-contact details (name, phone, LID, status, ID) and a "Fetch profile photo" button
- **i18n**: EN/FR/PT/ES translations for all new Contact List strings

### Changed

- **WhatsAppSocketLike**: Extended with `profilePictureUrl` method and `contacts.upsert`/`contacts.update` event handlers
- **StoragePaths**: Added `contactsPath` for the new `contacts.json` file

## [1.6.0] - 2025-08-01

### Changed

- **Baileys 6.17.16 → 7.0.0-rc14**: Major version upgrade adding LID (Local Identifier) support — the root cause of the persistent "Waiting for this message" bug in group messaging
- **LID mapping system**: Baileys 7.0+ adds `resolveLIDSignalAddress`, `LIDMappingStore`, `WAMessageAddressingMode`, and USync LID protocol for automatic PN→LID conversion before encryption
- **`@mariozechner/pi-tui` → `@earendil-works/pi-tui`**: Migrated to the new maintained package (v0.83.0)

### Fixed

- **Group "Waiting for this message" bug (ROOT CAUSE)**: Baileys 6.x had no LID mapping system. WhatsApp now uses LID addressing for groups, but v6 sent with PN identity → sender key distribution failed silently for all recipients. Baileys 7.0+ resolves this by converting PN→LID before encryption.
- **Fire-and-forget `send_wa_message`**: All `sendMessage` calls (tool, `message_end` handler, `/compact`, `/abort`) are now non-blocking — agent turn returns immediately
- **`fromMe` messages from linked devices**: Messages sent from linked devices (LID format like `64175502004378@lid`) are now processed correctly instead of being silently dropped
- **Phone number normalization**: `isAllowed`, `getAllowedContact`, and `isAllowedUpdateTarget` now normalize `+` prefix before comparison, fixing LID JID matching against allowList/updateList
- **`isAllowedUpdateTarget` not awaited**: Async method was not awaited in `fromMe` check, causing `isUpdateTarget` to be a Promise object (always truthy) instead of boolean
- **Full JID passed to `isAllowedUpdateTarget`**: Group JIDs (e.g. `120363409409770410@g.us`) are now matched correctly in updateList
- **Unified file logging**: All debug logs (including `console.log` in `whatsapp.service.ts`) now go to the same `whatsapp-pi.log` file via `fileLog()`

## [1.5.0] - 2025-08-01

### Added

- **Media handling**: Save received images/videos to `whatsapp-medias/{image,video}/` with proper subdirectories
- **Video processing**: Incoming video messages now processed and saved (was previously treated as text)
- **`send_wa_media` tool**: Send images, videos, or documents to WhatsApp contacts/groups with optional caption
- **`add_wa_group_participant` tool**: Add one or more participants to a WhatsApp group by phone number or JID
- **`remove_wa_group_participant` tool**: Remove participants from a WhatsApp group
- **Group metadata cache TTL**: Cache now expires after 5 minutes, preventing stale participant lists
- **Force refresh on group send**: Every group message forces fresh metadata fetch via `prepareGroupSession(jid, true)`

### Fixed

- **Group metadata cache never expired**: Once cached with wrong participant count, it stayed stale forever
- **Group messages sent to wrong recipients**: Bot was sending to itself (1 participant) instead of actual group members
- **`senderMessageKeys` corruption**: Added stale sender key cleanup
- **Baileys debug noise**: Suppressed "Removing old closed session" messages

## [1.4.0] - 2025-07-31

### Added

- **Interactive mode check for auto-connect**: Extension now only auto-connects on Pi startup when running in interactive mode (matches Telegram extension behavior)
- **Message end handler restriction**: Auto-reply now only triggers for contacts in `updateList`, preventing assistant messages from being sent to random WhatsApp contacts
- **Prepare script**: Added `prepare: "pnpm install"` to package.json for automatic dependency installation on `pi update --extensions`

### Changed

- **Auto-connect behavior**: Now checks `canStartPollingInExtensionContext(ctx)` before auto-connecting, skipping in passive modes (`json`, `print`, `rpc`)
- **Message end handler**: Only auto-replies to contacts in `updateList` (previously replied to all contacts with `lastRemoteJid`)
- **Auto-install dependencies**: `prepare` script runs `pnpm install` automatically after `pi update --extensions`

### Fixed

- **Critical bug**: Assistant messages in Pi chat were being sent to last WhatsApp contact (`lastRemoteJid`) via `message_end` handler
- **Auto-connect in passive modes**: Extension no longer attempts WhatsApp connection in `pi --json`, `pi --print`, or `pi --rpc` modes

## [1.3.0] - 2025-07-31

### Added

- **Logger refactoring**: All extension logging now goes through `WhatsAppPiLogger` with configurable file rotation
- **MessageSender logging**: Uses logger instead of console (via WhatsAppService.getLogger())
- **AudioService logging**: Uses logger instead of direct file writes (logger injected at startup)
- **stderr-only logging**: All `console.error` calls in logger, stdout kept clean for `pi spawn`/`pi run`
- **Live config updates**: Logger settings (max size, retention) can be changed at runtime via settings menu

### Changed

- **Logger constructor**: Accepts max size (MB) and retention (days) from config (defaults: 5MB, 7d)
- **Log rotation**: New file at configured size (0=disabled, max 20MB)
- **Log cleanup**: Removes files older than retention (0=disabled, max 365d), max 10 files
- **Log format**: `[ISO-timestamp] [LEVEL] message args...` in timestamped files `whatsapp-pi-<timestamp>.log`
- **Logger methods**: `info()`, `log()`, `warn()`, `error()` all use `console.error` (stderr)

### Fixed

- **stdout pollution**: Server reading stdout from `pi spawn` no longer receives WhatsApp-Pi logs
- **MessageSender**: Replaced `console.error`/`console.log` with logger
- **AudioService**: Replaced direct file writes with injected logger
- **Logger import**: Fixed missing imports in services

## [1.2.0] - 2025-07-31

### Added

- **Log Settings submenu**: Configure max log file size (0=disabled, max 20MB) and retention (0=disabled, max 365 days) via `/whatsapp > Settings > Log Settings`
- **Logger rotation & cleanup**: Automatic rotation at configured size, cleanup of logs older than configured retention, max 10 files retained
- **Configurable logger**: Logger settings applied at startup, dynamically updatable via settings menu
- **stderr-only logging**: All logger output goes to stderr, keeping stdout clean for `pi spawn`/`pi run` result parsing
- **Voice transcription patch**: 🎤 icon on transcribed audio, π: prefix on bot replies (re-applied after npm update)

### Changed

- **Logger constructor**: Now accepts max size and retention from config (defaults: 5MB, 7 days)
- **Logger methods**: `info()`, `log()`, `warn()`, `error()` all use `console.error` (stderr)
- **Log file naming**: Timestamped files `whatsapp-pi-<ISO-timestamp>.log`
- **Voice transcription format**: Now shows `🎤 {transcription}` instead of bare text

### Fixed

- **Log pollution**: Server reading stdout from `pi spawn` no longer receives WhatsApp-Pi logs
- **Duplicate config keys**: Removed duplicate `logMaxSizeMB`/`logRetentionDays` entries in SessionManager
- **Logger import**: Fixed missing `WhatsAppPiLogger` import in `WhatsAppService`

## [1.1.0] - 2025-07-30

### Added

- **Operator message recognition**: Messages from the operator now show `[Operator]` prefix to distinguish from contact messages
- **Update list**: Configurable list of contacts/numbers that can receive proactive messages from the agent
- **Update list menu**: Settings menu for managing update targets (add, remove, alias)
- **Auto-connect setting**: Option in settings menu to auto-connect on Pi startup
- **Assistant name setting**: Configurable name for the agent (default: "Agent Pi")
- **Agent signature setting**: Configurable signature appended to outgoing messages (default: "π", empty = none)
- **History display**: Outgoing messages now show assistant name instead of "Sent"
- **Message detail view**: Direction field shows assistant name for outgoing messages
- **Voice transcription patch**: Simplified transcription output format

### Changed

- **Message filtering**: Added `fromMe` filter to prevent processing operator's own messages to contacts
- **Signature logic**: `isPiGeneratedMessage` now uses configurable signature instead of hardcoded 'π'
- **Menu sends**: Outgoing messages use configurable signature instead of hardcoded 'π'

### Fixed

- **Message attribution**: Operator messages to contacts no longer appear as incoming messages to the agent
- **Audio service**: Updated constructor to work with patched version (no logger parameter)

## [1.0.69] - Previous release

### Added

- Initial implementation of update list management
- Auto-connect feature
- Assistant name management
- Settings brand visibility toggle

---

*This changelog was auto-generated based on commit history.*
