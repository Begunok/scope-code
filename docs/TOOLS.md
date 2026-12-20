# Local tools

Scope Code beta.3 adds **172 local commands**. These run JavaScript in the CLI,
not a prompt in a model. They are separate from the 160 workflows, the 18
`/dev` utilities, and existing session commands. Listing and running these
tools requires neither an API key nor a network connection.

| Group | Commands | Examples |
| --- | ---: | --- |
| `text` | 34 | Line ending cleanup, comparison, indentation, frequency, literal replacement |
| `data` | 36 | JSON Pointer, tree shape, joins, grouping, CSV and NDJSON conversions |
| `project` | 36 | Scoped file metadata, path conflict checks, test mapping, npm manifest inspection |
| `time` | 34 | UTC date arithmetic, ISO weeks, timezone transitions, units |
| `calc` | 32 | Statistics, series transforms, interpolation, error metrics and request budgets |

## Find and run a tool

In the TUI, type `/tools` and filter by ID or description; Enter fills the
composer without executing the command. Or type `/tool ` and use the suggestions
above the composer. Tab fills the command and Enter runs it locally.

```text
/tool calc:median 10 40 20
/tool text:trim-trailing --input "example with trailing spaces    "
/tool help data:json-get
```

Use the shell for multiline content and exact piped output:

```sh
scopecode tools groups
scopecode tools list
scopecode tools list project
scopecode tools search timezone
scopecode tools help data:json-get
scopecode tool calc:median 10 40 20
printf '%s' '{"build":{"version":"1.0"}}' | scopecode tool data:json-get --stdin /build/version
printf 'first  \nsecond  \n' | scopecode tool text:trim-trailing --stdin
scopecode tool --root ./my-project project:file-stat package.json
```

Shell arguments and TUI tool arguments are literal. The TUI never expands
variables, runs shell commands or interprets a pipe. Use `--input` in the
TUI for one quoted input value, and `--stdin` before the shell tool arguments
to read a UTF-8 stream. Input is capped at 64 KiB and formatted output at
256 KiB; some actions impose tighter limits. Interactive output is sanitized;
piped strings are written exactly, including their original line endings.

Project metadata queries are restricted to the active project and respect
exclusions. Manifest tools require explicit text input. A result stays local
unless you deliberately copy it into a model draft and approve that request.
