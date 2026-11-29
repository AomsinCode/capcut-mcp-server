# capcut-mcp

A hosted (URL) **MCP server** that lets **Claude** build **CapCut / JianYing projects** — timeline of clips, text overlays and captions — and hand you a downloadable draft you open in CapCut.

- **MCP endpoint:** `https://<your-service>.onrender.com/mcp` (Streamable HTTP)
- **Health:** `https://<your-service>.onrender.com/healthz`
- **Runs on:** Render (free plan is fine, it sleeps when idle)

> CapCut has no public editing API and no official MCP server. Like every community CapCut server, this one writes the project files CapCut itself reads (a "draft") instead of driving the app. CapCut does the rendering; nothing is uploaded anywhere.

## Tools

| Tool | What it does |
| --- | --- |
| `create_draft` | Build a draft from an ordered list of clips (paths on your computer) + optional text/captions, in a phone (9:16), PC (16:9), square or both format. Returns a `.zip` download link. |
| `list_drafts` | List drafts created since the server started, with download links. |
| `delete_draft` | Remove a generated draft so its link stops working. |

Download links expire after ~2 hours; the zips live in memory only.

## How you use it

1. Ask Claude to build an edit, e.g. *"make a 9:16 draft from C:\Videos\a.mp4 and C:\Videos\b.mp4, first 3s of each, title 'My Trip' at the top for 2s"*.
2. Download the zip from the link Claude returns and unzip it.
3. Move the unzipped folder into CapCut's drafts folder:
   - **Windows:** `%LOCALAPPDATA%\CapCut\User Data\Projects\com.lveditor.draft`
   - **macOS:** `~/Movies/CapCut/User Data/Projects/com.lveditor.draft`
4. Open CapCut — the project is in your drafts, fully editable.

The draft references your media at the exact absolute paths you passed, so keep those files where they are. (Nothing is copied into the draft.)

### Phone and PC sizes

`create_draft` takes a `format`:

| `format` | Canvas | Use it for |
| --- | --- | --- |
| `phone` (default) | 1080 × 1920, 9:16 | TikTok, Reels, Shorts, phone viewing |
| `pc` | 1920 × 1080, 16:9 | YouTube, a PC screen, presentations |
| `square` | 1080 × 1080, 1:1 | Feed posts |
| `both` | one 9:16 and one 16:9 copy | the same edit for phone and PC |

Passing `width` + `height` overrides `format`. The draft also records whether it came from Windows or macOS — that is auto-detected from your clip paths (`C:/…` → Windows, `/Users/…` → macOS) unless you pass `platform`.

**About the CapCut phone app:** drafts are a desktop format. CapCut mobile keeps projects in a sandboxed app folder and has no import for a draft folder, so a generated project opens in CapCut on Windows or macOS. The `phone` format still matters there: 1080 × 1920 is what makes the finished export look right on a phone.

## Deploy on Render

Repo is already wired for Render:

- **Build:** `npm install --no-audit --no-fund && npm run build`
- **Start:** `npm start`
- **Health check:** `/healthz`
- **Env vars:**
  - `MCP_AUTH_TOKEN` — required by clients as `Authorization: Bearer <token>` (or `?token=<token>` on the URL)
  - `PUBLIC_BASE_URL` — optional, forces the base URL used in download links

## Connect Claude

```bash
claude mcp add --transport http capcut-mcp https://<your-service>.onrender.com/mcp --header "Authorization: Bearer <MCP_AUTH_TOKEN>"
```

Clients that only accept a URL can use `https://<your-service>.onrender.com/mcp?token=<MCP_AUTH_TOKEN>`.

## Limitations (honest ones)

- **No rendering:** CapCut still exports the video; this builds the editable project.
- **Draft formats drift:** CapCut changes its schema between versions. Drafts are generated against the modern layout (CapCut 9.x markers) and validated with `capcut-cli lint`; if a specific CapCut build refuses the project, open + re-save one project made by that build first, then regenerate.
- **No phone install:** CapCut mobile has no draft import, so projects are installed on CapCut desktop.
- **Free plan sleeps:** first request after idle takes ~30–60s.

Not affiliated with ByteDance.
