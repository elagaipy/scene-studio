/** @param {string} value */
function hasControlCharacters(value) {
  return [...value].some((character) => {
    const code = character.charCodeAt(0);
    return code < 32 || code === 127;
  });
}

/** @param {string | undefined} value */
function publisherName(value) {
  if (!value || hasControlCharacters(value)) return null;
  const name = value.trim();
  return name.length > 0 && name.length <= 200 ? name : null;
}

/** @param {string | undefined} value */
function supportEmail(value) {
  if (!value || hasControlCharacters(value)) return null;
  const email = value.trim();
  if (
    email.length > 254 ||
    !/^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$/.test(
      email,
    )
  )
    return null;
  const [local, domain] = email.split("@");
  if (
    local.length > 64 ||
    local.startsWith(".") ||
    local.endsWith(".") ||
    local.includes("..") ||
    /(^|\.)(example\.(com|net|org)|example|invalid|test|localhost)$/i.test(
      domain,
    )
  )
    return null;
  return email;
}

/**
 * Public configuration only; this does not verify legal identity or mailbox delivery.
 * Shared by the public pages and production preflight without loading .env.
 * @param {Record<string, string | undefined>} environment
 */
export function publicIdentity(environment) {
  const name = publisherName(environment.PUBLIC_PUBLISHER_NAME);
  const email = supportEmail(environment.PUBLIC_SUPPORT_EMAIL);
  return {
    configured: Boolean(name && email),
    publisherName: name,
    supportEmail: email,
    supportHref: email ? `mailto:${encodeURIComponent(email)}` : null,
  };
}
