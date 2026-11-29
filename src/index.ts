import express, { type Request, type Response, type NextFunction } from "express";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import archiver from "archiver";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { draftFileMap, type ClipSpec, type DraftSpec, type TextSpec } from "./draft.js";

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";
const MCP_AUTH_TOKEN = process.env.MCP_AUTH_TOKEN;
const PUBLIC_BASE_URL = process.env.PUBLIC_BASE_URL || "";

type StoredDraft = {
  id: string;
  name: string;
  files: Record<string, string>;
  summary: Record<string, unknown>;
  createdAt: number;
};

const drafts = new Map<string, StoredDraft>();
const TTL_MS = 2 * 60 * 60 * 1000;

setInterval(() => {
  const now = Date.now();
  for (const [id, d] of drafts) if (now - d.createdAt > TTL_MS) drafts.delete(id);
}, 10 * 60 * 1000).unref();

function jsonResult(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

function errorResult(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return { content: [{ type: "text" as const, text: `Error: ${message}` }], isError: true };
}

function zipDraft(files: Record<string, string>): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const archive = archiver("zip", { zlib: { level: 9 } });
    const chunks: Buffer[] = [];
    archive.on("data", (c: Buffer) => chunks.push(c));
    archive.on("warning", (err) => console.warn("zip warning:", err));
    archive.on("error", reject);
    archive.on("end", () => resolve(Buffer.concat(chunks)));
    for (const [name, content] of Object.entries(files)) archive.append(content, { name });
    archive.finalize().catch(reject);
  });
}

type CanvasFormat = "phone" | "pc" | "square";

const FORMATS: Record<CanvasFormat, { width: number; height: number; ratio: string }> = {
  phone: { width: 1080, height: 1920, ratio: "9:16" },
  pc: { width: 1920, height: 1080, ratio: "16:9" },
  square: { width: 1080, height: 1080, ratio: "1:1" }
};

/** A draft records the OS it was made on; infer it from the clip paths. */
function detectOs(clips: ClipSpec[]): "windows" | "mac" {
  const p = clips[0]?.path ?? "";
  return /^[A-Za-z]:[\\/]/.test(p) || p.startsWith("\\\\") ? "windows" : "mac";
}

function draftFolderFor(os: "windows" | "mac"): string {
  return os === "windows"
    ? "%LOCALAPPDATA%\\CapCut\\User Data\\Projects\\com.lveditor.draft"
    : "~/Movies/CapCut/User Data/Projects/com.lveditor.draft";
}

function createServer(baseUrl: string): McpServer {
  const server = new McpServer({ name: "capcut-mcp", version: "1.0.0" });

  server.registerTool(
    "create_draft",
    {
      title: "Create a CapCut draft",
      description:
        "Build a CapCut / JianYing project (timeline with clips, optional text overlays and captions) and return a download link for it. " +
        "The clips are referenced by their absolute path on YOUR computer, so pass paths exactly as they exist in CapCut's media (e.g. C:\\Videos\\a.mp4 or /Users/me/Movies/a.mp4). " +
        "The canvas defaults to a phone-shaped 1080x1920 (9:16) project; pass format=\"pc\" for 1920x1080, \"square\", or \"both\" for a 9:16 and a 16:9 copy of the same edit. " +
        "Nothing is uploaded: only the project JSON is generated. Download the .zip, unzip it into CapCut's drafts folder (CapCut desktop on Windows or macOS) and open the project.",
      inputSchema: {
        name: z.string().min(1).describe("Project name shown in CapCut."),
        clips: z
          .array(
            z.object({
              path: z.string().min(1).describe("Absolute path to the video or image on your machine."),
              start: z.number().min(0).optional().describe("Timeline position in seconds. Defaults to right after the previous clip."),
              duration: z.number().positive().optional().describe("How many seconds of the clip to use. Default 5."),
              sourceStart: z.number().min(0).optional().describe("Where in the source file to start, in seconds. Default 0."),
              type: z.enum(["video", "photo"]).optional().describe("Defaults to video."),
              width: z.number().int().positive().optional().describe("Source width in px (used for the media registry). Default 1920."),
              height: z.number().int().positive().optional().describe("Source height in px. Default 1080."),
              volume: z.number().min(0).max(1).optional().describe("Clip volume 0..1. Default 1.")
            })
          )
          .min(1)
          .describe("Ordered list of clips; order defines the timeline order."),
        texts: z
          .array(
            z.object({
              text: z.string().min(1),
              start: z.number().min(0).describe("Start time in seconds."),
              duration: z.number().positive().describe("Duration in seconds."),
              fontSize: z.number().positive().optional().describe("Font size (CapCut units). Default 15."),
              color: z.string().optional().describe('Text color as "#RRGGBB". Default #FFFFFF.'),
              y: z.number().min(-1).max(1).optional().describe("Vertical position: -1 top, 0 center, 1 bottom. Default 0.")
            })
          )
          .optional()
          .describe("Optional text overlays / captions on their own track."),
        format: z
          .enum(["phone", "pc", "square", "both"])
          .optional()
          .describe(
            'output shape: "phone" = 1080x1920 9:16 (default, TikTok/Reels/Shorts), "pc" = 1920x1080 16:9, "square" = 1080x1080 1:1, "both" = a 9:16 and a 16:9 copy of the same edit.'
          ),
        platform: z
          .enum(["auto", "windows", "mac"])
          .optional()
          .describe('Which OS the draft is marked for. "auto" (default) detects it from the clip paths.'),
        width: z.number().int().positive().optional().describe("Canvas width. Overrides format when given together with height."),
        height: z.number().int().positive().optional().describe("Canvas height. Overrides format when given together with width."),
        fps: z.number().int().positive().optional().describe("Timeline frame rate. Default 30."),
        ratio: z.string().optional().describe('Canvas ratio label, e.g. "9:16", "16:9", "1:1". Inferred when omitted.')
      }
    },
    async (args) => {
      try {
        const clips = args.clips as ClipSpec[];
        const texts = (args.texts ?? []) as TextSpec[];
        const os: "windows" | "mac" =
          args.platform && args.platform !== "auto" ? args.platform : detectOs(clips);
        const fps = args.fps ?? 30;

        const hasCustomCanvas = args.width != null && args.height != null;
        const canvases: Array<{ key: string; width: number; height: number; ratio?: string }> = hasCustomCanvas
          ? [{ key: "custom", width: args.width as number, height: args.height as number, ratio: args.ratio }]
          : args.format === "both"
            ? [
                { key: "phone", ...FORMATS.phone },
                { key: "pc", ...FORMATS.pc }
              ]
            : [{ key: args.format ?? "phone", ...FORMATS[(args.format ?? "phone") as CanvasFormat] }];

        const totalSeconds = clips.reduce(
          (max, c, i) =>
            Math.max(max, (c.start ?? clips.slice(0, i).reduce((s, x) => s + (x.duration ?? 5), 0)) + (c.duration ?? 5)),
          0
        );

        const variants = canvases.map((c) => {
          const name =
            canvases.length > 1 ? `${args.name} (${c.key === "phone" ? "9:16 phone" : "16:9 PC"})` : args.name;
          const spec: DraftSpec = { name, width: c.width, height: c.height, fps, ratio: c.ratio, os, clips, texts };
          const id = randomUUID().slice(0, 8);
          const summary = {
            name,
            clips: clips.length,
            texts: texts.length,
            canvas: `${c.width}x${c.height} @${fps}fps`,
            durationSeconds: Math.round(totalSeconds * 100) / 100
          };
          drafts.set(id, { id, name, files: draftFileMap(spec), summary, createdAt: Date.now() });
          return { format: c.key, draftId: id, summary, downloadUrl: `${baseUrl}/download/${id}` };
        });

        const first = variants[0];
        return jsonResult({
          ok: true,
          draftId: first.draftId,
          summary: first.summary,
          downloadUrl: first.downloadUrl,
          ...(variants.length > 1 ? { variants } : {}),
          platform: os,
          folderName: first.summary.name.replace(/[^\w\- ]+/g, "").trim() || "CapCut Draft",
          nextSteps: [
            "Download and unzip the file.",
            `Move the unzipped folder into CapCut's drafts folder (${os === "windows" ? "Windows" : "macOS"}):`,
            `  ${draftFolderFor(os)}`,
            "Open CapCut on that computer and the project appears in your drafts list.",
            "The timeline references the media at the exact paths you passed - keep those files where they are.",
            "CapCut on phones cannot open a generated draft folder; export the video on the computer instead."
          ],
          note: "Link expires in about 2 hours. Draft formats change between CapCut versions; if a version refuses the project, open and re-save a project in that version first and tell me."
        });
      } catch (e) {
        return errorResult(e);
      }
    }
  );

  server.registerTool(
    "list_drafts",
    {
      title: "List drafts created in this session",
      description: "List CapCut drafts built through this server since it started (with download links).",
      inputSchema: {}
    },
    async () => {
      const list = [...drafts.values()].map((d) => ({
        draftId: d.id,
        ...d.summary,
        downloadUrl: `${baseUrl}/download/${d.id}`
      }));
      return jsonResult({ count: list.length, drafts: list });
    }
  );

  server.registerTool(
    "delete_draft",
    {
      title: "Delete a draft from this server",
      description: "Remove a previously generated draft so its download link stops working.",
      inputSchema: { draftId: z.string().min(1).describe("Draft id returned by create_draft.") }
    },
    async ({ draftId }) => {
      const existed = drafts.delete(draftId);
      return jsonResult({ ok: existed, draftId });
    }
  );

  return server;
}

function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!MCP_AUTH_TOKEN) return next();
  const auth = req.headers.authorization;
  const queryToken = typeof req.query.token === "string" ? req.query.token : undefined;
  if (auth === `Bearer ${MCP_AUTH_TOKEN}` || queryToken === MCP_AUTH_TOKEN) return next();
  res
    .status(401)
    .set("WWW-Authenticate", 'Bearer error="invalid_token"')
    .json({ jsonrpc: "2.0", error: { code: -32001, message: "Unauthorized: missing or invalid bearer token" }, id: null });
}

function baseUrlFor(req: Request): string {
  if (PUBLIC_BASE_URL) return PUBLIC_BASE_URL.replace(/\/$/, "");
  const proto = (req.headers["x-forwarded-proto"] as string) || req.protocol || "https";
  const host = req.headers["x-forwarded-host"] || req.headers.host;
  return `${proto}://${host}`;
}

async function handleMcp(req: Request, res: Response) {
  const server = createServer(baseUrlFor(req));
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on("close", () => {
    transport.close().catch(() => {});
    server.close().catch(() => {});
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (error) {
    console.error("MCP error:", error);
    if (!res.headersSent) {
      res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null });
    }
  }
}

const app = express();
app.use(express.json({ limit: "2mb" }));

app.get("/healthz", (_req, res) => {
  res.status(200).json({ ok: true, name: "capcut-mcp", drafts: drafts.size });
});

app.get("/download/:id", (req: Request, res: Response) => {
  const draft = drafts.get(req.params.id);
  if (!draft) {
    res.status(404).json({ error: "Draft not found or expired" });
    return;
  }
  const safe = (draft.name || "capcut-draft").replace(/[^\w\- ]+/g, "").trim() || "capcut-draft";
  res.setHeader("Content-Type", "application/zip");
  res.setHeader("Content-Disposition", `attachment; filename="${safe}.zip"`);
  zipDraft(draft.files)
    .then((buf) => res.send(buf))
    .catch((e) => {
      console.error("zip failed:", e);
      if (!res.headersSent) res.status(500).json({ error: "Failed to package draft" });
    });
});

app.post("/mcp", requireAuth, handleMcp);
app.get("/mcp", requireAuth, handleMcp);
app.delete("/mcp", requireAuth, handleMcp);

app.listen(PORT, HOST, () => {
  console.log(`capcut-mcp listening on http://${HOST}:${PORT} (MCP: /mcp)`);
});
