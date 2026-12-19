# Compatibility and verification

Scope Code requires Node.js 20.3 or newer. Use a currently maintained Node release for your platform. The CLI has no npm runtime dependencies. Run `scopecode --doctor` to check your runtime and detect clipboard integrations without reading your clipboard or using the network.

| Environment | Previously verified environments |
| --- | --- |
| Debian 13 (x86-64, glibc, Node 24) | 70 tests passed, including a real PTY; local npm package installed and launched |
| Alpine 3.25.1 (x86-64, musl, Node 26) | 70 tests passed, including a real PTY; local npm package installed and launched in an official Alpine userspace |
| Ubuntu Base 24.04.5 (x86-64, glibc, Node 24) | 69 tests passed; the one Git-dependent test skipped on the bare image without Git. Real PTY and local npm package smoke test passed. |
| Native Android Termux | Platform adapter and launch rules tested by simulation; not run on an Android device. 0.7.1 adds experimental QEMU and a separate Android browser viewer for arm64/x64. |
| Other Linux | Broader CI targets, not verified here. See the workflow for the Ubuntu, Debian, Alpine, Fedora and Arch matrix. Linux without a graphical clipboard adapter can use the terminal's own paste. |
| Windows and macOS | Available as compatibility targets; no native beta.2 runs verified here. |

The 0.7.1 Linux run passed all 78 tests, including a real PTY at mobile and desktop dimensions. A separate QEMU smoke booted the official Alpine ISO, checked offline guest state, captured a PNG via QMP, and verified the restricted bootstrap bridge against a local fixture. This was not an Android run or a fresh full guest-package install.

## Termux
```sh
pkg install nodejs-lts npm git
npm install -g --offline --ignore-scripts --no-audit --no-fund ./scopecode-0.7.1.tgz
scopecode --doctor
```

Keep downloaded packages and your active project in Termux's private storage when possible. For the npm launcher, if your shell cannot run the package shebang, use:
```sh
node "$(npm root -g)/scopecode/bin/scopecode.mjs" --doctor
```
Then omit `--doctor` for interactive use. Use Termux's normal paste action, or install the Termux:API app and the `termux-api` package for the optional built-in clipboard adapter. Press Enter to open the request preview. Ctrl+G sends it once from the preview; Esc cancels it. F8 remains available. No key authorizes project data to be included beyond the visible preview.

Termux references: [Node LTS package and its npm dependency](https://github.com/termux/termux-packages/blob/master/packages/nodejs-lts/build.sh), [Termux:API clipboard implementation](https://github.com/termux/termux-api/blob/master/app/src/main/java/com/termux/api/apis/ClipboardAPI.java).

## Experimental sandbox on Termux

On Android with 64-bit ARM or x86 Termux:

```sh
pkg install qemu-system-x86-64-headless qemu-utils
scopecode sandbox doctor
scopecode sandbox create --dir "$HOME/scope-guest"
scopecode sandbox open --dir "$HOME/scope-guest"
```

The Termux package provides the [headless QEMU binary](https://github.com/termux/termux-packages/blob/master/packages/qemu-system-x86-64-headless/build.sh); `qemu-utils` supplies `qemu-img`. Keep the VM in Termux's private storage, not Downloads or /sdcard. On ARM, the x86-64 guest runs in software emulation, so initial provisioning can be much slower than on desktop. Normal boots are offline. Run `view` inside the sandbox prompt to open an authenticated, read-only view in a separate Android browser app. If no app opens, use the explicit `view link` command and keep that link private. The host Chromium demo is not available on Android; the guest demo is unchanged.

The official aarch64 QEMU packages, Android executable names, and QEMU/SLIRP prerequisites were verified. The integrated tests exercise Android-path argument selection and VM-storage policy by simulation. A native Android device has not completed an end-to-end provisioning or viewer run for 0.7.1.
