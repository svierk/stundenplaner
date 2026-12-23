/**
 * Whether the values together contain every word of the search text, in any order and
 * regardless of upper and lower case. An empty search text matches everything.
 */
export function matchesSearch(search: string, values: (string | null | undefined)[]): boolean {
  const text = values.join(" ").toLocaleLowerCase("de");
  // Commas are ignored, because names are shown as "Mustermann, Max"
  const words = search.toLocaleLowerCase("de").split(/[\s,]+/);
  return words.every((word) => text.includes(word));
}
