# Compatibility and verification

Scope Code requires Node.js 20.3 or newer. Use a currently maintained Node release for your platform. The CLI has no npm runtime dependencies. Run `scopecode --doctor` to check your runtime and detect clipboard integrations without reading your clipboard or using the network.

| Environment | beta.2 verification |
| --- | --- |
| Debian 13 (x86-64, glibc, Node 24) | 70 tests passed, including a real PTY; local npm package installed and launched |
| Alpine 3.25.1 (x86-64, musl, Node 26) | 70 tests passed, including a real PTY; local npm package installed and launched in an official Alpine userspace |
| Ubuntu Base 24.04.5 (x86-64, glibc, Node 24) | 69 tests passed; the one Git-dependent test skipped on the bare image without Git. Real PTY and local npm package smoke test passed. |
| Native Android Termux | Platform adapter and launch rules tested by simulation; not run on an Android device. The QEMU sandbox and screen viewer are unsupported on native Termux. |
| Other Linux | Broader CI targets, not verified here. See the workflow for the Ubuntu, Debian, Alpine, Fedora and Arch matrix. Linux without a graphical clipboard adapter can use the terminal's own paste. |
| Windows and macOS | Available as compatibility targets; no native beta.2 runs verified here. |

## Termux
```sh
pkg install nodejs-lts npm git
npm install -g --offline --ignore-scripts --no-audit --no-fund ./scopecode-0.7.0-beta.2.tgz
scopecode --doctor
```

Keep downloaded packages and your active project in Termux's private storage when possible. For the npm launcher, if your shell cannot run the package shebang, use:
```sh
node "$(npm root -g)/scopecode/bin/scopecode.mjs" --doctor
```
Then omit `--doctor` for interactive use. Use Termux's normal paste action, or install the Termux:API app and the `termux-api` package for the optional built-in clipboard adapter. Press Enter to open the request preview. Ctrl+G sends it once from the preview; Esc cancels it. F8 remains available. No key authorizes project data to be included beyond the visible preview.

Termux references: [Node LTS package and its npm dependency](https://github.com/termux/termux-packages/blob/master/packages/nodejs-lts/build.sh), [Termux:API clipboard implementation](https://github.com/termux/termux-api/blob/master/app/src/main/java/com/termux/api/apis/ClipboardAPI.java).
