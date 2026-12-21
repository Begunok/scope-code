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
  <p><a href="CHANGELOG.md#090">v0.9.0</a> · Node.js 20.3+ · No npm runtime dependencies</p>
</div>

---

## What makes Scope different

- **Select the context.** Use `@src/totals.js#L12-L24` to attach just those lines. The request preview shows the selected text and its size.
- **Approve the request.** Enter opens the preview. Only **Ctrl+G** or **F8** sends it. Changing a guest permission never approves a model request.
- **Keep the terminal in charge.** Switch models and providers, organize project chats, and tune context and output limits without leaving the command line.
- **Run a separate guest when you need one.** The optional Alpine/QEMU sandbox starts offline with no shared host folders. Its read-only screen opens separately.

## Install

Install the published stable build from the [public npm registry](https://www.npmjs.com/package/@begunok/scopecode). No account or manual download is needed:

```sh
npm install -g @begunok/scopecode
```

Run `scopecode --doctor` to check the installation, then run `scopecode`.

To opt into the separate preview channel:

```sh
npm install -g @begunok/scopecode@beta
```

Use the stable install command to switch back. Check the installed version with `scopecode --version`.

### GitHub alternatives

You can also install a specific archive from [GitHub Releases](https://github.com/Begunok/scope-code/releases). For example, to install the older 0.7.1 release:

```sh
npm install -g --ignore-scripts https://github.com/Begunok/scope-code/releases/download/v0.7.1/scopecode-0.7.1.tgz
```

That older release is also available on GitHub Packages as [`@begunok/scopecode@0.7.1`](https://github.com/users/Begunok/packages/npm/package/scopecode). GitHub requires npm authentication even for public packages. Once your npm scope is [configured and signed in](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-npm-registry#authenticating-to-github-packages), install by name:

```sh
npm install -g --ignore-scripts @begunok/scopecode@0.7.1
```

If you already installed the unscoped release in the same npm prefix, run `npm uninstall -g scopecode` before switching to the scoped package. Both use the `scopecode` executable. Use `--prefix "your folder"` to choose an installation directory, or see the [installation reference](docs/REFERENCE.md#install) for Windows and offline archives.

## First request

1. Open a project: `scopecode --root ./my-project`.
2. Run `/providers` and choose a provider. Set its API key in your shell and choose a model with `/model MODEL_ID`.
3. Type `Review @src/totals.js#L12-L24 for rounding errors.`, or use a file that exists in your own project.
4. Press **Enter** to preview. Scope tells you if a model or key is missing. Press **Ctrl+G** or **F8** to send, or **Esc** to go back without sending.

The ASCII intro plays on normal launches. Use `--no-intro` to skip it for a run or `/intro` to replay it.

### Local models and workspace modes

Start Ollama, LM Studio or `llama-server`, then select it with `/providers`. Use `/models` to see models reported by the server, or `/model ID` to enter one by hand. No cloud API key is needed. Scope Code connects directly to `127.0.0.1`; use a genuinely local model and keep the server bound to the local machine. Scope Code cannot control whether a separate model server forwards a request.

- `/mode workspace` gives the model the project boundary and actual capabilities, without exposing your full filesystem path.
- `/mode openhands` proposes one next step and waits for evidence. It is an OpenHands-inspired workflow, not an OpenHands SDK integration or an automatic command runner.

Both modes use explicit file selections by default. Instructions and excerpts remain visible before approval.

### Bracket, the desktop pet

Use `scopecode --pet` or `/pet on` to open Scope Code's pixel gecko in a separate desktop overlay. Bracket runs when an approved task starts, thinks while the response is pending, and sleeps after 12 seconds of idle time. Drag it to move it; right-click it or use `/pet off` to close it. It closes with Scope Code.

The pet is off by default and requires Python 3 with Tk only if you use it (for example, `python3-tk` on Debian/Ubuntu). Linux needs X11 or XWayland. Native Termux is not supported. The helper receives only fixed animation states, never prompts, model output, project paths, or credentials.



## Termux

Install the runtime first, then install Scope Code from npm:

```sh
pkg install -y nodejs-lts npm git
npm install -g @begunok/scopecode
scopecode --doctor
```

On a phone keyboard, **Ctrl+G** approves a preview without needing F8.

The [optional QEMU sandbox](COMPATIBILITY.md#experimental-sandbox-on-termux) is experimental on 64-bit Termux. Native Android provisioning has not yet been verified end to end.

## Documentation

[0.8.0 beta guide](docs/NEXT.md) · [Coding workflows](docs/CODING.md) · [Command reference](docs/REFERENCE.md) · [Compatibility](COMPATIBILITY.md) · [Diagnostics](DIAGNOSTICS.md) · [Security notes](SECURITY.md) · [Release history](RELEASE-HISTORY.md) · [Contributors](CONTRIBUTORS.md)
