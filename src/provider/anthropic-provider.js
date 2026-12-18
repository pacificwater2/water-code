import { createHash } from "node:crypto";
import { createAssistantResponse, createToolCallResponse } from "../core/protocol.js";
import { DEFAULT_MESSAGE_CHARS, windowMessages } from "./message-window.js";

// Keep registry names (including dotted MCP names) stable in sessions and approvals.
function apiName(name) {
  if (/^[a-zA-Z0-9_-]{1,128}$/.test(name)) return name;
  const suffix = createHash("sha256").update(name).digest("hex").slice(0, 16);
  return name.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 46) + "__" + suffix;
}

function extractTextContent(payload) {
  return payload.content
    .filter(block => block.type === "text")
    .map(block => block.text)
    .join("\n")
    .trim();
}

function buildToolDescription(tool) {
  const parts = [tool.description || tool.name];

  if (tool.inputHint) {
    parts.push(`Input shape: ${tool.inputHint}`);
  }

  if (tool.dangerous) {
    parts.push(
      `Dangerous tool requiring permission group ${tool.permissionGroup || "dangerous"}.`
    );
  }

  return parts.join(" ");
}

function buildToolSchema(tool) {
  if (tool.inputSchema && typeof tool.inputSchema === "object") {
    return tool.inputSchema;
  }

  return {
    type: "object",
    additionalProperties: true
  };
}

function buildToolDefinitions(tools = []) {
  return tools.map(tool => ({
    name: apiName(tool.name),
    description: buildToolDescription(tool),
    input_schema: buildToolSchema(tool)
  }));
}

function convertAssistantMessage(message) {
  if (message.toolCall) {
    const content = [];

    if (message.toolCall.reason) {
      content.push({
        type: "text",
        text: message.toolCall.reason
      });
    }

    content.push({
      type: "tool_use",
      id: message.toolCall.id,
      name: apiName(message.toolCall.name),
      input: message.toolCall.input || {}
    });

    return {
      role: "assistant",
      content
    };
  }

  return {
    role: "assistant",
    content: String(message.content || "")
  };
}

function convertToolMessage(message) {
  if (message.toolCallId) {
    return {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: message.toolCallId,
          content: String(message.content || ""),
          ...(message.toolResult?.ok === false ? { is_error: true } : {})
        }
      ]
    };
  }

  return {
    role: "user",
    content: String(message.content || "")
  };
}

function convertMessages(messages = []) {
  return messages.map(message => {
    if (message.role === "assistant") {
      return convertAssistantMessage(message);
    }

    if (message.role === "tool") {
      return convertToolMessage(message);
    }

    return {
      role: "user",
      content: String(message.content || "")
    };
  });
}

function parseNativeResponse(payload, names) {
  if (!Array.isArray(payload?.content)) throw new Error("Missing Anthropic response content.");
  const blocks = payload.content.filter(block => block.type === "tool_use");
  const text = extractTextContent(payload);
  if (payload.stop_reason === "end_turn" && !blocks.length && text) {
    return createAssistantResponse(text);
  }
  if (payload.stop_reason !== "tool_use" || blocks.length !== 1) {
    throw new Error(`Unexpected Anthropic response (${payload.stop_reason}, ${blocks.length} tool calls).`);
  }
  const { id, name, input } = blocks[0];
  if (!names.has(name) || typeof id !== "string" || !id.trim() ||
      !input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Invalid or unregistered Anthropic tool call.");
  }
  return createToolCallResponse(names.get(name), input, text, id);
}

export class AnthropicProvider {
  constructor({ apiKey, model, messageChars = DEFAULT_MESSAGE_CHARS }) {
    if (!Number.isSafeInteger(messageChars) || messageChars < 1024) {
      throw new Error("WATER_CODE_MESSAGE_CHARS must be an integer of at least 1024.");
    }
    this.messageChars = messageChars;
    this.name = "anthropic";
    this.apiKey = apiKey;
    this.model = model;
    this.nativeToolUse = true;
  }

  async generate({ systemPrompt, messages, tools = [], onContextChange }) {
    const names = new Map(tools.map(tool => [apiName(tool.name), tool.name]));
    if (names.size !== tools.length) throw new Error("Conflicting Anthropic tool names.");
    const window = windowMessages(convertMessages(messages), this.messageChars);
    if (window.omitted || window.shortened) {
      systemPrompt += `\nContext limit: ${window.omitted} earlier messages omitted. Latest tool output shortened: ${window.shortened}. Check missing details before making changes.`;
      await onContextChange?.({
        omittedMessages: window.omitted,
        shortenedToolResult: window.shortened,
        messageChars: this.messageChars
      });
    }
    const requestBody = {
      model: this.model,
      max_tokens: 1200,
      system: systemPrompt,
      messages: window.messages
    };

    if (Array.isArray(tools) && tools.length > 0) {
      requestBody.tools = buildToolDefinitions(tools);
      requestBody.tool_choice = {
        type: "auto",
        disable_parallel_tool_use: true
      };
    }

    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": this.apiKey,
        "anthropic-version": "2023-06-01"
      },
      body: JSON.stringify(requestBody)
    });

    if (!response.ok) {
      const body = await response.text();
      throw new Error(`Anthropic provider failed: ${response.status} ${body}`);
    }

    return parseNativeResponse(await response.json(), names);
  }
}
