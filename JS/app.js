import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getAuth,
  signInWithEmailAndPassword,
  onAuthStateChanged,
  signOut
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";

import {
  FIREBASE_CONFIG,
  GROQ_STORAGE_KEY,
  GEMINI_STORAGE_KEY
} from "./config.js";

import {
  getGroqKey,
  getGeminiKey,
  setLiveStatus,
  logStep,
  clearExecutionLog,
  cancelActiveRequest,
  fetchStructuredProducts,
  streamCopyText
} from "./ai-engine.js";

const app = initializeApp(FIREBASE_CONFIG);
const auth = getAuth(app);

const SPINNER_SVG = `<svg class="animate-spin h-4 w-4 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle><path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>`;
let lastRadarItems = [];

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// AUTENTICAÇÃO FIREBASE
onAuthStateChanged(auth, (user) => {
  document.getElementById("loading-screen").classList.add("hidden");
  if (user) {
    document.getElementById("login-screen").classList.add("hidden");
    document.getElementById("app-shell").classList.remove("hidden");
    refreshApiStatus();
    logStep(`Sessão autenticada com sucesso (${user.email}).`, "success");
  } else {
    document.getElementById("app-shell").classList.add("hidden");
    document.getElementById("login-screen").classList.remove("hidden");
  }
});

document.getElementById("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const loginError = document.getElementById("login-error");
  const loginBtn = document.getElementById("login-btn");

  loginError.classList.add("hidden");
  loginBtn.disabled = true;
  loginBtn.textContent = "Autenticando...";

  const email = document.getElementById("login-email").value.trim();
  const password = document.getElementById("login-password").value;

  try {
    await signInWithEmailAndPassword(auth, email, password);
  } catch (err) {
    let msg = "Não foi possível entrar. Verifique seu e-mail e senha.";
    if (err.code === "auth/invalid-credential" || err.code === "auth/wrong-password" || err.code === "auth/user-not-found") {
      msg = "E-mail ou senha incorretos.";
    } else if (err.code === "auth/unauthorized-domain") {
      msg = "Domínio não autorizado no Firebase. Adicione 'jonnascc.github.io' em Authentication > Configurações > Domínios autorizados.";
    } else if (err.code === "auth/too-many-requests") {
      msg = "Muitas tentativas seguidas. Aguarde alguns minutos.";
    }
    loginError.textContent = msg;
    loginError.classList.remove("hidden");
  } finally {
    loginBtn.disabled = false;
    loginBtn.textContent = "Entrar no Cockpit";
  }
});

document.getElementById("logout-btn").addEventListener("click", async () => {
  await signOut(auth);
});

// GESTÃO DE CREDENCIAIS API
function refreshApiStatus() {
  const groqKey = getGroqKey();
  const geminiKey = getGeminiKey();
  const btn = document.getElementById("api-status-btn");
  const dot = document.getElementById("api-dot");
  const text = document.getElementById("api-status-text");

  document.getElementById("groq-key-input").value = groqKey;
  document.getElementById("gemini-key-input").value = geminiKey;

  if (groqKey) {
    btn.className = "px-3.5 py-1.5 rounded-full text-xs font-medium border border-emerald-400/50 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 transition flex items-center gap-2 cursor-pointer";
    dot.className = "w-2 h-2 rounded-full bg-emerald-400";
    text.textContent = "Groq Ativa (~1s)";
  } else if (geminiKey) {
    btn.className = "px-3.5 py-1.5 rounded-full text-xs font-medium border border-teal-400/50 bg-teal-500/15 text-teal-200 hover:bg-teal-500/25 transition flex items-center gap-2 cursor-pointer";
    dot.className = "w-2 h-2 rounded-full bg-teal-400";
    text.textContent = "Gemini 3.5 Ativo (Falta Groq)";
  } else {
    btn.className = "px-3.5 py-1.5 rounded-full text-xs font-medium border border-amber-400/50 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25 transition flex items-center gap-2 cursor-pointer";
    dot.className = "w-2 h-2 rounded-full bg-amber-400";
    text.textContent = "Configurar API Groq";
    document.getElementById("api-config-panel").classList.remove("hidden");
  }
}

function toggleApiModal(forceState) {
  const panel = document.getElementById("api-config-panel");
  if (typeof forceState === "boolean") {
    panel.classList.toggle("hidden", !forceState);
  } else {
    panel.classList.toggle("hidden");
  }
  if (!panel.classList.contains("hidden")) {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
}

document.getElementById("api-status-btn").addEventListener("click", () => toggleApiModal());
document.getElementById("close-api-panel-btn").addEventListener("click", () => toggleApiModal(false));

document.getElementById("save-api-keys-btn").addEventListener("click", () => {
  const groqVal = document.getElementById("groq-key-input").value.trim();
  const geminiVal = document.getElementById("gemini-key-input").value.trim();

  if (!groqVal && !geminiVal) {
    alert("Cole sua chave da Groq (gsk_...) antes de salvar.");
    return;
  }
  if (groqVal && !groqVal.startsWith("gsk_")) {
    alert("A chave da Groq deve começar com 'gsk_'. Verifique se não colou no campo errado.");
    return;
  }
  if (geminiVal && !geminiVal.startsWith("AIza")) {
    alert("A chave do Gemini deve começar com 'AIza'. Verifique o segundo campo.");
    return;
  }

  if (groqVal) localStorage.setItem(GROQ_STORAGE_KEY, groqVal);
  else localStorage.removeItem(GROQ_STORAGE_KEY);

  if (geminiVal) localStorage.setItem(GEMINI_STORAGE_KEY, geminiVal);
  else localStorage.removeItem(GEMINI_STORAGE_KEY);

  refreshApiStatus();
  toggleApiModal(false);
  logStep("Credenciais de IA salvas no navegador com sucesso.", "success");
  setLiveStatus("API Configurada • Pronto", "success");
});

document.getElementById("clear-api-keys-btn").addEventListener("click", () => {
  localStorage.removeItem(GROQ_STORAGE_KEY);
  localStorage.removeItem(GEMINI_STORAGE_KEY);
  refreshApiStatus();
  logStep("Chaves de API removidas do navegador.", "warn");
});

document.getElementById("clear-log-btn").addEventListener("click", clearExecutionLog);

// NAVEGAÇÃO ENTRE ABAS
function switchTab(tab) {
  ["radar", "content", "links"].forEach((t) => {
    document.getElementById(`view-${t}`).classList.toggle("hidden", t !== tab);
    const btn = document.getElementById(`tab-btn-${t}`);
    if (t === tab) {
      btn.className = "tab-btn tab-active px-4 py-1.5 rounded-full font-medium transition cursor-pointer";
    } else {
      btn.className = "tab-btn px-4 py-1.5 rounded-full font-medium text-slate-300 hover:text-white transition cursor-pointer";
    }
  });
}

document.getElementById("tab-btn-radar").addEventListener("click", () => switchTab("radar"));
document.getElementById("tab-btn-content").addEventListener("click", () => switchTab("content"));
document.getElementById("tab-btn-links").addEventListener("click", () => switchTab("links"));

// PRESETS DE NICHO (GAMES, TATTOOS, HOME)
document.querySelectorAll(".niche-chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    const niche = chip.getAttribute("data-niche");
    document.getElementById("radar-niche").value = niche;
    logStep(`Nicho selecionado: "${niche}".`, "info");
  });
});

// RADAR DE PRODUTOS
function renderRadarLoading() {
  const skeletons = Array(4).fill(`
    <div class="glass-card rounded-2xl p-5 space-y-3 animate-pulse">
      <div class="flex justify-between gap-4">
        <div class="h-4 bg-teal-950 rounded w-2/3"></div>
        <div class="h-4 bg-emerald-950 rounded-full w-20"></div>
      </div>
      <div class="h-3 bg-slate-800/80 rounded w-full"></div>
      <div class="h-12 bg-amber-950/30 rounded-xl w-full"></div>
      <div class="h-8 bg-slate-800/60 rounded-xl w-full"></div>
    </div>
  `).join("");

  return `
    <div class="col-span-full glass-card rounded-2xl p-5 border-teal-400/40 flex flex-col sm:flex-row items-center justify-between gap-4">
      <div class="flex items-center gap-3.5">
        <div class="w-8 h-8 border-4 border-teal-400 border-t-transparent rounded-full animate-spin shrink-0"></div>
        <div>
          <p id="radar-status-text" class="text-sm font-semibold text-white">Minerando produtos quentes...</p>
          <p class="text-xs text-teal-200/70">Buscando oportunidades de alta conversão para o mercado selecionado</p>
        </div>
      </div>
      <div class="flex items-center gap-2">
        <span id="radar-timer" class="text-xs font-mono px-3 py-1 rounded-full bg-[#040c0e] border border-teal-900 text-amber-300">0.0s</span>
        <button data-cancel-request class="px-3 py-1 rounded-full bg-red-950/70 border border-red-700/70 hover:bg-red-900/70 text-xs text-red-200 cursor-pointer">
          Cancelar
        </button>
      </div>
    </div>
    ${skeletons}
  `;
}

async function runProductRadar() {
  const niche = document.getElementById("radar-niche").value.trim();
  const market = document.getElementById("radar-market").value;
  const lang = document.getElementById("radar-lang").value;
  const btn = document.getElementById("radar-btn");
  const container = document.getElementById("radar-results");

  btn.disabled = true;
  btn.innerHTML = `${SPINNER_SVG}<span>Minerando...</span>`;
  container.innerHTML = renderRadarLoading();

  setLiveStatus("Minerando produtos...", "running");
  logStep(`Comando acionado: Radar para nicho "${niche}" (${market}).`, "info");

  const startTime = performance.now();
  const timerInterval = setInterval(() => {
    const elapsed = ((performance.now() - startTime) / 1000).toFixed(1);
    const timerEl = document.getElementById("radar-timer");
    const liveTimer = document.getElementById("live-timer-badge");
    if (timerEl) timerEl.textContent = `${elapsed}s`;
    if (liveTimer) liveTimer.textContent = `${elapsed}s`;
  }, 100);

  const prompt = `Suggest 4 specific, high-converting physical or digital products ideal for faceless affiliate marketing on Pinterest and short videos in the niche "${niche}" targeting "${market}".
Write all field values in: ${lang}.
Focus on products easily found on Amazon.nl or Bol.com with strong visual appeal and good Euro (€) price points (€25 - €90) to help reach €100/month in commissions.
Return strictly a JSON object with a single key "produtos" containing an array of 4 objects, each with:
- "nome": product name
- "dor": specific problem solved in 1 sentence
- "gancho": 3-second scroll-stopping hook for Pinterest/Shorts
- "ticket": estimated price in € and commission potential
- "canal_ideal": best traffic channel (e.g., "Pinterest SEO + /go/ page" or "YouTube Shorts Demo")`;

  try {
    const { items, engine } = await fetchStructuredProducts(
      prompt,
      (statusMsg) => {
        const statusEl = document.getElementById("radar-status-text");
        if (statusEl) statusEl.textContent = statusMsg;
      },
      () => toggleApiModal(true)
    );

    lastRadarItems = items;
    const totalTime = ((performance.now() - startTime) / 1000).toFixed(2);
    setLiveStatus(`Concluído (${items.length} produtos em ${totalTime}s)`, "success");
    logStep(`Sucesso: ${items.length} produtos exibidos via ${engine} em ${totalTime}s.`, "success");

    const headerBadge = `
      <div class="col-span-full flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300 px-1">
        <span>✅ ${items.length} oportunidades mineradas em <strong class="text-emerald-400">${totalTime}s</strong></span>
        <span class="px-2.5 py-0.5 rounded-full bg-[#040c0e] border border-teal-800/70 font-mono text-[11px] text-teal-300">Motor: ${escapeHtml(engine)}</span>
      </div>
    `;

    container.innerHTML = headerBadge + items.map((item, idx) => `
      <div class="glass-card rounded-2xl p-5 flex flex-col justify-between space-y-4">
        <div class="space-y-2.5">
          <div class="flex items-start justify-between gap-2">
            <h3 class="font-bold text-white text-base">${escapeHtml(item.nome)}</h3>
            <span class="euro-pill text-[11px] px-2.5 py-0.5 rounded-full whitespace-nowrap font-semibold">${escapeHtml(item.ticket)}</span>
          </div>
          <p class="text-xs text-slate-200"><strong class="text-teal-300">Problema resolvido:</strong> ${escapeHtml(item.dor)}</p>
          <div class="hook-box p-3 rounded-xl text-xs">
            <strong class="text-amber-300">🎣 Hook:</strong> "${escapeHtml(item.gancho)}"
          </div>
          ${item.canal_ideal ? `<div class="text-[11px] text-slate-300">📍 <strong class="text-teal-300">Canal recomendado:</strong> ${escapeHtml(item.canal_ideal)}</div>` : ""}
        </div>
        <button
          data-select-product="${idx}"
          class="w-full py-2.5 rounded-xl bg-teal-900/60 hover:bg-orange-600 border border-teal-500/30 hover:border-orange-400 text-xs font-semibold text-white transition cursor-pointer"
        >
          Criar Roteiro / Pin para este Produto →
        </button>
      </div>
    `).join("");
  } catch (err) {
    setLiveStatus("Falha na execução", "error");
    logStep(`Falha encerrada: ${err.message}`, "error");
    container.innerHTML = `<div class="col-span-full p-4 rounded-xl bg-red-950/60 border border-red-700 text-xs text-red-200">⚠️ ${escapeHtml(err.message)}</div>`;
  } finally {
    clearInterval(timerInterval);
    btn.disabled = false;
    btn.innerHTML = `<span>Minerar Produtos (~1s)</span>`;
  }
}

document.getElementById("radar-btn").addEventListener("click", runProductRadar);

document.getElementById("radar-results").addEventListener("click", (e) => {
  const cancelBtn = e.target.closest("[data-cancel-request]");
  if (cancelBtn) {
    cancelActiveRequest();
    return;
  }

  const selectBtn = e.target.closest("[data-select-product]");
  if (selectBtn) {
    const idx = Number(selectBtn.getAttribute("data-select-product"));
    const item = lastRadarItems[idx];
    if (!item) return;

    document.getElementById("copy-product").value = item.nome || "";
    document.getElementById("copy-benefit").value = item.dor || "";
    document.getElementById("copy-lang").value = document.getElementById("radar-lang").value;
    document.getElementById("go-title").value = `${item.nome || "Featured Find"} • Official Amazon.nl Deal`;
    logStep(`Produto "${item.nome}" enviado para o Gerador de Conteúdo e /go/.`, "info");
    switchTab("content");
  }
});

// GERADOR DE CONTEÚDO EM STREAMING
async function generateCopy() {
  const product = document.getElementById("copy-product").value.trim();
  const format = document.getElementById("copy-format").value;
  const lang = document.getElementById("copy-lang").value;
  const benefit = document.getElementById("copy-benefit").value.trim();
  const btn = document.getElementById("copy-btn");
  const outBox = document.getElementById("copy-output-box");
  const outEl = document.getElementById("copy-output");
  const badge = document.getElementById("copy-stream-badge");
  const spinner = document.getElementById("copy-stream-spinner");
  const cancelBtn = document.getElementById("copy-cancel-btn");

  if (!product) {
    alert("Informe o nome do produto.");
    return;
  }

  btn.disabled = true;
  btn.innerHTML = `${SPINNER_SVG}<span>Gerando...</span>`;
  outEl.textContent = "";
  outBox.classList.remove("hidden");
  spinner.classList.remove("hidden");
  cancelBtn.classList.remove("hidden");
  badge.textContent = "Conectando...";
  badge.className = "text-[11px] px-2.5 py-0.5 rounded-full bg-teal-500/20 text-teal-200 border border-teal-500/40";

  setLiveStatus("Gerando copy em streaming...", "running");
  const startTime = performance.now();
  const timerInterval = setInterval(() => {
    const elapsed = ((performance.now() - startTime) / 1000).toFixed(1);
    document.getElementById("live-timer-badge").textContent = `${elapsed}s`;
  }, 100);

  const prompt = `Create a high-converting faceless affiliate marketing asset for the European market (Amazon.nl / Bol.com) optimized for Pinterest Business and short videos.
Language: ${lang}
Product: ${product}
Format: ${format}
Core Benefit: ${benefit || "Practical, aesthetic and high value for money"}

Structure clearly with:
1. 3 SCROLL-STOPPING HOOKS / SEO PIN TITLES (0-3s attention grabbers)
2. VISUAL DESIGN / SCENE-BY-SCENE GUIDE (Canva/Pexels visual idea + On-screen text overlay — remind NOT to use raw Amazon catalog photos)
3. CONVERSION DESCRIPTION STARTING WITH "#ad" + CALL TO ACTION (Directing buyers cleanly to the /go/ bridge link)
4. 6 HIGH-INTENT SEARCH KEYWORDS / HASHTAGS (Optimized for Pinterest & EU search discovery)`;

  try {
    const engineUsed = await streamCopyText(
      prompt,
      (chunk) => {
        outEl.textContent += chunk;
      },
      (statusMsg) => {
        badge.textContent = statusMsg;
      },
      () => toggleApiModal(true)
    );
    const totalTime = ((performance.now() - startTime) / 1000).toFixed(2);
    badge.textContent = `Concluído em ${totalTime}s (${engineUsed})`;
    badge.className = "text-[11px] px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/40";
    setLiveStatus(`Copy concluída em ${totalTime}s`, "success");
    logStep(`Roteiro gerado via ${engineUsed} em ${totalTime}s.`, "success");
  } catch (err) {
    badge.textContent = "Interrompido";
    badge.className = "text-[11px] px-2.5 py-0.5 rounded-full bg-red-500/20 text-red-300 border border-red-500/40";
    setLiveStatus("Erro ao gerar copy", "error");
    logStep(`Erro no gerador: ${err.message}`, "error");
    if (!outEl.textContent) {
      outEl.textContent = `⚠️ ${err.message}`;
    }
  } finally {
    clearInterval(timerInterval);
    spinner.classList.add("hidden");
    cancelBtn.classList.add("hidden");
    btn.disabled = false;
    btn.innerHTML = `<span>Gerar Copy em Tempo Real</span>`;
  }
}

document.getElementById("copy-btn").addEventListener("click", generateCopy);
document.getElementById("copy-cancel-btn").addEventListener("click", cancelActiveRequest);
document.getElementById("copy-output-btn").addEventListener("click", () => {
  const text = document.getElementById("copy-output").textContent;
  navigator.clipboard.writeText(text);
  alert("Copiado para a área de transferência!");
});

// CONSTRUTOR UTM & GERADOR DE PÁGINA PONTE (/GO/) EM BASE BEGE + CTA LARANJA
document.getElementById("build-utm-btn").addEventListener("click", () => {
  const base = document.getElementById("utm-url").value.trim();
  const source = document.getElementById("utm-source").value;
  const campaign = document.getElementById("utm-campaign").value.trim() || "eu_deal_01";

  if (!base) {
    alert("Cole o link original de afiliado primeiro.");
    return;
  }

  try {
    const url = new URL(base);
    url.searchParams.set("utm_source", source);
    url.searchParams.set("utm_medium", "faceless_eu");
    url.searchParams.set("utm_campaign", campaign);

    document.getElementById("utm-result").value = url.toString();
    document.getElementById("utm-result-box").classList.remove("hidden");
    logStep(`Link UTM gerado para campanha "${campaign}".`, "success");
  } catch {
    alert("Insira uma URL válida começando com https://");
  }
});

document.getElementById("copy-utm-btn").addEventListener("click", () => {
  const val = document.getElementById("utm-result").value;
  navigator.clipboard.writeText(val);
  alert("Link copiado!");
});

document.getElementById("download-go-btn").addEventListener("click", () => {
  const title = document.getElementById("go-title").value.trim() || "Featured Curated Find";
  const dest = document.getElementById("go-dest").value.trim();
  const lang = document.getElementById("go-lang").value;
  const filename = document.getElementById("go-filename").value.trim() || "deal.html";

  if (!dest) {
    alert("Informe o link de destino do afiliado.");
    return;
  }

  const i18n = {
    en: {
      htmlLang: "en",
      badge: "Verified Curated Find • EU",
      heading: "Checking official store availability...",
      sub: "You will be redirected automatically in 2 seconds.",
      cta: "View Official Offer →",
      disclosure: "#ad • As an Amazon Associate, we earn from qualifying purchases at no extra cost to you."
    },
    nl: {
      htmlLang: "nl",
      badge: "Geselecteerde Aanbieding • NL/EU",
      heading: "Officiële aanbieding controleren...",
      sub: "Je wordt binnen 2 seconden automatisch doorgestuurd.",
      cta: "Bekijk Officiële Aanbieding →",
      disclosure: "#ad • Als Amazon-partner verdienen wij aan in aanmerking komende aankopen zonder extra kosten voor jou."
    },
    pt: {
      htmlLang: "pt-BR",
      badge: "Achado Curado • Oferta Oficial",
      heading: "Verificando oferta oficial na loja...",
      sub: "Você será redirecionado automaticamente em 2 segundos.",
      cta: "Acessar Oferta Oficial →",
      disclosure: "#ad • Como associado Amazon, podemos receber comissão por compras qualificadas sem custo adicional para você."
    }
  }[lang] || {
    htmlLang: "en",
    badge: "Verified Curated Find • EU",
    heading: "Checking official store availability...",
    sub: "You will be redirected automatically in 2 seconds.",
    cta: "View Official Offer →",
    disclosure: "#ad • As an Amazon Associate, we earn from qualifying purchases at no extra cost to you."
  };

  const safeTitle = escapeHtml(title);
  const safeDest = escapeHtml(dest);

  const htmlContent = `<!DOCTYPE html>
<html lang="${i18n.htmlLang}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle}</title>
  <meta http-equiv="refresh" content="2;url=${safeDest}" />
  <style>
    body {
      margin: 0;
      font-family: system-ui, -apple-system, sans-serif;
      background: #f5efe6;
      color: #1c1917;
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      text-align: center;
      padding: 20px;
    }
    .card {
      max-width: 440px;
      background: #fffdf9;
      border: 1px solid #e7dec8;
      border-top: 5px solid #14b8a6;
      border-radius: 18px;
      padding: 32px 28px;
      box-shadow: 0 18px 40px rgba(28, 25, 23, 0.08);
    }
    .badge {
      display: inline-block;
      background: #d1fae5;
      color: #065f46;
      border: 1px solid #6ee7b7;
      font-size: 12px;
      font-weight: 700;
      padding: 4px 12px;
      border-radius: 999px;
      margin-bottom: 14px;
    }
    h2 {
      margin: 0 0 8px;
      font-size: 20px;
      color: #134e4a;
    }
    .product {
      font-size: 16px;
      font-weight: 700;
      color: #1c1917;
      margin: 10px 0;
    }
    .muted {
      color: #57534e;
      font-size: 14px;
      margin: 6px 0;
    }
    .btn {
      display: inline-block;
      margin-top: 20px;
      padding: 13px 26px;
      background: linear-gradient(135deg, #f97316, #ea580c);
      color: #ffffff;
      text-decoration: none;
      border-radius: 12px;
      font-weight: 700;
      box-shadow: 0 8px 20px rgba(249, 115, 22, 0.28);
    }
    .disclosure {
      margin-top: 22px;
      padding-top: 14px;
      border-top: 1px solid #efe7d6;
      font-size: 11px;
      color: #78716c;
      line-height: 1.4;
    }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">${i18n.badge}</div>
    <h2>${i18n.heading}</h2>
    <p class="product">${safeTitle}</p>
    <p class="muted">${i18n.sub}</p>
    <a class="btn" href="${safeDest}" rel="nofollow sponsored">${i18n.cta}</a>
    <p class="disclosure">${i18n.disclosure}</p>
  </div>
  <script>setTimeout(function(){ window.location.href = ${JSON.stringify(dest)}; }, 2000);<\/script>
</body>
</html>`;

  const blob = new Blob([htmlContent], { type: "text/html;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename.endsWith(".html") ? filename : `${filename}.html`;
  a.click();
  logStep(`Página ponte "${a.download}" (Base Bege + CTA Laranja) gerada e baixada.`, "success");
});
