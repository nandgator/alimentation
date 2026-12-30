/**
 * The secret of a link, kept while the person signs in: the sign-in page drops the part of the address after `#`.
 * Storage can fail (private windows); the link in the address bar is the truth.
 */
export const keptToken = (key: string) => ({
  get: () => {
    try {
      return sessionStorage.getItem(key) ?? "";
    } catch {
      return "";
    }
  },
  set: (t: string) => {
    try {
      sessionStorage.setItem(key, t);
    } catch {
      /* the link still works from the address bar */
    }
  },
  clear: () => {
    try {
      sessionStorage.removeItem(key);
    } catch {
      /* nothing to clear */
    }
  },
});
