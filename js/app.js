import {
  allowsPersonalMode, checkOpenAIConnection, generateReply, generateScene,
  getOpenAIApiKey, isLocalPage, saveOpenAIApiKey, summarizeDialogue
} from "./analysis.js";
import { getDemoScene, getDemoSummary, topics, TURN_LIMIT } from "./questions.js";
import { currentRoute, navigate, setRenderer, startRouter } from "./router.js";
import { getRecord, getRecords, saveRecord } from "./storage.js";
import { card, chips, el, patternList, resultBlock, topbar } from "./ui.js";

const app = document.querySelector("#app");
let mode = "demo";
let connectionStatus = "";
let session;
let nextPractice;
let leaveScreen = () => {};

function render(route = currentRoute()) {
  leaveScreen();
  leaveScreen = () => {};
  app.replaceChildren();

  if (route === "/topics") renderTopics();
  else if (route === "/practice") renderPractice();
  else if (route.startsWith("/result/")) renderResult(route.slice("/result/".length));
  else if (route === "/history") renderHistory();
  else renderHome();
}

function screen(children, className = "") {
  app.append(el("main", { className: `screen ${className}`.trim() }, children));
}

function button(text, onClick, className = "ghost-button", options = {}) {
  return el("button", { type: "button", text, onClick, className, ...options });
}

function renderHome() {
  const supportsAI = allowsPersonalMode();
  const startButton = button("进入 AI 练习", () => {
    mode = "personal";
    navigate("/topics");
  }, "primary-button", { disabled: !getOpenAIApiKey() });
  const demoButton = button("体验 Demo", () => {
    mode = "demo";
    navigate("/topics");
  }, "ghost-button");

  screen([
    el("section", { className: "hero" }, [
      el("img", { src: "assets/icons/icon.svg", alt: "", width: "56", height: "56" }),
      el("h1", { text: "日语沟通训练器" }),
      el("p", { text: "选一个生活场景，开口聊十轮。" })
    ]),
    card([
      el("h2", { className: "section-title", text: "AI 运行模式" }),
      demoButton,
      supportsAI ? createApiKeyControls(startButton, demoButton) : el("p", {
        className: "prompt-copy",
        text: "当前地址可以体验 Demo。请通过 HTTPS 或本机地址打开首页来使用 AI 练习。"
      }),
      supportsAI && startButton
    ], "stack"),
    button("历史记录", () => navigate("/history"), "text-button")
  ], "home");
}

function createApiKeyControls(startButton, demoButton) {
  const input = el("input", {
    className: "api-key-input", type: "password", placeholder: "输入或更换 OpenAI API Key",
    autocomplete: "off", "aria-label": "OpenAI API Key", required: true
  });
  const status = el("p", {
    className: "status-line", role: "status",
    text: getOpenAIApiKey() ? connectionStatus || "已保存，连接待验证" : "未连接"
  });
  const saveButton = el("button", { className: "primary-button", type: "submit", text: "验证并进入 AI" });
  const clearButton = button("清除", () => {
    saveOpenAIApiKey("");
    connectionStatus = "";
    input.value = "";
    status.textContent = "API Key 已清除";
    clearButton.disabled = true;
    startButton.disabled = true;
  }, "text-button", { disabled: !getOpenAIApiKey() });

  const form = el("form", { className: "stack", onSubmit: async (event) => {
    event.preventDefault();
    const key = input.value.trim();
    if (!key) {
      status.textContent = "请输入 API Key。";
      return;
    }
    for (const control of [saveButton, clearButton, input, startButton, demoButton]) control.disabled = true;
    status.textContent = "正在验证连接…";
    try {
      await checkOpenAIConnection(key);
      if (!form.isConnected) return;
      saveOpenAIApiKey(key);
      connectionStatus = "已连接";
      input.value = "";
      status.textContent = connectionStatus;
      mode = "personal";
      navigate("/topics");
    } catch (error) {
      status.textContent = error.message;
    } finally {
      for (const control of [saveButton, input, demoButton]) control.disabled = false;
      startButton.disabled = !getOpenAIApiKey();
      clearButton.disabled = !getOpenAIApiKey();
    }
  } }, [
    status,
    input,
    el("div", { className: "two-actions" }, [saveButton, clearButton]),
    el("p", {
      className: "status-line",
      text: isLocalPage()
        ? "请使用自己的 OpenAI API Key。密钥保存在当前浏览器，真实对话需联网。"
        : "请使用自己的 OpenAI API Key。当前页面直接连接 OpenAI，刷新页面后需重新输入。"
    })
  ]);

  return form;
}

function renderTopics() {
  const status = el("p", { className: "status-line", role: "status" });
  const list = el("div", { className: "topic-list" });
  const canResume = session?.mode === mode && !session.record;
  const resume = canResume ? button(`继续练习 · ${session.scene.title}`, () => navigate("/practice")) : null;
  const choices = topics.map((topic) => button("", async () => {
    if (mode === "personal" && !getOpenAIApiKey()) {
      status.textContent = "请返回首页设置 API Key，或体验 Demo。";
      return;
    }
    const practiceMode = mode;
    for (const control of choices) control.disabled = true;
    if (resume) resume.disabled = true;
    status.textContent = "正在准备场景…";
    try {
      const scene = practiceMode === "personal" ? await generateScene(topic) : getDemoScene(topic);
      if (!list.isConnected || currentRoute() !== "/topics") return;
      beginPractice(topic, scene, practiceMode);
    } catch (error) {
      status.textContent = error.message;
    } finally {
      for (const control of choices) control.disabled = false;
      if (resume) resume.disabled = false;
    }
  }, "topic-button"));
  choices.forEach((choice, index) => {
    choice.append(
      el("strong", { text: topics[index].title }),
      el("span", { text: topics[index].description })
    );
    list.append(choice);
  });

  screen([
    topbar("选择主话题", () => navigate("/")),
    el("p", { className: "status-line", text: mode === "demo" ? "Demo · 本地预设对话" : "个人练习 · OpenAI 在线对话" }),
    resume,
    list,
    status,
    button("历史记录", () => navigate("/history"), "text-button")
  ]);
}

function beginPractice(topic, scene, practiceMode) {
  session = {
    id: crypto.randomUUID(),
    topic, scene, mode: practiceMode,
    messages: [{ role: "assistant", text: scene.opening }],
    draft: "", round: 0
  };
  navigate("/practice");
}

function dialogueLine(message, scene) {
  const isUser = message.role === "user";
  return el("li", { className: `dialogue-line ${isUser ? "from-user" : ""}`.trim() }, [
    el("span", { className: "speaker", text: isUser ? `你 · ${scene.userRole}` : scene.aiRole }),
    el("p", { className: "bubble", text: message.text, lang: "ja" })
  ]);
}

function dialogueList(messages, scene, live = false) {
  return el("ol", { className: "dialogue", role: live ? "log" : null, tabindex: "0", "aria-label": "日语对话" },
    messages.map((message) => dialogueLine(message, scene)));
}

function renderPractice() {
  const practice = session;
  if (!practice || practice.record) {
    navigate(practice?.record ? `/result/${practice.id}` : "/topics");
    return;
  }
  const { scene, topic } = practice;
  const log = dialogueList(practice.messages, scene, true);
  const progress = el("p", { className: "status-line", role: "status" });
  const input = el("textarea", {
    className: "text-input", rows: "2", placeholder: "输入日语…", lang: "ja",
    "aria-label": "你的日语回复", onInput: () => { practice.draft = input.value; }
  });
  input.value = practice.draft;

  const status = el("p", { className: "status-line", role: "status" });
  const send = el("button", { className: "primary-button send-button", type: "submit", text: "发送" });
  const speech = createSpeechRecognitionControls(input, updateControls);
  const recorder = createRecorderControls(updateControls);
  const composer = el("form", { className: "composer stack", onSubmit: sendReply }, [
    input,
    el("div", { className: "two-actions" }, [speech.button, send]),
    speech.status
  ]);
  const summaryButton = button("重试生成总结", () => finishPractice(practice, updateControls), "primary-button");

  function updateControls() {
    const finished = practice.round === TURN_LIMIT;
    progress.textContent = `已完成 ${practice.round} / ${TURN_LIMIT} 轮`;
    composer.hidden = finished;
    const waiting = !!practice.pending || finished;
    const recording = recorder.isBusy();
    input.disabled = waiting || speech.listening();
    speech.button.disabled = waiting || recording;
    recorder.setBlocked(waiting || speech.listening());
    send.disabled = input.disabled || recording;
    summaryButton.hidden = !finished || !!practice.pending;
    status.textContent = practice.pending || practice.error || "";
  }

  async function sendReply(event) {
    event.preventDefault();
    if (practice.pending || speech.listening() || recorder.isBusy() || practice.round === TURN_LIMIT) return;
    const text = input.value.trim();
    if (!text) {
      practice.error = "请输入或转写一句日语。";
      updateControls();
      input.focus();
      return;
    }

    practice.pending = "对方正在回复…";
    practice.error = "";
    updateControls();
    const userMessage = { role: "user", text };
    try {
      const reply = practice.mode === "personal"
        ? await generateReply(scene, [...practice.messages, userMessage], practice.round + 1, TURN_LIMIT)
        : topic.replies[practice.round];
      const aiMessage = { role: "assistant", text: reply };
      practice.messages.push(userMessage, aiMessage);
      practice.round += 1;
      practice.draft = "";
      input.value = "";
      log.append(dialogueLine(userMessage, scene), dialogueLine(aiMessage, scene));
      log.scrollTop = log.scrollHeight;
    } catch (error) {
      practice.error = error.message;
    }
    practice.pending = "";
    if (practice.round === TURN_LIMIT) await finishPractice(practice, updateControls);
    updateControls();
    if (log.isConnected && practice.round < TURN_LIMIT && document.activeElement === document.body) input.focus();
  }

  practice.refresh = () => {
    const renderedCount = log.children.length;
    log.append(...practice.messages.slice(renderedCount).map((message) => dialogueLine(message, scene)));
    input.value = practice.draft;
    log.scrollTop = log.scrollHeight;
    updateControls();
  };
  leaveScreen = () => {
    speech.dispose();
    recorder.dispose();
    practice.refresh = undefined;
  };

  screen([
    topbar("日语对话", () => navigate("/topics")),
    card([
      progress,
      el("h2", { className: "prompt-title", text: scene.title }),
      el("p", { className: "prompt-copy", text: `${scene.userRole} → ${scene.aiRole} · ${scene.goal}` })
    ], "prompt"),
    el("details", { className: "disclosure" }, [
      el("summary", { text: "关键词与句型提示" }),
      el("div", { className: "stack", lang: "ja" }, [chips(scene.keywords), patternList(scene.patterns)])
    ]),
    log,
    composer,
    el("details", { className: "disclosure" }, [
      el("summary", { text: "录音与回放" }),
      recorder.controls
    ]),
    status,
    summaryButton
  ], "practice");
  updateControls();
  log.scrollTop = log.scrollHeight;
}

async function finishPractice(practice, refresh) {
  if (practice.pending || practice.record) return;
  practice.pending = "正在整理练习总结…";
  practice.error = "";
  refresh();
  try {
    practice.summary ??= practice.mode === "personal"
      ? await summarizeDialogue(practice.scene, practice.messages)
      : getDemoSummary(practice.scene);
    const record = {
      id: practice.id, createdAt: new Date().toISOString(),
      topic: practice.topic.title, scene: practice.scene, messages: practice.messages, summary: practice.summary
    };
    try {
      saveRecord(record);
    } catch {
      throw new Error("无法保存历史记录。请检查浏览器存储空间后重试。");
    }
    practice.record = record;
    if (practice === session) {
      nextPractice = { recordId: record.id, mode: practice.mode, topic: practice.topic, previousTitle: practice.scene.title };
      if (currentRoute() === "/practice") navigate(`/result/${record.id}`);
      prepareNext(nextPractice);
    }
  } catch (error) {
    practice.error = error.message;
  } finally {
    practice.pending = "";
    practice.refresh?.();
  }
}

async function prepareNext(next) {
  if (next.pending || next.scene) return;
  next.pending = true;
  next.error = "";
  const route = `/result/${next.recordId}`;
  if (currentRoute() === route) render(route);
  try {
    next.scene = next.mode === "personal"
      ? await generateScene(next.topic, next.previousTitle)
      : getDemoScene(next.topic, next.previousTitle);
    if (next.scene.title === next.previousTitle) {
      next.scene = null;
      throw new Error("下一场景与本次相同，请重新生成。");
    }
  } catch (error) {
    next.error = error.message;
  } finally {
    next.pending = false;
    if (currentRoute() === route) render(route);
  }
}

function createSpeechRecognitionControls(input, refresh) {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const status = el("p", { className: "status-line", role: "status" });
  let recognition;
  let prefix;

  const control = button("语音输入", () => {
    if (!Recognition) {
      status.textContent = "当前浏览器不支持语音识别，请使用文字输入。";
      return;
    }
    if (recognition) {
      control.disabled = true;
      status.textContent = "正在结束识别…";
      try {
        recognition.stop();
      } catch {
        recognition = undefined;
        control.textContent = "语音输入";
        status.textContent = "无法停止语音识别，请重试或使用文字输入。";
        refresh();
      }
      return;
    }
    const active = new Recognition();
    active.lang = "ja-JP";
    active.continuous = true;
    active.interimResults = true;
    recognition = active;
    prefix = input.value;
    control.textContent = "停止识别";
    status.textContent = "正在识别日语…";
    refresh();

    active.addEventListener("result", (event) => {
      if (recognition !== active) return;
      const transcript = Array.from(event.results, (result) => result[0].transcript).join("");
      input.value = [prefix, transcript].filter(Boolean).join(" ");
      input.dispatchEvent(new Event("input"));
    });
    function finish(message) {
      if (recognition !== active) return;
      recognition = undefined;
      control.textContent = "语音输入";
      status.textContent = message;
      refresh();
    }

    active.addEventListener("error", () => finish("语音识别中断，请检查麦克风权限或使用文字输入。"));
    active.addEventListener("end", () => finish("识别已结束，发送前可以编辑。"));
    try {
      active.start();
    } catch {
      finish("无法开始语音识别，请使用文字输入。");
    }
  }, "ghost-button voice-button");

  return {
    button: control, status, listening: () => !!recognition,
    dispose() {
      const active = recognition;
      recognition = undefined;
      active?.abort();
    }
  };
}

function createRecorderControls(refresh) {
  let active;
  let blocked = false;
  let audioUrl = "";

  const status = el("p", { className: "status-line", text: "可以先说一遍，再回放听听自己的表达。" });
  const audio = el("audio", { className: "audio-player", controls: true, hidden: true });

  const startButton = button("开始录音", async () => {
    if (active || blocked) return;
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      status.textContent = "当前页面无法访问麦克风，请使用支持录音的浏览器，并通过本机地址或 HTTPS 打开。";
      return;
    }

    const recording = { chunks: [] };
    active = recording;
    audio.pause();
    status.textContent = "正在打开麦克风…";
    refresh();
    try {
      recording.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (active !== recording) {
        releaseStream(recording);
        return;
      }
      const recorder = new MediaRecorder(recording.stream);
      recording.recorder = recorder;

      recorder.addEventListener("dataavailable", (event) => {
        if (active === recording && event.data.size > 0) recording.chunks.push(event.data);
      });
      recorder.addEventListener("error", () => finish(recording, "录音中断，可以重新开始录音。"));
      recorder.addEventListener("stop", () => {
        if (active !== recording) return;
        if (!recording.chunks.length) {
          finish(recording, "没有录到声音，请重新录音。");
          return;
        }
        const blob = new Blob(recording.chunks, { type: recorder.mimeType || recording.chunks[0].type });
        const previousUrl = audioUrl;
        audioUrl = URL.createObjectURL(blob);
        audio.src = audioUrl;
        audio.hidden = false;
        if (previousUrl) URL.revokeObjectURL(previousUrl);
        finish(recording, "录音完成，可以回听或录下一句。");
      });

      recorder.start();
      status.textContent = "正在录音，请自然说出你的日语表达。";
      refresh();
    } catch {
      finish(recording, "无法开始录音，请检查麦克风权限并重试。");
    }
  });
  const stopButton = button("停止录音", () => {
    const recording = active;
    if (recording?.recorder?.state !== "recording" || recording.stopping) return;
    recording.stopping = true;
    status.textContent = "正在整理录音…";
    refresh();
    try {
      recording.recorder.stop();
    } catch {
      finish(recording, "无法完成录音，请重新录音。");
    }
  });

  function releaseStream(recording) {
    recording?.stream?.getTracks().forEach((track) => track.stop());
  }

  function finish(recording, message) {
    if (active !== recording) return;
    active = undefined;
    releaseStream(recording);
    status.textContent = message;
    refresh();
  }

  return {
    controls: el("div", { className: "stack" }, [
      status,
      el("div", { className: "two-actions" }, [startButton, stopButton]),
      audio
    ]),
    isBusy: () => !!active,
    setBlocked(value) {
      blocked = value;
      startButton.disabled = blocked || !!active;
      stopButton.disabled = active?.recorder?.state !== "recording" || !!active.stopping;
    },
    dispose() {
      const recording = active;
      active = undefined;
      releaseStream(recording);
      audio.pause();
      if (audioUrl) URL.revokeObjectURL(audioUrl);
    }
  };
}

function renderResult(id) {
  const record = getRecord(id);
  if (!record) {
    navigate("/history");
    return;
  }

  const next = nextPractice?.recordId === id ? nextPractice : null;
  const summary = record.summary;
  const corrections = summary?.corrections.map((entry) => card([
    el("h2", { className: "result-title", text: "表达纠正" }),
    el("p", { className: "result-text", lang: "ja", text: entry.original }),
    el("p", { className: "result-text correction", lang: "ja", text: entry.corrected }),
    el("p", { className: "prompt-copy", text: entry.explanation })
  ], "stack"));

  screen([
    topbar("练习总结", () => navigate("/history")),
    card([
      el("p", { className: "status-line", text: record.topic || record.scenario }),
      el("h2", { className: "prompt-title", text: record.scene?.title || record.questionTitle })
    ], "prompt"),
    ...(summary ? [
      resultBlock("回顾", summary.overview),
      ...corrections,
      resultBlock("自然表达", summary.natural, true, "ja"),
      resultBlock("中文说明", summary.explanation),
      el("details", { className: "disclosure" }, [
        el("summary", { text: "查看本次对话" }),
        dialogueList(record.messages, record.scene)
      ])
    ] : [
      resultBlock("原文", record.original, true, "ja"),
      resultBlock("修正版", record.corrected, false, "ja"),
      resultBlock("中文说明", record.thinking || record.explanation)
    ]),
    next && card([
      el("h2", { className: "section-title", text: "下一题" }),
      el("p", { className: "status-line", role: "status", text: next.scene?.title || next.error || "正在准备同一话题的新场景…" }),
      next.scene
        ? button("开始下一题", () => {
          mode = next.mode;
          beginPractice(next.topic, next.scene, next.mode);
        }, "primary-button")
        : next.error && button("重试准备下一题", () => prepareNext(next))
    ], "stack"),
    button("选择主话题", () => navigate("/topics"))
  ]);
}

function renderHistory() {
  const records = getRecords();
  screen([
    topbar("历史记录", () => navigate("/")),
    records.length
      ? el("section", { className: "history-list" }, records.map(historyItem))
      : card([el("p", { className: "empty", text: "完成一次练习后，记录会显示在这里。" })]),
    button("返回首页", () => navigate("/"))
  ]);
}

function historyItem(record) {
  const title = record.scene?.title || record.questionTitle || record.purpose || "日语练习";
  const date = new Date(record.createdAt);
  return el("button", { className: "history-item", type: "button", onClick: () => navigate(`/result/${record.id}`) }, [
    el("span", { className: "history-date", text: Number.isNaN(date.getTime()) ? "" : date.toLocaleString("zh-CN") }),
    el("span", { className: "history-title", text: title }),
    el("span", { className: "history-excerpt", text: record.topic || record.scenario })
  ]);
}

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("./service-worker.js").catch(console.warn);
}

setRenderer(render);
startRouter();
