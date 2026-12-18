export async function hashImageContent(blob) {
  if (!globalThis.crypto?.subtle) {
    throw new Error(
      "Photo duplicate detection is unavailable in this browser."
    );
  }

  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    await blob.arrayBuffer()
  );
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}
