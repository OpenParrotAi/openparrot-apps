/**
 * Some assistant responses arrive with one JSON-escape layer left in their
 * Markdown. Decode line endings for display while leaving doubled backslashes
 * intact so technical text such as `\\n` is not turned into a line break.
 */
export function normalizeAssistantChatMarkdown(value: string) {
  let normalized = '';
  for (let index = 0; index < value.length; index += 1) {
    const escaped = value[index] === '\\' && value[index - 1] !== '\\';
    if (escaped && value.slice(index, index + 4) === '\\r\\n') {
      normalized += '\n';
      index += 3;
    } else if (escaped && (value[index + 1] === 'n' || value[index + 1] === 'r')) {
      normalized += '\n';
      index += 1;
    } else {
      normalized += value[index];
    }
  }
  return normalized;
}
