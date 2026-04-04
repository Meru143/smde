export const extractJson = (raw: string): string | null => {
  const firstBrace = raw.indexOf("{");
  const lastBrace = raw.lastIndexOf("}");

  if (firstBrace === -1 || lastBrace === -1) {
    return null;
  }

  const candidate = raw.slice(firstBrace, lastBrace + 1);

  try {
    JSON.parse(candidate);
    return candidate;
  } catch {
    return null;
  }
};
