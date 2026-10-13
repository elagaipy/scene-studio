import { randomBytes, scryptSync } from "node:crypto";
const password = process.env.NEW_OPERATOR_PASSWORD;
if (!password || password.length < 16)
  throw new Error(
    "Set NEW_OPERATOR_PASSWORD to a password of at least 16 characters; do not pass secrets as command arguments.",
  );
const salt = randomBytes(24).toString("hex");
process.stdout.write(
  `${salt}:${scryptSync(password, salt, 64).toString("hex")}\n`,
);
