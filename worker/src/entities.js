// HTML-entiteiten in titels en productnamen.
export function decodeEntities(s) {
  return s
    .replace(/&nbsp;/g, " ")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&euro;/g, "€")
    .replace(/&#(\d+);/g, (_, n) => codePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => codePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&");
}

function codePoint(n) {
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
}
