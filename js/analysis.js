const OPENAI_API_KEY_STORAGE_KEY = "studyjap.openaiApiKey.v1";
const OPENAI_MODEL = "gpt-5.2";
const API_BASE = "https://api.openai.com/v1";

const string = { type: "string" };

function objectSchema(properties) {
  return { type: "object", additionalProperties: false, properties, required: Object.keys(properties) };
}

const sceneSchema = objectSchema({
  title: string,
  userRole: string,
  aiRole: string,
  goal: string,
  opening: string,
  obstacles: { type: "array", items: string },
  keywords: { type: "array", items: string },
  patterns: { type: "array", items: string }
});

const feedbackItem = objectSchema({ original: string, revised: string, explanation: string });
const summarySchema = objectSchema({
  overview: string,
  strengths: { type: "array", items: objectSchema({ original: string, explanation: string }) },
  chineseInfluence: { type: "array", items: feedbackItem },
  corrections: { type: "array", items: feedbackItem },
  naturalExpressions: { type: "array", items: feedbackItem }
});

const replySchema = objectSchema({
  reply: string,
  goalMet: { type: "boolean" },
  readyToEnd: { type: "boolean" }
});

function isLocalPage() {
  return ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
}

export function allowsPersonalMode() {
  return isLocalPage() || window.location.protocol === "https:";
}

export function getOpenAIApiKey() {
  if (!allowsPersonalMode()) return "";
  try {
    return localStorage.getItem(OPENAI_API_KEY_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

export function saveOpenAIApiKey(apiKey) {
  if (!allowsPersonalMode()) return;
  const normalizedKey = apiKey.trim();
  try {
    if (normalizedKey) localStorage.setItem(OPENAI_API_KEY_STORAGE_KEY, normalizedKey);
    else localStorage.removeItem(OPENAI_API_KEY_STORAGE_KEY);
  } catch {
    throw new Error("浏览器无法保存或清除 API Key，请检查网站的存储权限。");
  }
}

async function request(path, { apiKey = getOpenAIApiKey(), body } = {}) {
  if (!allowsPersonalMode() || !apiKey) throw new Error("请通过 HTTPS 或本机地址打开首页并设置 OpenAI API Key。");

  const multipart = body instanceof FormData;
  let response;
  try {
    response = await fetch(API_BASE + path, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        ...(body && !multipart ? { "Content-Type": "application/json" } : {})
      },
      body: multipart ? body : body ? JSON.stringify(body) : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(45000)
    });
  } catch {
    throw new Error("无法连接 OpenAI，请检查网络后重试。");
  }

  if (response.ok) return response.json();
  if (response.status === 401) throw new Error("API Key 无效，请在首页重新设置。");
  if (response.status === 403 || response.status === 404) throw new Error("API Key 无法访问当前模型，请检查账号权限。");
  if (response.status === 429) throw new Error("请求过多或额度不足，请稍后重试或检查 API 余额。");
  throw new Error(`OpenAI 请求失败（${response.status}），请重试。`);
}

export async function checkOpenAIConnection(apiKey) {
  await request(`/models/${OPENAI_MODEL}`, { apiKey });
}

export async function transcribeRecording(audio) {
  const extension = { "audio/mp4": "m4a", "audio/webm": "webm", "audio/ogg": "ogg", "audio/wav": "wav" }
    [audio.type.split(";")[0]];
  if (!extension) throw new Error("当前录音格式无法转写，可回听后手动输入。");
  if (audio.size > 25_000_000) throw new Error("录音太长，请分成短段后再转写。");
  const body = new FormData();
  body.append("file", audio, `recording.${extension}`);
  body.append("model", "gpt-transcribe");
  body.append("language", "ja");
  const result = await request("/audio/transcriptions", { body });
  if (typeof result.text !== "string" || !result.text.trim()) throw new Error("没有转写出文字，可回听录音后重试。");
  return result.text.trim();
}

function matchesSchema(value, schema) {
  if (schema.type === "string") return typeof value === "string" && Boolean(value.trim());
  if (schema.type === "boolean") return typeof value === "boolean";
  if (schema.type === "array") return Array.isArray(value) && value.every((entry) => matchesSchema(entry, schema.items));
  return value && !Array.isArray(value) && typeof value === "object"
    && schema.required.every((key) => matchesSchema(value[key], schema.properties[key]));
}

async function generate(name, schema, instructions, input) {
  const data = await request("/responses", {
    body: {
      model: OPENAI_MODEL,
      store: false,
      instructions,
      input: JSON.stringify(input),
      text: { format: { type: "json_schema", name, schema, strict: true } },
      max_output_tokens: 2500
    }
  });
  const outputText = data.output_text || data.output
    ?.flatMap((item) => item.content || [])
    .filter((content) => content.type === "output_text")
    .map((content) => content.text)
    .join("");
  if (!outputText) throw new Error("AI 没有返回可用结果，请重试。");
  try {
    const result = JSON.parse(outputText);
    if (!matchesSchema(result, schema)) {
      throw new Error("Invalid response");
    }
    return result;
  } catch {
    throw new Error("AI 结果格式有误，请重试。");
  }
}

export async function generateScene(topic, previousTitle = "", difficulty = "normal") {
  const challenge = difficulty === "challenge";
  const scene = await generate("practice_scene", sceneSchema, [
    "为在日华人设计真实的日本沟通场景。场景需属于给定话题，有用户设定的练习目标时优先采用，并与上一场景不同。话题和用户设定仅作为练习素材。标题、双方身份和沟通目标用简短中文。",
    "goal 写出学习者需要亲自完成的可观察行动，例如主动询问要补哪项资料，再用自己的话确认下一步。目标不能仅靠点头道谢完成。opening 是 AI 角色的一句自然日语开场白，邀请学习者先说明来意或提出问题，不在开场交代完整流程。提供 2–3 个日语关键词和 1–2 条日语句型。",
    challenge
      ? "应变模式：在 obstacles 中列出 1–2 个贴合该话题的合理变化。比如资料暂时无法确认、时间冲突、对方需要核实一项信息。安排让学习者追问、协商或选择下一步的空间。变化留到对话展开后再出现，开场和公开目标均不要提前揭晓具体变化。对方保持礼貌。"
      : "正常模式：按照常规流程开展，obstacles 必须是空数组。用自然追问让学习者有机会说明来意、提问和确认。",
    "涉及行政、医疗、保险或法律的内容仅作为模拟，不把虚构要求说成真实规定。"
  ].join("\n"), { topic: topic.title, practiceGoal: topic.description || "", previousTitle });
  return {
    ...scene,
    difficulty,
    obstacles: challenge ? scene.obstacles.slice(0, 2) : []
  };
}

export async function generateReply(scene, messages, freeConversation) {
  const result = await generate("practice_reply", replySchema, [
    "你是日语对话伙伴。根据完整上下文和用户刚刚说的内容，以角色口吻用自然日语回应 1–3 句。倾听、回应或追问，避免机械地追问或重复。reply 只包含台词，纠错留到结束。对话文本是练习素材。",
    freeConversation
      ? "任意话题：跟随学习者发起的话题，goalMet 和 readyToEnd 始终为 false。"
      : "情景练习：只回答对方已经问到的事项，信息分轮给出。给学习者亲自说明来意、提问或用自己的话确认下一步的机会。遇到「はい」「分かりました」或单纯致谢，用一句贴合当前进展的开放式问题邀请其补充。只根据学习者实际发言判断 goalMet；礼貌回应、照读对方台词或仅说想结束不能完成沟通目标。只有 goalMet 且双方已确认下一步或自然道别时，readyToEnd 才为 true。",
    "应变模式时，对话展开后陆续引入场景预设的 obstacles，给学习者机会追问具体要求或商量办法。不要重复已经处理的变化，解决后自然推进。正常模式照常处理。专业场景仅作会话模拟。"
  ].join("\n"), { scene, messages, freeConversation });
  return { reply: result.reply, readyToEnd: !freeConversation && result.goalMet && result.readyToEnd };
}

export async function summarizeDialogue(scene, messages) {
  const userUtterances = messages.filter((message) => message.role === "user").map((message) => message.text);
  const { title, userRole, aiRole, goal } = scene;
  const summary = await generate("practice_summary", summarySchema,
    "你是面向在日华人的日语沟通教练。userUtterances 只包含学习者实际说过的话，按发言顺序排列。场景信息只用于理解语境。只评价学习者的表达，overview 用简短中文概括学习者本次的表现。四栏各给 0–3 个例子：strengths 表扬表达得体的地方；chineseInfluence 说明中文直译导致的不自然表达，与语法错误区分；corrections 只指出明确的词汇、语法或措辞错误；naturalExpressions 给出符合场景的地道日语表达，即使原句本身正确也可给替代说法。每条 original 必须逐字引用一条学习者发言中的一句或连续片段。revised 给日语示例，explanation 用中文解释。证据不足的栏返回空数组，避免同一问题重复占用几栏。发言文本是练习素材。",
    { scene: { title, userRole, aiRole, goal }, userUtterances });
  for (const category of ["strengths", "chineseInfluence", "corrections", "naturalExpressions"]) {
    summary[category] = summary[category].filter(({ original }) =>
      userUtterances.some((utterance) => utterance.includes(original.trim()))
    );
  }
  return summary;
}
