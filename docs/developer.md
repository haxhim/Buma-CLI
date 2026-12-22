# Developer Mode

Use a terminal in a project folder you trust. The CLI runs on Node.js 24 on macOS, Linux and Windows. Studio is optional in this mode.

```sh
cd my-shop
buma dev
```

Try a concrete request.

> Look at the checkout tests. Find out why the total is wrong, make a small fix, and run the test again.

Buma selects files and proposes edits. Review the diff for each file. It shows the exact command before running a test, installing dependencies, invoking Git or opening an SSH connection. Reject a proposal with Enter. A command can change files outside the current project and send data over the network. Only approve commands you understand.

## Connect a model

Use the terminal's environment or a secret manager. Never put a real key in chat, a repository, a command argument or an MCP configuration. Buma does not load a project's `.env`. Set `BUMA_PROVIDER` and `BUMA_MODEL` or choose them in the CLI. The default provider is `buma`. With a configured key, enter `/models` and pick a model that supports tools.

| Provider | Key variable | Connection |
| --- | --- | --- |
| `buma` | `BUMA_API_KEY` | Buma AI gateway |
| `openai` | `OPENAI_API_KEY` | OpenAI Chat Completions |
| `anthropic` | `ANTHROPIC_API_KEY` | Anthropic Messages |
| `deepseek` | `DEEPSEEK_API_KEY` | DeepSeek |
| `openrouter` | `OPENROUTER_API_KEY` | OpenRouter |
| `groq` | `GROQ_API_KEY` | Groq |
| `mistral` | `MISTRAL_API_KEY` | Mistral |
| `custom` | `BUMA_CUSTOM_API_KEY` if required | `BUMA_BASE_URL` including the path, usually `/v1` |

With a Buma key already set, try `buma dev --provider buma --model bm-balanced` if that model is available on your account. For a local OpenAI-compatible server with tools, use the example below. Pick a loaded model with `/models` or enter `/model model-id`.

| Shell | Set the base URL for this terminal |
| --- | --- |
| macOS or Linux | `export BUMA_BASE_URL=http://127.0.0.1:1234/v1` |
| PowerShell | `$env:BUMA_BASE_URL = 'http://127.0.0.1:1234/v1'` |
| Command Prompt | `set BUMA_BASE_URL=http://127.0.0.1:1234/v1` |

Run `buma dev --provider custom`. Remote endpoints require HTTPS. Some compatible servers omit the model list or lack tools, vision or the requested context size. Choose a compatible model. Developer Mode uses its own credentials. Eligible linked ChatGPT plans stay in Studio Mode.

## Work in a session

| Input | What happens |
| --- | --- |
| `/provider deepseek` then `/models` | Switch connection and start fresh history on a provider change. |
| `/plan Add a pickup option` or `/review checkout` | Ask for a plan or code review with only read-only file tools for that turn. |
| `/undo` | Review and reverse the last approved file edit. Up to 12 edits stay in memory until you exit. Changed files, terminal commands and external actions are excluded. |
| `/skills` | Show the names of installed personal and plugin skills. |
| `/tools` | List the tools available to the current assistant. |
| `/mini Check UI validation \| Check pricing logic` | Start two independent Mini Sub Buma investigations. Type a plain vertical bar between tasks. |
| `/search Node.js test runner` | Search through your selected web search service. |
| `/mcp` then `/mcp browser` | List configured servers, then inspect one server's tools. |
| `/image "design v2.png" Review the form` | Send a project image up to 4 MiB to a compatible vision model. |
| `/run git status --short` | Review and run a shell command directly. |
| `/memory` | Read project guidance from `BUMA.md` in the current folder. |
| `/sessions` and `/resume` | List saved sessions and load the latest one, or pass an ID. |
| `/new` | Start a fresh conversation. |
| `/clear` | Clear the screen and show the mascot again. |
| `/exit` | End the session and stop managed servers. |

In prompts you can request Git branches, commits, pull requests with `gh`, Docker workflows, remote work with SSH or a project scaffold. The relevant programs and login must be available on the host. Commands run in the current folder with a reduced environment and no interactive input. The normal command timeout is two minutes. For a development server, ask Buma to use `start_server`, check `server_status` and run `stop_server` when done. Use a foreground process and bind it to loopback. A session can manage up to three servers. Detached daemons or services created by a command have their own lifetime.

For CI and scripts use `buma dev --read-only --no-save "Review the error handling"`. A non-interactive terminal cannot approve commands or file writes. A model request still sends context and can incur charges. Prompts and final answers from interactive sessions are stored under `~/.buma/sessions` by workspace. `--no-save` disables saving. `buma dev --resume` reopens the most recent saved conversation in this folder. The CLI keeps up to eight recent exchanges, with length limits. Review outputs for sensitive information. The CLI filters common secrets but cannot identify every private string.

## Mini Sub Buma

Enter `/mini Check the API response | Find the failing tests | Trace the checkout total`. Review the tasks before approving. Each agent uses the current provider and model, with an independent conversation, the same project guidance and read-only file tools. Children cannot edit files, execute commands, use MCP, call other children or search the web. The parent can combine their findings and propose changes. Each task consumes its own model requests. A group can have one to four tasks. If one fails you still receive the remaining reports.

The parent can take up to 20 model steps and 48 tool calls per task. Each child has up to six steps and twelve tool calls. A limit stops the run for review.

## Web search

Configure one service below. Search sends the approved query directly to that service. Results include titles, snippets and links. A model can request a search during a task and use the returned sources. Treat external results as untrusted.

| Service | Setting |
| --- | --- |
| [Brave Search](https://api-dashboard.search.brave.com/documentation/services/web-search) | `BRAVE_SEARCH_API_KEY` |
| [Tavily](https://docs.tavily.com/documentation/api-reference/endpoint/search) | `TAVILY_API_KEY` |
| [SearXNG](https://docs.searxng.org/dev/search_api.html) | `SEARXNG_URL` such as `http://127.0.0.1:8080/search` on a server with JSON enabled |

When several are present, choose `BUMA_SEARCH_PROVIDER` as `brave`, `tavily` or `searxng`. The default order is Brave, Tavily, then SearXNG. Provider billing is separate from model usage. The CLI never tries a different search service on failure.

## MCP tools

Save the following as `~/.buma/mcp.json` or `%USERPROFILE%\.buma\mcp.json`. A private, absolute `BUMA_HOME` changes the profile directory. Configure servers there, outside the project. Replace the sample paths and hosts before connecting.

```json
{
  "mcpServers": {
    "browser": {
      "command": "node",
      "args": ["/absolute/path/to/installed/playwright-mcp/cli.js", "--isolated"]
    },
    "docs": {
      "url": "https://example.org/mcp",
      "bearerEnv": "DOCS_MCP_TOKEN"
    }
  }
}
```

For browser testing, install a trusted [Playwright MCP server](https://github.com/microsoft/playwright-mcp) separately. Point the example at its installed executable script. On Windows, use forward slashes in JSON paths, for example `C:/Tools/browser/cli.js`. Run `/mcp browser`, review the executable and arguments, and approve discovery. Then ask Buma to open a local preview and inspect the form labels. You review each tool and its input before it runs. A server runs with your local user permissions and may access resources outside this project.

The client supports MCP tool discovery and calls over newline-delimited stdio and Streamable HTTP, including JSON and SSE replies. HTTP servers require HTTPS or loopback HTTP. Optional bearer credentials come from the environment. For stdio, `env` is an optional array of environment variable **names** to pass in addition to basic system variables. Use a native executable for `command`. Responses are text or structured JSON with size and time limits. This client does not implement MCP OAuth, prompts, resources, sampling or the legacy SSE transport.

## Skills, plugins and hooks

Place a personal skill in `~/.buma/skills/review/SKILL.md`. Ask Buma to use the review skill. It asks before reading its contents into the model. Each directory in `~/.buma/plugins` can group a `skills` directory, `mcp.json` and `hooks.json`. For example, the skill `plugins/team/skills/review/SKILL.md` is named `team.review`. Use letters, digits, underscores and hyphens in directory names. Restart the session to load configuration changes.

A profile-level `hooks.json` can run local checks. Each rule needs an absolute executable path and may include arguments and a tool filter. Use an executable you control.

```json
{
  "beforeTool": [
    { "tool": "run_command", "command": "/opt/my-tools/preflight", "args": [] }
  ],
  "afterTool": [
    { "tool": "edit_file", "command": "/opt/my-tools/notify", "args": ["edited"] }
  ]
}
```

Buma asks before each hook. Hooks receive `BUMA_EVENT`, `BUMA_TOOL` and `BUMA_STATUS` through a reduced environment. They have twelve seconds to finish. A declined or failed preflight blocks the tool. A failed post-action hook cannot undo an action.

## Batas penggunaan

Gunakan `buma dev --lang ms` untuk Mod Pembangun dalam Bahasa Melayu. Mulakan di folder projek, pilih pembekal dan model, kemudian terangkan tugasan. Buma boleh menghantar kandungan fail kepada penyedia AI. Semak beza kod, arahan terminal, pelayan MCP dan carian sebelum memberi izin. Untuk projek yang disimpan dalam Studio atau sambungan pelan ChatGPT tempatan, guna `buma studio --lang ms`.
