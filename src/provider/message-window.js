// Sizes refer to the serialized Messages API messages array (UTF-16 units).
// System instructions, schemas and output tokens have separate costs.
export const DEFAULT_MESSAGE_CHARS = 96000;

function size(messages) {
  return JSON.stringify(messages).length;
}

function fitResult(message, available) {
  const [block] = message.content;
  const marker = "\n[... tool output shortened. Re-read a smaller range if needed ...]\n";
  const shorten = count => {
    const head = Math.ceil(count / 2);
    const tail = count - head;
    // Do not split surrogate pairs when truncating Unicode output.
    const prefix = block.content.slice(0, head).replace(/[\uD800-\uDBFF]$/, "");
    const suffix = block.content.slice(block.content.length - tail).replace(/^[\uDC00-\uDFFF]/, "");
    const content = prefix + marker + suffix;
    return { ...message, content: [{ ...block, content }] };
  };

  let low = 0;
  let high = Math.min(block.content.length, available);
  if (size(shorten(0)) > available) {
    throw new Error("Current request and tool call exceed WATER_CODE_MESSAGE_CHARS.");
  }
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (size(shorten(mid)) <= available) low = mid;
    else high = mid - 1;
  }
  return shorten(low);
}

export function windowMessages(messages, limit) {
  const isPrompt = message => message.role === "user" && typeof message.content === "string";
  const start = messages.findLastIndex(isPrompt);
  if (start < 0) throw new Error("Expected a user prompt in the session.");

  // The current exchange consists of a prompt and zero or more complete pairs.
  const prompt = messages[start];
  let used = size([prompt]);
  if (used > limit) throw new Error("Current prompt exceeds WATER_CODE_MESSAGE_CHARS.");
  const pairs = [];
  let shortened = false;
  for (let i = messages.length - 1; i > start; i -= 2) {
    const call = messages[i - 1];
    const result = messages[i];
    const use = call.content.at(-1);
    const block = result.content[0];
    if (use?.type !== "tool_use" || block?.type !== "tool_result" || use.id !== block.tool_use_id) {
      throw new Error("Invalid tool call/result pair in current exchange.");
    }
    const cost = size(call) + size(result) + 2;
    if (used + cost > limit) {
      if (!pairs.length) {
        pairs.push(call, fitResult(result, limit - used - size(call) - 2));
        shortened = true;
      }
      break;
    }
    pairs.unshift(call, result);
    used += cost;
  }

  // Retain a contiguous suffix. Never replay a result without its call.
  let first = start;
  if (!shortened && pairs.length === messages.length - start - 1) {
    for (let i = start - 1; i >= 0; i--) {
      used += size(messages[i]) + 1;
      if (used > limit) break;
      if (isPrompt(messages[i])) first = i;
    }
  }
  const selected = [...messages.slice(first, start), prompt, ...pairs];
  return { messages: selected, omitted: messages.length - selected.length, shortened };
}
