import * as http from "node:http";

function sse(res, data) {
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

function sendChunk(res, model, delta, finishReason = null) {
  sse(res, {
    id: "chatcmpl-mock",
    object: "chat.completion.chunk",
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  });
}

export async function startMockServer(handler) {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    if (req.method !== "POST" || !req.url?.startsWith("/v1/chat/completions")) {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "not found" } }));
      return;
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString("utf8");
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "invalid json" } }));
      return;
    }
    const index = requests.length;
    const record = {
      index,
      headers: { ...req.headers },
      body,
      timestamp: Date.now(),
    };
    requests.push(record);

    let spec;
    try {
      spec = await handler(record, index);
    } catch (error) {
      spec = { status: 500, error: error instanceof Error ? error.message : String(error) };
    }
    spec = spec ?? { content: "OK" };

    if (spec.status && spec.status >= 400) {
      res.writeHead(spec.status, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: spec.error ?? "mock error", type: "invalid_request_error" } }));
      return;
    }

    const model = body.model ?? "ds41-flash";
    const usage = spec.usage ?? {
      prompt_tokens: spec.promptTokens ?? 100,
      completion_tokens: spec.completionTokens ?? 10,
      prompt_tokens_details: { cached_tokens: spec.cachedTokens ?? 0 },
      completion_tokens_details: { reasoning_tokens: spec.reasoningTokens ?? 0 },
    };

    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });

    if (spec.reasoning) {
      sendChunk(res, model, { reasoning_content: spec.reasoning });
    }
    if (spec.toolCalls?.length) {
      for (let i = 0; i < spec.toolCalls.length; i++) {
        const tc = spec.toolCalls[i];
        sendChunk(res, model, {
          tool_calls: [
            {
              index: i,
              id: tc.id ?? `call_${i + 1}`,
              type: "function",
              function: { name: tc.name, arguments: JSON.stringify(tc.arguments ?? {}) },
            },
          ],
        });
      }
      sendChunk(res, model, {}, spec.finishReason ?? "tool_calls");
    } else {
      if (spec.content) sendChunk(res, model, { content: spec.content });
      sendChunk(res, model, {}, spec.finishReason ?? "stop");
    }

    const finalChunk = {
      id: "chatcmpl-mock",
      object: "chat.completion.chunk",
      created: Math.floor(Date.now() / 1000),
      model,
      choices: [],
      usage,
    };
    if (spec.telemetry) finalChunk.tensorfold = spec.telemetry;
    sse(res, finalChunk);
    res.write("data: [DONE]\n\n");
    res.end();
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const url = `http://127.0.0.1:${address.port}/v1`;
  return {
    url,
    requests,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

export function imagePartsInRequest(body) {
  const parts = [];
  for (const message of body.messages ?? []) {
    const content = message.content;
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (block?.type === "image_url" && block.image_url?.url) parts.push(block.image_url.url);
    }
  }
  return parts;
}

export function decodeDataUrl(url) {
  const match = /^data:([^;]+);base64,(.*)$/.exec(url);
  if (!match) return undefined;
  return { mimeType: match[1], data: match[2], bytes: Buffer.from(match[2], "base64") };
}

export function pngDimensions(bytes) {
  if (bytes.length < 24) return undefined;
  if (bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") return undefined;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

export function jpegDimensions(bytes) {
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset++;
      continue;
    }
    let marker = bytes[offset + 1];
    while (marker === 0xff) {
      marker = bytes[++offset + 1];
    }
    if (marker === 0xd8 || marker === 0xd9) {
      offset += 2;
      continue;
    }
    const length = bytes.readUInt16BE(offset + 2);
    if (
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf)
    ) {
      return { width: bytes.readUInt16BE(offset + 7), height: bytes.readUInt16BE(offset + 5) };
    }
    offset += 2 + length;
  }
  return undefined;
}

export function webpDimensions(bytes) {
  if (bytes.length < 30) return undefined;
  if (bytes.subarray(0, 4).toString("ascii") !== "RIFF" || bytes.subarray(8, 12).toString("ascii") !== "WEBP") {
    return undefined;
  }
  const chunk = bytes.subarray(12, 16).toString("ascii");
  if (chunk === "VP8X") {
    return {
      width: 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16)),
      height: 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16)),
    };
  }
  if (chunk === "VP8 ") {
    return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
  }
  if (chunk === "VP8L") {
    const bits = bytes.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  return undefined;
}
