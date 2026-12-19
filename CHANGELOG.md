# Changelog

## 0.7.0-beta.2

- Added native Android Termux detection and core CLI integration. The QEMU sandbox is not offered on native Android. Added a mobile-friendly approval key that works only from the preview.
- Expanded Linux test targets and documented the minimum runtime and clipboard fallbacks.
- Made the chosen project directory a hard context boundary and withhold excerpts when repository or local ignore checks fail.
- Bounded regular-file reads and directory traversal; reject invisible controls in project excerpts before forming the approved text.
- Release preview buffers on exit, reuse line wrapping, and coalesce terminal redraws under output backpressure. Abort a provider request when the interactive CLI exits.
- Hardened VM console and installer cleanup. Display links are no longer routinely printed on successful viewer launches. Use `view link` when you need the private manual link.
- No user-defined VM proxy in this release.
