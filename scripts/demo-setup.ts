import { spawnSync } from "node:child_process";
import { demoEnvironment } from "./demo-env";
const env = demoEnvironment();
for (const script of ["scripts/setup.mjs", "scripts/seed.ts"]) {
  const result = spawnSync(process.execPath, ["--import", "tsx", script], {
    env,
    stdio: "inherit",
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
