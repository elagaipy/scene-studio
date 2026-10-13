import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  openSync,
  closeSync,
  readFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
if (existsSync(".env")) process.loadEnvFile(".env");
const url =
  process.env.DATABASE_URL ||
  (process.env.NODE_ENV === "production" ? "" : "file:./dev.sqlite");
if (!url) throw new Error("Set DATABASE_URL before database setup.");
process.env.DATABASE_URL = url;
const postgres = /^postgres(ql)?:\/\//.test(url);
if (process.env.NODE_ENV === "production" && !postgres)
  throw new Error(
    "Production requires PostgreSQL. Keep the local demo database separate.",
  );
const schema = postgres
  ? "prisma/postgresql/schema.prisma"
  : "prisma/schema.prisma";
if (url.startsWith("file:")) {
  const path = resolve("prisma", url.slice(5));
  mkdirSync(dirname(path), { recursive: true });
  if (!existsSync(path)) closeSync(openSync(path, "wx"));
}
// Avoid replacing the Windows engine DLL while an unchanged local preview holds it.
const generatedSchema = "node_modules/.prisma/client/schema.prisma";
const unchanged =
  existsSync(generatedSchema) &&
  readFileSync(generatedSchema, "utf8") === readFileSync(schema, "utf8");
const operations = unchanged
  ? [["migrate", "deploy"]]
  : [["generate"], ["migrate", "deploy"]];
for (const args of operations) {
  const result = spawnSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", ...args, "--schema", schema],
    { env: process.env, stdio: "inherit" },
  );
  if (result.status !== 0) process.exit(result.status || 1);
}
