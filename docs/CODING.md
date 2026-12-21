# Coding workflow in Scope Code 0.8.0-beta.4

Beta.4 replaces the general-purpose beta.3 utility bundle. The original `/dev`
project diagnostics and the optional `/workflows` prompt templates remain;
neither is a substitute for opening or reviewing real source files.

## Find the right code

- Type `@` within your message to find a file, then press Tab to insert its
  reference. Or open `/files` and choose a file from the project picker.
- Run `/search phrase` for literal source search. Select a result to insert
  its precise file-and-line reference. Search is local, bounded, and respects
  workspace exclusions. It does not add every result to the prompt.
- Run `/inspect src/main.js#L12-L24` to read exact lines locally. Quote paths
  with spaces: `/inspect "src/my file.js"#L12-L24`.
- Use `/focus add PATH#LSTART-LEND` for recurring context, then check
  `/focus list` or remove pins with `/focus drop NUMBER` and `/focus clear`.
  Pins are per project and in memory only. `/focus strict on` disables
  automatic context selection for that project in this run; explicit mentions
  and pins are still subject to exclusions and the same request budget.

## Review what changed

```text
/change status both
/change stat staged
/change diff working -- src/main.js
/change history
/review working
```

The Git views are local and read-only. `/review` prepares a draft containing
references to bounded, visible changed-line ranges, not the entire diff or
repository. Changed or deleted text that cannot be matched safely is not
attached. Use the local diff view for deletions in files still visible locally; files
entirely absent from the working tree are withheld. Check the preview for what
was actually included.

## Resume work or keep a branch of the conversation

- `/session-search TEXT` finds saved conversations in the current project
  by title or content. Enter opens the selected conversation.
- `/fork [title]` copies the current **saved** chat to a new local session.
  It does not edit the original or send history back to the model.
- `/session-export [ID]` displays a local Markdown export. Use the shell
  export for the full result; nothing is uploaded. Sensitive content detection
  is heuristic. Review the export before sharing it outside your computer.

## Shell

If needed, put `--root DIRECTORY` immediately after `workspace`, `change`,
or `session`. Without it Scope uses the current directory.

```sh
scopecode workspace files auth
scopecode workspace search 'handleSubmit'
scopecode workspace read 'src/main.js#L12-L24'
scopecode change diff staged
scopecode session list
scopecode session search 'parser regression'
scopecode session stats CHAT_ID
scopecode session fork CHAT_ID 'Alternative approach'
scopecode session export CHAT_ID > chat.md
```

Enter in the composer shows the exact outgoing request. **Ctrl+G or F8** sends
it once. Opening a file, searching, forking, pinning or preparing a review
does not send anything.

The original implementation was informed by
[OpenCode's TUI documentation](https://opencode.ai/docs/cli/tui/) and its
[command palette and prompt file picker](https://github.com/anomalyco/opencode/tree/7d3a165/packages/tui/src/component).
No OpenCode source or runtime dependency is included.
