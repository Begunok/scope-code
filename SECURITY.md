# Security notes

Scope Code only sends text after the user previews and explicitly approves a request. The chosen project directory is a hard boundary, including when it is a subdirectory of a larger Git repository. If exclusions cannot be checked in a recognized repository or its local .scopeignore cannot be read, no project excerpts are collected for that request. Always check the selected text: ignore rules and credential heuristics are not a complete secret scanner.

Scope does not run provider output as instructions or commands. The separate QEMU sandbox uses guest-only commands and no shared project mounts. The optional public-web bridge is opt-in. The desktop loopback serial console is not designed as an isolation boundary from other processes on a shared host. The experimental Termux path uses a filesystem-protected Unix socket in private app storage. The display URL grants local read-only access until that session closes. Do not copy it into chat or logs. Run the VM only on a trusted host.

The beta.2 independent review covered privacy boundaries, untrusted text, filesystem reads, resource lifetimes, and credential routing. It is not a comprehensive third-party security certification. Local regression tests exercise benign fixtures, transport approval boundaries and cleanup; native Android and real QEMU provisioning have not been retested for beta.2.

If you discover a security issue after publication, report it privately to the maintainers before filing a public issue. Do not include real credentials, local history, or private source in a report.
