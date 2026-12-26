# LaTeXNC Fast Private Compiler (Docker — Render / HF Spaces / VPS)

Deploy a dedicated TeX Live compiler (`direct-pdflatex` with warm per-user build cache and OOM-safe serial queue) shared securely by LaTeXNC users through your Cloudflare Worker (`POST /api/compile`).

## 1. Deploy the Docker container

You can deploy `compiler/Dockerfile` + `compiler/server.mjs` on **Render** (Docker Web Service, root directory `compiler`), **Hugging Face Spaces** (Docker SDK), **Fly.io**, or any VPS:

1. Point your Docker host at the `compiler/` directory.
2. Configure the required secret environment variable:
   - `COMPILER_API_KEY`: random 32+ character secret (e.g. `openssl rand -hex 32`).
   - `PORT`: automatically injected by Render/Fly (defaults to `7860`).
3. Verify the health endpoint once live:
   ```bash
   curl https://<your-compiler-host>/health
   # {"ok":true,"service":"latexnc-compiler","engine":"direct-pdflatex","authConfigured":true,...}
   ```

## 2. Connect to your Cloudflare Worker

Inside `worker/`:

```bash
npx wrangler secret put COMPILER_URL      # https://<your-compiler-host>
npx wrangler secret put COMPILER_API_KEY  # exact same key as the container
```

## 3. Built-in Compiler Security Controls

- Fail-closed Bearer token authentication (`timingSafeEqual`, minimum 16 chars) on `POST /builds/sync`.
- Runs as non-root `USER node` with `pdflatex -no-shell-escape -no-parse-first-line` and `openin_any=p` / `openout_any=p`.
- Client-uploaded `.bcf`/`.aux`/build artifacts are discarded; every `biber` (`<bcf:datasource>`) and `bibtex` (`\bibdata`/`\bibstyle`) reference is strictly validated to stay inside the isolated per-user working directory (blocking local file disclosure and SSRF).
- Per-user HMAC-isolated LRU cache directories (`X-LaTeXNC-User-Id` injected by the authenticated Worker) and serial queue (`MAX_QUEUE_LEN = 12`) with request timeouts.
