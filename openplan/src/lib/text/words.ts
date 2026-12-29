/** "1 line", "2 lines", "1,204 lines". Give `many` when adding an s is not enough. */
export function counted(count: number, one: string, many = `${one}s`): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
}

/** A stored value such as `not_started` as words: "Not started". */
export function inWords(value: string): string {
  const spaced = value.replace(/_/g, " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** A title or note placed in a sentence may already end one. Keeps its mark and drops the added stop or comma. */
export function endSentencesOnce(text: string): string {
  return text.replace(/(?<![.?!])([.?!])[.,]+(?=\s|$)/g, "$1");
}

/** English list: "A", "A and B", "A, B and C". */
export function joinList(items: readonly string[]): string {
  if (items.length === 0) return "";
  if (items.length === 1) return items[0];
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}
