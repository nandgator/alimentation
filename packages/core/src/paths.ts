/**
 * Where to send someone after signing in: a path on this site, or null when what was asked for is anything else.
 * It is read as a browser reads it, which drops tabs and line breaks and takes a backslash for a slash, so an
 * address that only looks like a path is not one.
 */
export function pathHere(to: string | null | undefined): string | null {
  if (!to?.startsWith("/")) return null;
  const here = "http://here.invalid";
  let url: URL;
  try {
    url = new URL(to, here);
  } catch {
    return null;
  }
  const path = `${url.pathname}${url.search}${url.hash}`;
  // `/.//elsewhere` is on this site until its dots are taken out, and then it is `//elsewhere`.
  return url.origin === here && !path.startsWith("//") ? path : null;
}
