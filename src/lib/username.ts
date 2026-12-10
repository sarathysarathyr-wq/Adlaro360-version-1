// Team members sign in with a username. Lovable Cloud accounts need an email-shaped
// login, so each username maps to a fixed internal address that never receives mail.
export const USERNAME_MAX_LENGTH = 40;
const MAX_ENCODED_BYTES = 30;
const LOGIN_DOMAIN = "team.matchqa.app";
const SIMPLE_USERNAME = /^[a-z0-9][a-z0-9_-]*$/;

function toHex(text: string): string {
  return Array.from(new TextEncoder().encode(text), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function validateUsername(raw: string): string | null {
  const username = raw.trim();
  if (!username) return "Username is required.";
  if (username.length > USERNAME_MAX_LENGTH) return `Usernames can be up to ${USERNAME_MAX_LENGTH} characters.`;
  const lower = username.toLowerCase();
  if (!SIMPLE_USERNAME.test(lower) && new TextEncoder().encode(lower).length > MAX_ENCODED_BYTES) {
    return "Usernames with spaces or symbols can be up to 30 characters.";
  }
  return null;
}

/** Same address for any capitalisation, so sign-in is case-insensitive like the original app. */
export function usernameToLoginEmail(raw: string): string {
  const lower = raw.trim().toLowerCase();
  const local = SIMPLE_USERNAME.test(lower) ? `u-${lower}` : `x-${toHex(lower)}`;
  return `${local}@${LOGIN_DOMAIN}`;
}
