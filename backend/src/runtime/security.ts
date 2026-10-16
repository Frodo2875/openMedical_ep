import path from "node:path";
import { realpathSync } from "node:fs";
import { createMiddleware } from "hono/factory";
import { isAuthEnabled } from "../auth/password";

export function listenHost() {
  const host = process.env.HOST?.trim() || "127.0.0.1";
  if (!["localhost", "127.0.0.1", "::1"].includes(host) && !isAuthEnabled()) {
    throw Error("非回环监听必须配置 AUTH_PASSWORD_HASH 或 AUTH_PASSWORD");
  }
  return host;
}
export function allowedOrigin(origin: string, requestUrl: string) {
  if (!origin) return true;
  const configured = (process.env.CORS_ORIGINS || "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  return (
    origin === new URL(requestUrl).origin ||
    configured.includes(origin) ||
    (process.env.NODE_ENV !== "production" &&
      ["http://localhost:5173", "http://127.0.0.1:5173"].includes(origin))
  );
}
export const browserProtection = createMiddleware(async (c, next) => {
  const hostname=new URL(c.req.url).hostname;
  if(!isAuthEnabled()&&!['localhost','127.0.0.1','::1','[::1]'].includes(hostname))return c.json({error:'未启用认证时仅允许本机主机名访问'},403);
  const origin = c.req.header("origin");
  if (origin && !allowedOrigin(origin, c.req.url))
    return c.json({ error: "请求来源未授权" }, 403);
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "same-origin");
  c.header("Cache-Control", "no-store");
  await next();
});
export function staticPath(root: string, requestPath: string) {
  let relative: string;
  try {
    relative =
      decodeURIComponent(requestPath).replace(/^\/+/, "") || "index.html";
  } catch {
    return null;
  }
  if (
    relative.includes("\\") ||
    relative.split("/").some((x) => x.startsWith(".") || x === "..")
  )
    return null;
  const file = path.resolve(root, relative);
  if (!file.startsWith(path.resolve(root) + path.sep)) return null;
  try {
    if (!realpathSync(file).startsWith(realpathSync(root) + path.sep))
      return null;
  } catch {
    return null;
  }
  return file;
}
