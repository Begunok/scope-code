# Changelog

## 0.9.0

- Added Bracket, the optional separate desktop pet with run, thinking and sleeping animations.

- Added a lightweight request progress indicator, status steps on wider terminals, and a motion-off preference.

- Added key-free Ollama, LM Studio and llama.cpp loopback presets and an explicit, searchable local model picker.
- Added Workspace and OpenHands-inspired modes with visible project/capability instructions and no automatic tool execution.

- Fixed Windows file identity checks so normal project files and exclusion rules can be read when the runtime omits a pathname volume ID. Changed files and links are still rejected.
- Keep drafts and context pins attached to the same project across equivalent paths, including macOS temporary-directory aliases.
- Use the installed package's actual scoped name in the Termux smoke test and correct the documented Termux fallback launcher.
- Fix compatibility fixtures that depended on the host's Android executable path or an unused Git object directory. Document separate stable and beta npm commands.

## 0.8.2-beta.4.5

- Show when a request is waiting for approval, blocked by setup, connecting, reading a response, completed, or failed. Failed requests keep the draft and never retry automatically.
- Added bounded, local-only `/errors` and `/debug` views; `--debug` enables the phase indicator.
- Added an offline JSON doctor report and local provider preflight.
- Added opt-in GitHub prerelease checks and verified archive updates. Stable npm update behavior is unchanged.

## 0.8.1

- Sandbox permissions now classify fixed diagnostics, private workspace reads, guest metadata, browser demos, and input separately.
- Auto runs only fixed diagnostics without asking. Private workspace reads always require approval; Public Web also requires approval for guest input and browser actions, even in Full.
- Added a dry-run permission check that explains the decision without starting QEMU. Guest approval never grants host access or sends a model request.

## 0.8.0-beta.4

- Replaced the beta.3 general utility bundle with project-aware coding workflows.
- Added searchable file references, local source search and line inspection, and an exact-context focus set.
- Added read-only Git review, editable review drafts pinned to changed lines, and local session search, fork, and export.


## 0.8.0-beta.3

- Added 172 independently runnable offline utilities: 34 text, 36 data, 36 project, 34 time, and 32 numeric operations.
- Browse with a searchable `/tools` picker, complete `/tool GROUP:ID` inline, and run in the shell with literal arguments or bounded UTF-8 input.
- Tool results stay local and are not added to model context automatically.

Replaced by the [coding workflows](docs/CODING.md) in beta.4.


## 0.8.0-beta.1

- Inline slash-command hints, tab completion, and searchable terminal menus.
- Offline workflow library that stages editable prompt drafts behind the existing request preview.
- Read-only local developer utilities, project chat title search, conversation search, and in-memory draft slots.
- In-terminal stable update check and explicit, confirmed npm self-update.

See [the beta guide](docs/NEXT.md).


## 0.7.1

- Added actionable diagnostics for installation files, connection errors and provider setup. Error output does not print API keys, response bodies, or request text.
- The preview now says what to do next, even for a short prompt; it still never sends before explicit approval.
- Plays the ASCII intro on normal interactive launches, including profiles that previously turned it off.
- Added experimental 64-bit Termux QEMU support with a private Unix console and a read-only Android browser viewer.
- Kept the restored Git snapshots and tagged this release on top of them. Custom sandbox proxy remains deferred.

## 0.7.0-beta.2

- Added native Android Termux detection and core CLI integration. The QEMU sandbox is not offered on native Android. Added a mobile-friendly approval key that works only from the preview.
- Expanded Linux test targets and documented the minimum runtime and clipboard fallbacks.
- Made the chosen project directory a hard context boundary and withhold excerpts when repository or local ignore checks fail.
- Bounded regular-file reads and directory traversal; reject invisible controls in project excerpts before forming the approved text.
- Release preview buffers on exit, reuse line wrapping, and coalesce terminal redraws under output backpressure. Abort a provider request when the interactive CLI exits.
- Hardened VM console and installer cleanup. Display links are no longer routinely printed on successful viewer launches. Use `view link` when you need the private manual link.
- No user-defined VM proxy in this release.
