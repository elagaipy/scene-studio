import { PrismaClient } from "@prisma/client";
import { prismaDatabaseUrl } from "./domain/database-url";

// A local database is convenient for the explicit demo. Production must provide
// a durable DATABASE_URL and run migrations before accepting requests.
if (!process.env.DATABASE_URL) {
  if (process.env.NODE_ENV === "production") {
    throw new Error("DATABASE_URL is required in production");
  }
  process.env.DATABASE_URL = "file:dev.sqlite";
}

const clientOptions = {
  datasources: { db: { url: prismaDatabaseUrl(process.env.DATABASE_URL) } },
};

declare global {
  // eslint-disable-next-line no-var
  var prismaGlobal: PrismaClient;
}

if (process.env.NODE_ENV !== "production") {
  if (!global.prismaGlobal) {
    global.prismaGlobal = new PrismaClient(clientOptions);
  }
}

const prisma = global.prismaGlobal ?? new PrismaClient(clientOptions);

export default prisma;
