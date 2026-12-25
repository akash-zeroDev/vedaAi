/**
 * Converts literal "\\n" sequences into real newlines ONLY outside $...$ and
 * $$...$$ math spans using a left-to-right tokenizer (ignoring escaped \$).
 * Preserves \nu, \nabla, \neq, \neg, \not, inline math pairs ("$L$ and $A$"),
 * and valid multiline mathematical expressions.
 */
export function normalizeDisplayText(value: string): string {
  if (!value) return '';
  const parts: string[] = [];
  let proseStart = 0;
  let i = 0;

  while (i < value.length) {
    if (value[i] === '\\' && value[i + 1] === '$') {
      i += 2;
      continue;
    }
    if (value[i] === '$') {
      const isBlock = value[i + 1] === '$';
      const delim = isBlock ? '$$' : '$';
      const searchFrom = i + delim.length;
      let close = -1;
      for (let j = searchFrom; j < value.length; j++) {
        if (value[j] === '\\' && value[j + 1] === '$') {
          j++;
          continue;
        }
        if (!isBlock && value[j] === '\n') break;
        if (isBlock ? (value[j] === '$' && value[j + 1] === '$') : value[j] === '$') {
          close = j;
          break;
        }
      }
      if (close !== -1) {
        if (i > proseStart) {
          parts.push(value.slice(proseStart, i).replace(/\\n/g, '\n'));
        }
        parts.push(value.slice(i, close + delim.length));
        i = close + delim.length;
        proseStart = i;
        continue;
      }
    }
    i++;
  }

  if (proseStart < value.length) {
    parts.push(value.slice(proseStart).replace(/\\n/g, '\n'));
  }

  return parts
    .join('')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
