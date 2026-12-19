<div align="center">
  <img src="assets/readme/scope-code.png" width="116" alt="Scope Code emblem">
  <h1>Scope Code</h1>
  <p><strong>A terminal coding assistant that sends only what you approve.</strong></p>
  <p>Pick the files and lines. Review the exact request. Keep the rest of the project local.</p>
  <p>
    <a href="#install"><img src="assets/readme/install.svg" alt="Install"></a>
    <a href="#termux"><img src="assets/readme/termux.svg" alt="Termux"></a>
    <a href="docs/REFERENCE.md"><img src="assets/readme/commands.svg" alt="Command reference"></a>
    <a href="DIAGNOSTICS.md"><img src="assets/readme/diagnostics.svg" alt="Diagnostics"></a>
  </p>
  <p><a href="CHANGELOG.md#071">v0.7.1</a> · Node.js 20.3+ · No npm runtime dependencies</p>
</div>

---

## What makes Scope different

- **Select the context.** Use `@src/totals.js#L12-L24` to attach just those lines. The request preview shows the selected text and its size.
- **Approve the request.** Enter opens the preview. Only **Ctrl+G** or **F8** sends it. Changing a guest permission never approves a model request.
- **Keep the terminal in charge.** Switch models and providers, organize project chats, and tune context and output limits without leaving the command line.
- **Run a separate guest when you need one.** The optional Alpine/QEMU sandbox starts offline with no shared host folders. Its read-only screen opens separately.

## Install

Download `scopecode-0.7.1.tgz` from the release, then run this from the folder containing it:

```sh
npm install -g --offline --ignore-scripts --no-audit --no-fund ./scopecode-0.7.1.tgz
scopecode --doctor
scopecode
```

Add `--prefix "your folder"` to choose where to install. Scope Code is distributed as a local npm archive, not published to the public npm registry. See the [installation reference](docs/REFERENCE.md#install) for Windows.

## First request

1. Open a project: `scopecode --root ./my-project`.
2. Run `/providers` and choose a provider. Set its API key in your shell and choose a model with `/model MODEL_ID`.
3. Type `Review @src/totals.js#L12-L24 for rounding errors.`, or use a file that exists in your own project.
4. Press **Enter** to preview. Scope tells you if a model or key is missing. Press **Ctrl+G** or **F8** to send, or **Esc** to go back without sending.

The ASCII intro plays on normal launches. Use `--no-intro` to skip it for a run or `/intro` to replay it.

## Termux

Install the runtime first, then point npm at the downloaded archive:

```sh
pkg install -y nodejs-lts npm git
npm install -g --offline --ignore-scripts --no-audit --no-fund "$HOME/storage/downloads/scopecode-0.7.1.tgz"
scopecode --doctor
```

If Termux cannot see the Downloads folder, run `termux-setup-storage` once and grant access. If the file is somewhere else, replace the path with its actual location. On a phone keyboard, **Ctrl+G** approves a preview without needing F8.

The [optional QEMU sandbox](COMPATIBILITY.md#experimental-sandbox-on-termux) is experimental on 64-bit Termux. Native Android provisioning has not yet been verified end to end.

## Documentation

[Command reference](docs/REFERENCE.md) · [Compatibility](COMPATIBILITY.md) · [Diagnostics](DIAGNOSTICS.md) · [Security notes](SECURITY.md) · [Release history](RELEASE-HISTORY.md)
