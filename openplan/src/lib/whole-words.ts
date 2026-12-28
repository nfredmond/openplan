/**
 * Text that was cut at a character count, cut back to its last whole word.
 * `next` is the text that followed the cut, when it is known: if a space comes
 * next, the last word was whole already. When dropping the last word would lose
 * most of the text (one very long word, or a link), the hard cut stays.
 */
export function backToWholeWord(cut: string, next = ""): string {
  if (/\s$/.test(cut) || /^\s/.test(next)) return cut.trimEnd();
  const lastSpace = cut.search(/\s\S*$/);
  return (lastSpace >= cut.length / 2 ? cut.slice(0, lastSpace) : cut).trimEnd();
}

/** A long question as a run title: at most 60 characters, ending on a whole word. */
export function shortRunTitle(question: string): string {
  const text = question.trim();
  return text.length > 60 ? `${backToWholeWord(text.slice(0, 57), text.slice(57))}...` : text;
}
