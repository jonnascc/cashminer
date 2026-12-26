import {
  GROQ_STORAGE_KEY,
  GEMINI_STORAGE_KEY,
  GROQ_DEFAULT_MODELS,
  GEMINI_DEFAULT_MODELS
} from "./config.js";

let activeUserAbort = null;

export function getGroqKey() {
  return (localStorage.getItem(GROQ_STORAGE_KEY) || "").trim();
}

export function getGeminiKey() {
  return (localStorage.getItem(GEMINI_STORAGE_KEY) || "").trim();
}

export function setLiveStatus(label, state = "idle") {
  const dot = document.getElementById("live-status-dot");
  const text = document.getElementById("live-status-label");
  if (!dot || !text) return;

  text.textContent = label;
  const styles = {
    idle: ["bg-teal-400", "text-teal-300"],
    running: ["bg-amber-400 animate-ping", "text-amber-300"],
    success: ["bg-emerald-400", "text-emerald-300"],
    error: ["bg-red-500", "text-red-300"]
  }[state] || ["bg-teal-400", "text-teal-300"];

  dot.className = `w-2.5 h-2.5 rounded-full ${styles[0]}`;
  text.className = `text-xs font-mono ${styles[1]}`;
}

export function logStep(message, level = "info") {
  const list = document.getElementById("execution-log-list");
  if (!list) return;
  const now = new Date().toLocaleTimeString("pt-BR");
  const colorMap = {
    info: "text-slate-200",
    success: "text-emerald-400",
    warn: "text-amber-300",
    error: "text-red-400 font-semibold"
  };
  const row = document.createElement("div");
  row.className = colorMap[level] || "text-slate-200";
  row.textContent = `[${now}] ${message}`;
  list.appendChild(row);
  list.scrollTop = list.scrollHeight;
}

export function clearExecutionLog() {
  const list = document.getElementById("execution-log-list");
  if (list) list.innerHTML = "";
  const timerBadge = document.getElementById("live-timer-badge");
  if (timerBadge) timerBadge.textContent = "0.0s";
  setLiveStatus("Log limpo • Pronto", "idle");
}

export function cancelActiveRequest() {
  if (activeUserAbort) {
    activeUserAbort.abort();
    activeUserAbort = null;
    logStep("Requisição cancelada manualmente pelo usuário.", "warn");
    setLiveStatus("Cancelado pelo usuário", "error");
  }
}

function parseSafeJsonArray(rawText) {
  const cleaned = rawText.replace(/```json/gi, "").replace(/```/g, "").trim();
  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
    if (!match) throw new Error("A resposta da IA não veio em JSON válido.");
    parsed = JSON.parse(match[0]);
  }
  if (Array.isArray(parsed)) return parsed;
  if (Array.isArray(parsed.produtos)) return parsed.produtos;
  if (Array.isArray(parsed.products)) return parsed.products;
  const firstArray = Object.values(parsed).find((v) => Array.isArray(v));
  return firstArray || [];
}

async function discoverGroqModels(groqKey, signal) {
  try {
    logStep("Consultando lista de modelos ativos na sua conta Groq...", "warn");
    const res = await fetch("https://api.groq.com/openai/v1/models", {
      headers: { Authorization: `Bearer ${groqKey}` },
      signal
    });
    if (!res.ok) return [];
    const data = await res.json();
    const blocked = ["whisper", "tts", "guard", "safeguard", "orpheus", "embed", "moderation"];
    const ids = (data?.data || [])
      .map((m) => m.id)
      .filter((id) => id && !blocked.some((b) => id.toLowerCase().includes(b)));
    if (ids.length) logStep(`Modelos disponíveis na Groq: ${ids.join(", ")}`, "info");
    return ids;
  } catch {
    return [];
  }
}

export async function fetchStructuredProducts(promptText, onStatus, onMissingKey) {
  const groqKey = getGroqKey();
  const geminiKey = getGeminiKey();

  if (!groqKey && !geminiKey) {
    logStep("ERRO: Nenhuma chave de API encontrada. Abrindo painel de configuração...", "error");
    if (onMissingKey) onMissingKey();
    throw new Error("Chave API ausente! Cole sua chave da Groq (gsk_...) no painel acima e clique em 'Salvar Configurações'.");
  }

  cancelActiveRequest();
  activeUserAbort = new AbortController();
  const userSignal = activeUserAbort.signal;
  let groqErrDetail = "";

  if (groqKey) {
    const candidateModels = [...GROQ_DEFAULT_MODELS];
    let discoveredOnce = false;

    for (let i = 0; i < candidateModels.length; i++) {
      const model = candidateModels[i];
      if (userSignal.aborted) throw new Error("Operação cancelada.");

      const msg = `Enviando requisição para Groq (${model})...`;
      logStep(msg, "info");
      if (onStatus) onStatus(msg);

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      const onAbort = () => controller.abort();
      userSignal.addEventListener("abort", onAbort, { once: true });

      try {
        const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${groqKey}`,
            "Content-Type": "application/json"
          },
          signal: controller.signal,
          body: JSON.stringify({
            model,
            messages: [
              {
                role: "system",
                content: "You are an expert European e-commerce affiliate strategist. Reply ONLY with a valid JSON object containing a 'produtos' array."
              },
              { role: "user", content: promptText }
            ],
            response_format: { type: "json_object" },
            temperature: 0.7,
            max_completion_tokens: 2048
          })
        });

        clearTimeout(timer);
        userSignal.removeEventListener("abort", onAbort);

        if (res.ok) {
          logStep(`Groq (${model}) respondeu HTTP 200 OK. Extraindo JSON...`, "success");
          const data = await res.json();
          const raw = data?.choices?.[0]?.message?.content || "{}";
          const items = parseSafeJsonArray(raw);
          return { items, engine: `Groq • ${model}` };
        }

        const errData = await res.json().catch(() => ({}));
        groqErrDetail = errData?.error?.message || `Groq HTTP ${res.status}`;
        logStep(`Falha em ${model}: ${groqErrDetail}`, "warn");

        if (!discoveredOnce && (res.status === 404 || res.status === 400)) {
          discoveredOnce = true;
          const liveModels = await discoverGroqModels(groqKey, userSignal);
          for (const liveId of liveModels) {
            if (!candidateModels.includes(liveId)) candidateModels.push(liveId);
          }
        }
      } catch (err) {
        clearTimeout(timer);
        userSignal.removeEventListener("abort", onAbort);
        if (userSignal.aborted) throw new Error("Operação cancelada.");
        groqErrDetail = err.message;
        logStep(`Erro de rede em ${model}: ${groqErrDetail}`, "error");
      }
    }

    if (!geminiKey) throw new Error(`Groq: ${groqErrDetail}`);
    if (onStatus) onStatus("Alternando para fallback Gemini...");
  }

  if (geminiKey) {
    let lastGeminiErr = "";
    for (const model of GEMINI_DEFAULT_MODELS) {
      const msg = `Tentando fallback ${model}...`;
      logStep(msg, "warn");
      if (onStatus) onStatus(msg);

      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(geminiKey)}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: userSignal,
        body: JSON.stringify({
          contents: [{ parts: [{ text: promptText }] }],
          generationConfig: { responseMimeType: "application/json" }
        })
      });

      if (res.ok) {
        logStep(`${model} respondeu HTTP 200 OK.`, "success");
        const data = await res.json();
        const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
        const items = parseSafeJsonArray(raw);
        return { items, engine: `Gemini Fallback (${model})` };
      }

      const errData = await res.json().catch(() => ({}));
      lastGeminiErr = errData?.error?.message || `Gemini HTTP ${res.status}`;
      logStep(`Falha em ${model}: ${lastGeminiErr}`, "error");
    }

    const prefix = groqErrDetail ? `Groq (${groqErrDetail}) | ` : "";
    throw new Error(`${prefix}Gemini: ${lastGeminiErr}`);
  }
}

export async function streamCopyText(promptText, onChunk, onStatus, onMissingKey) {
  const groqKey = getGroqKey();
  const geminiKey = getGeminiKey();

  if (!groqKey && !geminiKey) {
    logStep("ERRO: Nenhuma chave de API configurada.", "error");
    if (onMissingKey) onMissingKey();
    throw new Error("Chave API ausente! Cole sua chave da Groq (gsk_...) no painel acima.");
  }

  cancelActiveRequest();
  activeUserAbort = new AbortController();
  const userSignal = activeUserAbort.signal;
  let groqErrDetail = "";

  if (groqKey) {
    const candidateModels = [...GROQ_DEFAULT_MODELS];
    let discoveredOnce = false;

    for (let i = 0; i < candidateModels.length; i++) {
      const model = candidateModels[i];
      if (userSignal.aborted) throw new Error("Geração interrompida.");

      logStep(`Iniciando streaming na Groq (${model})...`, "info");
      if (onStatus) onStatus(`Gerando ao vivo (${model})...`);

      try {
        const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${groqKey}`,
            "Content-Type": "application/json"
          },
          signal: userSignal,
          body: JSON.stringify({
            model,
            messages: [
              {
                role: "system",
                content: "You are an elite faceless affiliate copywriter specializing in European marketplaces (Amazon.nl, Bol.com) and high-intent Pinterest SEO & short videos. Always include #ad compliance guidance."
              },
              { role: "user", content: promptText }
            ],
            stream: true,
            temperature: 0.75,
            max_completion_tokens: 2048
          })
        });

        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          groqErrDetail = errData?.error?.message || `Groq HTTP ${res.status}`;
          logStep(`Erro streaming em ${model}: ${groqErrDetail}`, "warn");

          if (!discoveredOnce && (res.status === 404 || res.status === 400)) {
            discoveredOnce = true;
            const liveModels = await discoverGroqModels(groqKey, userSignal);
            for (const liveId of liveModels) {
              if (!candidateModels.includes(liveId)) candidateModels.push(liveId);
            }
          }
          continue;
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder("utf-8");
        let buffer = "";

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() || "";

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith("data:")) continue;
            const payload = trimmed.slice(5).trim();
            if (!payload || payload === "[DONE]") continue;

            try {
              const json = JSON.parse(payload);
              const delta = json?.choices?.[0]?.delta?.content || "";
              if (delta) onChunk(delta);
            } catch {}
          }
        }
        return `Groq • ${model}`;
      } catch (err) {
        if (userSignal.aborted) throw new Error("Geração interrompida.");
        groqErrDetail = err.message;
      }
    }

    if (!geminiKey) throw new Error(`Groq: ${groqErrDetail}`);
  }

  if (geminiKey) {
    let lastGeminiErr = "";
    for (const model of GEMINI_DEFAULT_MODELS) {
      logStep(`Iniciando streaming fallback ${model}...`, "warn");
      if (onStatus) onStatus(`Gerando via fallback ${model}...`);
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse&key=${encodeURIComponent(geminiKey)}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: userSignal,
        body: JSON.stringify({
          contents: [{ parts: [{ text: promptText }] }]
        })
      });

      if (res.ok) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder("utf-8");
        let buffer = "";

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() || "";

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith("data:")) continue;
            const payload = trimmed.slice(5).trim();
            if (!payload || payload === "[DONE]") continue;
            try {
              const json = JSON.parse(payload);
              const piece = json?.candidates?.[0]?.content?.parts?.[0]?.text || "";
              if (piece) onChunk(piece);
            } catch {}
          }
        }
        return `Gemini Fallback (${model})`;
      }

      const errData = await res.json().catch(() => ({}));
      lastGeminiErr = errData?.error?.message || `Gemini HTTP ${res.status}`;
    }

    const prefix = groqErrDetail ? `Groq (${groqErrDetail}) | ` : "";
    throw new Error(`${prefix}Gemini: ${lastGeminiErr}`);
  }
}
