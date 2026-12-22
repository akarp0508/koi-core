/**
 * Makes a device id from a readable name and a short random part, e.g. "My Laptop" -> "my-laptop-7f3a".
 * The name is cleaned so the id is safe in a file name on every system.
 */
export function makeDeviceId(readableName: string): string {
  const random = crypto.randomUUID().replaceAll("-", "").slice(0, 4);
  return `${cleanDeviceName(readableName)}-${random}`;
}

/** Lower case letters, digits and single dashes, at most 24 characters; "device" if nothing is left. */
export function cleanDeviceName(name: string): string {
  const cleaned = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "") // drop accents: "Café" -> "Cafe"
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24)
    .replace(/-+$/, "");
  return cleaned === "" ? "device" : cleaned;
}
