# capcut-mcp

A remote (URL) **MCP server** hosted on **Render** that lets **Claude** control your **Render** services (list/get, deploys, restart, suspend, resume) via the Render API.

- **MCP endpoint:** `https://<your-service>.onrender.com/mcp` (Streamable HTTP)
- **Health check:** `https://<your-service>.onrender.com/healthz`
- **Suggested Render service name:** `capcut-mcp`

> This is a custom wrapper (option C) that you host and own. If you just need Render control without hosting anything yourself, you can instead connect Claude directly to Render’s official MCP server at `https://mcp.render.com/mcp` with a Render API key.

## Tools exposed

| Tool | What it does | Mutating? |
| --- | --- | --- |
| `list_services` | List services accessible by the API key | no |
| `get_service` | Get details for a service (`srv-...`) | no |
| `list_deploys` | List deploys for a service | no |
| `get_deploy` | Get a specific deploy (`dep-...`) | no |
| `trigger_deploy` | Trigger a new deploy (optional `clearCache`) | **yes** |
| `restart_service` | Restart a service (not for cron jobs) | **yes** |
| `suspend_service` | Suspend a service (stops running/serving) | **yes** |
| `resume_service` | Resume a suspended service (may incur charges) | **yes** |

## Prerequisites

- A **Render** account and a **Render API key** (Dashboard → Account Settings → API Keys).
- A **GitHub** account/repo (private is fine) **or** a Docker Hub image.
- **Claude** (Claude Code / Claude Desktop) as the MCP client.

## 1) Put this code in GitHub

```bash
# from this folder
git init
git add .
git commit -m "Initial capcut-mcp server"

# create an empty private repo on GitHub, then:
git remote add origin https://github.com/<your-user>/<your-repo>.git
git branch -M main
git push -u origin main
```

(Use SSH if you prefer: `git@github.com:<your-user>/<your-repo>.git`.)

## 2) Deploy on Render (from GitHub)

1. In Render, connect your **GitHub** account (Account/Workspace settings → Git providers) if not already connected. For a private repo, grant Render access to it during the GitHub App install.
2. **New +** → **Web Service** → select the GitHub repo.
3. Settings (or let `render.yaml`/defaults guide you):
   - **Name:** `capcut-mcp` (recommended)
   - **Runtime:** Node
   - **Build command:** `npm install --no-audit --no-fund && npm run build`
   - **Start command:** `npm start`
   - **Health check path:** `/healthz`
4. **Environment variables** (add as secrets):
   - `RENDER_API_KEY` = your Render API key (required)
   - `MCP_AUTH_TOKEN` = a long random secret (recommended; Claude must send it)
   - `NODE_ENV` = `production`
5. Deploy. Your MCP URL will be: `https://capcut-mcp.onrender.com/mcp` (or your chosen name).

> Render requires the app to bind to `0.0.0.0` and `$PORT` (this server does). For reliable remote control, prefer an always-on instance (free tiers may spin down/cold start).

### Alternative: deploy from a Docker image (no Git provider)

```bash
# build and push to Docker Hub
docker build -t <dockerhub-user>/capcut-mcp:latest .
docker push <dockerhub-user>/capcut-mcp:latest
```
Then create a Render **Web Service** from an existing image, set the same env vars, and ensure it listens on `$PORT` with health check `/healthz`.

## 3) Connect Claude to your MCP URL

### Claude Code

```bash
claude mcp add --transport http capcut-mcp https://capcut-mcp.onrender.com/mcp --header "Authorization: Bearer <MCP_AUTH_TOKEN>"
```

Replace the URL/name if different, and `<MCP_AUTH_TOKEN>` with the value you set on Render. (If you left `MCP_AUTH_TOKEN` unset, omit the `--header`.)

### Claude Desktop

Add a remote MCP server pointing to:
- **URL:** `https://capcut-mcp.onrender.com/mcp`
- **Header:** `Authorization: Bearer <MCP_AUTH_TOKEN>`

(Exact UI varies by version; use the remote/HTTP MCP server option and include the auth header.)

### Verify

Ask Claude: “List tools from capcut-mcp” then “List my Render services” (calls `list_services`). Start with read-only tools before running mutating actions (`trigger_deploy`, `restart_service`, `suspend_service`, `resume_service`). Claude should confirm before mutating actions.

## Local development

```bash
cp .env.example .env   # fill in RENDER_API_KEY (and optionally MCP_AUTH_TOKEN)
npm install
npm run dev            # or: npm run build && npm start
# MCP: http://localhost:3000/mcp   Health: http://localhost:3000/healthz
```

## Security notes

- **Never commit secrets.** Keep `RENDER_API_KEY` and `MCP_AUTH_TOKEN` in Render env vars / local `.env` (gitignored).
- `MCP_AUTH_TOKEN` protects your public MCP URL; use a strong random value.
- The Render API key grants access to your Render account/resources—treat tool outputs and access carefully.
- Mutating tools change real infrastructure; confirm intent before use.
