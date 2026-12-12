/**
 * KPAO 手机端 IM 原型 · 交互逻辑
 * 纯静态、无依赖。数据来自 data.js（演示假数据）。
 */
(function () {
  "use strict";

  const D = window.KPAO;
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const DEPT_ORDER = ["lead", "content", "research", "project"];

  const el = {
    app: $("#app"),
    pages: $$(".page"),
    tabs: $$(".tab"),
    tabBadge: $("#tabBadge"),
    chatList: $("#chatList"),
    contactList: $("#contactList"),
    chatSearch: $("#chatSearch"),
    contactSearch: $("#contactSearch"),
    chatSearchClear: $("#chatSearchClear"),
    contactSearchClear: $("#contactSearchClear"),
    chatView: $("#chatView"),
    chatAvatar: $("#chatAvatar"),
    chatName: $("#chatName"),
    chatStatus: $("#chatStatus"),
    chatScroll: $("#chatScroll"),
    imageInput: $("#imageInput"),
  fileInput: $("#fileInput"),
    pendingImage: $("#pendingImage"),
    pendingImageThumb: $("#pendingImageThumb"),
    quickRow: $("#quickRow"),
    composerInput: $("#composerInput"),
    mentionBtn: $("#mentionBtn"),
    sendBtn: $("#sendBtn"),
    stopBtn: $("#stopBtn"),
    sheetLayer: $("#sheetLayer"),
    sheet: $("#sheet"),
    toast: $("#toast"),
    themeValue: $("#themeValue"),
    zoomSwitch: $("#zoomSwitch"),
    metaTheme: $("#metaTheme")
  };

  const state = {
    tab: "chats",
    chatId: null,
    searchChat: "",
    searchContact: "",
    // 生产/原型一律从空状态启动；真实数据由 liveLoadState 拉取。
    // 不再把 data.js 的示例会话/消息灌进来，避免被误认为用户发过的内容。
    bots: [],
    botMap: {},
    convs: [],
    messages: {},
    theme: "auto",
    replyTimer: null,
    addBotDept: "content",
    groupSelection: new Set(),
    memberSelection: new Set(),
    pins: [],
    pendingImage: null,
    pendingFile: null,
    lastAt: {},
    live: false,
    liveState: null,
    liveLastChat: "",
    liveBusy: false,
    tasks: {},
    chatMeta: {},
    approvals: [],
    liveRunning: false,
    liveWork: {},
    liveActivity: {},
    sessionWork: {},
    pending: { approvals: [], questions: [], secrets: [] },
    pendingRuns: {},
    deliverables: [],
    trace: [],
    traceToken: 0,
    traceSheetOpen: false,
    notifySystem: false,
    notifyRunning: null,
    notifySeen: {},
    pushSeen: {},
    resumeBusy: false,
    lastResumeAt: 0,
    ownerMap: {},
    qSelected: {},
    mySessions: [],
    hidden: [],
    agentSessionId: null,
    quickTarget: null
  };

  function rebuildBotMap() {
    state.botMap = Object.fromEntries(state.bots.map((b) => [b.id, b]));
  }
  function bot(id) {
    return state.botMap[id] || state.botMap.A00;
  }
  function convById(id) {
    return state.convs.find((c) => c.id === id);
  }
  rebuildBotMap();

  // 初始群：11 个 Bot + 用户
  state.convs.forEach((conv) => {
    if (conv.kind === "group" && !conv.memberIds) {
      conv.memberIds = state.bots.map((b) => b.id);
      conv.members = conv.memberIds.length + 1;
    }
  });

  /* ---------------------------- 实时数据（网关 IM 适配层） ---------------------------- */

  const COLOR_DEPT = {
    deepseek: "lead", blue: "project", purple: "project", indigo: "project",
    red: "content", orange: "content", yellow: "content", pink: "content",
    green: "research", teal: "research", cyan: "research",
    gray: "lead", grey: "lead", black: "lead", white: "lead"
  };
  const DEPT_COLOR = { lead: "deepseek", content: "red", research: "green", project: "blue" };
  const GLYPH_HINTS = [
    ["内容研究", "研"], ["内容编辑", "编"], ["内容审稿", "审"], ["选题", "题"],
    ["行业", "情"], ["商业", "商"], ["机会", "机"], ["项目经理", "项"],
    ["执行", "执"], ["质量", "验"]
  ];

  function botGlyph(name) {
    const text = String(name || "");
    for (const [hint, glyph] of GLYPH_HINTS) {
      if (text.includes(hint)) return glyph;
    }
    return text.trim().slice(0, 1) || "B";
  }

  function hm(timestamp) {
    if (!timestamp) return "";
    const date = new Date(Number(timestamp));
    if (Number.isNaN(date.getTime())) return "";
    return String(date.getHours()).padStart(2, "0") + ":" + String(date.getMinutes()).padStart(2, "0");
  }

  function isLivePage() {
    return location.protocol === "http:" || location.protocol === "https:";
  }

  async function liveFetch(path, options = {}) {
    const method = String(options.method ?? "GET").toUpperCase();
    const attempts = method === "GET" ? 2 : 1;
    let lastError = null;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 25000);
      try {
        const response = await fetch(path, { cache: "no-store", ...options, signal: controller.signal });
        const json = await response.json().catch(() => null);
        if (!response.ok) throw new Error(json?.error?.message ?? `请求失败（${response.status}）`);
        if (json && json.ok === false) throw new Error(json?.error?.message ?? "请求失败");
        return json;
      } catch (error) {
        lastError = error;
        if (attempt + 1 < attempts) await new Promise((resolve) => setTimeout(resolve, 500));
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastError ?? new Error("请求失败");
  }

  const BOT_PROFILES = [
    ["内容研究", "content", "内容部 · 受众与洞察"],
    ["选题", "content", "内容部 · 选题与大纲"],
    ["内容编辑", "content", "内容部 · 初稿与润色"],
    ["内容审稿", "content", "内容部 · 事实核查"],
    ["行业", "research", "研究部 · 行业情报"],
    ["商业", "research", "研究部 · 商业分析"],
    ["机会", "research", "研究部 · 机会评估"],
    ["项目经理", "project", "项目部 · 项目推进"],
    ["执行", "project", "项目部 · 执行交付"],
    ["质量", "project", "项目部 · 验收审查"],
    ["Chief", "lead", "总协调 · 统筹"],
    ["DSH", "lead", "主助手 · 桌面端"]
  ];

  function liveProfile(name, color) {
    const text = String(name || "");
    const hit = BOT_PROFILES.find(([keyword]) => text.includes(keyword));
    if (hit) return { dept: hit[1], role: hit[2] };
    return { dept: COLOR_DEPT[String(color || "").toLowerCase()] ?? "content", role: "" };
  }

  function mapLiveBot(bot, workBots, activity) {
    const act = activity?.[bot.id];
    const running =
      !!(workBots && workBots[bot.id]) ||
      act === "thinking" || act === "working" || act === "waiting" || act === "alert";
    const profile = liveProfile(bot.name, bot.color);
    const role = bot.role || profile.role || "Bot";
    return {
      id: bot.id,
      name: bot.name || "Bot",
      glyph: botGlyph(bot.name),
      dept: profile.dept,
      role: role || "Bot",
      short: role || "Bot",
      status: running ? "busy" : "online",
      statusText: running ? (act === "alert" ? "等待审批" : act === "waiting" ? "等待结果" : "运行中") : "在线"
    };
  }

  function mapLiveRoom(room) {
    return {
      id: room.id,
      kind: "group",
      name: room.name || "群聊",
      memberIds: Array.isArray(room.members) ? room.members : [],
      members: (room.members?.length ?? 0) + 1,
      last: String(room.preview || "暂无消息").replace(/\s+/g, " ").slice(0, 80),
      time: "",
      unread: 0,
      lastAt: 0
    };
  }

  /** 把 ds-bot 的 work 描述翻成一句中文状态。 */
  function liveWorkText(work) {
    const status = statusFromWork(work, "");
    return status ? status.text : "思考中…";
  }

  const TOOL_LABELS = {
    message_bot: "联系 Bot",
    post_to_group: "群内发言",
    update_bot: "更新 Bot",
    update_group: "更新群",
    list_bots: "查看成员",
    list_agents: "查看成员",
    ask_user: "等待选择"
  };

  function statusFromWork(work, prefix) {
    if (!work) return null;
    if (work.switching) return { text: prefix + "切换工作区…", meta: "", since: work.since };
    if (work.tool) {
      const meta = [work.target, work.note, work.said]
        .filter(Boolean)
        .join(" · ")
        .slice(0, 80);
      const label = TOOL_LABELS[work.tool];
      const text = label
        ? prefix + `正在${label}`
        : prefix + `正在调用 ${work.tool}`;
      return { text, meta, since: work.since };
    }
    return {
      text: prefix + "思考中…",
      meta: work.said ? String(work.said).slice(0, 60) : "",
      since: work.since
    };
  }

  function activityText(status) {
    return (
      {
        thinking: "思考中…",
        working: "处理中…",
        waiting: "等待结果…",
        alert: "等待审批"
      }[status] ?? "处理中…"
    );
  }

  /** 当前会话是否在跑，以及跑什么。 */
  function liveStatusFor(conv) {
    if (!conv || !state.live) return null;
    const work = state.liveWork ?? {};
    const activity = state.liveActivity ?? {};
    if (conv.kind === "group") {
      const list = Array.isArray(work.rooms?.[conv.id]) ? work.rooms[conv.id] : [];
      if (list.length > 0) {
        const first = list[0];
        const name = state.botMap[first.botId]?.name ?? "Bot";
        const status = statusFromWork(first, "");
        if (status) {
          status.meta = status.meta ? `${name} · ${status.meta}` : name;
          return status;
        }
      }
      if (work.turns?.[conv.id]) return { text: "群里正在处理…", meta: "", since: work.turns[conv.id] };
      return null;
    }
    const botWork = work.bots?.[conv.id];
    if (botWork) return statusFromWork(botWork, "");
    const sessionStatus = state.sessionWork?.[conv.id];
    if (sessionStatus) return statusFromWork(sessionStatus, "");
    if (work.turns?.[conv.id]) return { text: "处理中…", meta: "", since: work.turns[conv.id] };
    if (activity[conv.id]) return { text: activityText(activity[conv.id]), meta: "", since: undefined };
    const pendingSince = state.pendingRuns?.[conv.id];
    if (pendingSince) return { text: "已发送，正在处理…", meta: "", since: pendingSince };
    return null;
  }

  /** 同步聊天头部状态 + 底部「思考中 / 正在调用工具」提示条。 */
  function updateLiveStatus() {
    const conv = currentConv();
    const live = state.live && conv ? liveStatusFor(conv) : null;
    const typing = $("#liveTyping");
    if (typing) typing.hidden = true;
    renderTraceBar();
    updateComposerSend();
    if (!conv || !state.chatId) return;
    const header = $("#chatStatus");
    if (!header) return;
    if (live) {
      header.innerHTML = `<i class="st-dot busy"></i>${esc(live.text)}`;
      return;
    }
    if (conv.kind === "group") {
      header.innerHTML = `<i class="st-dot online"></i>${conv.memberIds.length + 1} 位成员 · ${deptCount(conv)} 个部门`;
    } else {
      const target = state.botMap[conv.id];
      header.innerHTML = !target
        ? `<i class="st-dot online"></i>普通会话 · 可直接对话`
        : target.agent
          ? `<i class="st-dot online"></i>桌面端会话 · 可直接对话`
          : `<i class="st-dot ${statusDotClass(target)}"></i>${esc(target.statusText)} · ${esc(
              D.DEPTS[target.dept].name
            )}`;
    }
  }

  function setDataSource(text) {
    const node = $("#dataSource");
    if (node) node.textContent = text;
  }

  async function liveLoadState() {
    if (state.stateLoadPromise) return state.stateLoadPromise;
    const promise = liveLoadStateOnce();
    state.stateLoadPromise = promise;
    try {
      return await promise;
    } finally {
      if (state.stateLoadPromise === promise) state.stateLoadPromise = null;
    }
  }

  const SHELL_STATE_KEY = "kpao-shell-state-v1";

  function saveShellState() {
    try {
      localStorage.setItem(SHELL_STATE_KEY, JSON.stringify({
        at: Date.now(),
        bots: state.bots,
        convs: state.convs,
        liveState: state.liveState,
        lastAt: state.lastAt,
        agentSessionId: state.agentSessionId
      }));
    } catch {}
  }

  function restoreShellState() {
    try {
      const cached = JSON.parse(localStorage.getItem(SHELL_STATE_KEY) || "null");
      if (!cached || !Array.isArray(cached.convs) || !Array.isArray(cached.bots)) return false;
      state.bots = cached.bots;
      state.convs = cached.convs;
      state.liveState = cached.liveState ?? null;
      state.liveWork = state.liveState?.work ?? {};
      state.liveActivity = state.liveState?.activity ?? {};
      state.lastAt = cached.lastAt ?? state.lastAt;
      state.agentSessionId = cached.agentSessionId ?? state.agentSessionId;
      rebuildBotMap();
      state.live = true;
      state.offline = true;
      renderChats();
      renderContacts();
      setDataSource("本地缓存 · " + hm(cached.at || Date.now()));
      return true;
    } catch { return false; }
  }
  async function liveLoadStateOnce() {
    const snapshot = await liveFetch("/__im/state");
    window.__kpaoHeartbeat?.();
    setDataSource("真实数据 · " + hm(Date.now()));
    state.offline = false;
    state.liveState = snapshot;
    state.liveWork = snapshot.work ?? {};
    state.liveActivity = snapshot.activity ?? {};
    state.sessionWork = { ...(state.sessionWork ?? {}), ...(snapshot.sessionWork ?? {}) };
    buildOwnerMap(snapshot);
    const workBots = snapshot.work?.bots ?? {};
    const activity = snapshot.activity ?? {};
    const runningSessionIds = new Set([
      ...Object.keys(snapshot.work?.turns ?? {}),
      ...Object.keys(snapshot.work?.bots ?? {}),
      ...Object.keys(snapshot.work?.rooms ?? {}),
      ...Object.keys(snapshot.sessionWork ?? {}),
      ...Object.keys(snapshot.activity ?? {}),
    ]);
    const agentBots = (snapshot.agents ?? []).map((agent) => {
      const sessions = Array.isArray(agent.sessions) ? agent.sessions : [];
      // 手机端只保留一个 DSH Agent 行：用户选中的会话优先（新建/切换不会被别的会话抢走），
      // 只有选中的会话不在 Agent 名下时才跟着正在跑的 session 走，这样从桌面/其他端口
      // 发起的任务也能在这里看到实时对话和执行状态。
      const running = sessions.filter((id) => runningSessionIds.has(id));
      // 用户显式选中的会话优先；只有它不在 Agent 名下时才退回到「正在跑的 / 最新的」，
      // 否则后台有别的会话在跑时，新建会话会被抢走，看起来像没切过去。
      const preferred = sessions.includes(state.agentSessionId) ? state.agentSessionId : null;
      const chosen = preferred ?? (running.length > 0 ? running[running.length - 1] : sessions[sessions.length - 1]);
      if (chosen && chosen !== state.agentSessionId) {
        state.agentSessionId = chosen;
        try { localStorage.setItem("kpao-agent-session", chosen); } catch {}
      }
      const sessionRunning = !!running.length || !!state.sessionWork?.[chosen];
      return {
        id: chosen || agent.id,
        sessionRunning,
        runningCount: running.length,
        _sessions: sessions,
        name: agent.name || "DSH Agent",
        glyph: "D",
        dept: "lead",
        role: "DSH Agent · 桌面端会话",
        short: "桌面端主助手",
        status: sessionRunning ? "busy" : "online",
        statusText: sessionRunning ? "执行中" : "在线",
        agent: true
      };
    });
    // 老账号的 kpao-hidden 里可能已经躺着 DSH Agent 的会话 id（历史遗留），清一次，
    // 否则那一行永远显示不出来。
    if (Array.isArray(state.hidden) && state.hidden.length > 0) {
      const agentSessionIds = new Set(agentBots.flatMap((agent) => agent._sessions ?? []));
      const kept = state.hidden.filter((id) => !agentSessionIds.has(id));
      if (kept.length !== state.hidden.length) {
        state.hidden = kept;
        try {
          saveHidden();
        } catch {}
      }
    }
    state.bots = [
      ...(snapshot.bots ?? []).map((bot) => mapLiveBot(bot, workBots, activity)),
      ...agentBots
    ];
    rebuildBotMap();
    let extraConvs = [];
    const previousConvs = Array.isArray(state.convs) ? state.convs.slice() : [];
    state.convs = [      ...(snapshot.rooms ?? []).map((room) => ({
        ...mapLiveRoom(room),
        lastAt: Number(state.lastAt[room.id]) || 0
      })),
      ...agentBots.map((agent) => ({
        id: state.agentSessionId || agent.sessions?.[0] || agent.id,
        kind: "bot",
        name: agent.name || "DSH Agent",
        last: agent.sessionRunning ? `执行中${agent.runningCount > 1 ? ` · ${agent.runningCount} 个会话` : ""}` : "当前 DSH 会话 · 可直接对话",
        time: "",
        unread: 0,
        lastAt: Number(state.lastAt[state.agentSessionId || agent.sessions?.[0] || agent.id]) || 0,
        agentSession: true
      })),
      ...(snapshot.bots ?? []).map((bot) => {
        const mapped = state.botMap[bot.id];
        return {
          id: bot.id,
          kind: "bot",
          last: mapped?.role || "点开开始对话",
          time: "",
          unread: 0,
          lastAt: Number(state.lastAt[bot.id]) || 0
        };
      })
    // DSH Agent 是唯一入口行，不能被"清除对话"藏掉：一旦它的会话 id 进了 hidden，
    // 而 agentSessionId 又被清空回落到同一条会话，主页就再也看不到这个 Agent（2026-12-07 就是这么丢的）。
    ].filter((conv) => conv.agentSession === true || !state.hidden.includes(conv.id));
    const pinnedPrevious = previousConvs.filter(
      (conv) => !conv.agentSession && isPinned(conv) && !state.convs.some((next) => next.id === conv.id)
    );
    if (pinnedPrevious.length > 0) state.convs = [...state.convs, ...pinnedPrevious];
    state.live = true;
    let savedTarget = null;
    try {
      savedTarget = localStorage.getItem("kpao-quick-target");
    } catch {}
    if (!state.quickTarget || !convById(state.quickTarget)) {
      state.quickTarget =
        savedTarget && convById(savedTarget)
          ? savedTarget
          : snapshot.bots?.[0]?.id ?? state.bots[0]?.id ?? null;
    }
    renderQuickCompose();
    try {
      const tasks = await liveFetch("/__im/tasks");
      state.tasks = Object.fromEntries((tasks.tasks ?? []).map((task) => [task.id, task]));
    } catch {
      state.tasks = {};
    }
    renderApprovals(snapshot.work?.approvals ?? []);
    renderChats();
    renderContacts();
    refreshMyStats();
    saveShellState();
    return snapshot;
  }

  const TASK_STATUS = {
    completed: "已完成", in_progress: "进行中", blocked: "阻塞",
    review: "待验收", assigned: "已分配", pending: "待分配",
    rejected: "返工", cancelled: "已取消"
  };

  function buildOwnerMap(snapshot) {
    const map = {};
    (snapshot.bots ?? []).forEach((item) => {
      if (item.sessionId) map[item.sessionId] = item.id;
    });
    (snapshot.agents ?? []).forEach((agent) => {
      (agent.sessions ?? []).forEach((id) => {
        map[id] = id;
      });
    });
    state.ownerMap = map;
  }

  function pendingFor(id) {
    const owner = (item) => state.ownerMap[item.sessionId] || item.sessionId;
    return {
      approvals: (state.pending.approvals ?? []).filter((item) => owner(item) === id),
      questions: (state.pending.questions ?? []).filter((item) => owner(item) === id),
      secrets: (state.pending.secrets ?? []).filter((item) => owner(item) === id)
    };
  }

  let notifyHideTimer = null;

  function notificationSupported() {
    return (
      typeof window.Notification !== "undefined" &&
      "serviceWorker" in navigator &&
      window.isSecureContext === true
    );
  }

  function urlBase64ToUint8Array(base64) {
    const padding = "=".repeat((4 - (base64.length % 4)) % 4);
    const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
    const bytes = new Uint8Array(raw.length);
    for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index);
    return bytes;
  }

  async function ensurePushSubscription() {
    if (!notificationSupported() || !("PushManager" in window)) return false;
    try {
      const registration = await navigator.serviceWorker.ready;
      if (!registration || !registration.pushManager) return false;
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        const keyData = await liveFetch("/__im/push/public-key");
        if (!keyData?.publicKey) return false;
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(keyData.publicKey),
        });
      }
      await liveFetch("/__im/push/subscribe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ subscription }),
      });
      return true;
    } catch {
      return false;
    }
  }

  async function removePushSubscription() {
    try {
      if (!("serviceWorker" in navigator)) return;
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration?.pushManager?.getSubscription();
      if (subscription) {
        await liveFetch("/__im/push/unsubscribe", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ endpoint: subscription.endpoint }),
        });
        await subscription.unsubscribe();
      }
    } catch {}
  }

  function registerNotificationWorker() {
    if (!("serviceWorker" in navigator) || !isLivePage()) return;
    navigator.serviceWorker.addEventListener("message", (event) => {
      const data = event.data ?? {};
      if (data.type === "dsh-push") {
        if (data.convId) state.pushSeen[data.convId] = Date.now();
        return;
      }
      if (data.type !== "dsh-push-open") return;
      if (data.convId) state.pushSeen[data.convId] = Date.now();
      state.lastResumeAt = 0;
      if (data.convId) location.hash = "#/chat/" + encodeURIComponent(data.convId);
      resumeLive();
    });
    navigator.serviceWorker.register("/__proto/sw.js?v=20261122w", { scope: "/__proto/" }).then((registration) => registration.update()).catch(() => {});
  }

  function updateNotifyUI() {
    const sub = $("#notifySub");
    const value = $("#notifyValue");
    if (sub) {
      sub.textContent = notificationSupported()
        ? state.notifySystem
          ? "系统通知 + 应用内提醒"
          : "应用内提醒已开启"
        : "应用内提醒（系统通知需添加到主屏幕）";
    }
    if (value) {
      if (!notificationSupported()) value.textContent = "不支持";
      else if (state.notifySystem) value.textContent = "已开启";
      else value.textContent = "未开启";
    }
  }

  async function toggleSystemNotify() {
    if (!notificationSupported()) {
      showToast("当前浏览器不支持系统通知；iOS 需先「添加到主屏幕」");
      return;
    }
    if (state.notifySystem) {
      state.notifySystem = false;
      try {
        localStorage.setItem("kpao-notify-system", "0");
      } catch {}
      updateNotifyUI();
      void removePushSubscription();
      showToast("系统通知已关闭，应用内提醒仍然有效");
      return;
    }
    if (Notification.permission === "granted") {
      state.notifySystem = true;
      try {
        localStorage.setItem("kpao-notify-system", "1");
      } catch {}
      updateNotifyUI();
      void ensurePushSubscription().then((ok) => {
        showToast(ok ? "系统通知已开启（含后台 Web Push）" : "系统通知已开启；后台推送未订阅，仅前台提醒");
      });
      return;
    }
    const permission = await Notification.requestPermission();
    if (permission === "granted") {
      state.notifySystem = true;
      try {
        localStorage.setItem("kpao-notify-system", "1");
      } catch {}
      updateNotifyUI();
      void ensurePushSubscription().then((ok) => {
        showToast(ok ? "系统通知已开启（含后台 Web Push）" : "系统通知已开启；后台推送未订阅，仅前台提醒");
      });
    } else {
      showToast("没有获得通知权限，应用内提醒仍然有效");
    }
  }

  function hideNotifyBanner() {
    const banner = $("#notifyBanner");
    if (banner) banner.hidden = true;
  }

  function showNotify(title, body, convId) {
    const banner = $("#notifyBanner");
    const titleEl = $("#notifyTitle");
    const bodyEl = $("#notifyBody");
    if (!banner || !titleEl || !bodyEl) return;
    titleEl.textContent = title;
    bodyEl.textContent = body;
    banner.dataset.conv = convId || "";
    banner.hidden = false;
    if (notifyHideTimer !== null) clearTimeout(notifyHideTimer);
    notifyHideTimer = setTimeout(() => {
      notifyHideTimer = null;
      banner.hidden = true;
    }, 9000);
    if (
      !state.notifySystem ||
      !notificationSupported() ||
      Notification.permission !== "granted"
    ) return;

    const options = {
      body,
      tag: convId || title,
      data: { convId: convId || "" },
      renotify: true,
    };
    // iOS PWA / Android Chrome 必须走 ServiceWorkerRegistration.showNotification；
    // new Notification() 在 iOS 主屏幕 App 里通常直接失败。
    void (async () => {
      try {
        const registration = await Promise.race([
          navigator.serviceWorker.ready,
          new Promise((resolve) => setTimeout(() => resolve(null), 1500)),
        ]);
        if (registration && typeof registration.showNotification === "function") {
          await registration.showNotification(title, options);
          return;
        }
      } catch {}
      try {
        if (typeof Notification !== "undefined") {
          const notification = new Notification(title, options);
          notification.onclick = () => {
            window.focus();
            if (convId) location.hash = "#/chat/" + convId;
            notification.close();
          };
        }
      } catch {}
    })();
  }

  function collectRunningIds() {
    const ids = new Set();
    for (const group of ["bots", "rooms"]) {
      Object.keys(state.liveWork?.[group] ?? {}).forEach((id) => ids.add(id));
    }
    Object.keys(state.liveWork?.turns ?? {}).forEach((id) => ids.add(id));
    Object.keys(state.sessionWork ?? {}).forEach((id) => ids.add(id));
    for (const [id, value] of Object.entries(state.liveActivity ?? {})) {
      if (value && value !== "idle") ids.add(id);
    }
    return ids;
  }

  function checkRunningNotifications() {
    if (!state.live) return;
    const now = collectRunningIds();
    if (state.notifyRunning !== null) {
      for (const id of state.notifyRunning) {
        if (now.has(id)) {
          delete state.pushSeen[id];
          continue;
        }
        if (state.pushSeen?.[id] && Date.now() - state.pushSeen[id] < 10 * 60 * 1000) continue;
        const conv = convById(id);
        if (!conv) continue;
        state.notifyDoneAt = state.notifyDoneAt ?? {};
        if (Date.now() - Number(state.notifyDoneAt[id] ?? 0) < 60_000) continue;
        state.notifyDoneAt[id] = Date.now();
        const messages = state.messages[id] ?? [];
        const last = messages.filter((m) => m.type === "text" || m.type === "file").at(-1);
        const preview = last
          ? String(last.text ?? last.file?.name ?? "").replace(/\s+/g, " ").slice(0, 60)
          : "";
        showNotify("任务完成", `${convName(conv)}${preview ? " · " + preview : ""}`, id);
      }
    }
    state.notifyRunning = now;
  }

  function notifyPendingCards() {
    const seen = state.notifySeen;
    for (const item of state.pending.approvals ?? []) {
      if (seen[item.eventId]) continue;
      seen[item.eventId] = true;
      const convId = state.ownerMap[item.sessionId] || item.sessionId;
      showNotify(
        "需要你确认",
        `工具审批：${item.toolName || "工具"}${item.reason ? " · " + String(item.reason).slice(0, 50) : ""}`,
        convId
      );
    }
    for (const item of state.pending.secrets ?? []) {
      if (seen[item.eventId]) continue;
      seen[item.eventId] = true;
      const convId = state.ownerMap[item.sessionId] || item.sessionId;
      showNotify(item.kind === "allow" ? "需要授权密钥" : "需要填写密钥", `${item.name || "密钥"}${item.purpose ? " · " + String(item.purpose).slice(0, 50) : ""}`, convId);
    }
    for (const bundle of state.pending.questions ?? []) {
      if (seen[bundle.eventId]) continue;
      seen[bundle.eventId] = true;
      const convId = state.ownerMap[bundle.sessionId] || bundle.sessionId;
      const first = bundle.questions?.[0];
      showNotify("需要你选择", String(first?.question ?? "有一个选择题待处理").slice(0, 80), convId);
    }
    const keys = Object.keys(seen);
    if (keys.length > 200) {
      state.notifySeen = {};
      keys.slice(-100).forEach((key) => {
        state.notifySeen[key] = true;
      });
    }
  }

  async function loadPending() {
    if (!state.live) return;
    const token = state.pendingToken ?? 0;
    try {
      const data = await liveFetch("/__im/pending");
      if (token !== (state.pendingToken ?? 0)) return;
      const closed = state.closedCards ?? {};
      state.pending = {
        approvals: (data.approvals ?? []).filter((item) => !closed[item.eventId]),
        questions: (data.questions ?? []).filter((item) => !closed[item.eventId]),
        secrets: (data.secrets ?? []).filter((item) => !closed[item.eventId])
      };
      renderCardDock();
      notifyPendingCards();
    } catch {}
  }

  async function loadTrace(id) {
    const token = state.traceToken ?? 0;
    if (!state.live || !id) {
      state.trace = [];
      renderTraceBar();
      return;
    }
    try {
      const data = await liveFetch("/__im/trace?id=" + encodeURIComponent(id) + "&limit=200");
      if (state.chatId !== id || state.traceToken !== token) return;
      state.trace = data.items ?? [];
      renderTraceBar();
      if (state.traceSheetOpen) renderTraceSheetBody();
    } catch {}
  }

  function toolArgSummary(args) {
    const text = String(args ?? "");
    const match = text.match(/"(?:command|file_path|path|query|url)"\s*:\s*"([^"]{0,140})"/);
    return (match ? match[1] : text).replace(/\s+/g, " ").trim().slice(0, 64);
  }

  function renderTraceBar() {
    const bar = $("#traceBar");
    if (!bar) return;
    const items = state.trace ?? [];
    const live = state.live && state.chatId ? liveStatusFor(currentConv()) : null;
    const running = !!live;
    const show = !!(state.chatId && (items.length > 0 || running));
    bar.hidden = !show;
    if (!show) return;
    const seconds = live && live.since ? Math.max(0, Math.floor((Date.now() - live.since) / 1000)) : 0;
    const textEl = $("#traceBarText");
    const countEl = $("#traceCount");
    const linesEl = $("#traceBarLines");
    let label = running ? "处理中" : "最近一轮";
    if (running && seconds > 0) label += " · " + seconds + "s";
    if (!running && items.length > 0) label += " · " + items.length + " 步";
    if (textEl) textEl.textContent = label;
    if (countEl) countEl.textContent = items.length > 0 ? items.length + " 步" : "";
    if (linesEl) {
      const last = items.slice(-1);
      if (last.length === 0) {
        linesEl.innerHTML = '<div class="trace-line"><span class="trace-line-k">·</span><span class="trace-line-t">等待思考或工具输出…</span></div>';
      } else {
        linesEl.innerHTML = last
          .map((item) => {
            const who = item.sender ? '<span class="trace-line-who">' + esc(item.sender) + "</span>" : "";
            if (item.kind === "thinking") {
              const text = String(item.text ?? "").replace(/\s+/g, " ").trim().slice(0, 90);
              return '<div class="trace-line">' + who + '<span class="trace-line-t">' + esc(text) + "</span></div>";
            }
            const name = String(item.name || "tool");
            const summary = toolArgSummary(item.args);
            return '<div class="trace-line' + (item.isError ? " is-err" : "") + '">' + who + '<span class="trace-line-t"><b>' + esc(name) + "</b>" + (summary ? " " + esc(summary) : "") + "</span></div>";
          })
          .join("");
      }
    }
    bar.classList.toggle("is-running", running);
  }

  let traceSheetTimer = null;

  function stopTraceSheetTimer() {
    if (traceSheetTimer !== null) {
      clearInterval(traceSheetTimer);
      traceSheetTimer = null;
    }
    state.traceSheetOpen = false;
  }

  function startTraceSheetTimer() {
    stopTraceSheetTimer();
    state.traceSheetOpen = true;
    traceSheetTimer = setInterval(() => {
      if (!state.traceSheetOpen) return;
      if (state.chatId) void loadTrace(state.chatId);
    }, 500);
  }

  function traceSheetHTML() {
    const all = state.trace ?? [];
    const live = all.find((item) => item.live === true);
    const items = all.filter((item) => item.live !== true);
    const parts = [];
    if (live) {
      const text = String(live.text ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
      if (text.trim() !== "") {
        parts.push('<div class="trace trace-think trace-live-card" id="traceLiveCard" open><summary><span class="trace-k">思考过程</span><span class="trace-meta">生成中</span></summary><div class="trace-body"><pre id="traceLiveText">' + esc(text) + "</pre></div></div>");
      }
    }
    if (items.length === 0) {
      if (parts.length === 0) return '<p class="sheet-sub">本轮首条思考正在生成…</p>';
      return parts.join("");
    }
    let lastTurn = null;
    for (const item of items) {
      const turn = Number(item.turn) || 0;
      if (turn > 0 && turn !== lastTurn) {
        parts.push('<div class="trace-turn">第 ' + turn + " 轮</div>");
        lastTurn = turn;
      }
      parts.push(
        item.kind === "thinking"
          ? thinkingTraceHTML(item)
          : toolTraceHTML({ sender: item.sender, tool: item })
      );
    }
    return parts.join("");
  }

  function renderTraceSheetBody() {
    const body = $("#traceSheetBody");
    if (!body) return;
    const all = state.trace ?? [];
    const live = all.find((item) => item.live === true);
    const committed = all.filter((item) => item.live !== true);
    const sig = committed.map((item) => item.id).join("|") + "|live:" + (live ? "1" : "0");
    const existing = document.getElementById("traceLiveText");
    if (body.dataset.sig === sig && existing !== null) {
      const text = String(live?.text ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
      existing.textContent = text;
      const card = document.getElementById("traceLiveCard");
      if (card) card.hidden = text.trim() === "";
      return;
    }
    body.innerHTML = traceSheetHTML();
    body.dataset.sig = sig;
    const sheet = el.sheet;
    if (sheet) {
      const fromBottom = sheet.scrollHeight - sheet.scrollTop;
      if (fromBottom < 180) sheet.scrollTop = sheet.scrollHeight;
    }
  }

  function openTraceSheet() {
    openSheet('<h3>本轮处理过程</h3><p class="sheet-sub">工具卡点开看参数和结果。</p><div id="traceSheetBody">' + traceSheetHTML() + "</div>");
    renderTraceSheetBody();
    startTraceSheetTimer();
  }

  async function loadDeliverables(id) {
    if (!state.live || !id) {
      state.deliverables = [];
      renderDeliverableBar();
      return;
    }
    try {
      const data = await liveFetch("/__im/deliverables?id=" + encodeURIComponent(id));
      if (state.chatId !== id) return;
      state.deliverables = data.items ?? [];
      renderDeliverableBar();
    } catch {}
  }

  function renderDeliverableBar() {
    const bar = $("#deliverableBar");
    if (!bar) return;
    const items = state.deliverables ?? [];
    const turns = items
      .map((item) => Number(item.turn) || 0)
      .filter((turn) => turn > 0);
    const latestTurn = turns.length > 0 ? Math.max(...turns) : 0;
    const latestItems = latestTurn
      ? items.filter((item) => (Number(item.turn) || 0) === latestTurn)
      : items;
    const total = items.length;
    const count = total;
    const show = !!(state.chatId && total > 0);
    bar.hidden = !show;
    if (!show) return;
    const node = $("#deliverableCount");
    if (node) node.textContent = String(count);
    const label = $("#deliverableLabel");
    if (label) label.textContent = "产物";
  }

  function openDeliverablesSheet() {
    const items = state.deliverables ?? [];
    if (items.length === 0) {
      showToast("这个会话还没有产物");
      return;
    }
    const groups = new Map();
    const sorted = items
      .slice()
      .sort((a, b) => (Number(a.turn) || 0) - (Number(b.turn) || 0) || (Number(a.time) || 0) - (Number(b.time) || 0));
    for (const item of sorted) {
      const turn = Number(item.turn) || 0;
      if (!groups.has(turn)) groups.set(turn, []);
      groups.get(turn).push(item);
    }
    const sections = [...groups.entries()]
      .sort((a, b) => b[0] - a[0])
      .map(([turn, list]) => {
        const time = list.length > 0 && list[list.length - 1].time ? hm(list[list.length - 1].time) : "";
        const head = turn > 0 ? `第 ${turn} 轮${time ? " · " + time : ""}` : `其他${time ? " · " + time : ""}`;
        const rows = list
          .slice()
          .reverse()
          .map((item) => {
            const isImage = /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(item.path);
            const attrs = isImage
              ? `data-image="${esc(item.path)}"`
              : `data-file="${esc(item.path)}" data-file-title="${esc(item.title ?? "")}"`;
            const icon = isImage
              ? `<span class="deliverable-thumb"><img src="/__im/files?path=${encodeURIComponent(
                  item.path
                )}" alt="" loading="lazy"></span>`
              : `<span class="menu-ic ic-muted"><svg class="ic"><use href="#i-doc"/></svg></span>`;
            return `<div class="session-row">
              <button class="menu-row" ${attrs}>
                ${icon}
                <span class="menu-label">${esc(item.title || "产物")}<span class="menu-sub">${esc(
                  item.description || ""
                )}</span></span>
                <svg class="ic chev"><use href="#i-chev"/></svg>
              </button>
            </div>`;
          })
          .join("");
        return `<div class="deliverable-group-title">${esc(head)}</div><div class="group-card">${rows}</div>`;
      })
      .join("");
    openSheet(`<h3>产物</h3>
      <p class="sheet-sub">按轮次分组；点击直接在手机里打开。</p>
      ${sections}`);
  }

  function markCardClosed(eventId) {
    state.pendingToken = (state.pendingToken ?? 0) + 1;
    state.closedCards = state.closedCards ?? {};
    state.closedCards[eventId] = true;
    state.pending.approvals = (state.pending.approvals ?? []).filter((item) => item.eventId !== eventId);
    state.pending.questions = (state.pending.questions ?? []).filter((item) => item.eventId !== eventId);
    state.pending.secrets = (state.pending.secrets ?? []).filter((item) => item.eventId !== eventId);
    delete state.qSelected[eventId];
    state.cardKey = "";
    renderCardDock(true);
  }

  let cardTouchUntil = 0;

  function cardRenderKey(conv, approvals, questions, secrets) {
    const selected = {};
    for (const bundle of questions) {
      selected[bundle.eventId] = [...(state.qSelected[bundle.eventId] ?? new Set())].sort();
    }
    return JSON.stringify({
      id: conv.id,
      approvals: approvals.map((item) => item.eventId).sort(),
      questions: questions.map((item) => item.eventId).sort(),
      selected,
      secrets: secrets.map((item) => item.eventId).sort()
    });
  }

  function renderCardDock(force) {
    const dock = $("#cardDock");
    if (!dock) return;
    if (!force && Date.now() < cardTouchUntil) {
      state.cardDirty = true;
      return;
    }
    const conv = currentConv();
    if (!conv || !state.chatId) {
      dock.hidden = true;
      dock.innerHTML = "";
      state.cardKey = "";
      return;
    }
    const { approvals, questions, secrets } = pendingFor(conv.id);
    if (approvals.length === 0 && questions.length === 0 && secrets.length === 0) {
      dock.hidden = true;
      dock.innerHTML = "";
      state.cardKey = "";
      return;
    }
    const key = cardRenderKey(conv, approvals, questions, secrets);
    if (!force && key === state.cardKey && !dock.hidden) return;
    state.cardKey = key;
    dock.hidden = false;
    const parts = [];
    for (const item of approvals) {
      const request = item.request && typeof item.request === "object" ? item.request : {};
      const title = request.title || request.skillName || item.toolName || "工具";
      const description = request.description || request.desc || item.reason || "";
      const diff = request.diff || request.patch || "";
      parts.push(`<div class="interaction-card">
        <div class="interaction-head"><svg class="ic"><use href="#i-shield"/></svg><b>需要你批准</b></div>
        <div class="interaction-line">${esc(title)}</div>
        ${description ? `<div class="interaction-reason">${esc(description)}</div>` : ""}
        ${diff ? `<pre class="card-diff">${esc(diff)}</pre>` : ""}
        <div class="interaction-actions">
          <button class="btn" data-approve-answer="rejected" data-event="${esc(item.eventId)}">拒绝</button>
          <button class="btn primary" data-approve-answer="allowed-once" data-event="${esc(item.eventId)}">批准</button>
        </div>
      </div>`);
    }
    for (const item of secrets) {
      const isAllow = item.kind === "allow";
      const requestId = String(item.eventId || item.requestId || "");
      const title = isAllow ? "允许使用密钥" : "需要你填写密钥";
      const scopeId = "secret_scope_" + requestId;
      parts.push('<div class="interaction-card">' +
        '<div class="interaction-head"><svg class="ic"><use href="#i-shield"/></svg><b>' + title + '</b></div>' +
        '<div class="interaction-line">' + esc(item.name || "密钥") + '</div>' +
        (item.purpose ? '<div class="interaction-reason">' + esc(item.purpose) + '</div>' : '') +
        (isAllow
          ? '<div class="interaction-actions"><button class="btn" data-secret-cancel="' + esc(requestId) + '">取消</button><button class="btn primary" data-secret-allow="' + esc(requestId) + '">允许</button></div>'
          : '<input class="interaction-input" id="secret_' + esc(requestId) + '" type="password" autocomplete="new-password" placeholder="输入 ' + esc(item.name || "密钥") + '">' +
            '<label class="sheet-sub" style="display:flex;gap:7px;align-items:center;margin-top:8px"><input type="checkbox" id="' + esc(scopeId) + '"> 允许所有 Bot 使用</label>' +
            '<div class="interaction-actions"><button class="btn" data-secret-cancel="' + esc(requestId) + '">取消</button><button class="btn primary" data-secret-save="' + esc(requestId) + '">保存密钥</button></div>') +
        '</div>');
    }
    for (const bundle of questions) {
      const selected = state.qSelected[bundle.eventId] ?? new Set();
      bundle.questions.forEach((item, index) => {
        const questionId = item.id ?? String(index);
        const optionList = item.options ?? [];
        const hasOptions = optionList.length > 0;
        const isPlanReview = item.intent?.kind === "plan-review";
        const options = optionList
          .map((option) => {
            const label = typeof option === "string" ? option : option.label;
            const description = typeof option === "string" ? "" : option.description ?? "";
            const active = selected.has(label) ? " is-selected" : "";
            return `<button class="option-row${active}" data-question-opt="${esc(bundle.eventId)}" data-question-id="${esc(questionId)}" data-label="${esc(label)}" data-multi="${item.multiSelect ? 1 : 0}" data-session="${esc(bundle.sessionId ?? "")}">
              <span class="option-label">${esc(label)}</span>${description ? `<span class="option-desc">${esc(description)}</span>` : ""}
            </button>`;
          })
          .join("");
        parts.push(`<div class="interaction-card">
          <div class="interaction-head"><svg class="ic"><use href="#i-spark"/></svg><b>${isPlanReview ? "计划审核" : hasOptions ? "需要你选择" : "需要你填写"}</b></div>
          <div class="interaction-line">${esc(item.question ?? "")}</div>
          ${item.detail ? `<div class="interaction-reason">${esc(item.detail)}</div>` : ""}
          ${hasOptions ? `<div class="option-list">${options}</div>` : ""}
          <input class="interaction-input" id="qcustom_${esc(bundle.eventId)}_${index}" placeholder="${hasOptions ? "或填写其他答案（可选）" : "请输入答案"}">
          <div class="interaction-actions"><button class="btn primary" data-question-submit="${esc(bundle.eventId)}" data-question-id="${esc(questionId)}" data-index="${index}" data-session="${esc(bundle.sessionId ?? "")}">确认</button></div>
        </div>`);
      });
    }
    dock.innerHTML = parts.join("");
  }

  async function answerApprovalDock(eventId, outcome) {
    try {
      await liveFetch("/__im/answer-approval", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ eventId, outcome })
      });
      markCardClosed(eventId);
      showToast(outcome === "allowed-once" ? "已允许这次调用" : "已拒绝这次调用");
    } catch (error) {
      const message = String(error.message ?? "");
      if (message.includes("关闭") || message.includes("no longer") || message.includes("stale")) {
        markCardClosed(eventId);
        showToast("这条审批已经处理过了");
        return;
      }
      showToast("操作失败：" + message);
    }
  }

  async function saveSecretRequest(requestId, value, scope) {
    if (!requestId) return;
    const clean = String(value ?? "").trim();
    if (clean === "") {
      showToast("请先输入密钥");
      return;
    }
    try {
      await liveFetch("/__im/secret-save", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ requestId, value: clean, scope: scope ? "all" : "bot" })
      });
      markCardClosed(requestId);
      showToast("密钥已保存");
    } catch (error) {
      showToast("保存密钥失败：" + error.message);
    }
  }

  async function allowSecretRequest(requestId) {
    if (!requestId) return;
    try {
      await liveFetch("/__im/secret-allow", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ requestId })
      });
      markCardClosed(requestId);
      showToast("已允许使用这个密钥");
    } catch (error) {
      showToast("授权失败：" + error.message);
    }
  }

  async function cancelSecretRequest(requestId) {
    if (!requestId) return;
    try {
      await liveFetch("/__im/secret-cancel", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ requestId })
      });
    } catch {}
    markCardClosed(requestId);
    showToast("已取消密钥请求");
  }

  async function submitQuestionAnswer(eventId, questionId, selected, custom, sessionId) {
    const answer = { id: questionId, selected };
    if (custom) answer.custom = custom;
    // 先乐观关掉卡片，避免提交后又被轮询的旧数据带回来
    markCardClosed(eventId);
    try {
      await liveFetch("/__im/answer-question", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ eventId, sessionId: sessionId ?? "", answers: [answer] })
      });
      showToast("已提交选择");
    } catch (error) {
      const message = String(error.message ?? "");
      if (message.includes("关闭") || message.includes("no longer") || message.includes("stale")) {
        showToast("这个问题已经处理过了");
        return;
      }
      state.closedCards = state.closedCards ?? {};
      delete state.closedCards[eventId];
      state.pendingToken = (state.pendingToken ?? 0) + 1;
      await loadPending();
      showToast("提交失败：" + message);
    }
  }

  function handleQuestionOption(button) {
    const eventId = button.dataset.questionOpt;
    const label = button.dataset.label;
    const signature = `${eventId}|${label}`;
    const now = Date.now();
    if (
      state.lastOptionTap &&
      state.lastOptionTap.signature === signature &&
      now - state.lastOptionTap.at < 400
    ) {
      return;
    }
    state.lastOptionTap = { signature, at: now };
    const multi = button.dataset.multi === "1";
    if (multi) {
      const selected = state.qSelected[eventId] ?? new Set();
      if (selected.has(label)) selected.delete(label);
      else selected.add(label);
      state.qSelected[eventId] = selected;
    } else {
      state.qSelected[eventId] = new Set([label]);
    }
    state.cardKey = "";
    renderCardDock(true);
  }

  function submitQuestionFromButton(button) {
    const eventId = button.dataset.questionSubmit;
    const index = button.dataset.index;
    const customInput = document.getElementById(`qcustom_${eventId}_${index}`);
    const selected = [...(state.qSelected[eventId] ?? new Set())];
    const custom = customInput ? customInput.value.trim() : "";
    if (selected.length === 0 && custom === "") {
      showToast("先选一个选项或写一个答案");
      return;
    }
    void submitQuestionAnswer(
      eventId,
      button.dataset.questionId,
      selected,
      custom,
      button.dataset.session
    );
  }

  function renderApprovals(list) {
    const bar = $("#approvalBar");
    if (!bar) return;
    const items = (list ?? []).filter((entry) => entry && entry.answerable !== false);
    state.approvals = items;
    if (items.length === 0) {
      bar.hidden = true;
      return;
    }
    bar.hidden = false;
    bar.textContent = `有 ${items.length} 个审批待处理 · 点此查看`;
  }

  function openApprovalsSheet() {
    const items = state.approvals ?? [];
    if (items.length === 0) {
      showToast("当前没有待处理审批");
      return;
    }
    openSheet(`<h3>待处理审批</h3>
      <p class="sheet-sub">来自 Bot 的工具调用，需要你允许或拒绝；拒绝后这一轮会停下。</p>
      ${items
        .map(
          (entry) => `<div class="rc approval" style="margin-bottom:10px">
            <div class="rc-head"><span class="lvl">审批</span></div>
            <div class="rc-title">${esc(entry.tool || "工具调用")}</div>
            <div class="rc-desc">${esc(entry.reason || entry.detail?.text || "需要你的确认")}</div>
            <div class="rc-actions">
              <button class="btn danger" data-approve-tool="${esc(entry.id)}" data-choice="reject">拒绝</button>
              <button class="btn primary" data-approve-tool="${esc(entry.id)}" data-choice="allow">允许</button>
            </div>
          </div>`
        )
        .join("")}
      <div class="sheet-footer"><button class="btn" data-act="sheet-close">关闭</button></div>`);
  }

  async function answerApproval(id, choice) {
    try {
      await liveFetch("/__im/approve", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id, choice })
      });
      showToast(choice === "allow" ? "已允许" : "已拒绝");
      closeSheet();
      const snapshot = await liveFetch("/__im/state");
      renderApprovals(snapshot.work?.approvals ?? []);
    } catch (error) {
      showToast("操作失败：" + error.message);
    }
  }

  function liveMessages(items) {
    items = items.filter((item) => item.kind !== "thinking" && item.kind !== "tool");
    const byName = new Map(state.bots.map((bot) => [bot.name, bot.id]));
    return items.map((item) => ({
      id: item.id ?? String(item.seq),
      from: item.kind === "me" ? "me" : "them",
      sender:
        item.kind === "bot"
          ? byName.get(item.sender) ?? item.sender ?? undefined
          : undefined,
      time: hm(item.time),
      rawTime: item.time ?? 0,
      image: item.image ?? null,
      path: item.path ?? null,
      approval: item.approval ?? null,
      card: item.card ?? null,
      file:
        item.kind === "file"
          ? {
              name: item.title ?? "产物",
              meta: item.description ?? "",
              path: item.path ?? ""
            }
          : undefined,
      type:
        item.kind === "event"
          ? "system"
          : item.type === "approval" || item.kind === "approval"
            ? "approval"
            : item.type === "image" || item.kind === "image"
            ? "image"
            : item.kind === "file"
              ? "file"
            : item.kind === "thinking"
              ? "thinking"
              : item.kind === "tool"
                ? "tool"
                : item.kind === "card"
                  ? "card"
                  : "text",
      text: item.text ?? "",
      tool:
        item.kind === "tool"
          ? {
              name: item.name ?? "tool",
              args: item.args ?? "",
              result: item.result ?? "",
              status: item.status ?? "",
              isError: !!item.isError,
              durationMs: item.durationMs ?? null
            }
          : undefined
    }));
  }

  async function liveLoadChat(id, force, token) {
    try {
      const data = await liveFetch("/__im/chat?id=" + encodeURIComponent(id));
      if (token !== undefined && token !== state.chatToken) return;
      const messages = liveMessages(data.items ?? []);
      if (data.kind === "bot" && messages.length > 0) {
        // 私聊里 Bot 消息没有 sender 字段：就是当前会话的 Bot
        messages.forEach((message) => {
          if (message.from === "them" && !message.sender) message.sender = id;
        });
      }
      if (data.sessionStatus !== undefined) {
        if (data.sessionStatus) {
          state.sessionWork[id] = data.sessionStatus;
          delete state.pendingRuns[id];
          if (state.chatId === id) state.liveRunning = true;
        } else {
          delete state.sessionWork[id];
        }
        updateLiveStatus();
      }
      const signature = id + "|" + messages.length + "|" + (messages.at(-1)?.id ?? "");
      if (!force && state.liveLastChat === signature) return;
      state.liveLastChat = signature;
      const seqOf = (item) => Number(String(item.id ?? "").replace(/^[a-z]+/i, "")) || 0;
      const minNew = messages.length > 0 ? Math.min(...messages.map(seqOf)) : Infinity;
      const preserved = (state.messages[id] ?? []).filter(
        (item) => seqOf(item) < minNew && !messages.some((next) => next.id === item.id)
      );
      // Bot 正在跑的时候补发的消息，DSH 要等这一轮结束才落盘；
      // 而乐观插入的消息 id 是时间戳，seq 比任何服务端消息都大，刷新时会被整个过滤掉，
      // 表现就是「发出去就在对话框里消失了」。这里单独保留，
      // 直到服务端出现同样内容的消息（说明已落盘），或者超过 10 分钟。
      const normalizeText = (value) => String(value ?? "").replace(/\s+/gu, " ").trim().slice(0, 40);
      const remoteMine = new Set(
        messages.filter((item) => item.from === "me").map((item) => normalizeText(item.text))
      );
      const nowMs = Date.now();
      const stillLocal = (state.messages[id] ?? []).filter(
        (item) =>
          item.local === true &&
          nowMs - Number(item.localAt ?? 0) < 600_000 &&
          !remoteMine.has(normalizeText(item.text))
      );
      state.messages[id] = [...preserved, ...messages, ...stillLocal].filter(
        (message) => message.id !== "loading"
      );
      if (state.messages[id].length > 120) state.messages[id] = state.messages[id].slice(-120);
      const pendingAt = state.pendingRuns?.[id];
      if (pendingAt) {
        const last = messages.at(-1);
        const responded =
          last &&
          last.from === "them" &&
          last.type !== "typing" &&
          (last.rawTime || 0) >= pendingAt - 1000;
        if (responded || Date.now() - pendingAt > 30000) delete state.pendingRuns[id];
      }
      if (messages.length === 0 && state.messages[id].length === 0) {
        state.messages[id] = [];
      }
      const rawTimes = messages.map((message) => message.rawTime).filter((value) => value > 0);
      if (rawTimes.length > 0) {
        const conv = convById(id);
        if (conv && Math.max(...rawTimes) > (conv.lastAt ?? 0)) {
          conv.lastAt = Math.max(...rawTimes);
          state.lastAt[id] = conv.lastAt;
          saveLastAt();
          renderChats();
        }
      }
      const previous = state.chatMeta[id] ?? {};
      state.chatMeta[id] = {
        hasMore: data.hasMore ?? false,
        cursor: data.cursor ?? null,
        kind: data.kind,
        loadedEarlier: preserved.length > 0 || previous.loadedEarlier === true
      };
      if (state.chatId === id) {
        renderMessages();
        scrollChatToBottom("auto");
      }
    } catch (error) {
      // 网关或 DSH 暂时不可用：留着已有内容，下次轮询再试
    }
  }

  async function liveLoadEarlier(id) {
    const meta = state.chatMeta[id];
    if (!meta || !meta.hasMore || !meta.cursor) return;
    try {
      const data = await liveFetch(
        "/__im/chat?id=" + encodeURIComponent(id) + "&cursor=" + encodeURIComponent(meta.cursor)
      );
      const older = liveMessages(data.items ?? []);
      const existing = state.messages[id] ?? [];
      const merged = [...older.filter((item) => !existing.some((other) => other.id === item.id)), ...existing];
      state.messages[id] = merged;
      state.chatMeta[id] = {
        hasMore: data.hasMore ?? false,
        cursor: data.cursor ?? null,
        kind: data.kind,
        loadedEarlier: true
      };
      const scroller = el.chatScroll;
      const fromBottom = scroller.scrollHeight - scroller.scrollTop;
      renderMessages();
      requestAnimationFrame(() => {
        scroller.scrollTop = scroller.scrollHeight - fromBottom;
      });
    } catch (error) {
      showToast("加载失败：" + error.message);
    }
  }

  function livePoll(delay) {
    if (!state.live) return;
    window.__kpaoHeartbeat?.();
    setTimeout(async () => {
      if (state.liveBusy) {
        livePoll(1200);
        return;
      }
      state.liveBusy = true;
      try {
        const snapshot = await liveFetch("/__im/state");
        setDataSource("真实数据 · " + hm(Date.now()));
        state.liveState = snapshot;
        state.liveWork = snapshot.work ?? {};
        state.liveActivity = snapshot.activity ?? {};
        state.sessionWork = { ...(state.sessionWork ?? {}), ...(snapshot.sessionWork ?? {}) };
        buildOwnerMap(snapshot);
        state.pollTick = (state.pollTick ?? 0) + 1;
        if (state.pollTick % 2 === 0) void loadPending();
        else renderCardDock();
        if (state.chatId) {
          void loadDeliverables(state.chatId);
          void loadTrace(state.chatId);
        }
        const workBots = state.liveWork.bots ?? {};
        const activity = state.liveActivity;
        state.bots.forEach((bot) => {
          const act = activity[bot.id];
          const running =
            !!workBots[bot.id] ||
            act === "thinking" || act === "working" || act === "waiting" || act === "alert";
          bot.status = running ? "busy" : "online";
          bot.statusText = running ? (act === "alert" ? "等待审批" : act === "waiting" ? "等待结果" : "运行中") : "在线";
        });
        state.liveRunning =
          Object.keys(workBots).length > 0 ||
          Object.keys(state.liveWork.rooms ?? {}).length > 0 ||
          Object.values(activity).some((value) => value && value !== "idle");
        (snapshot.rooms ?? []).forEach((room) => {
          const conv = convById(room.id);
          if (conv) conv.last = String(room.preview || "暂无消息").replace(/\s+/g, " ").slice(0, 80);
        });
        renderApprovals(snapshot.work?.approvals ?? []);
        renderChats();
        if (state.chatId) await liveLoadChat(state.chatId);
        state.liveRunning =
          Object.keys(workBots).length > 0 ||
          Object.keys(state.liveWork.rooms ?? {}).length > 0 ||
          Object.values(activity).some((value) => value && value !== "idle") ||
          !!(state.live && state.chatId && liveStatusFor(currentConv()));
        updateLiveStatus();
        checkRunningNotifications();
      } catch {
        // 下一轮再试
      }
      state.liveBusy = false;
      // 有 Bot 在跑时加快刷新，能及时看到「思考中」→ 结果
      livePoll(state.liveRunning ? 1500 : 4000);
    }, delay ?? 4000);
  }

  async function liveSend(id, text) {
    await liveFetch("/__im/send", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, text })
    });
    updateLiveStatus();
    void loadTrace(id);
    setTimeout(() => { void loadTrace(id); updateLiveStatus(); }, 1000);
    setTimeout(() => liveLoadChat(id, true), 900);
  }

  async function liveCreateRoom(name, members) {
    const result = await liveFetch("/__im/create-room", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, members })
    });
    await liveLoadState();
    showToast(`群聊「${name}」已创建`);
    if (result?.value?.id) location.hash = "#/chat/" + encodeURIComponent(result.value.id);
  }

  async function liveCreateBot(name, role, dept) {
    await liveFetch("/__im/create-bot", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, role, color: DEPT_COLOR[dept] ?? "deepseek" })
    });
    await liveLoadState();
    showToast(`已添加 agent：${name}`);
  }

  async function liveAddMembers(convId, ids) {
    await liveFetch("/__im/add-members", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: convId, add: ids })
    });
    await liveLoadState();
    await liveLoadChat(convId, true);
    showToast("成员已添加");
  }

  function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error("读取图片失败"));
      reader.readAsDataURL(file);
    });
  }

  function loadImageNode(src) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("图片无法解码"));
      image.src = src;
    });
  }

  /** 手机照片可能是 HEIC / 超大图：先压成 JPEG（最长边 1600），保证网页能显示、上传也快。 */
  async function prepareImage(file) {
    const raw = await fileToDataUrl(file);
    try {
      const image = await loadImageNode(raw);
      const max = 1600;
      const scale = Math.min(1, max / Math.max(image.naturalWidth, image.naturalHeight));
      const width = Math.max(1, Math.round(image.naturalWidth * scale));
      const height = Math.max(1, Math.round(image.naturalHeight * scale));
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      context.drawImage(image, 0, 0, width, height);
      return {
        dataUrl: canvas.toDataURL("image/jpeg", 0.85),
        mime: "image/jpeg",
        name: (file.name || "image").replace(/\.[^.]+$/u, "") + ".jpg"
      };
    } catch {
      return { dataUrl: raw, mime: file.type, name: file.name || "image" };
    }
  }

  async function sendImage(file) {
    const chatId = state.chatId;
    if (!chatId) return;
    if (!/^image\//.test(file.type)) {
      showToast("只支持图片");
      return;
    }
    if (!state.live) {
      showToast("本地演示模式，未上传");
      return;
    }
    showToast("正在上传图片…");
    try {
      const prepared = await prepareImage(file);
      const base64 = prepared.dataUrl.split(",")[1] ?? "";
      if (base64.length * 0.75 > 10 * 1024 * 1024) {
        showToast("图片太大，压缩后仍超过 10MB");
        return;
      }
      const uploaded = await liveFetch("/__im/upload", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: prepared.name, mime: prepared.mime, data: base64 })
      });
      state.pendingImage = uploaded.path;
      renderPendingImage();
      showToast("图片已就绪，输入文字后一起发送");
    } catch (error) {
      showToast("图片发送失败：" + error.message);
    }
  }

  function fmtSize(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return n + " B";
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
    return (n / 1024 / 1024).toFixed(1) + " MB";
  }

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? "").split(",")[1] ?? "");
      reader.onerror = () => reject(new Error("读取文件失败"));
      reader.readAsDataURL(file);
    });
  }

  /** 任意文件（压缩包、文档、音频…）：原样传，不做压缩。 */
  async function sendFile(file) {
    const chatId = state.chatId;
    if (!chatId) return;
    if (!state.live) {
      showToast("本地演示模式，未上传");
      return;
    }
    const limit = 10 * 1024 * 1024;
    if (file.size > limit) {
      showToast("文件太大，上限 10MB");
      return;
    }
    showToast("正在上传文件…");
    try {
      const base64 = await fileToBase64(file);
      const uploaded = await liveFetch("/__im/upload", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: file.name, mime: file.type || "application/octet-stream", data: base64 })
      });
      state.pendingFile = { path: uploaded.path, name: uploaded.name || file.name, size: file.size };
      renderPendingImage();
      showToast("文件已就绪，输入文字后一起发送");
    } catch (error) {
      showToast("文件上传失败：" + error.message);
    }
  }

  function updateComposerSend() {
    const running = isCurrentRunning();
    if (el.stopBtn) el.stopBtn.hidden = !running;
    el.sendBtn.classList.remove("is-stop");
    el.sendBtn.innerHTML = '<svg class="ic"><use href="#i-send"/></svg>';
    const hasText = el.composerInput.value.trim().length > 0;
    // 任务在跑时也允许发消息：这就是「插话」，会走和电脑端一样的 send / queue 逻辑。
    el.sendBtn.disabled = !(hasText || state.pendingImage || state.pendingFile);
  }

  function isCurrentRunning() {
    const conv = currentConv();
    return !!(state.live && conv && liveStatusFor(conv));
  }

  async function stopCurrentTask() {
    if (!state.chatId) return;
    try {
      await liveFetch("/__im/stop", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: state.chatId })
      });
      showToast("已请求中断当前任务");
      setTimeout(() => {
        if (state.chatId) liveLoadChat(state.chatId, true);
      }, 800);
    } catch (error) {
      showToast("中断失败：" + error.message);
    }
  }

  function renderPendingImage() {
    const box = el.pendingImage;
    const thumb = el.pendingImageThumb;
    if (!box || !thumb) return;
    const label = box.querySelector(".pending-image-text");
    if (state.pendingImage) {
      box.hidden = false;
      thumb.hidden = false;
      thumb.src = "/__im/files?path=" + encodeURIComponent(state.pendingImage);
      if (label) label.textContent = "图片已就绪，可加文字一起发";
    } else if (state.pendingFile) {
      box.hidden = false;
      thumb.hidden = true;
      thumb.removeAttribute("src");
      if (label) label.textContent = state.pendingFile.name + " · " + fmtSize(state.pendingFile.size);
    } else {
      box.hidden = true;
      thumb.hidden = false;
      thumb.removeAttribute("src");
    }
    updateComposerSend();
  }

  function clearPendingImage() {
    state.pendingImage = null;
    state.pendingFile = null;
    renderPendingImage();
  }


  /* ---------------------------- 工具 ---------------------------- */

  function esc(value) {
    return String(value).replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[ch]);
  }

  function nowHM() {
    const d = new Date();
    return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  }

  function botStyle(target) {
    const dept = D.DEPTS[target.dept];
    return `--a1:${dept.a1};--a2:${dept.a2}`;
  }

  function botAvatar(target, extraClass = "") {
    if (!target) return "";
    const dot = target.status === "idle" ? "" : `<i class="dot ${target.status}"></i>`;
    return `<div class="avatar ${extraClass}" style="${botStyle(target)}"><span>${esc(target.glyph)}</span>${dot}</div>`;
  }

  function groupAvatar(conv, extraClass = "") {
    const name = String((conv && conv.name) || "群");
    const glyph = /^[A-Za-z]/.test(name) ? name.slice(0, 1).toUpperCase() : name.slice(0, 1);
    return `<div class="avatar ${extraClass}"><span>${esc(glyph)}</span></div>`;
  }

  function statusDotClass(target) {
    return target.status === "online" ? "online" : target.status === "busy" ? "busy" : "";
  }

  function totalUnread() {
    return state.convs.reduce((sum, c) => sum + (c.unread || 0), 0);
  }

  function convName(conv) {
    if (conv.kind === "group") return conv.name;
    const target = state.botMap[conv.id];
    return target ? target.name : conv.name || "会话";
  }

  function pinKey(conv) {
    return conv ? (conv.agentSession ? "__agent__" : conv.id) : "";
  }

  function isPinned(conv) {
    return !!conv && (
      conv.pin === true ||
      state.pins.includes(pinKey(conv)) ||
      (conv.agentSession === true && (state.pins.includes("__agent__") || state.pins.includes(conv.id)))
    );
  }

  function touchConv(id) {
    const conv = convById(id);
    if (!conv) return;
    conv.lastAt = Date.now();
    state.lastAt[id] = conv.lastAt;
    saveLastAt();
    renderChats();
  }

  function saveLastAt() {
    try {
      localStorage.setItem("kpao-last-at", JSON.stringify(state.lastAt));
    } catch {}
  }

  function togglePin(id) {
    const conv = convById(id);
    const key = conv ? pinKey(conv) : id;
    if (conv && conv.agentSession) state.pins = state.pins.filter((item) => item !== conv.id);
    state.pins = state.pins.includes(key)
      ? state.pins.filter((item) => item !== key)
      : [...state.pins, key];
    try {
      localStorage.setItem("kpao-pins", JSON.stringify(state.pins));
    } catch {}
    renderChats();
    closeSheet();
    showToast(state.pins.includes(key) ? "已置顶" : "已取消置顶");
  }

  function openPinSheet(id) {
    const conv = convById(id);
    if (!conv) return;
    const pinned = isPinned(conv);
    openSheet(`<h3>${esc(convName(conv))}</h3>
      <p class="sheet-sub">${pinned ? "已置顶，会排在消息列表最前面。" : "置顶后会排在消息列表最前面。"}</p>
      <div class="group-card">
        <button class="menu-row" data-pin-conv="${conv.id}">
          <span class="menu-ic"><svg class="ic"><use href="#i-pin"/></svg></span>
          <span class="menu-label">${pinned ? "取消置顶" : "置顶会话"}</span>
        </button>
        <button class="menu-row" data-clear-conv="${conv.id}">
          <span class="menu-ic"><svg class="ic"><use href="#i-close"/></svg></span>
          <span class="menu-label" style="color:var(--danger)">清除对话</span>
        </button>
      </div>`);
  }

  function deptCount(conv) {
    const depts = new Set((conv.memberIds || []).map((id) => state.botMap[id]?.dept).filter(Boolean));
    return depts.size;
  }

  function memberNames(conv, max = 4) {
    const names = (conv.memberIds || []).map((id) => state.botMap[id]?.name).filter(Boolean);
    if (names.length <= max) return names.join("、");
    return names.slice(0, max).join("、") + ` 等 ${names.length} 个`;
  }

  /* ---------------------------- 会话列表 ---------------------------- */

  function renderChats() {
    const q = state.searchChat.trim().toLowerCase();
    const list = state.convs
      .filter((conv) => !state.hidden.includes(conv.id))
      .filter((conv) => {
        if (!q) return true;
        const target = conv.kind === "bot" ? state.botMap[conv.id] : null;
        const name = convName(conv).toLowerCase();
        const last = (conv.typing ? "正在输入" : conv.last).toLowerCase();
        const role = target ? target.role.toLowerCase() : conv.kind === "group" ? "指挥部 群聊" : "会话";
        return name.includes(q) || last.includes(q) || role.includes(q);
      })
      .sort((a, b) => {
        const pinDiff = Number(isPinned(b)) - Number(isPinned(a));
        if (pinDiff !== 0) return pinDiff;
        return (b.lastAt ?? 0) - (a.lastAt ?? 0);
      });

    if (list.length === 0) {
      el.chatList.innerHTML = `<div class="empty">没有匹配的会话<br>换个关键词试试</div>`;
      return;
    }

    el.chatList.innerHTML = list
      .map((conv) => {
        const isGroup = conv.kind === "group";
        const target = isGroup ? null : state.botMap[conv.id] || null;
        const avatar = isGroup
          ? groupAvatar(conv)
          : target
            ? botAvatar(target)
            : `<div class="avatar"><span>会</span></div>`;
        const preview = (() => {
          const live = state.live ? liveStatusFor(conv) : null;
          if (live) {
            return `<span class="row-preview is-typing">${esc(
              live.text
            )}<span class="typing-dots"><i></i><i></i><i></i></span></span>`;
          }
          return conv.typing
            ? `<span class="row-preview is-typing">正在输入<span class="typing-dots"><i></i><i></i><i></i></span></span>`
            : `<span class="row-preview">${esc(conv.last)}</span>`;
        })();
        const badge = conv.unread
          ? `<span class="badge">${conv.unread > 99 ? "99+" : conv.unread}</span>`
          : "";
        return `<button class="chat-row${isPinned(conv) ? " is-pinned" : ""}" data-open="${conv.id}" aria-label="打开与${esc(
          convName(conv)
        )}的对话">
          ${avatar}
          <span class="row-main">
            <span class="row-top">
              <span class="row-name">${esc(convName(conv))}</span>
              ${isGroup ? `<span class="member-chip">${conv.memberIds.length + 1} 人</span>` : ""}
              ${isPinned(conv) ? `<svg class="ic pin-ic"><use href="#i-pin"/></svg>` : ""}
              <span class="row-time">${esc(conv.time)}</span>
            </span>
            <span class="row-bottom">${preview}${badge}</span>
          </span>
        </button>`;
      })
      .join("");

    updateTabBadge();
  }

  function updateTabBadge() {
    const count = totalUnread();
    el.tabBadge.textContent = count > 99 ? "99+" : String(count);
    el.tabBadge.hidden = count === 0;
  }

  /* ---------------------------- 通讯录 ---------------------------- */

  function renderContacts() {
    const q = state.searchContact.trim().toLowerCase();
    const matches = state.bots.filter((target) => {
      if (!q) return true;
      const dept = D.DEPTS[target.dept];
      return (
        target.name.toLowerCase().includes(q) ||
        target.role.toLowerCase().includes(q) ||
        target.short.toLowerCase().includes(q) ||
        dept.name.includes(q) ||
        target.id.toLowerCase().includes(q)
      );
    });

    if (matches.length === 0) {
      el.contactList.innerHTML = `<div class="empty">没有匹配的 Bot<br>试试「内容」「情报」或「Chief」</div>`;
      return;
    }

    const html = [];
    if (q) {
      html.push(
        `<div class="section-head"><span>搜索结果</span><span class="count">${matches.length}</span></div>`
      );
      html.push(
        matches
          .map((target) => {
            const dept = D.DEPTS[target.dept];
            return `<button class="contact-row" data-open="${target.id}">
              ${botAvatar(target)}
              <span class="contact-main">
                <span class="contact-name">${esc(target.name)}</span>
                <span class="contact-role">${esc(target.role)}</span>
              </span>
              <span class="dept-tag">${esc(dept.name)}</span>
              <svg class="ic chev"><use href="#i-chev"/></svg>
            </button>`;
          })
          .join("")
      );
    } else {
      DEPT_ORDER.forEach((deptKey) => {
        const dept = D.DEPTS[deptKey];
        const bots = state.bots.filter((b) => b.dept === deptKey);
        html.push(
          `<div class="section-head"><span>${esc(dept.name)}</span><span class="count">${bots.length} 个 Bot</span></div>`
        );
        html.push(
          bots
            .map(
              (target) => `<button class="contact-row" data-open="${target.id}">
                ${botAvatar(target)}
                <span class="contact-main">
                  <span class="contact-name">${esc(target.name)}</span>
                  <span class="contact-role">${esc(target.short)}</span>
                </span>
                <span class="row-status"><i class="st-dot ${statusDotClass(target)}"></i>${esc(target.statusText)}</span>
                <svg class="ic chev"><use href="#i-chev"/></svg>
              </button>`
            )
            .join("")
        );
      });
    }
    el.contactList.innerHTML = html.join("");
  }

  /* ---------------------------- 聊天框 ---------------------------- */

  function currentConv() {
    return state.chatId ? convById(state.chatId) : null;
  }

  function openChat(id) {
    let conv = convById(id);
    if (!conv) {
      // 新添加的 agent 还没有会话：第一次点开时按需创建
      const target = state.botMap[id];
      if (!target) {
        // 普通 DSH 会话（手机端新建 / 历史会话）
        conv = {
          id,
          kind: "bot",
          name: "新会话",
          last: "新会话",
          time: nowHM(),
          unread: 0,
          lastAt: Date.now(),
          plainSession: true
        };
        state.convs.unshift(conv);
        if (!state.messages[id]) {
          state.messages[id] = [{
            id: "sys" + Date.now(), from: "system", time: nowHM(), type: "system",
            text: "新会话已开始，发条消息试试"
          }];
        }
        renderChats();
      } else {
        conv = { id, kind: "bot", last: `开始和 ${target.name} 对话`, time: nowHM(), unread: 0 };
        state.convs.unshift(conv);
        state.messages[id] = [{
          id: "sys" + Date.now(), from: "system", time: nowHM(), type: "system",
          text: `你和 ${target.name} 的对话已开始`
        }];
        renderChats();
      }
    }
    state.chatId = id;
    state.chatToken = (state.chatToken ?? 0) + 1;
    const chatToken = state.chatToken;
    conv.unread = 0;
    // 切换会话时立刻清掉上一个会话的过程/产物，避免异步响应串台。
    state.traceToken = (state.traceToken ?? 0) + 1;
    state.trace = [];
    state.deliverables = [];
    if (state.traceSheetOpen) closeSheet();
    stopTraceSheetTimer();
    renderTraceBar();
    renderDeliverableBar();
    if (state.live) {
      if (!state.messages[id]) {
        state.messages[id] = [{ id: "loading", from: "system", time: "", type: "system", text: "正在加载消息…" }];
      }
      liveLoadChat(id, false, chatToken);
    }
    if (el.mentionBtn) el.mentionBtn.hidden = conv.kind !== "group";
    el.composerInput.placeholder = conv.kind === "group" ? "发消息，@ 指定 Agent…" : "发消息…";
    if (conv.kind === "group") {
      if (!conv.memberIds) conv.memberIds = state.bots.map((b) => b.id);
      if (!state.messages[id]) state.messages[id] = [];
      el.chatAvatar.outerHTML = groupAvatar(conv, "avatar-sm").replace(
        'class="avatar avatar-sm"',
        'class="avatar avatar-sm" id="chatAvatar"'
      );
      el.chatAvatar = $("#chatAvatar");
      el.chatName.textContent = conv.name;
      el.chatStatus.innerHTML = `<i class="st-dot online"></i>${conv.memberIds.length + 1} 位成员 · ${deptCount(
        conv
      )} 个部门`;
    } else {
      const target = state.botMap[id];
      if (target) {
        el.chatAvatar.outerHTML = botAvatar(target, "avatar-sm").replace(
          'class="avatar avatar-sm"',
          'class="avatar avatar-sm" id="chatAvatar"'
        );
        el.chatName.textContent = target.name;
        el.chatStatus.innerHTML = target.agent
          ? `<i class="st-dot online"></i>桌面端会话 · 可直接对话`
          : `<i class="st-dot ${statusDotClass(target)}"></i>${esc(target.statusText)} · ${esc(
              D.DEPTS[target.dept].name
            )}`;
      } else {
        el.chatAvatar.outerHTML =
          '<div class="avatar avatar-sm" id="chatAvatar"><span>会</span></div>';
        el.chatName.textContent = conv.name || "会话";
        el.chatStatus.innerHTML = conv.agentSession
          ? `<i class="st-dot online"></i>当前 DSH 会话 · 可直接对话`
          : `<i class="st-dot online"></i>普通会话 · 可直接对话`;
      }
      el.chatAvatar = $("#chatAvatar");
    }

    el.chatView.classList.add("is-open");
    el.chatView.setAttribute("aria-hidden", "false");
    renderMessages();
    renderQuick(conv.kind === "group" ? "group" : id);
    renderChats();
    updateTabBadge();
    updateLiveStatus();
    void loadPending();
    void loadDeliverables(id);
    void loadTrace(id);
    resetComposer();
    let atTop = false;
    try {
      atTop = new URLSearchParams(location.search).get("scroll") === "top";
    } catch {}
    if (atTop) {
      requestAnimationFrame(() => {
        el.chatScroll.scrollTop = 0;
      });
    } else {
      requestAnimationFrame(() => scrollChatToBottom("auto"));
      setTimeout(() => scrollChatToBottom("auto"), 260);
    }
  }

  function closeChat() {
    state.chatId = null;
    state.chatToken = (state.chatToken ?? 0) + 1;
    el.chatView.classList.remove("is-open");
    el.chatView.setAttribute("aria-hidden", "true");
  }

  function renderQuick(key) {
    const chips = D.QUICK_REPLIES[key] || D.QUICK_REPLIES.default;
    el.quickRow.innerHTML = chips
      .map((text) => `<button class="quick-chip" data-quick="${esc(text)}">${esc(text)}</button>`)
      .join("");
  }

  function renderMessages() {
    const msgs = state.messages[state.chatId] || [];
    const conv = currentConv();
    const isGroup = conv && conv.kind === "group";
    const html = [];
    const meta = state.chatMeta[state.chatId];
    if (state.live && meta && meta.hasMore) {
      html.push(`<button class="load-more" data-act="load-more">加载更早的消息</button>`);
    }
    html.push(`<div class="day-sep"><span>今天</span></div>`);
    msgs.forEach((msg) => html.push(messageHTML(msg, isGroup)));
    el.chatScroll.innerHTML = html.join("");
    bindApprovalButtons();
  }

  function markdownImages(html) {
    return html.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_match, alt, src) => {
      return `<span class="msg-img-wrap" data-image="${src}" role="button" tabindex="0" aria-label="查看大图"><img class="msg-img" src="${imageSource(src)}" alt="${alt}" loading="lazy"></span>`;
    });
  }

  function inlineMarkdown(html) {
    html = markdownImages(html);
    // 【文件】uploads/xxx.zip → 可点的下载链接，别让用户看着一串路径
    html = html.replace(
      /【文件】\s*(uploads\/[^\s<`]+)/gu,
      (_match, rel) =>
        `<a class="msg-file" href="/__im/file?raw=1&amp;path=${encodeURIComponent(rel)}" target="_blank" rel="noreferrer">📎 ${esc(
          decodeURIComponent(rel).split("/").pop()
        )}</a>`
    );
    return html
      .replace(/`([^`\n]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
      .replace(
        /\[([^\]]+)\]\((https?:[^)\s]+)\)/g,
        '<a href="$2" target="_blank" rel="noreferrer noopener">$1</a>'
      );
  }

  /** 轻量 Markdown：代码块、表格、行内代码、粗体、标题、链接、列表。 */
  function renderMarkdown(text) {
    let html = esc(String(text ?? ""));
    html = html.replace(
      /```([\s\S]*?)```/g,
      (_match, code) => `<pre class="md-pre">${code.replace(/^\n+|\n+$/g, "")}</pre>`
    );
    const lines = html.split("\n");
    const output = [];
    const isRow = (line) => /^\s*\|.*\|\s*$/.test(line);
    const isSeparator = (line) => /^\s*\|?[\s:|-]*-[\s:|-]*\|?\s*$/.test(line);
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      const next = lines[index + 1] ?? "";
      if (isRow(line) && isSeparator(next)) {
        const cellsOf = (row) =>
          row
            .trim()
            .replace(/^\|/u, "")
            .replace(/\|$/u, "")
            .split("|")
            .map((cell) => inlineMarkdown(cell.trim()));
        const head = cellsOf(line);
        index += 1;
        const body = [];
        while (index + 1 < lines.length && isRow(lines[index + 1])) {
          index += 1;
          body.push(cellsOf(lines[index]));
        }
        output.push(
          `<div class="md-table-wrap"><table class="md-table"><thead><tr>${head
            .map((cell) => `<th>${cell}</th>`)
            .join("")}</tr></thead><tbody>${body
            .map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`)
            .join("")}</tbody></table></div>`
        );
        continue;
      }
      output.push(line);
    }
    html = output.join("\n");
    html = inlineMarkdown(html);
    html = html.replace(/^#{1,6}\s+(.+)$/gm, '<span class="md-h">$1</span>');
    html = html.replace(/^(\s*)[-*]\s+/gm, "$1• ");
    return html;
  }

  /** 消息里出现任务编号时，补一张真实任务卡。 */
  function taskCardsFor(text) {
    if (!state.tasks) return "";
    const ids = [...new Set(String(text ?? "").match(/T-\d{8}-\d{2}/g) ?? [])].slice(0, 2);
    return ids
      .map((id) => {
        const task = state.tasks[id];
        if (!task) return "";
        const cls =
          task.status === "completed" ? "done" : task.status === "in_progress" ? "running" : task.status === "blocked" ? "blocked" : "wait";
        return `<div class="rc task-rc">
          <div class="task-head"><span class="chip">${esc(task.id)}</span><span class="state ${cls}">${esc(
            TASK_STATUS[task.status] ?? task.status
          )}</span></div>
          <div class="task-title">${esc(task.title)}</div>
          <div class="task-meta"><span>负责 ${esc(task.owner)}</span><span>${esc(
            task.priority
          )}</span></div>
        </div>`;
      })
      .join("");
  }

  function senderAvatar(msg) {
    return botAvatar(bot(msg.sender));
  }

  function normalizeImagePath(value) {
    let out = String(value ?? "").trim();
    if (out.startsWith("file://")) {
      try { out = decodeURIComponent(new URL(out).pathname); } catch { out = out.slice(7); }
    }
    out = out.replace(/\\/g, "/");
    out = out.replace(/^\/+(?=[A-Za-z]:\/)/, "");
    out = out.replace(/^\.?\//, "");
    out = out.replace(/^workspace\//, "");
    return out.replace(/[),.;!?]+$/g, "");
  }

  function imagePathFromText(text) {
    const source = String(text ?? "");
    const marked = source.match(/【图片】\s*([^\s`]+)/u);
    if (marked) return normalizeImagePath(marked[1].replace(/^[("'<]+|[)"'>]+$/g, ""));
    const markdown = source.match(/!\[[^\]]*\]\(([^)\s]+)\)/u);
    if (markdown) return normalizeImagePath(markdown[1]);
    return null;
  }

  function imageBubbleHTML(path) {
    const src = imageSource(path);
    return `<div class="msg-img-wrap" data-image="${esc(path)}" role="button" tabindex="0" aria-label="查看大图"><img class="msg-img" src="${src}" alt="图片" loading="lazy"></div>`;
  }

  function imageSource(path) {
    const value = String(path ?? "");
    if (/^https?:\/\//i.test(value) || value.startsWith("/__im/files")) return value;
    return "/__im/files?path=" + encodeURIComponent(normalizeImagePath(value));
  }

  function openImageViewer(path) {
    const viewer = $("#imageViewer");
    const image = $("#imageViewerImg");
    if (!viewer || !image) return;
    image.src = imageSource(path);
    viewer.hidden = false;
    requestAnimationFrame(() => viewer.classList.add("is-open"));
  }

  function closeImageViewer() {
    const viewer = $("#imageViewer");
    const image = $("#imageViewerImg");
    if (!viewer || viewer.hidden) return;
    viewer.classList.remove("is-open");
    setTimeout(() => {
      viewer.hidden = true;
      if (image) image.removeAttribute("src");
    }, 160);
  }

  async function openFileViewer(path, title) {
    const viewer = $("#fileViewer");
    const body = $("#fileViewerBody");
    const titleEl = $("#fileViewerTitle");
    const raw = $("#fileViewerRaw");
    if (!viewer || !body || !path) return;
    const name = title || String(path).split(/[\\/]/).pop() || "文件";
    if (titleEl) titleEl.textContent = name;
    if (raw) raw.href = "/__im/file?raw=1&path=" + encodeURIComponent(path);
    viewer.hidden = false;
    body.innerHTML = `<div class="empty">正在打开…</div>`;
    try {
      const data = await liveFetch("/__im/file?path=" + encodeURIComponent(path));
      const ext = String(data.ext ?? "").toLowerCase();
      if (ext === ".md" || ext === ".markdown") {
        body.innerHTML = `<div class="md-doc">${renderMarkdown(data.text ?? "")}</div>`;
      } else {
        body.innerHTML = `<pre>${esc(data.text ?? "")}</pre>`;
      }
      if (titleEl && data.title) titleEl.textContent = data.title;
    } catch (error) {
      body.innerHTML = `<div class="empty">打开失败：${esc(
        error.message
      )}<br><br>可以点下面的按钮下载原文件。</div>`;
    }
  }

  function closeFileViewer() {
    const viewer = $("#fileViewer");
    if (!viewer || viewer.hidden) return;
    viewer.hidden = true;
    const body = $("#fileViewerBody");
    if (body) body.innerHTML = "";
  }

  function messageHTML(msg, isGroup) {
    if (msg.type === "system") {
      return `<div class="msg system"><div class="system-pill">${esc(msg.text)}</div></div>`;
    }

    const mine = msg.from === "me";
    const body = [];

    if (!mine && isGroup && msg.sender && state.botMap[msg.sender]) {
      body.push(`<div class="sender">${esc(bot(msg.sender).name)}</div>`);
    }

    const imagePath =
      msg.type === "image"
        ? msg.path
        : msg.type === "text"
          ? msg.image ?? imagePathFromText(msg.text)
          : null;
    if (imagePath) {
      const caption =
        msg.type === "text"
          ? String(msg.text)
              .replace(/【图片】\s*[^\s`]+/u, "")
              .replace(/!\[[^\]]*\]\([^)\s]+\)/u, "")
              .trim()
          : "";
      if (caption !== "") body.push(`<div class="bubble">${renderMarkdown(caption)}</div>`);
      body.push(imageBubbleHTML(imagePath));
    } else if (msg.type === "thinking") {
      body.push(thinkingTraceHTML(msg));
    } else if (msg.type === "tool") {
      body.push(toolTraceHTML(msg));
    } else if (msg.type === "text" || msg.type === "typing") {
      const typing =
        msg.type === "typing"
          ? `<span class="typing-dots"><i></i><i></i><i></i></span>`
          : "";
      body.push(`<div class="bubble">${renderMarkdown(msg.text)}${typing}</div>`);
      if (!mine) body.push(taskCardsFor(msg.text));
    } else if (msg.type === "task") {
      body.push(taskCardHTML(msg.task));
    } else if (msg.type === "approval") {
      body.push(approvalCardHTML(msg));
    } else if (msg.card || msg.title || msg.type === "skill-update") {
      body.push(genericCardHTML(msg));
    } else if (msg.type === "file") {
      const file = msg.file ?? { name: "文件", meta: "", path: "" };
      const previewable = !!file.path;
      body.push(
        `<div class="file-rc">
          <div class="file-ic"><svg class="ic"><use href="#i-doc"/></svg></div>
          <div class="file-info">
            <div class="file-name">${esc(file.name)}</div>
            <div class="file-meta">${esc(file.meta)}</div>
          </div>
          ${
            previewable
              ? `<button class="file-go" data-file="${esc(file.path)}">查看</button>`
              : `<button class="file-go" data-act="toast" data-toast="文件预览入口（原型占位）">预览</button>`
          }
        </div>`
      );
    }

    body.push(`<div class="msg-time">${esc(msg.time)}</div>`);

    const avatar = mine ? "" : senderAvatar(msg);
    return `<div class="msg ${mine ? "me" : "them"}" data-msg="${esc(msg.id)}">${avatar}<div class="msg-body">${body.join("")}</div></div>`;
  }

  function thinkingTraceHTML(msg) {
    const text = String(msg.text ?? "").trim();
    const chars = Array.from(text).length;
    return `<details class="trace trace-think" open>
      <summary><span class="trace-k">思考过程</span>${msg.sender ? `<span class="trace-sender">${esc(msg.sender)}</span>` : ""}<span class="trace-meta">${chars} 字</span></summary>
      <div class="trace-body"><pre>${esc(text)}</pre></div>
    </details>`;
  }

  function toolTraceHTML(msg) {
    const t = msg.tool ?? {};
    const error = !!t.isError || t.status === "error";
    const statusLabel =
      t.status === "running" ? "执行中" : error ? "失败" : "已完成";
    const duration =
      typeof t.durationMs === "number" && t.durationMs >= 0
        ? ` · ${(t.durationMs / 1000).toFixed(1)}s`
        : "";
    const args = String(t.args ?? "").trim();
    const result = String(t.result ?? "").trim();
    return `<details class="trace trace-tool${error ? " is-err" : ""}">
      <summary>
        <span class="trace-k">工具</span>
        ${msg.sender ? `<span class="trace-sender">${esc(msg.sender)}</span>` : ""}
        <span class="tool-name">${esc(t.name || "tool")}</span>
        <span class="trace-meta">${statusLabel}${duration}</span>
      </summary>
      <div class="trace-body">
        ${args ? `<div class="trace-label">参数</div><pre>${esc(args)}</pre>` : ""}
        ${result ? `<div class="trace-label">结果</div><pre>${esc(result)}</pre>` : ""}
      </div>
    </details>`;
  }

  function taskCardHTML(task) {
    const stateClass =
      task.state === "done" ? "done" : task.state === "wait" ? "wait" : "running";
    return `<div class="rc">
      <div class="rc-head">
        <span class="chip">${esc(task.code)}</span>
        <span class="state ${stateClass}">${esc(task.stateText)}</span>
      </div>
      <div class="rc-title">${esc(task.title)}</div>
      <div class="rc-meta">
        <span>负责 <b>${esc(task.owner)}</b></span>
        <span>优先级 <b>${esc(task.priority)}</b></span>
        <span>截止 <b>${esc(task.due)}</b></span>
      </div>
      ${typeof task.progress === "number" ? `<div class="progress"><i style="width:${task.progress}%"></i></div>` : ""}
      <div class="rc-actions">
        <button class="btn ghost" data-act="toast" data-toast="任务板入口（原型占位）">查看任务板</button>
        <button class="btn" data-act="toast" data-toast="已提醒 Chief 更新进度（演示）">催一下</button>
      </div>
    </div>`;
  }

  function genericCardHTML(msg) {
    const card = msg.card && typeof msg.card === "object" ? msg.card : msg;
    const title = String(card.title ?? card.name ?? "卡片");
    const desc = String(card.description ?? card.desc ?? card.text ?? "");
    const detail = String(card.detail ?? card.diff ?? "");
    return `<div class="rc card-generic">
      <div class="rc-title">${esc(title)}</div>
      ${desc ? `<div class="rc-desc">${esc(desc)}</div>` : ""}
      ${detail ? `<pre class="card-diff">${esc(detail)}</pre>` : ""}
    </div>`;
  }

  function approvalCardHTML(msg) {
    const a = msg.approval ?? {};
    const state = a.state ?? "pending";
    const eventId = a.eventId ?? a.id ?? "";
    const head = `<div class="rc-head">
        <span class="lvl">${esc(a.level || "工具")} 审批</span>
        <span class="state ${state === "pending" ? "wait" : "done"}">${
          state === "pending" ? "待你批准" : state === "approved" ? "已批准" : "已驳回"
        }</span>
      </div>
      <div class="rc-title">${esc(a.title || a.toolName || "需要批准")}</div>
      ${a.desc ? `<div class="rc-desc">${esc(a.desc)}</div>` : ""}
      ${a.diff ? `<pre class="card-diff">${esc(a.diff)}</pre>` : ""}`;

    let actions = "";
    if (state === "pending") {
      actions = `<div class="rc-actions">
          <button class="btn danger" data-approve-event="${esc(eventId)}" data-answer="rejected">拒绝</button>
          <button class="btn primary" data-approve-event="${esc(eventId)}" data-answer="allowed-once">批准</button>
        </div>`;
    } else if (state === "approved") {
      actions = `<div class="approved-note"><svg class="ic"><use href="#i-check"/></svg>已批准</div>`;
    } else {
      actions = `<div class="approved-note" style="color:var(--danger)"><svg class="ic"><use href="#i-close"/></svg>已拒绝</div>`;
    }

    return `<div class="rc approval">${head}${actions}</div>`;
  }

  async function copyText(text) {
    const value = String(text ?? "");
    if (value === "") return;
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const area = document.createElement("textarea");
      area.value = value;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      try {
        document.execCommand("copy");
      } catch {}
      area.remove();
    }
    showToast("已复制");
  }

  function openMessageActions(messageEl) {
    const id = messageEl.dataset.msg;
    const msg = (state.messages[state.chatId] || []).find((item) => item.id === id);
    if (!msg) return;
    const text = String(msg.text ?? "").trim();
    const image = msg.image || (msg.type === "image" ? msg.path : null);
    if (text === "" && !image) return;
    openSheet(`<h3>消息</h3>
      <p class="sheet-sub">${esc(text ? text.slice(0, 90) : "图片消息")}</p>
      <div class="group-card">
        ${
          text
            ? `<button class="menu-row" data-copy-msg="${esc(id)}">
          <span class="menu-ic"><svg class="ic"><use href="#i-doc"/></svg></span>
          <span class="menu-label">复制文字</span>
        </button>`
            : ""
        }
        ${
          image
            ? `<button class="menu-row" data-copy-image="${esc(image)}">
          <span class="menu-ic"><svg class="ic"><use href="#i-doc"/></svg></span>
          <span class="menu-label">复制图片路径</span>
        </button>`
            : ""
        }
      </div>`);
  }

  function bindApprovalButtons() {
    $$("[data-approve]", el.chatScroll).forEach((btn) => {
      btn.addEventListener("click", () => {
        const msg = (state.messages[state.chatId] || []).find((m) => m.id === btn.dataset.approve);
        if (!msg || !msg.approval) return;
        msg.approval.state = btn.dataset.answer === "approve" ? "approved" : "rejected";
        renderMessages();
        scrollChatToBottom("smooth");
        showToast(msg.approval.state === "approved" ? "已批准，Chief 会继续推进" : "已驳回，等 Chief 重新提交");
      });
    });
  }

  function scrollChatToBottom(behavior) {
    el.chatScroll.scrollTo({ top: el.chatScroll.scrollHeight, behavior: behavior || "auto" });
  }

  /* ---------------------------- 发送 ---------------------------- */

  function openMentionPicker() {
    const conv = currentConv();
    if (!conv || conv.kind !== "group") {
      showToast("只有群聊可以 @ 成员");
      return;
    }
    const members = (conv.memberIds || []).map((id) => state.botMap[id]).filter(Boolean);
    if (members.length === 0) {
      showToast("这个群还没有 Bot 成员");
      return;
    }
    openSheet('<h3>@ 提到成员</h3><p class="sheet-sub">选择后插入 @名字，发送时会变成 DSH 会话提及。</p><div class="group-card">' +
      members.map((member) => '<button class="menu-row" data-mention-pick="' + esc(member.id) + '">' +
        botAvatar(member, "avatar-sm") +
        '<span class="menu-label">' + esc(member.name || "Bot") + '<span class="menu-sub">' + esc(member.role || member.dept || "Bot") + '</span></span>' +
        '<svg class="ic chev"><use href="#i-chev"/></svg></button>').join("") +
      '</div>');
  }

  function insertMention(id) {
    const conv = currentConv();
    const member = state.botMap[id];
    if (!conv || !member || conv.kind !== "group") return;
    const input = el.composerInput;
    const token = "@" + (member.name || "Bot") + " ";
    const start = Number.isInteger(input.selectionStart) ? input.selectionStart : input.value.length;
    const end = Number.isInteger(input.selectionEnd) ? input.selectionEnd : start;
    input.value = input.value.slice(0, start) + token + input.value.slice(end);
    input.focus();
    input.setSelectionRange(start + token.length, start + token.length);
    input.style.height = "auto";
    input.style.height = Math.min(input.scrollHeight, 104) + "px";
    updateComposerSend();
    closeSheet();
  }

  function resetComposer() {
    el.composerInput.value = "";
    el.composerInput.style.height = "auto";
    updateComposerSend();
  }

  function pushMessage(msg) {
    if (!state.messages[state.chatId]) state.messages[state.chatId] = [];
    state.messages[state.chatId].push(msg);
  }

  function expandMentions(text, conv) {
    // DS Bot 群聊的 inbox 只识别普通 @名字，并明确跳过包含 dsh-session:
    // 的消息；这里不要转成桌面端的 canonical session mention。
    return text;
  }

  function sendText(raw) {
    const typed = String(raw || "").trim();
    if (!state.chatId) return;
    if (typed === "" && !state.pendingImage && !state.pendingFile) return;
    const marker = state.pendingImage
      ? `【图片】${state.pendingImage}`
      : state.pendingFile
        ? `【文件】${state.pendingFile.path}`
        : "";
    const text = [typed, marker].filter(Boolean).join("\n");
    const outboundText = expandMentions(text, convById(state.chatId));
    if (text.length > 1000000) {
      showToast("消息太长：单条上限约 100 万字");
      return;
    }
    state.pendingImage = null;
    state.pendingFile = null;
    renderPendingImage();
    const chatId = state.chatId;
    const conv = convById(chatId);

    const localId = "m" + Date.now();
    pushMessage({ id: localId, from: "me", time: nowHM(), type: "text", text, local: true, localAt: Date.now() });
    renderMessages();
    scrollChatToBottom("smooth");
    resetComposer();

    if (conv) {
      conv.last = text;
      conv.time = nowHM();
      conv.unread = 0;
      touchConv(chatId);
    }

    // 真实模式：发给本机 DSH / ds-bot，不再用本地模拟回复
    if (state.live) {
      state.pendingRuns[chatId] = Date.now();
      updateLiveStatus();
      liveSend(chatId, outboundText).catch((error) => {
        delete state.pendingRuns[chatId];
        // 发送失败也保留气泡，标成失败状态，避免消息“凭空消失”。
        const failed = (state.messages[chatId] ?? []).find((msg) => msg.id === localId);
        if (failed) failed.failed = true;
        renderMessages();
        updateLiveStatus();
        showToast("发送失败：" + error.message);
      });
      return;
    }

    clearTimeout(state.replyTimer);
    state.replyTimer = setTimeout(() => {
      if (state.chatId !== chatId) return;
      const typingId = "t" + Date.now();
      const sender =
        conv && conv.kind === "group" && conv.memberIds.length > 0
          ? conv.memberIds[Math.floor(Math.random() * conv.memberIds.length)]
          : chatId;
      pushMessage({ id: typingId, from: "them", sender, time: nowHM(), type: "typing", text: "收到，正在处理" });
      renderMessages();
      scrollChatToBottom("smooth");

      state.replyTimer = setTimeout(() => {
        if (state.chatId !== chatId) return;
        const list = state.messages[chatId];
        const idx = list.findIndex((m) => m.id === typingId);
        const reply = D.AUTO_REPLY[sender] || D.AUTO_REPLY.default;
        const replyMsg = { id: "r" + Date.now(), from: "them", sender, time: nowHM(), type: "text", text: reply };
        if (idx >= 0) list.splice(idx, 1, replyMsg);
        else list.push(replyMsg);
        renderMessages();
        scrollChatToBottom("smooth");
        if (conv) {
          conv.last = reply;
          conv.time = "刚刚";
          conv.unread = 0;
          renderChats();
        }
      }, 1500);
    }, 500);
  }

  /* ---------------------------- 发起群聊 / 添加 agent ---------------------------- */

  function pickRowHTML(target, picked) {
    const dept = D.DEPTS[target.dept];
    return `<button class="pick-row${picked ? " is-picked" : ""}" data-pick="${target.id}">
      <span class="pick-check"><svg class="ic"><use href="#i-check"/></svg></span>
      ${botAvatar(target, "avatar-sm")}
      <span class="pick-main">
        <span class="pick-name">${esc(target.name)}</span>
        <span class="pick-role">${esc(dept.name)} · ${esc(target.short)}</span>
      </span>
    </button>`;
  }

  function openCreateGroup() {
    state.groupSelection = new Set(
      state.bots.filter((b) => !b.agent).slice(0, 3).map((b) => b.id)
    );
    const list = state.bots
      .filter((target) => !target.agent)
      .map((target) => pickRowHTML(target, state.groupSelection.has(target.id)))
      .join("");
    openSheet(`<h3>发起群聊</h3>
      <p class="sheet-sub">选择要拉进来的 Bot（可多选），下一步给群聊起名。</p>
      <div class="pick-list">${list}</div>
      <div class="sheet-footer">
        <button class="btn primary" data-group-next>下一步（已选 ${state.groupSelection.size}）</button>
      </div>
      <p class="hint">原型演示：新群只存在于当前页面，刷新后重置。</p>`);
  }

  function openGroupName() {
    const names = [...state.groupSelection].map((id) => bot(id).name).slice(0, 3).join("、");
    openSheet(`<h3>给群聊起个名字</h3>
      <p class="sheet-sub">已选 ${state.groupSelection.size} 个 Bot，加上你共 ${state.groupSelection.size + 1} 位成员。</p>
      <label class="field">
        <span>群聊名称</span>
        <input id="groupNameInput" maxlength="20" placeholder="例如：内容部小组" value="${esc(names)}">
      </label>
      <div class="quick-tags">
        <button class="quick-chip" data-group-name="内容部小组">内容部小组</button>
        <button class="quick-chip" data-group-name="信息差项目">信息差项目</button>
        <button class="quick-chip" data-group-name="周会">周会</button>
      </div>
      <div class="sheet-footer">
        <button class="btn primary" data-create-group>创建并进入</button>
      </div>`);
  }

  function createGroup(name) {
    if (state.live) {
      liveCreateRoom(name || "新群聊", [...state.groupSelection]).catch((error) =>
        showToast("建群失败：" + error.message)
      );
      return;
    }
    const memberIds = [...state.groupSelection];
    const id = "g" + Date.now();
    const conv = {
      id, kind: "group", name: name || "新群聊",
      memberIds, members: memberIds.length + 1,
      last: "群聊已创建", time: nowHM(), unread: 0
    };
    state.convs.unshift(conv);
    state.messages[id] = [{
      id: "sys" + Date.now(), from: "system", time: nowHM(), type: "system",
      text: `用户 创建了群聊「${conv.name}」 · ${memberNames(conv)}`
    }];
    state.groupSelection = new Set();
    closeSheet();
    renderChats();
    showToast(`群聊「${conv.name}」已创建`);
    location.hash = "#/chat/" + encodeURIComponent(id);
  }

  function openAddBot() {
    openSheet(`<h3>添加 agent</h3>
      <p class="sheet-sub">原型演示：只加到通讯录，不会真的创建 Bot。</p>
      <label class="field">
        <span>名称</span>
        <input id="newBotName" maxlength="40" placeholder="例如：数据分析师">
      </label>
      <label class="field">
        <span>岗位 / 一句话职责</span>
        <input id="newBotRole" maxlength="20" placeholder="例如：数据看板 · 指标口径">
      </label>
      <div class="field">
        <span>部门</span>
        <div class="seg" data-dept-group>
          ${DEPT_ORDER.map(
            (key) =>
              `<button class="seg-item${key === state.addBotDept ? " is-on" : ""}" data-dept="${key}">${esc(
                D.DEPTS[key].name
              )}</button>`
          ).join("")}
        </div>
      </div>
      <p class="hint">头像自动取名称首字，颜色跟随部门；添加后可在通讯录里直接聊天。</p>
      <div style="height:8px"></div>
      <button class="btn primary" data-create-bot style="width:100%;padding:12px">添加到组织</button>`);
  }

  function addBot(name, role, dept) {
    if (state.live) {
      closeSheet();
      liveCreateBot(name, role, dept).catch((error) => showToast("添加失败：" + error.message));
      return;
    }
    const id = "N" + String(state.bots.length + 1).padStart(3, "0");
    const target = {
      id,
      name,
      glyph: name.slice(0, 1),
      dept,
      role: role || "自定义岗位",
      short: role || "自定义岗位",
      status: "idle",
      statusText: "空闲"
    };
    state.bots.push(target);
    rebuildBotMap();
    renderContacts();
    renderChats();
    closeSheet();
    showToast(`已添加 agent：${name}`);
  }

  function openMembers(conv) {
    if (!conv) return;
    if (conv.kind !== "group") {
      if (!state.botMap[conv.id]) {
        showToast("普通会话没有成员信息");
        return;
      }
      openBotProfile(conv.id);
      return;
    }
    const members = conv.memberIds.map((id) => state.botMap[id]).filter(Boolean);
    const rows = members
      .map(
        (target) => `<div class="member-row">
          ${botAvatar(target, "avatar-sm")}
          <span class="member-name">${esc(target.name)}</span>
          <span class="member-role">${esc(target.short)}</span>
        </div>`
      )
      .join("");
    openSheet(`<h3>${esc(conv.name)} · 成员</h3>
      <p class="sheet-sub">${conv.memberIds.length} 个 Bot + 你，共 ${conv.memberIds.length + 1} 人</p>
      <div class="member-list">${rows}</div>
      <div class="sheet-footer">
        <button class="btn" data-open-add-members="${conv.id}">添加成员</button>
      </div>`);
  }

  function openBotProfile(id) {
    const target = bot(id);
    openSheet(`<h3>${esc(target.name)}</h3>
      <p class="sheet-sub">${esc(target.role)} · ${esc(D.DEPTS[target.dept].name)}</p>
      <div class="bot-profile-card">
        <div class="member-list">
          <div class="member-row">
            ${botAvatar(target, "avatar-sm")}
            <span class="member-name">${esc(target.name)}</span>
            <span class="member-role">${esc(target.statusText)}</span>
          </div>
        </div>
        <div class="bot-profile-actions${target.agent ? " single" : ""}">
          ${target.agent ? "" : `<button class="btn" data-rename-bot="${target.id}">改名字</button>`}
          <button class="btn primary" data-open="${target.id}">发消息</button>
        </div>
      </div>
      <div style="height:10px"></div>
      ${
        target.agent
          ? ""
          : `<button class="btn" data-delete-bot="${target.id}" style="width:100%;padding:12px;color:var(--danger)">删除 agent</button>`
      }`);
  }

  function openBotRenameSheet(id) {
    const target = bot(id);
    openSheet(`<h3>改名字</h3>
      <p class="sheet-sub">名字最多 40 个字符；改完后会话、群聊 @ 和飞书入口都会用新名字。</p>
      <div class="input-wrap"><input id="botRenameInput" maxlength="40" value="${esc(target.name)}" placeholder="输入 Bot 名字"></div>
      <div class="sheet-footer">
        <button class="btn" data-act="sheet-close">取消</button>
        <button class="btn primary" data-save-bot-rename="${esc(id)}">保存</button>
      </div>`);
    setTimeout(() => {
      const input = $("#botRenameInput");
      input?.focus();
      input?.select();
    }, 120);
  }

  async function saveBotRename(id) {
    const input = $("#botRenameInput");
    const name = String(input?.value ?? "").trim();
    if (name === "") { showToast("名字不能为空"); return; }
    if (name.length > 40) { showToast("名字最多 40 个字符"); return; }
    try {
      if (state.live) {
        await liveFetch("/__im/update-bot", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ id, name })
        });
        await liveLoadState();
      } else {
        const target = state.botMap[id];
        if (target) target.name = name;
        const conv = convById(id);
        if (conv) conv.name = name;
        rebuildBotMap();
        renderContacts();
        renderChats();
      }
      closeSheet();
      showToast("名字已更新");
    } catch (error) {
      showToast("改名失败：" + error.message);
    }
  }
  function openDeleteBotSheet(id) {
    const target = state.botMap[id];
    const name = target ? target.name : "这个 agent";
    openSheet(`<h3>删除 agent</h3>
      <p class="sheet-sub">删除「${esc(name)}」会把它从组织和通讯录移除，会话记录也会一起删除，不可恢复。</p>
      <div class="sheet-footer">
        <button class="btn" data-act="sheet-close">取消</button>
        <button class="btn danger" data-confirm-delete-bot="${esc(id)}">删除</button>
      </div>`);
  }

  async function deleteBot(id) {
    if (!id) return;
    const target = state.botMap[id];
    if (target?.agent) {
      showToast("DSH Agent 不能删除");
      return;
    }
    try {
      if (state.live) {
        await liveFetch("/__im/delete-bot", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ id })
        });
        state.convs = state.convs.filter((conv) => conv.id !== id);
        if (state.chatId === id) location.hash = "#/chats";
        await liveLoadState();
        renderContacts();
        renderChats();
      } else {
        state.bots = state.bots.filter((bot) => bot.id !== id);
        state.convs = state.convs.filter((conv) => conv.id !== id);
        rebuildBotMap();
        renderContacts();
        renderChats();
      }
      closeSheet();
      showToast("已删除 agent");
    } catch (error) {
      showToast("删除失败：" + error.message);
    }
  }

  function openContactActions(id) {
    const target = state.botMap[id];
    if (!target) return;
    openSheet(`<h3>${esc(target.name)}</h3>
      <p class="sheet-sub">${esc(target.role)} · ${esc(D.DEPTS[target.dept].name)}</p>
      <div class="group-card">
        <button class="menu-row" data-open="${esc(id)}">
          <span class="menu-ic"><svg class="ic"><use href="#i-chat"/></svg></span>
          <span class="menu-label">发消息</span>
          <svg class="ic chev"><use href="#i-chev"/></svg>
        </button>
        ${
          target.agent
            ? ""
            : `<button class="menu-row" data-delete-bot="${esc(id)}">
          <span class="menu-ic"><svg class="ic"><use href="#i-close"/></svg></span>
          <span class="menu-label" style="color:var(--danger)">删除 agent</span>
        </button>`
        }
      </div>`);
  }

  function openAddMembers(conv) {
    if (!conv) return;
    state.memberSelection = new Set();
    const candidates = state.bots.filter((b) => !b.agent && !conv.memberIds.includes(b.id));
    if (candidates.length === 0) {
      openSheet(`<h3>添加成员</h3><p class="sheet-sub">所有 Bot 都已经在这个群里了。</p>
        <div class="sheet-footer"><button class="btn" data-act="sheet-close">知道了</button></div>`);
      return;
    }
    openSheet(`<h3>添加成员到「${esc(conv.name)}」</h3>
      <p class="sheet-sub">可多选，添加后会在群里留一条系统消息。</p>
      <div class="pick-list">
        ${candidates.map((target) => pickRowHTML(target, false).replace('data-pick="', 'data-member-pick="')).join("")}
      </div>
      <div class="sheet-footer">
        <button class="btn primary" data-add-members="${conv.id}">添加（已选 0）</button>
      </div>`);
  }

  /* ---------------------------- 顶部快捷发消息 ---------------------------- */

  function quickTargetConv() {
    return state.quickTarget ? convById(state.quickTarget) : null;
  }

  function renderQuickCompose() {
    const chip = $("#composeTarget");
    if (!chip) return;
    const conv = quickTargetConv();
    const nameEl = chip.querySelector(".compose-target-name");
    if (nameEl) nameEl.textContent = conv ? convName(conv) : state.live ? "选择" : "演示";
  }

  function updateQuickSend() {
    const input = $("#quickInput");
    const send = $("#quickSend");
    if (input && send) send.disabled = input.value.trim().length === 0;
  }

  function openComposeTargets() {
    const rows = state.convs
      .map((conv) => {
        const isGroup = conv.kind === "group";
        const target = isGroup ? null : state.botMap[conv.id] || null;
        const avatar = isGroup
          ? groupAvatar(conv, "avatar-sm")
          : target
            ? botAvatar(target, "avatar-sm")
            : `<div class="avatar avatar-sm"><span>会</span></div>`;
        const sub = isGroup ? `${(conv.memberIds?.length ?? 0) + 1} 位成员` : target?.short || "会话";
        return `<button class="pick-row" data-compose-target="${conv.id}">
          ${avatar}
          <span class="pick-main">
            <span class="pick-name">${esc(convName(conv))}</span>
            <span class="pick-role">${esc(sub)}</span>
          </span>
        </button>`;
      })
      .join("");
    openSheet(`<h3>发给谁</h3>
      <p class="sheet-sub">选好之后，顶部输入框会一直发给它。</p>
      <div class="pick-list">${rows}</div>
      <div class="sheet-footer"><button class="btn" data-act="sheet-close">关闭</button></div>`);
  }

  async function sendQuick() {
    const input = $("#quickInput");
    const text = (input?.value ?? "").trim();
    if (text === "") return;
    const target = quickTargetConv();
    if (!target) {
      showToast("先选择发给谁");
      return;
    }
    if (!state.live) {
      showToast("本地演示模式，未发送");
      input.value = "";
      updateQuickSend();
      return;
    }
    input.value = "";
    updateQuickSend();
    try {
      await liveFetch("/__im/send", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: target.id, text })
      });
      showToast(`已发给 ${convName(target)}`);
      touchConv(target.id);
      if (location.hash === "#/chat/" + encodeURIComponent(target.id)) {
        await liveLoadChat(target.id, true);
      } else {
        location.hash = "#/chat/" + encodeURIComponent(target.id);
      }
      setTimeout(() => updateLiveStatus(), 400);
    } catch (error) {
      showToast("发送失败：" + error.message);
      if (input) {
        input.value = text;
        updateQuickSend();
      }
    }
  }

  /* ---------------------------- 导航 / 路由 ---------------------------- */

  function setTab(tab) {
    state.tab = tab;
    el.pages.forEach((page) => page.classList.toggle("is-active", page.dataset.page === tab));
    el.tabs.forEach((btn) => btn.classList.toggle("is-active", btn.dataset.tab === tab));
  }

  function route() {
    const hash = location.hash || "#/chats";
    if (hash.startsWith("#/chat/")) {
      const id = decodeURIComponent(hash.slice("#/chat/".length));
      openChat(id);
      return;
    }
    closeChat();
    const tab = hash.replace(/^#\//, "");
    setTab(tab === "contacts" || tab === "me" ? tab : "chats");
  }

  /* ---------------------------- 弹层 / Toast ---------------------------- */

  function showToast(text) {
    el.toast.textContent = text;
    el.toast.classList.add("show");
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => el.toast.classList.remove("show"), 1900);
  }

  function openSheet(html) {
    stopTraceSheetTimer();
    el.sheet.innerHTML = `<div class="sheet-grip"></div>` + html;
    el.sheetLayer.hidden = false;
    // 连点保护：新 sheet 刚出现时短暂不吃点击，避免第二下误触新内容。
    el.sheet.style.pointerEvents = "none";
    clearTimeout(openSheet._unlock);
    openSheet._unlock = setTimeout(() => {
      el.sheet.style.pointerEvents = "";
    }, 260);
    requestAnimationFrame(() => el.sheetLayer.classList.add("is-open"));
  }

  function closeSheet() {
    stopTraceSheetTimer();
    el.sheetLayer.classList.remove("is-open");
    setTimeout(() => {
      el.sheetLayer.hidden = true;
    }, 280);
  }

  function designNoteHTML() {
    return `<h3>设计说明 · 手机端 v0.3</h3>
    <p class="sheet-sub">两个问题：<b>页面被自由缩放</b>、<b>桌面布局塞进手机后挤在一起</b>。原则是<b>只重做界面，桌面端功能全保留</b>。</p>

    <div class="note">
      <h4><span class="n">1</span>锁定比例（不再自由缩放）</h4>
      <ul>
        <li><code>viewport</code> 设 <code>maximum-scale=1, user-scalable=no, viewport-fit=cover</code></li>
        <li>iOS Safari 会忽略上面这行，所以 JS 再拦：<code>gesturestart</code>、双指 <code>touchmove</code>、双击</li>
        <li><code>touch-action: manipulation</code> + 输入框字号 ≥16px，避免聚焦自动放大</li>
        <li>整页做成固定壳（<code>100dvh</code>），只有列表内部滚动；键盘用 <code>visualViewport</code> 顶起输入栏</li>
      </ul>
    </div>

    <div class="note">
      <h4><span class="n">2</span>三页 IM 结构</h4>
      <ul>
        <li><b>消息</b>：会话列表（置顶群 + Bot 会话），未读、输入中、运行中都用一眼能看懂的状态</li>
        <li><b>通讯录</b>：按部门分组，可搜索岗位与部门</li>
        <li><b>聊天框</b>：从右侧覆盖进入，返回按钮 + 系统返回键都能退出，不影响列表滚动位置</li>
        <li>底部 Tab 只留三个入口；设置、组织资料收进「我的」，不在主界面抢空间</li>
      </ul>
    </div>

    <div class="note">
      <h4><span class="n">3</span>发起群聊 / 添加 agent</h4>
      <ul>
        <li><b>发起群聊</b>：消息页「+」→ 多选 Bot → 起名 → 创建并进入；群聊里可继续「添加成员」</li>
        <li><b>添加 agent</b>：通讯录页「+」→ 填名称/岗位/部门 → 加到组织；之后可直接开聊</li>
        <li>群头像自动由前 3 位成员的部门色拼成；群标题栏可查看成员列表</li>
        <li>对应真实能力：ds-bot 的建群 / 建 Bot 接口，落地时走网关适配层</li>
      </ul>
    </div>

    <div class="note">
      <h4><span class="n">4</span>聊天里放结构化卡片</h4>
      <p>Bot 的产出不是普通聊天记录。所以把三类高频内容做成卡片，而不是把文件路径塞进气泡：</p>
      <ul>
        <li>任务卡：编号、负责、优先级、进度，可直接跳到任务板</li>
        <li>文件卡：交付物名称 + 目录 + 预览</li>
        <li>审批卡：L3 动作就地「批准 / 驳回」</li>
      </ul>
    </div>

    <div class="note">
      <h4><span class="n">5</span>和现有 DSH 的对应关系</h4>
      <ul>
        <li>Bot ↔ ds-bot 的 Bot（独立 session）</li>
        <li>群聊 ↔ ds-bot 的 room（部门群）</li>
        <li>聊天记录 ↔ session 消息；卡片数据来自任务板 / 交付物 / L3 审批</li>
        <li>下一步：网关适配层接 session 列表 / 消息 / 发送，不改 DSH 本体</li>
      </ul>
    </div>

    <div class="note">
      <h4><span class="n">6</span>功能全保留（只换界面）</h4>
      <p>桌面端现有的会话、消息、模型/权限、工作区四件套（文件 / 文档 / 终端 / 浏览器）、Jobs / 定时 / 目标 / 工作流 / 计划 / 轨迹 / 子代理、审批、设置与插件，全部有落点：</p>
      <ul>
        <li>会话工具：「…」→ 16 个入口</li>
        <li>全部设置：我的 → 账号 / 界面 / 能力 / 会话 / 关于</li>
        <li>功能清单：我的 → 功能清单（逐项对照）</li>
      </ul>
    </div>

    <div class="note">
      <h4><span class="n">7</span>待你确认</h4>
      <div class="open-q">
        <p>① 底部第三个 Tab 用「我的」还是「任务」？</p>
        <p>② 视觉走现在这套（浅色 + 蓝色强调 + 部门色头像）还是更深色 / 更极简？</p>
        <p>③ 群聊里 Bot 的回复要不要合并显示，避免刷屏？</p>
        <p>④ 要不要做「添加到主屏幕」的 PWA（可进一步去掉地址栏）？</p>
      </div>
    </div>`;
  }

  /* ---------------------------- 事件 ---------------------------- */

  function wire() {
    let pressTimer = null;
    let pressStart = null;
    let suppressClick = false;

    document.addEventListener("click", (event) => {
      if (suppressClick) {
        suppressClick = false;
        if (event.target.closest(".chat-row, .contact-row")) return;
      }

      const memoryDel = event.target.closest("[data-memory-del]");
      if (memoryDel) {
        event.preventDefault();
        void deleteMemory(memoryDel.dataset.memoryDel);
        return;
      }

      const dirHit = event.target.closest("[data-file-dir]");
      if (dirHit) {
        event.preventDefault();
        void openWorkspaceFiles(dirHit.dataset.fileDir || "");
        return;
      }

      const fileHit = event.target.closest("[data-file]");
      if (fileHit) {
        event.preventDefault();
        void openFileViewer(fileHit.dataset.file, fileHit.dataset.fileTitle || "");
        return;
      }

      const imageHit = event.target.closest("[data-image]");
      if (imageHit) {
        event.preventDefault();
        openImageViewer(imageHit.dataset.image);
        return;
      }

      const tabBtn = event.target.closest("[data-tab]");
      if (tabBtn) {
        location.hash = "#/" + tabBtn.dataset.tab;
        return;
      }

      const sessionOpen = event.target.closest("[data-session-open]");
      if (sessionOpen) {
        void switchAgentSession(
          sessionOpen.dataset.sessionOpen,
          sessionOpen.dataset.title || ""
        );
        return;
      }

      const hideSession = event.target.closest("[data-hide-session]");
      if (hideSession) {
        hideConversation(hideSession.dataset.hideSession);
        return;
      }

      const renameHit = event.target.closest("[data-rename-session]");
      if (renameHit) {
        openRenameSessionSheet(renameHit.dataset.renameSession, renameHit.dataset.title || "");
        return;
      }

      const renameBotHit = event.target.closest("[data-rename-bot]");
      if (renameBotHit) { openBotRenameSheet(renameBotHit.dataset.renameBot); return; }
      const saveBotRenameHit = event.target.closest("[data-save-bot-rename]");
      if (saveBotRenameHit) { void saveBotRename(saveBotRenameHit.dataset.saveBotRename); return; }
      const deleteBotHit = event.target.closest("[data-delete-bot]");
      if (deleteBotHit) {
        openDeleteBotSheet(deleteBotHit.dataset.deleteBot);
        return;
      }

      const confirmDeleteBot = event.target.closest("[data-confirm-delete-bot]");
      if (confirmDeleteBot) {
        void deleteBot(confirmDeleteBot.dataset.confirmDeleteBot);
        return;
      }

      const clearHit = event.target.closest("[data-clear-conv]");
      if (clearHit) {
        const targetConv = convById(clearHit.dataset.clearConv);
        openClearConvSheet(clearHit.dataset.clearConv, targetConv ? convName(targetConv) : "");
        return;
      }

      const clearConfirm = event.target.closest("[data-clear-confirm]");
      if (clearConfirm) {
        hideConversation(clearConfirm.dataset.clearConfirm);
        return;
      }

      const approveEvent = event.target.closest("[data-approve-event]");
      if (approveEvent) {
        const eventId = approveEvent.dataset.approveEvent;
        if (eventId) {
          void answerApprovalDock(eventId, approveEvent.dataset.answer);
        } else {
          showToast("审批已失效，请刷新");
        }
        return;
      }

      const approveAnswer = event.target.closest("[data-approve-answer]");
      if (approveAnswer) {
        void answerApprovalDock(approveAnswer.dataset.event, approveAnswer.dataset.approveAnswer);
        return;
      }

      const secretSave = event.target.closest("[data-secret-save]");
      if (secretSave) {
        const id = secretSave.dataset.secretSave;
        const input = document.getElementById("secret_" + id);
        const scope = document.getElementById("secret_scope_" + id);
        void saveSecretRequest(id, input?.value ?? "", !!scope?.checked);
        return;
      }

      const secretAllow = event.target.closest("[data-secret-allow]");
      if (secretAllow) {
        void allowSecretRequest(secretAllow.dataset.secretAllow);
        return;
      }

      const secretCancel = event.target.closest("[data-secret-cancel]");
      if (secretCancel) {
        void cancelSecretRequest(secretCancel.dataset.secretCancel);
        return;
      }

      const questionOption = event.target.closest("[data-question-opt]");
      if (questionOption) {
        handleQuestionOption(questionOption);
        return;
      }

      const questionSubmit = event.target.closest("[data-question-submit]");
      if (questionSubmit) {
        submitQuestionFromButton(questionSubmit);
        return;
      }

      const copyMsg = event.target.closest("[data-copy-msg]");
      if (copyMsg) {
        const msg = (state.messages[state.chatId] || []).find(
          (item) => item.id === copyMsg.dataset.copyMsg
        );
        void copyText(msg?.text ?? "");
        closeSheet();
        return;
      }

      const copyImage = event.target.closest("[data-copy-image]");
      if (copyImage) {
        void copyText(copyImage.dataset.copyImage);
        closeSheet();
        return;
      }

      const openBtn = event.target.closest("[data-open]");
      if (openBtn) {
        if (!el.sheetLayer.hidden) closeSheet();
        location.hash = "#/chat/" + encodeURIComponent(openBtn.dataset.open);
        return;
      }

      const quick = event.target.closest("[data-quick]");
      if (quick) {
        sendText(quick.dataset.quick);
        return;
      }

      const pick = event.target.closest("[data-pick]");
      if (pick) {
        togglePick(pick.dataset.pick, pick);
        return;
      }

      const mentionPick = event.target.closest("[data-mention-pick]");
      if (mentionPick) {
        insertMention(mentionPick.dataset.mentionPick);
        return;
      }

      const memberPick = event.target.closest("[data-member-pick]");
      if (memberPick) {
        toggleMemberPick(memberPick.dataset.memberPick, memberPick);
        return;
      }

      const composePick = event.target.closest("[data-compose-target]");
      if (composePick) {
        state.quickTarget = composePick.dataset.composeTarget;
        try {
          localStorage.setItem("kpao-quick-target", state.quickTarget);
        } catch {}
        closeSheet();
        renderQuickCompose();
        const picked = convById(state.quickTarget);
        showToast("发送对象：" + (picked ? convName(picked) : "已选择"));
        const quick = $("#quickInput");
        if (quick) quick.focus();
        return;
      }

      const pinBtn = event.target.closest("[data-pin-conv]");
      if (pinBtn) {
        togglePin(pinBtn.dataset.pinConv);
        return;
      }

      const groupNext = event.target.closest("[data-group-next]");
      if (groupNext) {
        if (state.groupSelection.size === 0) {
          showToast("先选至少一个 Bot");
          return;
        }
        openGroupName();
        return;
      }

      const createGroupBtn = event.target.closest("[data-create-group]");
      if (createGroupBtn) {
        const input = $("#groupNameInput");
        createGroup(input ? input.value.trim() : "");
        return;
      }

      const createBotBtn = event.target.closest("[data-create-bot]");
      if (createBotBtn) {
        const nameInput = $("#newBotName");
        const roleInput = $("#newBotRole");
        const name = nameInput ? nameInput.value.trim() : "";
        if (!name) {
          showToast("先给 agent 起个名字");
          nameInput && nameInput.focus();
          return;
        }
        addBot(name, roleInput ? roleInput.value.trim() : "", state.addBotDept);
        return;
      }

      const deptBtn = event.target.closest("[data-dept]");
      if (deptBtn) {
        state.addBotDept = deptBtn.dataset.dept;
        $$("[data-dept]", el.sheet).forEach((item) =>
          item.classList.toggle("is-on", item === deptBtn)
        );
        return;
      }

      const nameTag = event.target.closest("[data-group-name]");
      if (nameTag) {
        const input = $("#groupNameInput");
        if (input) input.value = nameTag.dataset.groupName;
        return;
      }

      const openMembersBtn = event.target.closest("[data-open-add-members]");
      if (openMembersBtn) {
        openAddMembers(convById(openMembersBtn.dataset.openAddMembers));
        return;
      }

      const addMembersBtn = event.target.closest("[data-add-members]");
      if (addMembersBtn) {
        if (state.memberSelection.size === 0) {
          showToast("先选至少一个 Bot");
          return;
        }
        addMembers(convById(addMembersBtn.dataset.addMembers), [...state.memberSelection]);
        return;
      }

      const approveBtn = event.target.closest("[data-approve-tool]");
      if (approveBtn) {
        answerApproval(approveBtn.dataset.approveTool, approveBtn.dataset.choice);
        return;
      }

      const act = event.target.closest("[data-act]");
      if (act) {
        handleAction(act);
      }
    });

    const approvalBar = $("#approvalBar");
    if (approvalBar) approvalBar.addEventListener("click", openApprovalsSheet);

    const viewer = $("#imageViewer");
    if (viewer) viewer.addEventListener("click", closeImageViewer);

    const notifyBanner = $("#notifyBanner");
    if (notifyBanner) {
      notifyBanner.addEventListener("click", (event) => {
        if (event.target.closest("[data-act='close-notify']")) return;
        const conv = notifyBanner.dataset.conv;
        notifyBanner.hidden = true;
        if (conv) location.hash = "#/chat/" + conv;
      });
    }

    const cardDock = $("#cardDock");
    if (cardDock) {
      // 手指按住/点击卡片期间不要重绘，否则 iOS 上的 click 会被吞掉
      cardDock.addEventListener("pointerdown", (event) => {
        cardTouchUntil = Date.now() + 1200;
        // iOS 上连续点击时第二个 click 容易被吞，选项直接在 pointerdown 里选中
        const option = event.target.closest("[data-question-opt]");
        if (option) {
          event.preventDefault();
          handleQuestionOption(option);
        }
      });
      const releaseCard = () => {
        setTimeout(() => {
          cardTouchUntil = 0;
          if (state.cardDirty) {
            state.cardDirty = false;
            renderCardDock();
          }
        }, 120);
      };
      cardDock.addEventListener("pointerup", releaseCard);
      cardDock.addEventListener("pointercancel", releaseCard);
      cardDock.addEventListener("click", () => {
        setTimeout(() => {
          cardTouchUntil = 0;
          if (state.cardDirty) {
            state.cardDirty = false;
            renderCardDock();
          }
        }, 160);
      });
    }

    function handleAction(node) {
      const act = node.dataset.act;
      if (act === "focus-chat-search") {
        el.chatSearch.focus();
      } else if (act === "new-chat") {
        openNewChatMenu();
      } else if (act === "new-session") {
        void createSession();
      } else if (act === "sessions") {
        void openSessionsSheet();
      } else if (act === "deliverables") {
        openDeliverablesSheet();
      } else if (act === "trace") {
        openTraceSheet();
      } else if (act === "notify") {
        void toggleSystemNotify();
      } else if (act === "close-notify") {
        hideNotifyBanner();
      } else if (act === "reload") {
        const params = new URLSearchParams(location.search);
        location.replace(
          location.pathname +
            "?v=" +
            encodeURIComponent(params.get("v") || "") +
            "&r=" +
            Date.now() +
            location.hash
        );
      } else if (act === "save-rename") {
        void saveSessionRename(node.dataset.saveRename);
      } else if (act === "new-agent") {
        openAddBot();
      } else if (act === "open-create-group") {
        openCreateGroup();
      } else if (act === "go-contacts") {
        closeSheet();
        location.hash = "#/contacts";
      } else if (act === "chat-back") {
        location.hash = "#/" + (state.tab || "chats");
      } else if (act === "chat-more") {
        openChatTools();
      } else if (act === "open-models") {
        openModelsSheet();
      } else if (act === "open-permissions") {
        openPermissionsSheet();
      } else if (act === "open-billing") {
        void openBilling();
      } else if (act === "open-attachments") {
        openComposerMenu();
      } else if (act === "pick-file") {
        if (el.fileInput) el.fileInput.click();
      } else if (act === "open-files") {
        void openWorkspaceFiles("");
      } else if (act === "open-jobs") {
        void openJobsSheet();
      } else if (act === "memory") {
        void openMemorySheet("");
      } else if (act === "memory-add") {
        openMemoryAdd();
      } else if (act === "memory-save") {
        void saveMemoryFromForm();
      } else if (act === "settings") {
        openSettings();
      } else if (act === "features") {
        openFeatures();
      } else if (act === "billing") {
        openBilling();
      } else if (act === "chat-members") {
        openMembers(currentConv());
      } else if (act === "load-more") {
        if (state.chatId) liveLoadEarlier(state.chatId);
      } else if (act === "mention") {
        openMentionPicker();
      } else if (act === "composer-plus") {
        openComposerMenu();
      } else if (act === "pick-image") {
        if (el.imageInput) el.imageInput.click();
      } else if (act === "clear-image") {
        clearPendingImage();
      } else if (act === "close-image") {
        closeImageViewer();
      } else if (act === "close-file") {
        closeFileViewer();
      } else if (act === "sheet-close") {
        closeSheet();
      } else if (act === "design-note") {
        openSheet(designNoteHTML());
      } else if (act === "theme") {
        cycleTheme();
      } else if (act === "toast") {
        showToast(node.dataset.toast || "原型占位");
      }
    }

    el.chatSearch.addEventListener("input", () => {
      state.searchChat = el.chatSearch.value;
      el.chatSearchClear.hidden = el.chatSearch.value.length === 0;
      renderChats();
    });
    el.contactSearch.addEventListener("input", () => {
      state.searchContact = el.contactSearch.value;
      el.contactSearchClear.hidden = el.contactSearch.value.length === 0;
      renderContacts();
    });
    el.chatSearchClear.addEventListener("click", () => {
      el.chatSearch.value = "";
      state.searchChat = "";
      el.chatSearchClear.hidden = true;
      renderChats();
      el.chatSearch.focus();
    });
    el.contactSearchClear.addEventListener("click", () => {
      el.contactSearch.value = "";
      state.searchContact = "";
      el.contactSearchClear.hidden = true;
      renderContacts();
      el.contactSearch.focus();
    });

    el.composerInput.addEventListener("input", () => {
      updateComposerSend();
      el.composerInput.style.height = "auto";
      el.composerInput.style.height = Math.min(el.composerInput.scrollHeight, 104) + "px";
    });
    el.composerInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        sendText(el.composerInput.value);
      }
    });
    el.composerInput.addEventListener("focus", () => {
      setTimeout(() => scrollChatToBottom("smooth"), 350);
    });
    el.sendBtn.addEventListener("click", () => {
      sendText(el.composerInput.value);
    });
    if (el.stopBtn) {
      el.stopBtn.addEventListener("click", () => {
        void stopCurrentTask();
      });
    }

    const quickInput = $("#quickInput");
    const quickSend = $("#quickSend");
    const composeTarget = $("#composeTarget");
    if (quickInput) {
      quickInput.addEventListener("input", updateQuickSend);
      quickInput.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          sendQuick();
        }
      });
    }
    if (quickSend) quickSend.addEventListener("click", sendQuick);
    if (composeTarget) composeTarget.addEventListener("click", openComposeTargets);

    // 长按会话置顶（鼠标右键也可以）
    document.addEventListener("pointerdown", (event) => {
      const row = event.target.closest(".chat-row");
      if (!row) return;
      pressStart = { x: event.clientX, y: event.clientY };
      pressTimer = setTimeout(() => {
        pressTimer = null;
        suppressClick = true;
        openPinSheet(row.dataset.open);
      }, 520);
    });
    const cancelPress = () => {
      if (pressTimer) {
        clearTimeout(pressTimer);
        pressTimer = null;
      }
    };
    document.addEventListener("pointerup", cancelPress);
    document.addEventListener("pointercancel", cancelPress);
    document.addEventListener("pointermove", (event) => {
      if (!pressTimer || !pressStart) return;
      if (
        Math.abs(event.clientX - pressStart.x) > 10 ||
        Math.abs(event.clientY - pressStart.y) > 10
      ) {
        cancelPress();
      }
    });
    document.addEventListener("contextmenu", (event) => {
      const row = event.target.closest(".chat-row");
      if (!row) return;
      event.preventDefault();
      openPinSheet(row.dataset.open);
    });

    // 长按通讯录里的 agent：发消息 / 删除
    let contactPressTimer = null;
    let contactPressStart = null;
    document.addEventListener("pointerdown", (event) => {
      const row = event.target.closest(".contact-row");
      if (!row) return;
      contactPressStart = { x: event.clientX, y: event.clientY };
      contactPressTimer = setTimeout(() => {
        contactPressTimer = null;
        suppressClick = true;
        openContactActions(row.dataset.open);
      }, 520);
    });
    const cancelContactPress = () => {
      if (contactPressTimer) {
        clearTimeout(contactPressTimer);
        contactPressTimer = null;
      }
    };
    document.addEventListener("pointerup", cancelContactPress);
    document.addEventListener("pointercancel", cancelContactPress);
    document.addEventListener("pointermove", (event) => {
      if (!contactPressTimer || !contactPressStart) return;
      if (
        Math.abs(event.clientX - contactPressStart.x) > 10 ||
        Math.abs(event.clientY - contactPressStart.y) > 10
      ) {
        cancelContactPress();
      }
    });

    // 长按消息：复制文字 / 图片路径
    let messagePressTimer = null;
    let messagePressStart = null;
    const clearMessagePress = () => {
      if (messagePressTimer !== null) {
        clearTimeout(messagePressTimer);
        messagePressTimer = null;
      }
      messagePressStart = null;
    };
    if (el.chatScroll) {
      el.chatScroll.addEventListener("pointerdown", (event) => {
        const messageEl = event.target.closest(".msg");
        if (!messageEl) return;
        if (event.target.closest("button, a, input, textarea, [data-image]")) return;
        messagePressStart = { x: event.clientX, y: event.clientY };
        messagePressTimer = setTimeout(() => {
          messagePressTimer = null;
          openMessageActions(messageEl);
        }, 520);
      });
      el.chatScroll.addEventListener("pointermove", (event) => {
        if (messagePressStart === null) return;
        if (
          Math.abs(event.clientX - messagePressStart.x) > 10 ||
          Math.abs(event.clientY - messagePressStart.y) > 10
        ) {
          clearMessagePress();
        }
      });
      el.chatScroll.addEventListener("pointerup", clearMessagePress);
      el.chatScroll.addEventListener("pointercancel", clearMessagePress);
    }

    if (el.fileInput) {
      el.fileInput.addEventListener("change", async () => {
        const file = el.fileInput.files?.[0];
        el.fileInput.value = "";
        if (file) await sendFile(file);
      });
    }

    if (el.imageInput) {
      el.imageInput.addEventListener("change", async () => {
        const file = el.imageInput.files?.[0];
        el.imageInput.value = "";
        if (file) await sendImage(file);
      });
    }

    // 图片加载失败时退化成可点开的链接，而不是一个破图
    if (el.chatScroll) {
      el.chatScroll.addEventListener(
        "error",
        (event) => {
          const image = event.target;
          if (!image || image.tagName !== "IMG" || !image.classList.contains("msg-img")) return;
          const link = document.createElement("a");
          link.href = image.src;
          link.target = "_blank";
          link.rel = "noreferrer";
          link.className = "msg-img-fallback";
          link.textContent = "图片加载失败，点此打开";
          image.replaceWith(link);
        },
        true
      );
    }

    el.zoomSwitch.addEventListener("click", () => {
      el.zoomSwitch.classList.add("is-on");
      el.zoomSwitch.setAttribute("aria-checked", "true");
      showToast("比例锁定已开启：双指缩放与双击放大都会被拦截");
    });

    window.addEventListener("hashchange", route);

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        const fileViewer = $("#fileViewer");
        if (fileViewer && !fileViewer.hidden) {
          closeFileViewer();
          return;
        }
        const viewer = $("#imageViewer");
        if (viewer && !viewer.hidden) {
          closeImageViewer();
          return;
        }
        if (!el.sheetLayer.hidden) closeSheet();
        else if (state.chatId) location.hash = "#/" + (state.tab || "chats");
      }
    });
  }

  function togglePick(id, node) {
    if (state.groupSelection.has(id)) state.groupSelection.delete(id);
    else state.groupSelection.add(id);
    node.classList.toggle("is-picked", state.groupSelection.has(id));
    const next = $("[data-group-next]");
    if (next) next.textContent = `下一步（已选 ${state.groupSelection.size}）`;
  }

  function toggleMemberPick(id, node) {
    if (state.memberSelection.has(id)) state.memberSelection.delete(id);
    else state.memberSelection.add(id);
    node.classList.toggle("is-picked", state.memberSelection.has(id));
    const btn = $("[data-add-members]");
    if (btn) btn.textContent = `添加（已选 ${state.memberSelection.size}）`;
  }

  function addMembers(conv, ids) {
    if (!conv) return;
    if (state.live) {
      closeSheet();
      liveAddMembers(conv.id, ids).catch((error) => showToast("添加失败：" + error.message));
      return;
    }
    const names = ids.map((id) => state.botMap[id]?.name).filter(Boolean);
    ids.forEach((id) => {
      if (!conv.memberIds.includes(id)) conv.memberIds.push(id);
    });
    conv.members = conv.memberIds.length + 1;
    if (!state.messages[conv.id]) state.messages[conv.id] = [];
    state.messages[conv.id].push({
      id: "sys" + Date.now(), from: "system", time: nowHM(), type: "system",
      text: `用户 邀请 ${names.join("、")} 加入了群聊`
    });
    closeSheet();
    renderChats();
    if (state.chatId === conv.id) {
      openChat(conv.id);
      setTimeout(() => scrollChatToBottom("smooth"), 60);
    }
    showToast(`已添加 ${names.join("、")}`);
  }

  function openNewChatMenu() {
    openSheet(`<h3>新建</h3>
      <p class="sheet-sub">发起群聊或把新的 agent 拉进组织。</p>
      <div class="group-card">
        <button class="menu-row" data-act="open-create-group">
          <span class="menu-ic ic-content"><svg class="ic"><use href="#i-contacts"/></svg></span>
          <span class="menu-label">发起群聊<span class="menu-sub">多选 Bot，起个名字就能开始</span></span>
          <svg class="ic chev"><use href="#i-chev"/></svg>
        </button>
        <button class="menu-row" data-act="new-agent">
          <span class="menu-ic ic-project"><svg class="ic"><use href="#i-plus"/></svg></span>
          <span class="menu-label">添加 agent<span class="menu-sub">新 Bot 加到组织与通讯录</span></span>
          <svg class="ic chev"><use href="#i-chev"/></svg>
        </button>
        <button class="menu-row" data-act="new-session">
          <span class="menu-ic ic-project"><svg class="ic"><use href="#i-chat"/></svg></span>
          <span class="menu-label">新建会话<span class="menu-sub">开一个不带旧上下文的新对话</span></span>
          <svg class="ic chev"><use href="#i-chev"/></svg>
        </button>
        <button class="menu-row" data-act="sessions">
          <span class="menu-ic ic-research"><svg class="ic"><use href="#i-clock"/></svg></span>
          <span class="menu-label">历史会话<span class="menu-sub">打开旧会话或改名</span></span>
          <svg class="ic chev"><use href="#i-chev"/></svg>
        </button>
        <button class="menu-row" data-act="go-contacts">
          <span class="menu-ic ic-research"><svg class="ic"><use href="#i-contacts"/></svg></span>
          <span class="menu-label">从通讯录选一个 Bot<span class="menu-sub">单聊</span></span>
          <svg class="ic chev"><use href="#i-chev"/></svg>
        </button>
      </div>
      <div style="height:10px"></div>
      <button class="btn" data-act="sheet-close" style="width:100%;padding:12px">取消</button>`);
  }

  function saveMySessions() {
    try {
      localStorage.setItem("kpao-sessions", JSON.stringify(state.mySessions));
    } catch {}
  }

  function ensureSessionConv(id, title) {
    if (!state.mySessions.includes(id)) {
      state.mySessions.push(id);
      saveMySessions();
    }
    let conv = convById(id);
    if (conv) {
      if (title) {
        conv.name = title;
        renderChats();
      }
      return conv;
    }
    conv = {
      id,
      kind: "bot",
      name: title || "会话",
      last: "历史会话",
      time: "",
      unread: 0,
      lastAt: Date.now(),
      plainSession: true
    };
    state.convs.unshift(conv);
    renderChats();
    return conv;
  }

  async function createSession() {
    closeSheet();
    showToast("正在新建会话…");
    let created;
    try {
      created = await liveFetch("/__im/sessions/new", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({})
      });
    } catch (error) {
      showToast("新建失败：" + error.message);
      return;
    }
    if (!created || !created.id) {
      showToast("新建失败：DSH 没有返回会话 ID");
      return;
    }
    // 复用切换逻辑：同一个 Agent 行、同一个置顶 key、同一份历史栈。
    await switchAgentSession(created.id, created.title || "新会话");
    showToast("已新建会话");
  }

  async function switchAgentSession(id, title) {
    const owner = botOwnerForSession(id, title);
    if (owner) {
      closeSheet();
      openChat(owner.id);
      showToast("已打开 " + owner.name + " 的会话");
      return;
    }
    const oldAgent = state.convs.find((conv) => conv.agentSession === true);
    const oldLastAt = oldAgent?.lastAt ?? 0;
    const wasPinned = oldAgent ? isPinned(oldAgent) : false;
    if (wasPinned && !state.pins.includes("__agent__")) {
      state.pins.push("__agent__");
      try { localStorage.setItem("kpao-pins", JSON.stringify(state.pins)); } catch {}
    }
    state.agentSessionId = id;
    try {
      localStorage.setItem("kpao-agent-session", id);
    } catch {}
    closeSheet();
    showToast("正在切换会话…");
    try {
      await liveLoadState();
    } catch {}
    let agentConv = state.convs.find((conv) => conv.agentSession === true && conv.id === id);
    if (!agentConv) {
      // 同一行复用：把现有 Agent 行的 id 跟到目标会话。
      // 否则 openChat(id) 找不到会话，会造出「新会话」占位行。
      const existing = state.convs.find((conv) => conv.agentSession === true);
      if (existing) {
        existing.id = id;
        agentConv = existing;
      }
    }
    if (!agentConv) {
      agentConv = {
        id,
        kind: "bot",
        name: title || "DSH Agent",
        last: "当前 DSH 会话 · 可直接对话",
        time: "",
        unread: 0,
        lastAt: oldLastAt || Date.now(),
        agentSession: true,
      };
      state.convs.unshift(agentConv);
    }
    // 只保留一个 Agent 行；也移除同 id 的普通兜底会话。
    state.convs = state.convs.filter(
      (conv) => conv.id !== id || conv.agentSession === true || conv === agentConv
    );
    state.convs = state.convs.filter(
      (conv) => !conv.agentSession || conv === agentConv
    );
    if (agentConv) {
      if (oldLastAt) {
        agentConv.lastAt = oldLastAt;
        state.lastAt[id] = oldLastAt;
        try { saveLastAt(); } catch {}
      }
      if (wasPinned) state.pins = [...new Set([...state.pins, "__agent__"])];
      try { localStorage.setItem("kpao-pins", JSON.stringify(state.pins)); } catch {}
    }
    try {
      history.replaceState(null, "", "#/chat/" + encodeURIComponent(id));
    } catch {
      location.hash = "#/chat/" + encodeURIComponent(id);
    }
    openChat(id);
    renderChats();
    showToast(title || "已切换会话");
  }

  function saveHidden() {
    try {
      localStorage.setItem("kpao-hidden", JSON.stringify(state.hidden));
    } catch {}
  }

  function hideConversation(id) {
    // Agent 入口不参与"清除对话"：藏掉它等于把整个 DSH Agent 从主页抹掉。
    if (state.convs.some((conv) => conv.id === id && conv.agentSession)) {
      closeSheet();
      showToast("DSH Agent 入口不能清除，去历史会话里切换");
      return;
    }
    if (!state.hidden.includes(id)) state.hidden.push(id);
    saveHidden();
    if (state.agentSessionId === id) {
      state.agentSessionId = null;
      try {
        localStorage.removeItem("kpao-agent-session");
      } catch {}
    }
    state.convs = state.convs.filter((conv) => conv.id !== id);
    if (state.chatId === id) location.hash = "#/chats";
    renderChats();
    closeSheet();
    showToast("已清除对话");
  }

  function openClearConvSheet(id, name) {
    openSheet(`<h3>清除对话</h3>
      <p class="sheet-sub">「${esc(name || "这个会话")}」会从手机列表移除，旧消息记录仍保留在电脑端，随时可从历史会话找回。</p>
      <div class="sheet-footer">
        <button class="btn" data-act="sheet-close">取消</button>
        <button class="btn danger" data-clear-confirm="${esc(id)}">清除</button>
      </div>`);
  }

  function botOwnerForSession(id, title) {
    const t = String(title || "").trim();
    return state.bots.find((bot) => {
      if (bot.agent) return false;
      if (bot.id === id || bot.sessionId === id) return true;
      const name = String(bot.name || "").trim();
      const key = name.slice(0, Math.min(8, name.length));
      return name !== "" && (t === name || t.startsWith(name + " · ") || t.startsWith(name + " ") || (key.length >= 5 && t.startsWith(key)));
    }) || null;
  }

  function isBotOwnedSession(item) {
    if (botOwnerForSession(item.id, item.title)) return true;
    const t = String(item.title || "").trim();
    return state.convs.some((conv) => {
      if (conv.kind !== "group") return false;
      const name = String(conv.name || "").trim();
      return name !== "" && (t === name || t.startsWith(name + " · "));
    });
  }
  async function openSessionsSheet() {
    openSheet(`<h3>历史会话</h3><p class="sheet-sub">正在读取…</p>`);
    try {
      const listed = await liveFetch("/__im/sessions");
      const botSessionIds = new Set(
        state.bots
          .filter((bot) => !bot.agent)
          .flatMap((bot) => [bot.id, bot.sessionId])
          .filter(Boolean)
      );
      const current = currentConv();
      let items = (listed.items ?? []).filter(
        (item) => !state.hidden.includes(item.id)
      );
      // DSH Agent 的历史里只放 Agent 会话，避免选中私人助理等 Bot 会话后
      // 被 switchAgentSession 当成 Agent 会话，主列表出现两个 Agent 入口。
      const ownerOf = (item) => item.owner || (botSessionIds.has(item.id) || isBotOwnedSession(item) ? "bot" : "agent");
      if (current?.agentSession || !current) {
        items = items.filter((item) => ownerOf(item) === "agent");
      } else if (current?.kind === "group") {
        items = items.filter((item) => ownerOf(item) === "room");
      } else if (current?.kind === "bot" && !current.agentSession) {
        items = items.filter((item) => item.id === current.id);
      }
      if (items.length === 0) {
        openSheet(`<h3>历史会话</h3><p class="sheet-sub">还没有会话，先新建一个。</p>
          <div class="group-card"><button class="menu-row" data-act="new-session">
            <span class="menu-ic ic-project"><svg class="ic"><use href="#i-plus"/></svg></span>
            <span class="menu-label">新建会话<span class="menu-sub">不带旧上下文的新对话</span></span>
          </button></div>`);
        return;
      }
      const rows = items
        .map((item) => {
          const meta = [
            item.updatedAt ? hm(item.updatedAt) : "",
            item.running ? "运行中" : "",
            item.blank ? "空白" : ""
          ]
            .filter(Boolean)
            .join(" · ");
          return `<div class="session-row">
            <button class="menu-row" data-session-open="${esc(item.id)}" data-title="${esc(item.title || "")}">
              <span class="menu-ic ic-muted"><svg class="ic"><use href="#i-chat"/></svg></span>
              <span class="menu-label">${esc(item.title || "未命名会话")}<span class="menu-sub">${esc(meta)}</span></span>
              <svg class="ic chev"><use href="#i-chev"/></svg>
            </button>
            <button class="session-rename-btn" data-rename-session="${esc(item.id)}" data-title="${esc(item.title || "")}">改名</button>
            <button class="session-rename-btn" data-hide-session="${esc(item.id)}">清除</button>
          </div>`;
        })
        .join("");
      openSheet(`<h3>历史会话</h3><p class="sheet-sub">点击打开；改名不会丢消息。</p>
        <div class="group-card">
          <button class="menu-row" data-act="new-session">
            <span class="menu-ic ic-project"><svg class="ic"><use href="#i-plus"/></svg></span>
            <span class="menu-label">新建会话<span class="menu-sub">不带旧上下文的新对话</span></span>
          </button>
          ${rows}
        </div>`);
    } catch (error) {
      openSheet(`<h3>历史会话</h3><p class="sheet-sub">读取失败：${esc(error.message)}</p>
        <div class="sheet-footer"><button class="btn" data-act="sheet-close">关闭</button></div>`);
    }
  }

  function openRenameSessionSheet(id, title) {
    openSheet(`<h3>重命名会话</h3>
      <p class="sheet-sub">起一个以后找得到的名字。</p>
      <div class="input-wrap"><textarea id="renameSessionInput" rows="2">${esc(title || "")}</textarea></div>
      <div class="sheet-footer">
        <button class="btn" data-act="sheet-close">取消</button>
        <button class="btn primary" data-act="save-rename" data-save-rename="${esc(id)}">保存</button>
      </div>`);
  }

  async function saveSessionRename(id) {
    const input = $("#renameSessionInput");
    const title = String(input?.value ?? "").trim();
    if (!id || title === "") {
      showToast("标题不能为空");
      return;
    }
    try {
      await liveFetch("/__im/sessions/rename", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id, title })
      });
      const conv = convById(id);
      if (conv) {
        conv.name = title;
        renderChats();
      }
      closeSheet();
      showToast("已改名");
    } catch (error) {
      showToast("改名失败：" + error.message);
    }
  }

  function toolTile(icon, label, action, toastText) {
    const attrs =
      action === "toast"
        ? `data-act="toast" data-toast="${esc(toastText || label + "（暂未接入）")}"`
        : `data-act="${esc(action)}"`;
    return `<button class="tool-tile" ${attrs}>
      <span class="tool-ic"><svg class="ic"><use href="#${icon}"/></svg></span>
      <span class="tool-label">${esc(label)}</span>
    </button>`;
  }

  function openModelsSheet() {
    const models = state.liveState?.models ?? [];
    const current = state.liveState?.defaultModel ?? "";
    const rows = models
      .map((model) => {
        const active = model.ref === current;
        const reasoning = Array.isArray(model.reasoning?.efforts)
          ? model.reasoning.efforts.map((effort) => effort.name).join(" / ")
          : "";
        return `<div class="session-row">
          <span class="menu-ic ${active ? "ic-content" : "ic-muted"}"><svg class="ic"><use href="#i-spark"/></svg></span>
          <span class="menu-label">${esc(model.name || model.id || model.ref)}
            <span class="menu-sub">${esc(model.providerName || model.provider || "")}${reasoning ? " · " + esc(reasoning) : ""}</span>
          </span>
          ${active ? '<span class="state done">当前</span>' : ""}
        </div>`;
      })
      .join("");
    openSheet(`<h3>模型</h3>
      <p class="sheet-sub">当前会话可用模型。切换入口需要接 DSH 设置接口，先把状态展示出来。</p>
      ${rows || '<p class="sheet-sub">没有读取到模型列表。</p>'}
      <p class="hint">当前默认模型：${esc(current || "未设置")}</p>`);
  }

  function openPermissionsSheet() {
    const approvals = state.pending?.approvals ?? [];
    const questions = state.pending?.questions ?? [];
    const rows = [
      ...approvals.map((item) => `<div class="session-row"><span class="menu-ic ic-content"><svg class="ic"><use href="#i-shield"/></svg></span><span class="menu-label">${esc(item.toolName || "工具审批")}<span class="menu-sub">${esc(item.sessionId || "")}</span></span><span class="state wait">待审批</span></div>`),
      ...questions.map((item) => `<div class="session-row"><span class="menu-ic ic-research"><svg class="ic"><use href="#i-bell"/></svg></span><span class="menu-label">选择题<span class="menu-sub">${esc(item.sessionId || "")}</span></span><span class="state wait">待回答</span></div>`)
    ].join("");
    openSheet(`<h3>权限</h3>
      <p class="sheet-sub">当前待处理：${approvals.length} 个审批、${questions.length} 个选择题。</p>
      ${rows || '<p class="sheet-sub">暂无待处理审批。审批策略由 DSH 会话设置决定。</p>'}
      <p class="hint">手机端只展示和处理当前审批；修改权限预设需要接 DSH 设置接口。</p>`);
  }

  async function openJobsSheet() {
    openSheet('<h3>任务板</h3><p class="sheet-sub">正在读取任务板…</p>');
    try {
      const data = await liveFetch("/__im/tasks");
      const tasks = data.tasks ?? [];
      const rows = tasks
        .slice()
        .reverse()
        .slice(0, 60)
        .map((task) => `<div class="session-row">
          <span class="menu-ic ic-muted"><svg class="ic"><use href="#i-task"/></svg></span>
          <span class="menu-label">${esc(task.title || task.id)}
            <span class="menu-sub">${esc(task.owner || "未分配")} · ${esc(task.priority || "")} · ${esc(task.due || "")}</span>
          </span>
          <span class="state ${task.status === "completed" ? "done" : task.status === "blocked" ? "wait" : "running"}">${esc(task.status || "")}</span>
        </div>`)
        .join("");
      openSheet(`<h3>任务板</h3><p class="sheet-sub">来自任务板的最新 ${tasks.length} 条任务。</p>${rows || '<p class="sheet-sub">暂无任务。</p>'}`);
    } catch (error) {
      openSheet(`<h3>任务板</h3><p class="sheet-sub">读取失败：${esc(error.message)}</p><div class="sheet-footer"><button class="btn" data-act="sheet-close">关闭</button></div>`);
    }
  }

  function formatBytes(size) {
    const n = Number(size) || 0;
    if (n < 1024) return n + " B";
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
    return (n / 1024 / 1024).toFixed(1) + " MB";
  }

  async function openWorkspaceFiles(rel) {
    const current = rel || "";
    openSheet('<h3>文件</h3><p class="sheet-sub">正在读取工作区…</p>');
    try {
      const data = await liveFetch("/__im/workspace-files?path=" + encodeURIComponent(current));
      const items = data.items ?? [];
      const crumbs = current
        .split("/")
        .filter(Boolean)
        .map((part, index, all) => {
          const target = all.slice(0, index + 1).join("/");
          return `<button class="menu-row" data-file-dir="${esc(target)}" style="display:inline-flex;width:auto;padding:4px 6px">${esc(part)}</button>`;
        })
        .join('<span style="color:var(--text-3)">/</span>');
      const rows = [
        current
          ? `<button class="menu-row" data-file-dir="${esc(current.split("/").slice(0, -1).join("/"))}"><span class="menu-ic"><svg class="ic"><use href="#i-back"/></svg></span><span class="menu-label">..</span></button>`
          : "",
        ...items.map((item) =>
          item.type === "dir"
            ? `<button class="menu-row" data-file-dir="${esc(item.path)}"><span class="menu-ic ic-project"><svg class="ic"><use href="#i-folder"/></svg></span><span class="menu-label">${esc(item.name)}<span class="menu-sub">文件夹</span></span><svg class="ic chev"><use href="#i-chev"/></svg></button>`
            : `<button class="menu-row" data-file="${esc(item.path)}" data-file-title="${esc(item.name)}"><span class="menu-ic ic-muted"><svg class="ic"><use href="#i-doc"/></svg></span><span class="menu-label">${esc(item.name)}<span class="menu-sub">${formatBytes(item.size)}</span></span><svg class="ic chev"><use href="#i-chev"/></svg></button>`
        )
      ].join("");
      openSheet(`<h3>文件</h3>
        <p class="sheet-sub">工作区 / ${crumbs || "根目录"}</p>
        <div class="group-card">${rows || '<p class="sheet-sub">空目录。</p>'}</div>
        <div class="sheet-footer"><button class="btn" data-act="sheet-close">关闭</button></div>`);
    } catch (error) {
      openSheet(`<h3>文件</h3><p class="sheet-sub">读取失败：${esc(error.message)}</p><div class="sheet-footer"><button class="btn" data-act="sheet-close">关闭</button></div>`);
    }
  }

  async function refreshMemoryCount() {
    try {
      const data = await liveFetch("/__im/memory?limit=1");
      const node = $("#memoryCount");
      if (node) node.textContent = String(data.stats?.total ?? 0);
    } catch {}
  }

  function refreshMyStats() {
    const bots = $("#botCount");
    const tasks = $("#taskCount");
    const done = $("#doneToday");
    if (bots) bots.textContent = String(state.bots.length || "—");
    const list = Object.values(state.tasks || {});
    if (tasks) tasks.textContent = String(list.filter((task) => !["completed", "cancelled"].includes(String(task.status || ""))).length);
    const now = new Date();
    const pad = (value) => String(value).padStart(2, "0");
    const today = now.getFullYear() + "-" + pad(now.getMonth() + 1) + "-" + pad(now.getDate());
    const completed = list.filter((task) => String(task.status) === "completed");
    if (done) done.textContent = String(completed.filter((task) => String(task.updated || "").slice(0, 10) === today).length);
    const totalNode = $("#doneTotal");
    if (totalNode) totalNode.textContent = String(completed.length);
  }

  async function refreshTaskBoardCount() {
    try {
      const data = await liveFetch("/__im/tasks");
      const tasks = data.tasks ?? [];
      const open = tasks.filter((task) => !["completed", "cancelled"].includes(String(task.status || ""))).length;
      const node = $("#taskBoardShort");
      if (node) node.textContent = open > 0 ? open + " 进行中" : "全部完成";
      refreshMyStats();
    } catch {}
  }

  function memoryItemHTML(item) {
    return `<div class="memory-item" data-memory-id="${esc(item.id)}">
      <div class="memory-title">${esc(item.title || "未命名记忆")}</div>
      <div class="memory-text">${esc(item.text || "")}</div>
      <div class="memory-meta">${esc(item.source || "manual")}${item.tags?.length ? " · " + esc(item.tags.join(" / ")) : ""}</div>
      <div class="memory-actions"><button class="btn ghost" data-memory-del="${esc(item.id)}">删除</button></div>
    </div>`;
  }

  async function loadMemoryList(query) {
    const box = $("#memoryList");
    if (!box) return;
    box.innerHTML = '<p class="sheet-sub">正在读取…</p>';
    try {
      const data = await liveFetch("/__im/memory?limit=50&q=" + encodeURIComponent(query || ""));
      const items = data.items ?? [];
      box.innerHTML = items.length
        ? items.map(memoryItemHTML).join("")
        : '<p class="sheet-sub">没有匹配的记忆。直接新增一条。</p>';
      const count = $("#memoryCount");
      if (count && data.stats) count.textContent = String(data.stats.total ?? 0);
    } catch (error) {
      box.innerHTML = '<p class="sheet-sub">读取失败：' + esc(error.message) + '</p>';
    }
  }

  async function openMemorySheet(query) {
    openSheet(`<h3>共享知识库</h3>
      <p class="sheet-sub">DSH Agent、QQ Bot、手机端共用；当前是关键词检索，不是向量库。</p>
      <div class="input-wrap"><input id="memorySearchInput" type="search" placeholder="搜索记忆 / 偏好 / 决定" value="${esc(query || "")}" autocomplete="off"></div>
      <button class="btn" data-act="memory-add" style="width:100%;margin:8px 0 12px">＋ 新增记忆</button>
      <div id="memoryList"><p class="sheet-sub">正在读取…</p></div>`);
    const input = $("#memorySearchInput");
    if (input) {
      let timer = null;
      input.addEventListener("input", () => {
        clearTimeout(timer);
        timer = setTimeout(() => void loadMemoryList(input.value), 250);
      });
      input.focus();
    }
    await loadMemoryList(query || "");
  }

  function openMemoryAdd() {
    openSheet(`<h3>新增共享记忆</h3>
      <p class="sheet-sub">写一条跨会话、跨 Agent 都值得记住的事实或决定。</p>
      <div class="field"><input id="memoryTitleInput" placeholder="标题（可空）" maxlength="80"></div>
      <div class="field"><textarea id="memoryTextInput" rows="5" placeholder="内容，例如：Krox 要求所有文档同时给 .md 和飞书链接"></textarea></div>
      <div class="field"><input id="memoryTagsInput" placeholder="标签，用逗号分隔（可空）"></div>
      <button class="btn" data-act="memory-save" style="width:100%;margin-top:10px">保存</button>`);
    const text = $("#memoryTextInput");
    if (text) text.focus();
  }

  async function saveMemoryFromForm() {
    const text = String($("#memoryTextInput")?.value ?? "").trim();
    if (text === "") { showToast("先写内容"); return; }
    try {
      await liveFetch("/__im/memory", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: String($("#memoryTitleInput")?.value ?? "").trim(),
          text,
          tags: String($("#memoryTagsInput")?.value ?? "").split(/[,，\s]+/).filter(Boolean),
          source: "mobile",
          scope: "shared",
        }),
      });
      showToast("已写入共享知识库");
      await openMemorySheet("");
    } catch (error) {
      showToast("保存失败：" + error.message);
    }
  }

  async function deleteMemory(id) {
    if (!id) return;
    try {
      await liveFetch("/__im/memory?id=" + encodeURIComponent(id), { method: "DELETE" });
      showToast("已删除");
      await loadMemoryList($("#memorySearchInput")?.value || "");
    } catch (error) {
      showToast("删除失败：" + error.message);
    }
  }

  function openChatTools() {
    const conv = currentConv();
    if (!conv) return;
    const isGroup = conv.kind === "group";
    // 只保留已经能打开真实数据/动作的入口；不能实际工作的预设不再展示。
    const tools = [
      ["i-usage", "用量", "open-billing"],
      ["i-plus", "图片", "open-attachments"],
      ["i-task", "任务板", "open-jobs"],
      ["i-doc", "产物", "deliverables"]
    ];
    const title = isGroup ? conv.name : state.botMap[conv.id]?.name || conv.name || "会话";
    openSheet(`<h3>会话工具</h3>
      <p class="sheet-sub">${esc(title)} · 常用能力收在这里。</p>
      <div class="tool-grid">${tools.map(([icon, label, action, toastText]) => toolTile(icon, label, action, toastText)).join("")}</div>
      <div class="group-card" style="margin-top:14px">
        <button class="menu-row" data-act="chat-members">
          <span class="menu-ic"><svg class="ic"><use href="#i-contacts"/></svg></span>
          <span class="menu-label">${isGroup ? "成员列表" : state.botMap[conv.id] ? "Bot 资料" : "会话信息"}<span class="menu-sub">${
            isGroup ? conv.memberIds.length + " 个 Bot + 你" : esc(state.botMap[conv.id]?.role || "普通会话")
          }</span></span>
          <svg class="ic chev"><use href="#i-chev"/></svg>
        </button>
        ${
          isGroup
            ? `<button class="menu-row" data-open-add-members="${conv.id}">
          <span class="menu-ic"><svg class="ic"><use href="#i-plus"/></svg></span>
          <span class="menu-label">添加成员</span>
          <svg class="ic chev"><use href="#i-chev"/></svg>
        </button>`
            : ""
        }
        ${
          conv.agentSession
            ? `<button class="menu-row" data-act="new-session">
          <span class="menu-ic"><svg class="ic"><use href="#i-plus"/></svg></span>
          <span class="menu-label">新建会话<span class="menu-sub">在当前聊天里开新会话</span></span>
          <svg class="ic chev"><use href="#i-chev"/></svg>
        </button>`
            : ""
        }
        <button class="menu-row" data-act="sessions">
          <span class="menu-ic"><svg class="ic"><use href="#i-clock"/></svg></span>
          <span class="menu-label">历史会话</span>
          <svg class="ic chev"><use href="#i-chev"/></svg>
        </button>
        <button class="menu-row" data-clear-conv="${conv.id}">
          <span class="menu-ic"><svg class="ic"><use href="#i-close"/></svg></span>
          <span class="menu-label" style="color:var(--danger)">清除对话</span>
        </button>
      </div>
      <div style="height:6px"></div>
      <button class="btn" data-act="sheet-close" style="width:100%;padding:12px">关闭</button>`);
  }

  function openSettings() {
    const rows = [
      ["i-usage", "用量与充值", "billing"],
      ["i-bell", "任务提醒", "notify"],
      ["i-moon", "外观", "theme"],
      ["i-chat", "会话管理", "sessions"],
      ["i-clock", "重新加载", "reload"],
    ];
    openSheet('<h3>设置</h3><p class="sheet-sub">只列出已经能工作的功能。</p><div class="group-card">' +
      rows.map(([icon, label, act]) => '<button class="menu-row" data-act="' + act + '"><span class="menu-ic ic-muted"><svg class="ic"><use href="#' + icon + '"/></svg></span><span class="menu-label">' + label + '</span><svg class="ic chev"><use href="#i-chev"/></svg></button>').join('') +
      '</div><div style="height:10px"></div><button class="btn" data-act="sheet-close" style="width:100%;padding:12px">关闭</button>');
  }

  function updateBalanceShort(account) {
    const node = $("#balanceShort");
    if (!node) return;
    const balance =
      (account?.balance ?? []).find((item) => item.currency === "CNY") ?? (account?.balance ?? [])[0];
    if (balance) node.textContent = "¥" + Number(balance.balance).toFixed(2);
  }

  async function openBilling() {
    openSheet(`<h3>用量与充值</h3><p class="sheet-sub">正在读取账号…</p>`);
    try {
      const [account, usage] = await Promise.all([
        liveFetch("/__im/account"),
        liveFetch("/__im/usage")
      ]);
      updateBalanceShort(account);
      const balance =
        (account.balance ?? []).find((item) => item.currency === "CNY") ?? (account.balance ?? [])[0];
      const money = balance ? Number(balance.balance).toFixed(2) : "—";
      const rows = usage.usage?.rows ?? [];
      const nowHour = String(usage.usage?.now ?? "");
      const today = nowHour.slice(0, 10);
      let todayTokens = 0;
      let todayCalls = 0;
      for (const row of rows) {
        if (String(row[0]).slice(0, 10) !== today) continue;
        todayTokens += Number(row[4] ?? 0) + Number(row[7] ?? 0);
        todayCalls += Number(row[8] ?? 0);
      }
      const profile = account.profile ?? {};
      openSheet(`<h3>用量与充值</h3>
        <p class="sheet-sub">余额来自本机 DSH 账号，用量按小时账本汇总。</p>
        <div class="billing-card">
          <div class="billing-label">当前余额</div>
          <div class="billing-balance">¥${esc(money)}</div>
          ${
            profile.name
              ? `<div class="billing-sub">${esc(profile.name)}${
                  profile.contact ? " · " + esc(profile.contact) : ""
                }</div>`
              : ""
          }
        </div>
        <div class="billing-grid">
          <div class="billing-stat"><b>${todayTokens.toLocaleString("zh-CN")}</b><span>今日 tokens</span></div>
          <div class="billing-stat"><b>${todayCalls.toLocaleString("zh-CN")}</b><span>今日调用</span></div>
        </div>
        <p class="hint">统计包含全部 Bot 与 DSH Agent；充值在 DeepSeek 平台完成，回来刷新即可看到余额。</p>
        <div class="sheet-footer">
          <a class="btn primary" href="https://platform.deepseek.com/top_up" target="_blank" rel="noreferrer noopener">去 DeepSeek 平台充值</a>
        </div>`);
    } catch (error) {
      openSheet(`<h3>用量与充值</h3><p class="sheet-sub">读取失败：${esc(error.message)}</p>
        <div class="sheet-footer"><button class="btn" data-act="sheet-close">关闭</button></div>`);
    }
  }


  function openFeatures() {
    const items = [
      ["会话与导航", "会话列表 / 新建对话 / 历史会话 / 置顶 / 部门群 / 搜索", "消息页、通讯录"],
      ["消息与内容", "文本 / 附件 / 图片 / 文件 / 交付物 / 编辑差异 / 记忆更新 / 消息反馈", "聊天框"],
      ["模型与运行", "模型选择 / 权限预设 / Agent 预设 / 上下文与用量 / 中断 / 重试", "聊天框「…」→ 会话工具"],
      ["工作区", "文件浏览 / 文档预览 / 终端 / 浏览器 / 目录选择 / 上传", "聊天框「…」→ 会话工具"],
      ["自动化", "Jobs / 定时 / 目标 / 工作流 / 计划 / 轨迹 / 子代理", "聊天框「…」→ 会话工具"],
      ["审批与安全", "L3 审批 / 权限 / 密钥卡 / 远程访问", "聊天卡、我的 → 全部设置"],
      ["组织与 Bot", "12 个 Bot / 部门群 / 建群 / 添加 agent / 拉人 / 记忆与状态", "消息、通讯录"],
      [
        "设置",
        "账号 / 模型 / 插件市场 / 主题 / 语言 / 快捷键 / 入口定制 / 会话日志 / 导出 / 关于",
        "我的 → 全部设置"
      ]
    ];
    openSheet(`<h3>功能清单</h3>
      <p class="sheet-sub">这一版只重做界面：桌面端现有功能逐项找到手机端的新位置，不删功能。</p>
      <div class="feature-list">${items
        .map(
          ([title, desc, where]) => `<div class="feature-row">
            <span class="feature-check"><svg class="ic"><use href="#i-check"/></svg></span>
            <span class="feature-main">
              <span class="feature-title">${esc(title)}</span>
              <span class="feature-desc">${esc(desc)}</span>
              <span class="feature-where">${esc(where)}</span>
            </span>
          </div>`
        )
        .join("")}</div>
      <p class="hint">完整对照表见 dsh-mobile/FEATURE-MAP.md。</p>`);
  }

  function openComposerMenu() {
    openSheet(`<h3>添加内容</h3>
      <p class="sheet-sub">图片会压缩后上传；文件（压缩包、文档等）原样上传，上限 10MB。</p>
      <div class="group-card">
        <button class="menu-row" data-act="pick-image">
          <span class="menu-ic ic-content"><svg class="ic"><use href="#i-doc"/></svg></span>
          <span class="menu-label">图片 / 截图<span class="menu-sub">从相册选，上传后作为消息发出</span></span>
        </button>
        <button class="menu-row" data-act="pick-file">
          <span class="menu-ic ic-project"><svg class="ic"><use href="#i-folder"/></svg></span>
          <span class="menu-label">文件<span class="menu-sub">压缩包、PDF、音频…原样上传</span></span>
        </button>
      </div>
      <div style="height:10px"></div>
      <button class="btn" data-act="sheet-close" style="width:100%;padding:12px">取消</button>`);
  }

  /* ---------------------------- 主题 ---------------------------- */

  function applyTheme(mode, persist) {
    state.theme = mode;
    if (mode === "auto") document.documentElement.removeAttribute("data-theme");
    else document.documentElement.setAttribute("data-theme", mode);
    const dark =
      mode === "dark" ||
      (mode === "auto" && window.matchMedia("(prefers-color-scheme: dark)").matches);
    if (el.metaTheme) el.metaTheme.setAttribute("content", dark ? "#1b1a18" : "#f7f6f3");
    if (el.themeValue) {
      el.themeValue.textContent = mode === "auto" ? "跟随系统" : mode === "dark" ? "深色" : "浅色";
    }
    if (persist === false) return;
    try {
      localStorage.setItem("kpao-theme", mode);
    } catch {}
  }

  function cycleTheme() {
    const order = ["auto", "light", "dark"];
    const next = order[(order.indexOf(state.theme) + 1) % order.length];
    applyTheme(next, true);
    showToast("外观：" + (next === "auto" ? "跟随系统" : next === "dark" ? "深色" : "浅色"));
  }

  /* ---------------------------- 视口 / 缩放锁 ---------------------------- */

  function lockZoom() {
    ["gesturestart", "gesturechange", "gestureend"].forEach((name) => {
      document.addEventListener(name, (event) => event.preventDefault(), { passive: false });
    });

    document.addEventListener(
      "touchmove",
      (event) => {
        if (event.touches && event.touches.length > 1) event.preventDefault();
      },
      { passive: false }
    );

    let lastTouchEnd = 0;
    document.addEventListener(
      "touchend",
      (event) => {
        const now = Date.now();
        // 按钮也要拦双击放大；只放过输入框/可编辑区域。
        const editable = event.target.closest("input, textarea, [contenteditable]");
        if (!editable && now - lastTouchEnd <= 300) event.preventDefault();
        lastTouchEnd = now;
      },
      { passive: false }
    );

    document.addEventListener(
      "wheel",
      (event) => {
        if (event.ctrlKey) event.preventDefault();
      },
      { passive: false }
    );
  }

  function syncViewport() {
    const vv = window.visualViewport;
    if (!vv) return;
    const height = Math.round(vv.height);
    // 键盘弹起/地址栏伸缩的瞬间，部分浏览器会短暂报 0 或极小值，
    // 直接写进去会让整个 App 高度塌成 0（表现为「点输入框黑屏」），这里挡掉。
    if (!height || height < 240) return;
    document.documentElement.style.setProperty("--app-h", height + "px");
    document.documentElement.style.setProperty("--app-top", Math.max(0, Math.round(vv.offsetTop)) + "px");
  }

  /* ---------------------------- 启动 ---------------------------- */

  async function refreshAfterResume() {
    if (!state.live || document.hidden || state.resumeBusy) return;
    state.resumeBusy = true;
    try {
      await liveLoadState();
      checkRunningNotifications();
      if (state.chatId) {
        void loadDeliverables(state.chatId);
        void loadTrace(state.chatId);
      }
      void loadPending();
    } catch {} finally {
      state.resumeBusy = false;
    }
  }

  function resumeLive() {
    if (document.hidden) return;
    // 只有真从后台回来才刷新。聊天页进出/键盘 focus 不触发整页 state 重载。
    if (state.wasHidden !== true) return;
    state.wasHidden = false;
    const now = Date.now();
    if (now - state.lastResumeAt < 1200) return;
    state.lastResumeAt = now;
    void refreshAfterResume();
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) state.wasHidden = true;
    else resumeLive();
  });
  window.addEventListener("focus", () => {
    // iOS 的 focus 也可能只是输入框/地址栏变化；visibilitychange 才是后台恢复信号。
    if (state.wasHidden === true) resumeLive();
  });

  function init() {
    try {
      const saved = localStorage.getItem("kpao-theme");
      if (saved === "auto" || saved === "light" || saved === "dark") state.theme = saved;
    } catch {}
    let fromQuery = false;
    try {
      const query = new URLSearchParams(location.search).get("theme");
      if (query === "dark" || query === "light" || query === "auto") {
        state.theme = query;
        fromQuery = true;
      }
    } catch {}
    applyTheme(state.theme, !fromQuery);

    try {
      const pins = JSON.parse(localStorage.getItem("kpao-pins") || "[]");
      if (Array.isArray(pins)) state.pins = pins;
    } catch {}
    try {
      const lastAt = JSON.parse(localStorage.getItem("kpao-last-at") || "{}");
      if (lastAt && typeof lastAt === "object") state.lastAt = lastAt;
    } catch {}
    try {
      const mine = JSON.parse(localStorage.getItem("kpao-sessions") || "[]");
      if (Array.isArray(mine)) state.mySessions = mine;
    } catch {}
    try {
      const hidden = JSON.parse(localStorage.getItem("kpao-hidden") || "[]");
      if (Array.isArray(hidden)) state.hidden = hidden;
    } catch {}
    try {
      state.agentSessionId = localStorage.getItem("kpao-agent-session") || null;
    } catch {}
    try {
      state.notifySystem =
        localStorage.getItem("kpao-notify-system") === "1" &&
        typeof window.Notification !== "undefined" &&
        Notification.permission === "granted";
    } catch {}
    updateNotifyUI();
    registerNotificationWorker();
    void refreshMemoryCount();
    void refreshTaskBoardCount();
    refreshMyStats();
    if (state.notifySystem) setTimeout(() => { void ensurePushSubscription(); }, 800);

    renderChats();
    renderContacts();
    wire();
    lockZoom();
    syncViewport();
    if (window.visualViewport) {
      window.visualViewport.addEventListener("resize", syncViewport);
      window.visualViewport.addEventListener("scroll", syncViewport);
    }
    window.addEventListener("resize", syncViewport);
    window.addEventListener("orientationchange", () => setTimeout(syncViewport, 120));

    // 截图 / 演示用：?demo=create-group / ?demo=add-bot / ?demo=members
    let demo = "";
    try {
      demo = new URLSearchParams(location.search).get("demo") || "";
    } catch {}
    if (demo === "create-group") setTimeout(openCreateGroup, 150);
    if (demo === "add-bot") setTimeout(openAddBot, 150);
    if (demo === "members" && state.convs[0]) setTimeout(() => openMembers(state.convs[0]), 150);
    if (demo === "tools")
      setTimeout(() => {
        location.hash = "#/chat/A00";
        setTimeout(openChatTools, 500);
      }, 150);
    if (demo === "settings") setTimeout(openSettings, 150);
    if (demo === "features") setTimeout(openFeatures, 150);
    if (demo === "billing") setTimeout(openBilling, 300);
    if (demo === "image")
      setTimeout(() => openImageViewer("dsh-mobile/prototype/shots/30-flat-chats.png"), 1200);
    if (demo === "sessions") setTimeout(() => void openSessionsSheet(), 400);
    if (demo === "addbot") setTimeout(openAddBot, 400);
    if (demo === "newchat") setTimeout(openNewChatMenu, 400);
    if (demo === "pin")
      setTimeout(() => {
        const first = state.convs[0];
        if (first) openPinSheet(first.id);
      }, 400);
    if (demo === "new-group")
      setTimeout(() => {
        state.groupSelection = new Set(["A00", "C02", "R01"]);
        createGroup("信息差项目");
        setTimeout(() => sendText("这个群先同步信息差项目的进度，@Chief 汇总一下还缺什么。"), 400);
      }, 200);

    const initialHash = location.hash;
    if (!location.hash) location.replace("#/chats");
    route();

    // 每秒刷新「思考中 / 正在调用工具」的秒数（500ms 走一次，读数更连续）
    setInterval(() => {
      updateLiveStatus();
    }, 500);

    // 通过网关访问时接真实数据；本地文件打开则保留演示数据
    if (isLivePage()) {
      // 先用上一次成功同步的本地快照把界面点亮，再在后台换成实时数据；
      // 网络/网关慢时不会先给用户一个空白页。
      restoreShellState();
      setDataSource("连接中…");
      liveLoadState()
        .then(() => {
          // 深链（#/chat/xxx）在真实数据加载完成后再打开一次
          if (initialHash.startsWith("#/chat/") && location.hash !== initialHash) {
            location.hash = initialHash;
          } else {
            route();
          }
          livePoll();
          liveFetch("/__im/account").then(updateBalanceShort).catch(() => {});
        })
        .catch(() => {
          if (!restoreShellState()) setDataSource("演示模式 · 真实数据连接失败");
          route();
        });
    }

    window.__kpaoHeartbeat?.();
    setTimeout(() => window.__kpaoBootReady?.(), 150);
  }

  init();
})();
