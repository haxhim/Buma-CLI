# Buma-CLI

[![Verify Buma CLI](https://github.com/haxhim/Buma-CLI/actions/workflows/verify.yml/badge.svg)](https://github.com/haxhim/Buma-CLI/actions/workflows/verify.yml)

Work on a [BuatanMalaysia AI Studio](https://github.com/haxhim/BuatanMalaysia-AI) project from Terminal, a Linux shell or Windows PowerShell. Ask about the saved source, review proposed changes and open the same project in Studio. Buma's little gold mascot switches to a single-line face in narrow terminals.

![Buma on 80, 40 and 20-column terminals](docs/mascot.png)

## Start here

Use **Node.js 24** with npm on macOS, Linux or Windows. The CLI has no runtime dependencies. Start your local Studio and sign in to a Studio account in the browser. For personal ChatGPT connections use the address with `127.0.0.1`.

```sh
npm install -g https://github.com/haxhim/Buma-CLI/archive/refs/heads/main.tar.gz
buma link http://127.0.0.1:4173
buma projects
buma
```

Enter the **Studio** email and password at the prompts. Password input stays hidden. If you already have a project open, paste its full URL as the argument to `buma link`. A link ending in `/#/project/<id>` selects the project as part of sign-in. Replace the port with yours when necessary.

Inside the interactive shell, try the following with a configured AI connection.

```text
/new "Kedai Buku" --template shop
/open connections
/plan Add a pickup option. Which files would need changes?
/build Add a pickup option on the checkout page.
/diff
```

Type `/approve` followed by the displayed run ID to apply the changes, or `/discard` followed by the ID to reject them. Run `/open preview` to see the result. Plain text asks a question. Use `/help` for available commands and `/exit` to leave.

## Mula dalam Bahasa Melayu

Buka Studio dan log masuk dengan akaun yang sama di terminal. Jika projek sudah ada, salin pautan projek dari pelayar dan tampal selepas `buma link`. Untuk projek baharu, jalankan `buma --lang ms` dan cuba arahan berikut.

```text
/new "Kedai Kopi" --template sales
/ask Bagaimana halaman jualan ini disusun?
/build Tambah bahagian waktu operasi di bawah menu.
/diff
```

Semak perubahan dan gunakan `/approve ID` atau `/discard ID` dengan ID sebenar yang dipaparkan. Buka projek dengan `/open`. Simpan suntingan di Studio terlebih dahulu dan muat semula halaman selepas membuat perubahan di terminal. Perintah `buma link --guest` membuka ruang tetamu berasingan yang tidak berkongsi projek dengan tetamu pelayar.

## Projects and accounts

- The app and CLI use independent Studio sessions for the same account. Each command reads saved Studio data. Save browser drafts first and reload an already open tab after applying changes. Terminal commands do not read the current directory or run AI-generated code.
- `buma open connections` opens Studio's AI connection screen. Select the provider there. `buma connections` shows saved connections with the default marked by `*`. Passing an ID to `buma connections ID` changes the Studio default too.
- AI requests go through Studio with saved project context, recent messages and the prompt. A linked ChatGPT plan stays on Studio's plan path. An unavailable selected plan stops the request. Other providers use the connection set up in Studio. Usage limits or charges may apply. Classroom projects keep their assigned policies.
- `buma link --guest` creates a separate, temporary CLI workspace for exploring templates and exports. Sign in with a regular account to share projects and AI settings with the browser. Export guest work before signing out.
- The CLI accepts local HTTP on `127.0.0.1`, `localhost` or `[::1]`. Only enter credentials on a trusted Studio port. No redirects are followed. Passwords and provider keys are never written to the CLI profile.
- A **sensitive Studio session token** is stored with the owner, origin and selected project ID in `~/.buma/session.json`. Keep this file private. The file uses mode 600 on Unix and inherits user profile permissions on Windows. Use a private absolute directory in `BUMA_HOME` for a separate CLI profile. Avoid shared or version-controlled folders.
- `buma logout` revokes the CLI session. If Studio is offline, `buma logout --local` only removes the local file. For automation, use `buma link URL --email EMAIL --password-stdin` with a trusted secret source.

## One-shot commands

| Command | Effect |
| --- | --- |
| `buma status` | Show Studio, account, selected project, revision and model |
| `buma projects` · `buma use "Kedai Kopi"` | List projects or select by unique name, ID or Studio URL |
| `buma new "Portfolio" --template corporate` | Create a project from blank, membership, corporate, sales, shop or system |
| `buma open` · `buma open preview --print` | Open the project or print the preview URL |
| `buma ask "How does checkout work?"` | Ask about this project in learning or assessment mode |
| `buma plan "Add pickup"` · `buma review "Check checkout"` | Request a plan or a code review |
| `buma build "Add pickup"` | Request a proposal for review |
| `buma history` · `buma diff [path]` | Read shared chat history or inspect pending edits |
| `buma approve ID [path ...]` | Apply all proposed files or just the named files, closing the proposal |
| `buma discard ID` · `buma stop ID` · `buma undo ID` | Reject, stop or undo an eligible edit |
| `buma files` · `buma read app.js` · `buma check` | Inspect the revision and saved source or run Studio diagnostics |
| `buma export source.zip` | Download a new source ZIP without overwriting an existing file |

Use `--lang ms` or `--lang en` to set interface hints, starter language and Studio request language. Studio errors may appear in English. Use `--ascii` for the alternative mascot and `--no-color` or `NO_COLOR` to disable colour.

### Edit an existing text file

Use `buma files` to check the current revision. Redirect `buma read` to a new file in a private working directory, edit it, then send the content back. This example assumes revision 3 and a project containing `app.js`.

```sh
buma read app.js > edited.js
# Edit edited.js, then save from a POSIX shell
buma save app.js --revision 3 < edited.js
```

On Windows, run those redirections in Command Prompt, or use `cmd /c "buma save app.js --revision 3 < edited.js"` from PowerShell. A concurrent change blocks the save. Read the new revision and reconcile your edits before retrying.

## Development and verification

```sh
git clone https://github.com/haxhim/Buma-CLI.git
cd Buma-CLI
node bin/buma.mjs --help
npm test
npm run test:pack
```

The cross-platform workflow runs a loopback test server and installs the packed CLI in a temporary directory to exercise the generated command shim. For an additional integration test set `BUMA_STUDIO_DIR` to a trusted, built Studio source directory with its dependencies and `local-dist/app-kit.zip`, then run `npm test`. The test starts an isolated server with Studio's simulated ChatGPT provider. It checks two sessions against the same project, changes from both sides, approval, undo, export and logout.

The line diff implementation and mascot are adapted from BuatanMalaysia AI. See [LICENSE](LICENSE).
