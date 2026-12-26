# LaTeXNC Isolated Copilot Agent (`@microsoft/copilot-sdk` 2.0)

Multi-tenant AI agent server that lets every LaTeXNC user run **GitHub Copilot** (Copilot Free, GitHub Student/Education, Pro, Pro+) with their own model selector (**Claude, GPT, Gemini, Auto**) using their existing GitHub OAuth session token — at **zero API cost** to the site owner.

## Security Architecture

- **Separate container from `compiler/`**: `pdflatex`/`biber` never share a container or memory space with users' OAuth tokens.
- **Zero OS/shell tools**: initializes `CopilotClient` with `mode: "empty"`, `useLoggedInUser: false`, `availableTools: []`, and explicit `denied-by-rules` permission handler.
- **Zero persistence**: user tokens and prompts are never logged or written to disk; sessions disconnect immediately after each turn.
- **Worker-only access**: `/ai/models` and `/ai/chat` require `Authorization: Bearer <AI_AGENT_API_KEY>` (constant-time verified).

## 1. Deploy for free on Render (Docker Web Service)

1. In [Render Dashboard](https://dashboard.render.com/), click **New + → Web Service** and connect your `latexnc` GitHub repository.
2. Configure:
   - **Name**: `latexnc-ai-agent`
   - **Region**: Frankfurt (EU Central)
   - **Runtime**: `Docker`
   - **Root Directory**: `ai-agent`
   - **Instance Type**: `Free` (512 MB RAM)
3. Add the secret environment variable:
   - `AI_AGENT_API_KEY`: generate a random 32+ char hex key (e.g. `openssl rand -hex 32`).
4. Deploy and check `https://latexnc-ai-agent.onrender.com/health`:
   ```json
   {"ok":true,"service":"latexnc-ai-agent","sdk":"@microsoft/copilot-sdk","authConfigured":true,"activeSessions":0}
   ```

## 2. Connect to your Cloudflare Worker

Inside `worker/`:

```bash
npx wrangler secret put AI_AGENT_URL      # https://latexnc-ai-agent.onrender.com
npx wrangler secret put AI_AGENT_API_KEY  # exact same secret as Render
```

Users can also connect personal API keys (**Google Gemini API** — free AI Studio tier, **OpenAI**, **Anthropic**, or **GitHub Models**) directly through the Cloudflare Worker with zero extra server required.
