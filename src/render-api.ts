const RENDER_API_BASE = "https://api.render.com/v1";

export type RenderApiOptions = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined>;
};

function getApiKey(): string {
  const key = process.env.RENDER_API_KEY;
  if (!key) {
    throw new Error(
      "RENDER_API_KEY is not set. Add it as an environment variable in Render (or locally) so this MCP server can call the Render API."
    );
  }
  return key;
}

function buildUrl(path: string, query?: RenderApiOptions["query"]): string {
  const url = new URL(path.startsWith("http") ? path : `${RENDER_API_BASE}${path}`);
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
    }
  }
  return url.toString();
}

export async function renderRequest<T = unknown>(
  path: string,
  options: RenderApiOptions = {}
): Promise<T> {
  const { method = "GET", body, query } = options;
  const res = await fetch(buildUrl(path, query), {
    method,
    headers: {
      Authorization: `Bearer ${getApiKey()}`,
      Accept: "application/json",
      ...(body !== undefined ? { "Content-Type": "application/json" } : {})
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });

  const text = await res.text();
  let data: unknown = text;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    // keep raw text
  }

  if (!res.ok) {
    const message =
      typeof data === "object" && data !== null && "message" in data
        ? String((data as { message?: unknown }).message)
        : typeof data === "string" && data
          ? data
          : res.statusText;
    throw new Error(`Render API ${method} ${path} failed (${res.status}): ${message}`);
  }

  return data as T;
}

export async function listServices(params?: {
  limit?: number;
  cursor?: string;
  name?: string;
  type?: string;
}) {
  return renderRequest<unknown[]>("/services", { query: params as Record<string, string | number | undefined> });
}

export async function getService(serviceId: string) {
  return renderRequest<unknown>(`/services/${encodeURIComponent(serviceId)}`);
}

export async function listDeploys(serviceId: string, params?: { limit?: number; cursor?: string }) {
  return renderRequest<unknown[]>(`/services/${encodeURIComponent(serviceId)}/deploys`, {
    query: params as Record<string, string | number | undefined>
  });
}

export async function getDeploy(serviceId: string, deployId: string) {
  return renderRequest<unknown>(
    `/services/${encodeURIComponent(serviceId)}/deploys/${encodeURIComponent(deployId)}`
  );
}

export async function triggerDeploy(serviceId: string, clearCache?: boolean) {
  const body: { clearCache?: "clear" | "do_not_clear" } = {};
  if (clearCache === true) body.clearCache = "clear";
  if (clearCache === false) body.clearCache = "do_not_clear";
  return renderRequest<unknown>(`/services/${encodeURIComponent(serviceId)}/deploys`, {
    method: "POST",
    body: Object.keys(body).length ? body : {}
  });
}

export async function restartService(serviceId: string) {
  return renderRequest<unknown>(`/services/${encodeURIComponent(serviceId)}/restart`, {
    method: "POST"
  });
}

export async function suspendService(serviceId: string) {
  return renderRequest<unknown>(`/services/${encodeURIComponent(serviceId)}/suspend`, {
    method: "POST"
  });
}

export async function resumeService(serviceId: string) {
  return renderRequest<unknown>(`/services/${encodeURIComponent(serviceId)}/resume`, {
    method: "POST"
  });
}
