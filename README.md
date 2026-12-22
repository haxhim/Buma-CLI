# Buma-CLI

[![Verify Buma CLI](https://github.com/haxhim/Buma-CLI/actions/workflows/verify.yml/badge.svg)](https://github.com/haxhim/Buma-CLI/actions/workflows/verify.yml)

Run `buma` in Terminal, PowerShell or Command Prompt. Pick a mode by number, or go straight to the workspace you need.

| Mode | Start | Best for |
| --- | --- | --- |
| 1 · Studio | `buma studio` | Create a website from a template, review AI changes, preview and publish through your local [Buma Studio](https://github.com/haxhim/BuatanMalaysia-AI). |
| 2 · Developer | `buma dev` | Work on files in the current directory, run tests and use your choice of AI provider. Works independently of Studio. |

## Install or upgrade

Use Node.js 24 with npm on macOS, Linux or Windows. The package has no runtime dependencies.

```sh
npm install -g https://github.com/haxhim/Buma-CLI/archive/refs/tags/v1.0.1.tar.gz
buma --version
buma
```

## Discover commands as you type

Type `/` at the mode picker or in either workspace. Type more letters to narrow the list. For example, `/mo` shows `/model` and `/models` in Developer Mode. Use ↑ and ↓ to move, Tab to fill the command and Enter to submit. Enter on a partial name fills it first. Esc hides the list and keeps your text.

Buma blinks when the prompt is ready. A small animated status line tracks work and pauses for input. Use `buma --no-motion` or set `BUMA_NO_MOTION=1` for a still prompt. Suggestions still work with motion off.

## Developer Mode

From your project folder, run `buma dev`. Supply the API key through your environment, choose a provider with `/provider` and a model with `/models`. For example, with `DEEPSEEK_API_KEY` configured, run `buma dev --provider deepseek`. Buma AI, OpenAI, Anthropic, DeepSeek, OpenRouter, Groq, Mistral and OpenAI-compatible servers are supported. Use a model with tool calling.

Try asking “Find the failing test, fix the calculation and rerun it.” Check the proposed changes and commands before approving. Shell commands run with your local user privileges. Use `buma dev --read-only` for an inspection session.

- `/mini Trace checkout | Check the tax tests` starts two independent, read-only **Mini Sub Buma** agents.
- `/search Node.js test runner` searches with Brave, Tavily or your own SearXNG server after configuration.
- `/mcp` lists your configured MCP servers. `/mcp browser` discovers tools on a server named `browser`.
- `/clear` restores the home screen. `/help` shows the commands for this mode.

See the [Developer Mode guide](docs/developer.md) for provider settings, project memory, permissions, sessions, browser testing, web search, MCP, skills, plugins and hooks.

## Studio Mode

Start your local Studio and sign in to a Studio account in the browser. For personal ChatGPT connections use the address with `127.0.0.1`.

1. Type `buma studio` and answer `y` to allow access to your local Studio for this session. Enter or `n` cancels before Buma reads your profile.
2. Choose **Sign in to Studio**. Press Enter for the suggested address or paste your Studio project link. Use the same account as the app.
3. Pick a project by number or choose **Create a project**. Try asking “What does this project do?” To request an edit, select **Edit project with AI**, explain the change, then review it before deciding whether to save.

Type `clear`, `/clear` or `cls` inside Buma to clear the visible screen and bring back the mascot, the project and the menu. This keeps your session, chat and pending changes. Type `menu` to see the choices again without clearing the screen. Choose `0` to go back, or to exit from the main menu.

Use `buma help` for a quick start and `buma help all` for the command reference. Slash commands and one-shot scripts are still available.

## Mula dalam Bahasa Melayu

Taip `/` untuk lihat pilihan arahan. Gunakan ↑ dan ↓ untuk memilih, Tab untuk melengkapkan arahan, Enter untuk menghantar dan Esc untuk menutup senarai. Jalankan `buma --lang ms --no-motion` jika mahu matikan animasi.

Taip `buma --lang ms` dan pilih **1** untuk Studio atau **2** untuk folder kod semasa. Dalam Mod Pembangun, gunakan `/provider` dan `/models` untuk memilih AI. Lihat [panduan Mod Pembangun](docs/developer.md) untuk sambungan tambahan.

Untuk bekerja dengan projek Studio, ikut langkah ini.

1. Buka Studio. Taip `buma studio --lang ms` dalam terminal dan jawab `ya` untuk membenarkan sambungan.
2. Pilih **Log masuk ke Studio**. Tekan Enter untuk guna alamat yang dicadangkan atau tampal pautan projek. Log masuk dengan akaun Studio yang sama.
3. Pilih projek dengan nombor. Taip soalan seperti “Apa fungsi projek ini?” atau pilih **Ubah projek dengan AI** dan tulis “Tambah butang WhatsApp di halaman utama.”
4. Pilih **Lihat perubahan**. Pilih **Simpan** jika setuju atau **Tolak** untuk kekalkan kod asal.

Taip `clear` untuk bersihkan skrin dan kembali ke menu utama dengan projek yang sama. Taip `menu` untuk lihat pilihan tanpa membersihkan skrin. Tekan `0` untuk kembali atau keluar dari menu utama.

## Studio projects and accounts

- The app and CLI use independent Studio sessions for the same account. Each command reads saved Studio data. Save browser drafts first and reload an already open tab after applying changes. Use Developer Mode to work with the current directory.
- `buma open connections` opens Studio's AI connection screen. Select the provider there. `buma connections` shows saved connections with the default marked by `*`. Passing an ID to `buma connections ID` changes the Studio default too.
- AI requests go through Studio with saved project context, recent messages and the prompt. A linked ChatGPT plan stays on Studio's plan path. An unavailable selected plan stops the request. Other providers use the connection set up in Studio. Usage limits or charges may apply. Classroom projects keep their assigned policies.
- `buma link --guest` creates a separate, temporary CLI workspace for exploring templates and exports. Sign in with a regular account to share projects and AI settings with the browser. Export guest work before signing out.
- The CLI accepts local HTTP on `127.0.0.1`, `localhost` or `[::1]`. Only enter credentials on a trusted Studio port. No redirects are followed. Passwords and provider keys are never written to the CLI profile.
- A **sensitive Studio session token** is stored with the owner, origin and selected project ID in `~/.buma/session.json`. Keep this file private. The file uses mode 600 on Unix and inherits user profile permissions on Windows. Use a private absolute directory in `BUMA_HOME` for a separate CLI profile. Avoid shared or version-controlled folders.
- `buma logout` revokes the CLI session. If Studio is offline, `buma logout --local` only removes the local file. For automation, use `buma link URL --email EMAIL --password-stdin` with a trusted secret source.

## Studio commands

| Command | Effect |
| --- | --- |
| `buma status` | Show Studio, account, selected project, revision and model |
| `buma projects` · `buma use "Kedai Kopi"` | List projects or select by unique name, ID or Studio URL |
| `buma templates` | List built-in starters and saved templates when connected |
| `buma new "My shop" --template saved:ID` | Start a project from a saved template |
| `buma preview --print` | Print the current Studio preview URL |
| `buma deploy` | Review the local Studio target and saved project revision before publishing |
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

The cross-platform workflow runs temporary loopback AI and MCP test servers and installs the packed CLI in a temporary directory to exercise the generated command shim. For an additional integration test set `BUMA_STUDIO_DIR` to a trusted, built Studio source directory with its dependencies and `local-dist/app-kit.zip`, then run `npm test`. The test starts an isolated server with Studio's simulated ChatGPT provider. It checks two sessions against the same project, changes from both sides, approval, undo, export, template cloning, publishing and logout.

The line diff implementation and mascot are adapted from BuatanMalaysia AI. See [LICENSE](LICENSE).
