const meetingHosts = new Set(["meet.google.com", "teams.microsoft.com", "teams.live.com", "zoom.us"]);

export function parseMeetingUrl(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed.length > 2048 || /[\p{Cc}\s\\]/u.test(trimmed)) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:" || url.username || url.password || url.port ||
      (!meetingHosts.has(url.hostname) && !url.hostname.endsWith(".zoom.us"))) {
      return null;
    }
    return url.href;
  } catch {
    return null;
  }
}
