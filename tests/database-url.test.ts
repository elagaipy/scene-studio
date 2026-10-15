import assert from "node:assert/strict";
import { test } from "node:test";
import { prismaDatabaseUrl } from "../app/domain/database-url";

test("SQLite pooling preserves relative, absolute and Windows database paths", () => {
  for (const path of [
    "file:dev.sqlite",
    "file:./demo.sqlite",
    "file:/tmp/scene studio/test.sqlite",
    "file:D:/schema.sql/Scene Studio/test.sqlite",
    "sqlite:./demo.sqlite",
  ]) {
    assert.equal(prismaDatabaseUrl(path), `${path}?connection_limit=1`);
  }
});

test("SQLite pooling retains unrelated settings while preventing duplicate pool overrides", () => {
  const configured =
    "file:./dev.sqlite?socket_timeout=20&connection_limit=8&max_idle_connection_lifetime=60&connection_limit=4";
  const expected =
    "file:./dev.sqlite?socket_timeout=20&max_idle_connection_lifetime=60&connection_limit=1";
  assert.equal(prismaDatabaseUrl(configured), expected);
  assert.equal(prismaDatabaseUrl(expected), expected);
  assert.equal(
    prismaDatabaseUrl("file:./dev.sqlite?connection_limit"),
    "file:./dev.sqlite?connection_limit=1",
  );
});

test("production PostgreSQL URLs and pool configuration remain byte-for-byte unchanged", () => {
  for (const url of [
    "postgresql://fixture:encoded%40password@db:5432/scene_studio?schema=public&connection_limit=9&pool_timeout=15",
    "postgres://fixture:fixture@db/scene_studio?sslmode=require",
    "postgresql://fixture:fixture@db/scene_studio",
    "prisma+postgres://accelerate.invalid/?api_key=fixture",
  ])
    assert.equal(prismaDatabaseUrl(url), url);
});
