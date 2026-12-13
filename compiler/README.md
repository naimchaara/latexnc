# LaTeXNC Fast Private Compiler (Free on Hugging Face Spaces)

Deploy your own dedicated, high-speed (1–3 s) TeX Live compiler shared securely by all LaTeXNC users through your Cloudflare Worker (`POST /api/compile`).

## 1. Deploy for free on Hugging Face Spaces (2 vCPU / 16 GB RAM)
1. Create a new **Space** at [huggingface.co/new-space](https://huggingface.co/new-space):
   - **SDK**: `Docker` (Blank)
   - **Hardware**: `CPU basic · 2 vCPU · 16 GB` (Free)
   - **Visibility**: `Public` (safe — `/builds/sync` is locked behind `COMPILER_API_KEY`) or `Private`.
2. Upload `Dockerfile` and `server.mjs` from this `compiler/` folder into the Space.
3. In the Space's **Settings → Variables and secrets**, add a **New secret**:
   - Name: `COMPILER_API_KEY`
   - Value: a random 32+ char key (e.g. generated with `openssl rand -hex 32`).
4. Wait ~3 minutes for the Docker build to finish, then note your Space URL:
   `https://<your-hf-username>-<space-name>.hf.space`

## 2. Connect to your Cloudflare Worker
In PowerShell inside `worker/`:
```powershell
$npx = 'C:\Users\naimc\AppData\Local\Programs\nodejs\npx.cmd'
'https://<your-hf-username>-<space-name>.hf.space' | & $npx wrangler secret put COMPILER_URL
'<SAME_COMPILER_API_KEY>' | & $npx wrangler secret put COMPILER_API_KEY
```
That's it! Every user of LaTeXNC will automatically compile via your fast private TeX Live server, with automatic fallback to `latex.ytotech.com` and GitHub Actions TeX Live if ever unavailable.
