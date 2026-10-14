export function containerEnvironment(source) {
  const env = { ...source };
  if (env.DATABASE_HOST) {
    if (!/^[a-zA-Z0-9.-]+$/.test(env.DATABASE_HOST))
      throw new Error("DATABASE_HOST must be a hostname.");
    if (!env.POSTGRES_PASSWORD)
      throw new Error("POSTGRES_PASSWORD is required with DATABASE_HOST.");
    env.DATABASE_URL = `postgresql://scene_studio:${encodeURIComponent(env.POSTGRES_PASSWORD)}@${env.DATABASE_HOST}:5432/scene_studio`;
  }
  return env;
}
