import express, { type Request, type Response, type NextFunction } from "express";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  getDeploy,
  getService,
  listDeploys,
  listServices,
  restartService,
  resumeService,
  suspendService,
  triggerDeploy
} from "./render-api.js";

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";
const MCP_AUTH_TOKEN = process.env.MCP_AUTH_TOKEN;

function jsonResult(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }]
  };
}

function errorResult(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return {
    content: [{ type: "text" as const, text: `Error: ${message}` }],
    isError: true
  };
}

function createServer(): McpServer {
  const server = new McpServer({
    name: "capcut-mcp",
    version: "0.1.0"
  });

  server.registerTool(
    "list_services",
    {
      title: "List Render services",
      description:
        "List services in your Render account/workspaces accessible by the configured RENDER_API_KEY. Returns service summaries including id, name, type, and status-related fields.",
      inputSchema: {
        limit: z.number().int().min(1).max(100).optional().describe("Max services to return (Render default applies if omitted)."),
        cursor: z.string().optional().describe("Pagination cursor from a previous response."),
        name: z.string().optional().describe("Filter by service name."),
        type: z
          .string()
          .optional()
          .describe("Filter by service type (e.g. web_service, static_site, private_service, background_worker, cron_job).")
      }
    },
    async (args) => {
      try {
        const data = await listServices(args);
        return jsonResult(data);
      } catch (e) {
        return errorResult(e);
      }
    }
  );

  server.registerTool(
    "get_service",
    {
      title: "Get Render service",
      description: "Get details for a specific Render service by service ID.",
      inputSchema: {
        serviceId: z.string().min(1).describe("The Render service ID (e.g. srv-...).")
      }
    },
    async ({ serviceId }) => {
      try {
        const data = await getService(serviceId);
        return jsonResult(data);
      } catch (e) {
        return errorResult(e);
      }
    }
  );

  server.registerTool(
    "list_deploys",
    {
      title: "List deploys",
      description: "List deploy history for a Render service.",
      inputSchema: {
        serviceId: z.string().min(1).describe("The Render service ID."),
        limit: z.number().int().min(1).max(100).optional().describe("Max deploys to return."),
        cursor: z.string().optional().describe("Pagination cursor from a previous response.")
      }
    },
    async ({ serviceId, limit, cursor }) => {
      try {
        const data = await listDeploys(serviceId, { limit, cursor });
        return jsonResult(data);
      } catch (e) {
        return errorResult(e);
      }
    }
  );

  server.registerTool(
    "get_deploy",
    {
      title: "Get deploy",
      description: "Get details for a specific deploy of a Render service.",
      inputSchema: {
        serviceId: z.string().min(1).describe("The Render service ID."),
        deployId: z.string().min(1).describe("The deploy ID (e.g. dep-...).")
      }
    },
    async ({ serviceId, deployId }) => {
      try {
        const data = await getDeploy(serviceId, deployId);
        return jsonResult(data);
      } catch (e) {
        return errorResult(e);
      }
    }
  );

  server.registerTool(
    "trigger_deploy",
    {
      title: "Trigger deploy",
      description:
        "Trigger a new deploy for a Render service. This is a mutating action (starts a deployment). Optionally clear the build cache.",
      inputSchema: {
        serviceId: z.string().min(1).describe("The Render service ID."),
        clearCache: z
          .boolean()
          .optional()
          .describe("If true, clears the build cache for this deploy. If omitted, Render's default behavior applies.")
      }
    },
    async ({ serviceId, clearCache }) => {
      try {
        const data = await triggerDeploy(serviceId, clearCache);
        return jsonResult({ ok: true, action: "trigger_deploy", serviceId, result: data });
      } catch (e) {
        return errorResult(e);
      }
    }
  );

  server.registerTool(
    "restart_service",
    {
      title: "Restart service",
      description:
        "Restart a Render service. Mutating action; not supported for cron jobs. May cause brief downtime depending on service type/config.",
      inputSchema: {
        serviceId: z.string().min(1).describe("The Render service ID.")
      }
    },
    async ({ serviceId }) => {
      try {
        const data = await restartService(serviceId);
        return jsonResult({ ok: true, action: "restart_service", serviceId, result: data });
      } catch (e) {
        return errorResult(e);
      }
    }
  );

  server.registerTool(
    "suspend_service",
    {
      title: "Suspend service",
      description:
        "Suspend a Render service. Mutating action: the service stops serving/running until resumed.",
      inputSchema: {
        serviceId: z.string().min(1).describe("The Render service ID.")
      }
    },
    async ({ serviceId }) => {
      try {
        const data = await suspendService(serviceId);
        return jsonResult({ ok: true, action: "suspend_service", serviceId, result: data });
      } catch (e) {
        return errorResult(e);
      }
    }
  );

  server.registerTool(
    "resume_service",
    {
      title: "Resume service",
      description:
        "Resume a suspended Render service. Mutating action: starts the service again and it may incur charges.",
      inputSchema: {
        serviceId: z.string().min(1).describe("The Render service ID.")
      }
    },
    async ({ serviceId }) => {
      try {
        const data = await resumeService(serviceId);
        return jsonResult({ ok: true, action: "resume_service", serviceId, result: data });
      } catch (e) {
        return errorResult(e);
      }
    }
  );

  return server;
}

function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!MCP_AUTH_TOKEN) return next();
  const auth = req.headers.authorization;
  if (auth === `Bearer ${MCP_AUTH_TOKEN}`) return next();
  res.status(401).set("WWW-Authenticate", 'Bearer error="invalid_token"').json({
    jsonrpc: "2.0",
    error: { code: -32001, message: "Unauthorized: missing or invalid bearer token" },
    id: null
  });
}

const app = express();
app.use(express.json({ limit: "1mb" }));

app.get("/healthz", (_req, res) => {
  res.status(200).json({ ok: true, name: "capcut-mcp" });
});

app.post("/mcp", requireAuth, async (req: Request, res: Response) => {
  const server = createServer();
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined
  });

  res.on("close", () => {
    transport.close().catch(() => {});
    server.close().catch(() => {});
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (error) {
    console.error("MCP request error:", error);
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: "2.0",
        error: { code: -32603, message: "Internal server error" },
        id: null
      });
    }
  }
});

// Streamable HTTP clients may also issue GET/DELETE on the MCP endpoint.
app.get("/mcp", requireAuth, async (req: Request, res: Response) => {
  const server = createServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on("close", () => {
    transport.close().catch(() => {});
    server.close().catch(() => {});
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res);
  } catch (error) {
    console.error("MCP GET error:", error);
    if (!res.headersSent) res.status(500).end();
  }
});

app.delete("/mcp", requireAuth, async (req: Request, res: Response) => {
  const server = createServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on("close", () => {
    transport.close().catch(() => {});
    server.close().catch(() => {});
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res);
  } catch (error) {
    console.error("MCP DELETE error:", error);
    if (!res.headersSent) res.status(500).end();
  }
});

app.listen(PORT, HOST, () => {
  console.log(`capcut-mcp listening on http://${HOST}:${PORT} (MCP: /mcp, health: /healthz)`);
});
