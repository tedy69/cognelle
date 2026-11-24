import { cp } from "node:fs/promises";
import { resolve } from "node:path";

const project = new URL("../", import.meta.url);
const standalone = new URL(".next/standalone/", project);

await cp(new URL(".next/static/", project), new URL(".next/static/", standalone), { recursive: true });
await cp(new URL("public/", project), new URL("public/", standalone), { recursive: true });

process.env.UPLOAD_ROOT = resolve(process.env.UPLOAD_ROOT ?? "./data/uploads");
process.env.HOSTNAME = process.env.COGNELLE_BIND_HOST ?? "127.0.0.1";
await import(new URL("server.js", standalone).href);
