/** SQLite has one writer. Serialize its local interactive transactions in one
 * connection instead of opening a CPU-sized pool whose writers block each other.
 * PostgreSQL and its explicitly configured production pool are left untouched.
 */
export function prismaDatabaseUrl(value: string): string {
  if (!value.startsWith("file:") && !value.startsWith("sqlite:")) return value;
  const separator = value.indexOf("?");
  const path = separator === -1 ? value : value.slice(0, separator);
  const parameters =
    separator === -1 ? [] : value.slice(separator + 1).split("&");
  const preserved = parameters.filter(
    (parameter) =>
      parameter && parameter.split("=", 1)[0] !== "connection_limit",
  );
  // Do not use URL here: it would resolve relative SQLite paths and normalize
  // Windows paths. Preserve every unrelated query option exactly as supplied.
  return `${path}?${[...preserved, "connection_limit=1"].join("&")}`;
}
