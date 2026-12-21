# Troubleshooting Scope Code

## npm cannot find the release archive

Download the actual `scopecode-0.7.1.tgz` release asset, not the source archive or a preview video. On Termux, put a copy in its private home folder. Check the path before installing:

```sh
ls -l "$HOME/scopecode-0.7.1.tgz"
npm install -g --offline --ignore-scripts --no-audit --no-fund "$HOME/scopecode-0.7.1.tgz"
```

If `ls` reports “No such file or directory”, check where the browser saved the file and use its actual name. npm does not download the archive when given a local path. For Node and launcher setup, see [Compatibility and verification](COMPATIBILITY.md).

When Scope Code is already installed, its offline check reports whether the local archive file is readable:

```sh
scopecode --doctor --archive "$HOME/scopecode-0.7.1.tgz"
```

`ARCHIVE_NOT_FOUND` means the supplied path does not exist. `ARCHIVE_NOT_FILE`, `ARCHIVE_UNREADABLE`, `ARCHIVE_EXTENSION`, and `ARCHIVE_EMPTY` distinguish directories, inaccessible files, wrong filenames, and empty downloads. This check does not verify the package's contents or install it.

## Enter opened the preview, but there is no model reply

Enter opens the request preview. Check the destination and the text; **F8** or **Ctrl+G** sends it once. **Esc** returns to the draft. The preview shows any missing setup:

- **PROVIDER_MODEL:** Choose a model with `/model MODEL_ID`.
- **PROVIDER_KEY:** Set the environment variable named in the message before relaunching Scope. Never paste the API key as a chat message.
- **PROVIDER_AUTH**, **PROVIDER_BILLING**, **PROVIDER_NOT_FOUND**, or **PROVIDER_RATE_LIMIT:** Check key access, account balance, model/endpoint, or provider limits respectively.
- **PROVIDER_CONNECTION**, **PROVIDER_DNS**, or **PROVIDER_TIMEOUT:** Check connectivity and the endpoint. Scope never automatically resends.

Fixing missing local setup does not spend a session call. Error diagnostics do not include API keys or raw provider error bodies.

## Get a debug report

Open `/errors` for the latest errors or `/debug` for up to 32 diagnostic
events from this session. Use `--debug` at launch or `/debug on` to show status
while composing. During a request the terminal distinguishes connecting from
reading a response; a failed request keeps the draft for editing. This history
is memory-only and records timestamps and fixed codes, not prompts, API keys,
provider URLs or response text.

For a local report you can share without making a provider request:

```sh
scopecode --doctor --provider-check
scopecode --doctor --provider-check --json
```

The check reports the first missing setup item. It does not validate a key
against the provider, promise a valid model, or spend a call. A missing model or
key returns exit code 2. Passing `--model MODEL_ID` checks that launch override
without saving it.

## Check for updates

- `scopecode update` checks the stable public npm channel.
- `scopecode update --pre` checks published GitHub prereleases only.
- `scopecode update --pre --apply` asks before replacing an existing global
  scoped installation. It requires the official release asset and its digest,
  never downgrades, and installs the verified archive with scripts disabled.

Earlier builds that do not recognize `--pre` must first install the current
prerelease archive. The stable npm channel stays independent.

## Skip the opening animation

The ASCII animation plays on ordinary interactive launches, regardless of earlier animation settings. Run `scopecode --no-intro` to skip it for one launch.
