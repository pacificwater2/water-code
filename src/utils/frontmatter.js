// Simple top-level fields shared by project templates.
export function parseFrontmatter(text) {
  const source = String(text ?? "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");

  if (!source.startsWith("---\n")) {
    return {
      attributes: {},
      body: source
    };
  }

  const end = source.indexOf("\n---\n", 4);
  if (end === -1) {
    return {
      attributes: {},
      body: source
    };
  }

  const rawAttributes = source.slice(4, end).split("\n");
  const attributes = Object.create(null);

  for (const line of rawAttributes) {
    const separator = line.indexOf(":");
    if (separator === -1) {
      continue;
    }

    const key = line.slice(0, separator).trim();
    const value = line.slice(separator + 1).trim();
    if (/^[\w-]+$/.test(key) && !/^\s/.test(line)) {
      attributes[key] = value.replace(/^(['"])(.*)\1$/, "$2");
    }
  }

  return {
    attributes,
    body: source.slice(end + 5)
  };
}
