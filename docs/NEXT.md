# Scope Code 0.8.0 beta 1

This preview keeps Scope's permission boundary: composing, loading a workflow or
previewing a prompt never sends it. On the request preview, Ctrl+G or F8 sends
the approved request once. Esc returns to editing.

## Menus and completion

- Type `/` at the start of the composer. Matching commands appear directly
  above the input. Use Up/Down to choose a suggestion and Tab to fill it.
  Completion does not execute the command.
- Ctrl+P or F1 opens a searchable command palette. Enter opens the selected
  command and Esc closes the palette. Narrow terminals use the space available.
- `/workflows` opens the recipe picker. Search by a keyword, recipe ID, or
  category. Enter loads a draft that you can edit; it does not send anything.
- `/chatfind` filters this project's saved chat titles. `/find QUERY` searches
  conversation text already loaded in the current terminal session.
- `/draft save NAME :: text`, `/draft load NAME`, and `/draft drop NAME` manage
  draft slots in this process only. `/drafts` lists and restores drafts for the
  active project. Drafts are not written to disk or shared with other projects.
- `/session` shows calls used, remaining calls, and the active text limits.

## Workflow library

A workflow is a distinct, built-in task checklist for the configured model.
It is not a new local tool and does not apply changes or run commands. Workflows
only become part of the text request if you load one into a draft and approve
that request. Model output remains advisory.

```sh
scopecode workflows categories
scopecode workflows list
scopecode workflows search test
scopecode workflows show ID
scopecode workflows draft ID "Focus on the changed behavior"
```

Inside the TUI use `/workflow ID [focus]`; include `@path#L1-L5` to attach exact
lines through the usual request-preview process.

## Read-only local developer tools

Use `/dev` or `scopecode dev` to list the supported tools. They return local
information without involving a model. Use `--root DIRECTORY` before the shell
utility name to target an explicit project. The scans are bounded and omit
ignored files. Git commands use a fixed, read-only set of operations.

```sh
scopecode dev --root ./my-project inventory
scopecode dev languages
scopecode dev staged
scopecode dev budget
```

## Updating from the terminal

```sh
scopecode update
scopecode update --apply
```

The first invocation only checks for the current stable release in the public
npm registry; nothing is installed at startup. The second presents the precise
version and asks before replacing a supported global installation of
`@begunok/scopecode`. It never downgrades and disables npm install scripts.
Inside the TUI, `/update` checks only. Close other Scope Code sessions before
installing an update. A beta archive or source checkout is not silently
converted into a global installation.

The menu behavior was informed by the
[OpenCode TUI documentation](https://opencode.ai/docs/cli/tui/) and the
[OpenCode TUI repository](https://github.com/anomalyco/opencode/tree/dev/packages/tui).
Scope's implementation is original and uses no runtime npm dependencies.
