import { strFromU8, unzipSync } from "fflate";

/** Reads a workbook back: the text and formula of every cell and the merged ranges per sheet. */
export function readWorkbook(data: Uint8Array) {
  const files = unzipSync(data);
  const read = (path: string) => strFromU8(files[path]);
  const unescape = (text: string) =>
    text
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, "&");
  const textOf = (xml: string) =>
    [...xml.matchAll(/<t [^>]*>([^<]*)<\/t>/g)].map((m) => unescape(m[1])).join("");
  const strings = [...read("xl/sharedStrings.xml").matchAll(/<si>(.*?)<\/si>/gs)].map((m) =>
    textOf(m[1]),
  );
  const names = [...read("xl/workbook.xml").matchAll(/<sheet name="([^"]*)"/g)].map((m) =>
    unescape(m[1]),
  );
  return names.map((name, i) => {
    const xml = read(`xl/worksheets/sheet${i + 1}.xml`);
    const cells: Record<string, string> = {};
    const formulas: Record<string, string> = {};
    for (const [, ref, type, formula, value] of xml.matchAll(
      /<c r="(\w+)" s="\d+"(?: t="(\w+)")?>(?:<f>([^<]*)<\/f>)?<v>([^<]*)<\/v>/g,
    )) {
      cells[ref] = type === "s" ? strings[Number(value)] : unescape(value);
      if (formula) formulas[ref] = unescape(formula);
    }
    return {
      name,
      xml,
      cells,
      formulas,
      merges: [...xml.matchAll(/<mergeCell ref="([^"]*)"/g)].map((m) => m[1]),
    };
  });
}
