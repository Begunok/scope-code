# Scope Code reference

An original, text-first terminal coding harness. Requires **Node.js 20.3+** and npm. No npm runtime dependencies.

## Install

From the directory containing the archive:

```sh
npm install -g @begunok/scopecode
scopecode
```

Choose the install directory with `--prefix`. In PowerShell, for example:

```powershell
npm install -g --prefix "D:\Scope Code" @begunok/scopecode
& "D:\Scope Code\scopecode.cmd"
```

On Linux, macOS and Termux, the launcher is under `bin` in your chosen prefix. This package is not published to npm.

### Install on Android / Termux

Use the [official Termux installation instructions](https://github.com/termux/termux-app#installation).
Put the downloaded archive in Termux's private home directory. From that directory:

```sh
pkg update
pkg install nodejs-lts npm git
npm install -g @begunok/scopecode
scopecode --doctor
scopecode --project
```

Termux's [Node.js LTS package](https://github.com/termux/termux-packages/blob/master/packages/nodejs-lts/build.sh) lists npm separately.
If `scopecode` reports a missing interpreter, invoke the installed CLI directly:
`node "$(npm root -g)/@begunok/scopecode/bin/scopecode.mjs" --project --no-intro`.
Use a project under `$HOME` where possible; Android shared storage has different file permissions and may not support Git workflows reliably.
No root, PRoot, QEMU, or native npm module is needed for the core CLI.
The experimental Termux VM is optional on 64-bit ARM/x86. See [Termux sandbox setup](../COMPATIBILITY.md#experimental-sandbox-on-termux).

Use **Ctrl+G** on the preview screen to approve once when your mobile keyboard has no F8 key. **Ctrl+P** opens commands, including Paste, and **Ctrl+R** opens project chats. Android text paste works from the Termux app menu without an add-on. For the optional `/paste` command, install the matching [Termux:API add-on](https://github.com/termux/termux-api) and `pkg install termux-api`, then use it with Termux in the foreground. An unavailable or restricted clipboard falls back to terminal paste; no background reads.

## Terminal controls

- **Ctrl+P / F1**: command palette. **Tab** from an empty draft: switch workflow mode. **Shift+Tab**: separate permission menu. **F2**: paste text from the clipboard. **Ctrl+J**: insert a new line.
- **Enter / F4**: preview the exact text. **Esc** returns to the draft. **F8 / Ctrl+G** sends one approved request from the preview. No attachments or screen frames are sent to the model.
- **Page Up / Page Down** and **mouse wheel**: scroll the activity or preview. Click **[+] Building** or **[+] Thinking** to open or close details. **Ctrl+T** toggles the latest step. Building shows request preparation. Thinking shows only a summary explicitly returned by the provider, if any. Hidden reasoning is not read from the response or displayed.
- `/creator`, `/modes`, `/mode NAME`, and `/settings` customize workflows and appearance. `/set layout compact` hides the side panel, and narrow terminals collapse it automatically. The default Graphite palette is black, white and gray. Use `/set motion off` to replace the live request spinner with a static mark; the elapsed timer stays visible. The ASCII intro plays on every normal interactive launch unless you pass `--no-intro`, then a short loading line pauses for one second at 99% and displays Completed! at 100%. The main screen keeps a compact version of the startup mark and wordmark in the upper-left corner. Try `/set theme orbit` for the previous cyan palette or set `NO_COLOR=1` for a monochrome terminal.
- `/model ID`, `/effort low`, `/budget 12000`, `/auto off`, and `/context` adjust or inspect the current request. `/intro` replays the opening animation.

## Context and model API

Run from the project or use `--root DIR`. Pin an exact range with `@src/main.js#L15-L35` or `@"folder with spaces/file.js"#L3-L7`. Local auto-selection can be disabled. Git ignore rules, `.scopeignore`, link checks, and credential-pattern detection reduce accidental context inclusion; they do not detect every secret. Scope keeps the selected project root even when it is below a larger Git checkout. If Git cannot verify exclusions in a detected checkout, Scope withholds project excerpts. In a plain directory the local filters and `.scopeignore` still apply. Review the preview before sending.

Press Enter after typing a task to review the request. The preview shows whether to configure a model or API key, or press Ctrl+G to send. See [Diagnostics](../DIAGNOSTICS.md) for missing archives and provider errors. Set a provider model with `/model MODEL_ID`. For a compatible service use `/set endpoint https://example.com/v1/chat/completions`. Use the `SCOPE_CODE_API_KEY` environment variable or, on the official OpenAI endpoint, `OPENAI_API_KEY`. No automatic retries, redirects, project uploads, or tool execution from raw model text. The text limit, output token limit, and session call limit are distinct and are not a monetary cap.

Launch overrides: `--root`, `--model`, `--effort`, `--mode`, `--context-bytes`, `--no-auto-context`, `--intro`, `--no-intro`, `--plain`, `--doctor`, `--version`, and `--help`.

### Local providers

Start [Ollama](https://docs.ollama.com/api/openai-compatibility) or the [LM Studio server](https://lmstudio.ai/docs/developer/openai-compat) on the same machine. Choose the preset from `/providers`, or use:

```sh
scopecode providers models ollama
scopecode providers use ollama MODEL_ID
```

Replace `ollama` with `lm-studio` for LM Studio or `llama.cpp` for [llama.cpp](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md). For llama.cpp, start `llama-server -m model.gguf --host 127.0.0.1 --port 9931` with your own chat-compatible GGUF. In a session, `/models` fetches the selected server's model IDs and opens a filterable picker. It never submits a prompt. For other local servers, use `/provider local http://127.0.0.1:8080/v1/chat/completions`. The app uses a direct IPv4 loopback connection with no API keys, proxy or redirects. Use a server and model you trust; a local server can still be configured to forward requests. Scope does not download model weights or start the server.

### Workspace and OpenHands-inspired modes

Use `/mode workspace` or `/mode openhands`, or select either from `/modes`. Workspace gives the model limited environment facts and the project boundary. OpenHands-inspired mode requests one reviewable step and waits for operator-provided evidence. Both default to explicit file selection, show their entire instructions in the preview, and cannot execute commands or change the project's permissions.

### Desktop pet (optional)

`scopecode --pet` opens Bracket when the interactive terminal starts. Use `/pet on`, `/pet off`, or `/pet status` in an existing session. Left-drag to reposition and right-click to close. Install Python 3 with Tk on the desktop if needed; the regular CLI never requires Python. Linux needs X11 or XWayland. No desktop overlay on Android/Termux. Transparency depends on Tk and the windowing system. Thinking is only an activity indicator, not access to model reasoning.

## Sandbox

The guest is a separate Alpine x86-64 VM. Install QEMU first (`qemu-system-x86_64` and `qemu-img` in PATH). On 64-bit Termux it uses software emulation and is experimental; use private app storage and open the display in Android's browser.

At first launch, choose whether to install the sandbox. If you accept, choose disk capacity first and then enter a new or empty storage folder. Press Enter at the folder prompt to skip without creating a sandbox. From an existing profile, use `scopecode --setup-sandbox` to open this wizard. If you already know the path, you can also run:

```sh
scopecode --sandbox-dir "./Scope Guest"
```

Before installation, choose its size in GiB. **Minimal required: 4 GiB; Recommended: 8 GiB.** This is a sparse capacity limit, not an upfront allocation. Use `--sandbox-disk GIB` to set it explicitly for a new folder.

At **60%** the bar shows **Installing sandbox…** while QEMU provisions Alpine, downloads and installs signed guest packages, and runs any supplied guest-only setup. The bar cannot advance until the ready manifest is written. A failed install stops startup without displaying Completed; it does not erase the selected folder. To retry, choose a new empty folder. A previously prepared sandbox is reused. `--sandbox-iso FILE` uses a local copy of the pinned ISO (still verified); `--sandbox-setup FILE` supplies the optional script. `--no-intro` skips the ASCII animation, not the requested install.

```sh
scopecode sandbox doctor
scopecode sandbox create --dir "./Scope Guest" --setup ./setup.sh
scopecode sandbox open --dir "./Scope Guest"
```

The optional setup script runs once as root **inside the guest**. Choose the guest directory and override the suggested resources with `--ram` (MiB), `--cores`, and `--disk` (GiB, sparse). A 6 GiB host is suggested 1024 MiB and one vCPU. Provisioning verifies the pinned Alpine ISO and installs signed guest packages, including Chromium Headless Shell, Node.js, npm, Python, pip, Bash, Make, unzip, BusyBox extras, curl, Git, jq, ripgrep (rg), file, UFW, iptables, nftables and DejaVu fonts. Already-created guests are reused, not upgraded automatically; choose a new folder for the expanded starter set. Normal boots have no NIC, shared host directories, or host clipboard access. An explicitly approved Public Web session has only a restricted HTTP/HTTPS bridge.

In the sandbox terminal, run `view` for a separate, read-only screen window with no controls. The view stays local. The viewer is a separate OS window. Set `SCOPE_VIEW_CHROMIUM` to a graphical Chromium executable if needed. On Linux, Python 3 with Tk can provide a native fallback or be selected explicitly with `SCOPE_VIEW_NATIVE=1`. Use `view link` to open the private URL manually in its own window. `tools` lists the included guest operations, such as memory/disk diagnostics and the local headless browser demo; use `run guest.os-tools` to see installed binaries, and `run guest.node` or `run guest.python` for versions. These are guest terminal tools, not tools the model can call autonomously. `permissions` opens the sandbox's own menu; `permissions status` shows the active mode.

| Permission mode | What it does |
|---|---|
| Ask every time | Confirms each guest tool or input action. |
| Automatic classifier | Allows fixed diagnostics (such as memory, disk, and installed runtime versions). Asks for guest workspace data, process/interface reports, input, and browser activity. |
| Full access | Skips ordinary confirmations in that VM session only. Workspace data always asks. With Public Web enabled, input and browser actions also ask. Activation requires explicit confirmation in the running sandbox. |

No permission mode grants host shell, host desktop, shared host folders, guest network, external registration, or automatic API sends.

In the sandbox terminal use `permissions check run guest.memory` or
`permissions check key enter` to see the live decision without running anything.
Outside the guest, preview a hypothetical mode without starting QEMU:

```sh
scopecode sandbox policy auto run guest.memory
scopecode sandbox policy auto run guest.setup
scopecode sandbox policy full --public-web key enter
```

The terminal preference can be selected in the separate **Shift+Tab** menu; a saved preference for Full access still starts with Ask until activated in the running VM.

`register demo` runs the built-in synthetic form in a provisioned guest. `scopecode sandbox registration-demo` is the equivalent check in a local host Chromium. Neither command creates an account or bypasses verification.

## Platform and checks

The core targets Linux (glibc or musl), Windows 10/11, macOS on Intel or Apple Silicon, and native Termux on Android when the platform has a compatible Node build. Use a supported Node LTS from your platform (prefer 22/24). The CLI itself has no npm runtime dependencies and does not check Linux distro names.

| Host | Optional clipboard helpers |
| --- | --- |
| Debian, Ubuntu and derivatives | `apt install wl-clipboard` (Wayland) or `apt install xclip` (X11) |
| Fedora | `dnf install wl-clipboard` (Wayland) or `dnf install xclip` (X11) |
| Arch and derivatives | `pacman -S wl-clipboard` (Wayland) or `pacman -S xclip` (X11) |
| Alpine | `apk add wl-clipboard` (Wayland) or `apk add xclip` (X11) |
| macOS | Built-in `pbpaste` |
| Windows | Built-in Windows PowerShell |
| Native Termux | Optional matching add-on and `termux-api` package |

The terminal's normal text paste works without these helpers. `scopecode --doctor` reports installed helpers without launching them, reading clipboard content, or using the network.

`npm test` exercises the terminal, context boundaries, mouse handling, and permission rules. The included CI configuration covers Ubuntu, Debian, Alpine, Fedora, Arch, Windows and macOS. A matrix entry is not a report of a completed test run; see [Compatibility and verification](../COMPATIBILITY.md) for what was run. Android platform handling is exercised with a simulated runtime in this suite; an actual Android/Termux device test is separate.

## Provider presets

```sh
scopecode providers list
scopecode providers use openrouter
scopecode providers login openrouter
scopecode providers use opencode-zen
scopecode providers use opencode-go
scopecode providers use custom https://example.com/v1/chat/completions
```

Inside the terminal use `/providers` or `/provider ID`. Choose the model separately with `/model ID`. OpenRouter's documented OAuth flow is for OpenRouter only; the returned key is held for that CLI session, not written to the profile. Other presets expect the provider's supported API key in the named environment variable. Chat subscriptions are not interchangeable with API keys.

## Local skills

```sh
scopecode skills install ./examples/skills/review-plan
scopecode skills list
scopecode skills show review-plan
```

In a session, open `/skills` or use `/skill review-plan`. Use `/skill off` to turn it off. Only Markdown is copied, never scripts, and no remote downloads are performed. Installation does not activate a skill. An active skill appears as local reference text in the exact preview, consumes the text budget, and is not sent until F8 or Ctrl+G on the preview. It does not grant tool permissions.

## Sandbox network and secrets

The guest starts without a network interface by default. The sandbox HTTPS policy supports manual requests from the host-side sandbox terminal:

```sh
scopecode sandbox settings --dir "./Scope Guest" show
scopecode sandbox settings --dir "./Scope Guest" allow api.example.com
scopecode sandbox settings --dir "./Scope Guest" network allowlist
scopecode sandbox settings --dir "./Scope Guest" secret api.example.com Authorization SCOPE_HTTP_SECRET_EXAMPLE
scopecode sandbox http --dir "./Scope Guest" GET https://api.example.com/status
```

The default is offline. Allowlist HTTPS uses exact approved host names, re-checks the firewall policy at the time of use, and asks before each request. Only GET and HEAD are supported. Private IP destinations and redirects are refused. A secret setting stores only an environment variable **name**; set the value outside Scope Code. Secret values are not put into the VM, context preview, model requests, or settings files. Authenticated responses print status only.


### Guest Public Web

Choose `public-web` via `scopecode sandbox network --dir DIR`, then start
`scopecode sandbox open --dir DIR --public-web` and confirm that session. In this mode the
guest can reach public IPv4 web endpoints through Scope's bounded HTTP/HTTPS bridge. It is not raw Internet access:
no direct routing, no host/LAN/private destinations, no arbitrary ports, and no host credentials.
Use `fetch https://host/path` in the sandbox terminal for an explicit guest HTTPS fetch.
A changed firewall policy stops the guest bridge until the next opt-in session.
The default VM boot stays offline; terminal allowlist/HTTP-secret policy remains separate.
UFW and nftables are installed on new guests; they are not enabled automatically
and do not replace the host-side restricted bridge.

## Project folders and local chats

Type a project path with `scopecode --project` or pass `--root DIR`.
On Windows, `--pick-project` opens the native folder picker; typing `browse` at the
project prompt also opens it. Canceling does not create folders or modify your project.
Inside the terminal you can use `/project PATH` to switch folders.

`/chats` (Ctrl+R) lists local conversations for the current project, pinned first and
then most recently used. Use `/chat new [TITLE]`, `/chat rename TITLE`, `/chat pin`, and
`/chat unpin`. The visible transcript is stored locally; switching or reopening a chat
does not send chat history to the provider. Only the approved text in the request preview leaves Scope Code.
