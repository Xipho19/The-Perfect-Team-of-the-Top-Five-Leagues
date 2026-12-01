/**
 * lamps-bridge_todo.js — 缺口能力补齐（多宿主 lamps 容器场景）
 *
 * 运行场景：
 *   游戏内嵌本 JS SDK → 由 lamps Android/iOS SDK WebView 打开 → SDK 可嵌入多宿主 App。
 *   因此能力必须宿主无关；社区/登录不能当成长期真能力。
 *
 * 加载顺序：
 *   lamps-config.js → lamps-bridge.js → lamps-platform.js → lamps-bridge_todo.js
 *
 * 三类能力：
 *   A. REAL / WRAPPED_APIS     — 已有 Native 或已有 JS 真桥：invoke / 转发
 *   B. TODO_NATIVE_APIS       — 多宿主通用但 Native 尚无：mock + code TODO_NATIVE
 *   C. HOST_UNSUPPORTED_APIS  — 业务专属：默认失败码 HOST_UNSUPPORTED
 *
 * 开关：
 *   __LAMPS_BRIDGE_TODO_NO_COMPAT__ = true  — 不 paint VaFuSDK / ColorboxAI
 *   __LAMPS_BRIDGE_TODO_STRICT__ = true     — TODO_NATIVE 也失败（查漏）
 *   __LAMPS_BRIDGE_TODO_SOFT_HOST__ = true  — HOST_UNSUPPORTED 降级空成功（迁游戏调试）
 *
 * 挂载：
 *   window.LampsBridgeTodo
 *   扩展 window.LampsPlatform（若已存在）
 */
(function (global) {
  "use strict";

  if (global.__LAMPS_BRIDGE_TODO_LOADED__) return;
  global.__LAMPS_BRIDGE_TODO_LOADED__ = true;

  var METHOD_OPEN = "lamps.game.open";
  var METHOD_CLOSE = "lamps.ui.pageclose";
  var METHOD_STATUS_BAR = "lamps.common.statusBar";
  var METHOD_BRIDGE_READY = "lamps.common.bridgeReady";
  var EVENT_NIGHT = "lamps.common.onnightmodechange";
  var METHOD_MARK_BACK = "lamps.common.markh5back";
  var EVENT_ON_BACK = "lamps.common.onback";

  var WRAPPED_APIS = [
    "showRewardedVideo",
    "request",
    "track",
    "openGame",
    "navigateTo",
    "openUrl",
    "closePage",
    "closeWebview",
    "setStatusBar",
    "bridgeReady",
    "onNightModeChange",
    "markH5Back",
    "onBack",
    "isInApp",
  ];

  var TODO_NATIVE_APIS = [
    "checkLogin",
    "getIsLogin",
    "ensureLogin",
    "getUserInfo",
    "getCurrentUser",
    "getUserProfile",
    "shareImage",
    "shareContent",
    "setShare",
    "saveImage",
    "uploadFile",
    "uploadBase64",
    "uploadDataURL",
    "uploadImage",
    "oss.uploadFile",
    "getActivityTaskState",
    "getTaskState",
    "getCoinOverview",
    "storage.get",
    "storage.set",
    "storage.remove",
    "wakeApp",
    "configure",
  ];

  var HOST_UNSUPPORTED_APIS = [
    "openPostEditor",
    "bbs",
    "jumpTopicTag",
    "cloud",
  ];

  var readyCache = null;
  var nightHandlers = [];
  var backHandlers = [];
  var eventsHooked = false;
  var storagePrefix = "__lamps_todo_storage__:";

  function bridge() {
    return global.__HOORAH_LAMPS_BRIDGE__;
  }

  function platform() {
    return global.LampsPlatform;
  }

  function log(kind, method, detail) {
    try {
      if (detail !== undefined) {
        console.info("[LampsBridgeTodo]", kind, method, detail);
      } else {
        console.info("[LampsBridgeTodo]", kind, method);
      }
    } catch (_) {}
  }

  function isStrict() {
    return global.__LAMPS_BRIDGE_TODO_STRICT__ === true;
  }

  function isSoftHost() {
    return global.__LAMPS_BRIDGE_TODO_SOFT_HOST__ === true;
  }

  function asObject(v) {
    return v && typeof v === "object" ? v : {};
  }

  function unwrapInvoke(result) {
    if (result == null) return {};
    if (result.data != null && typeof result.data === "object" && !Array.isArray(result.data)) {
      // Android often wraps { code, msg, data }
      if (result.data.data != null && typeof result.data.data === "object" && result.code != null) {
        return result.data.data;
      }
      if (result.code != null && result.data.ua != null) return result.data;
      if (result.data.ua != null || result.data.appid != null || result.data.displayMode != null) {
        return result.data;
      }
    }
    if (result.ua != null || result.appid != null || result.displayMode != null) return result;
    return asObject(result.data != null ? result.data : result);
  }

  function nativeAvailable() {
    var b = bridge();
    return !!(b && typeof b.isAvailable === "function" && b.isAvailable());
  }

  function invoke(method, data, timeoutMs) {
    var b = bridge();
    if (!b || typeof b.invoke !== "function") {
      return Promise.reject(new Error("Bridge invoke unavailable"));
    }
    if (!nativeAvailable()) {
      return Promise.reject(new Error("Bridge not available"));
    }
    return b.invoke(method, data || {}, timeoutMs || 20000);
  }

  function ensureEventHook() {
    if (eventsHooked) return;
    var b = bridge();
    if (!b || typeof b.on !== "function") return;
    eventsHooked = true;
    b.on(EVENT_NIGHT, function (payload) {
      var data = asObject(typeof payload === "string" ? null : payload);
      if (payload && typeof payload === "string") {
        try {
          data = JSON.parse(payload);
        } catch (_) {
          data = {};
        }
      }
      if (data.data && typeof data.data === "object") data = Object.assign({}, data, data.data);
      var night = data.night;
      if (readyCache) readyCache.night = night;
      for (var i = 0; i < nightHandlers.length; i++) {
        try {
          nightHandlers[i]({ night: night });
        } catch (_) {}
      }
    });
    b.on(EVENT_ON_BACK, function (payload) {
      for (var i = 0; i < backHandlers.length; i++) {
        try {
          backHandlers[i](payload || {});
        } catch (_) {}
      }
    });
  }

  /* ---------------- REAL wrappers ---------------- */

  function isInApp() {
    return nativeAvailable();
  }

  function bridgeReady(force) {
    log("real", "bridgeReady", force ? "force" : "");
    if (!force && readyCache) return Promise.resolve(readyCache);
    if (!nativeAvailable()) {
      var desktop = {
        appid: "",
        packageName: "",
        displayMode: "",
        night: 0,
        os: "desktop",
        platform: "desktop",
        env: "dev",
        code: "DESKTOP_PREVIEW",
      };
      readyCache = desktop;
      return Promise.resolve(desktop);
    }
    return invoke(METHOD_BRIDGE_READY, {})
      .then(function (result) {
        var info = unwrapInvoke(result);
        readyCache = info;
        ensureEventHook();
        return info;
      })
      .catch(function (err) {
        log("real", "bridgeReady:fail", err && err.message);
        throw err;
      });
  }

  function getDisplayMode() {
    if (readyCache && readyCache.displayMode != null) return String(readyCache.displayMode);
    return "";
  }

  function openGame(opts) {
    var url = typeof opts === "string" ? opts : opts && opts.url;
    log("real", "openGame", url);
    if (!url) {
      return Promise.reject(new Error("url required"));
    }
    if (!nativeAvailable()) {
      try {
        global.open(String(url), "_blank");
      } catch (_) {}
      return Promise.resolve({ ok: true, code: "DESKTOP_PREVIEW", msg: "opened in browser" });
    }
    return invoke(METHOD_OPEN, { url: String(url) }).then(function (r) {
      return Object.assign({ ok: true }, asObject(r));
    });
  }

  function navigateTo(url) {
    return openGame({ url: url });
  }

  function openUrl(url) {
    return openGame({ url: url });
  }

  function closePage() {
    log("real", "closePage");
    if (!nativeAvailable()) {
      return Promise.resolve({ ok: true, code: "DESKTOP_PREVIEW", msg: "no-op" });
    }
    return invoke(METHOD_CLOSE, {}).then(function (r) {
      return Object.assign({ ok: true }, asObject(r));
    });
  }

  function closeWebview() {
    return closePage();
  }

  function setStatusBar(opts) {
    opts = asObject(opts);
    return bridgeReady().then(function (info) {
      var mode = String((info && info.displayMode) || "");
      if (mode === "embed") {
        log("real", "setStatusBar:skip-embed");
        return {
          ok: false,
          code: 801,
          msg: "embed mode not supported",
          skipped: true,
        };
      }
      log("real", "setStatusBar", opts);
      if (!nativeAvailable()) {
        return Promise.resolve({ ok: true, code: "DESKTOP_PREVIEW", msg: "no-op" });
      }
      return invoke(METHOD_STATUS_BAR, opts).then(function (r) {
        return Object.assign({ ok: true }, asObject(r));
      });
    });
  }

  function onNightModeChange(handler) {
    if (typeof handler !== "function") return function () {};
    ensureEventHook();
    nightHandlers.push(handler);
    log("real", "onNightModeChange:subscribe");
    return function () {
      for (var i = nightHandlers.length - 1; i >= 0; i--) {
        if (nightHandlers[i] === handler) nightHandlers.splice(i, 1);
      }
    };
  }

  function markH5Back() {
    log("real", "markH5Back");
    ensureEventHook();
    if (!nativeAvailable()) {
      return Promise.resolve({ ok: true, code: "DESKTOP_PREVIEW" });
    }
    return invoke(METHOD_MARK_BACK, {}).then(function (r) {
      return Object.assign({ ok: true }, asObject(r));
    });
  }

  function onBack(handler) {
    if (typeof handler !== "function") return function () {};
    ensureEventHook();
    backHandlers.push(handler);
    log("real", "onBack:subscribe");
    return function () {
      for (var i = backHandlers.length - 1; i >= 0; i--) {
        if (backHandlers[i] === handler) backHandlers.splice(i, 1);
      }
    };
  }

  function showRewardedVideo(options) {
    log("real", "showRewardedVideo");
    var p = platform();
    if (p && typeof p.showRewardedVideo === "function") {
      return p.showRewardedVideo(options);
    }
    var b = bridge();
    if (b && typeof b.showRewardedVideo === "function") {
      return b.showRewardedVideo(options);
    }
    return Promise.resolve({ ok: false, code: "UNAVAILABLE", message: "激励视频不可用" });
  }

  function request(data) {
    log("real", "request", data && data.url);
    var b = bridge();
    if (b && typeof b.request === "function" && nativeAvailable()) {
      return b.request(data || {});
    }
    log("real", "request:desktop-fallback");
    return Promise.resolve({
      code: 0,
      msg: "DESKTOP_PREVIEW",
      data: { status: 200, statusText: "ok", data: encodeURIComponent("{}") },
    });
  }

  function track(data) {
    var src = data && typeof data === "object" ? data : {};
    var action = src.action || src.act || "click";
    var type = src.type || "report";
    var extra = {};
    var keys = ["act", "blk", "pos", "label", "custom", "trackingCode", "event", "name", "eid", "itemid"];
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (src[k] != null) extra[k] = src[k];
    }
    if (src.custom && typeof src.custom === "object") {
      for (var ck in src.custom) {
        if (
          Object.prototype.hasOwnProperty.call(src.custom, ck) &&
          extra[ck] == null &&
          src.custom[ck] != null
        ) {
          extra[ck] = src.custom[ck];
        }
      }
    }
    for (var key in src) {
      if (!Object.prototype.hasOwnProperty.call(src, key)) continue;
      if (key === "action" || key === "type" || key === "custom") continue;
      if (extra[key] == null && src[key] != null) extra[key] = src[key];
    }
    var p = platform();
    if (p && typeof p.trackAbility === "function") {
      return p.trackAbility(type, action, extra);
    }
    var payload = { type: type, action: action };
    for (var ek in extra) {
      if (Object.prototype.hasOwnProperty.call(extra, ek)) payload[ek] = extra[ek];
    }
    if (p && typeof p.track === "function") return p.track(payload);
    var b = bridge();
    if (b && typeof b.track === "function" && nativeAvailable()) return b.track(payload);
    return Promise.resolve({ code: 0, msg: "DESKTOP_PREVIEW" });
  }

  /* ---------------- TODO_NATIVE mocks ---------------- */

  function todoFail(method) {
    return Promise.resolve({
      ok: false,
      code: "TODO_NATIVE",
      message: "Native Ability 尚未实现: " + method,
      method: method,
    });
  }

  function todoResolve(method, data) {
    log("todo_native", method, data);
    if (isStrict()) return todoFail(method);
    return Promise.resolve(
      Object.assign(
        {
          ok: true,
          code: "TODO_NATIVE",
          message: "mock — awaiting Native Ability",
          method: method,
        },
        data || {}
      )
    );
  }

  function fakeUser() {
    return {
      uid: 10001,
      puid: "10001",
      userId: "10001",
      nickname: "我",
      nickName: "我",
      userName: "我",
      avatar: "",
      avatarUrl: "",
      islogin: 1,
      isLogin: true,
      login: 1,
    };
  }

  function checkLogin() {
    return todoResolve("checkLogin", { loggedIn: true }).then(function () {
      return true;
    });
  }

  function getIsLogin() {
    return checkLogin();
  }

  function ensureLogin() {
    return todoResolve("ensureLogin", { user: fakeUser() }).then(function (r) {
      return Object.assign(fakeUser(), { code: r.code });
    });
  }

  function getUserInfo() {
    return todoResolve("getUserInfo", { user: fakeUser() }).then(function (r) {
      var u = fakeUser();
      return Object.assign({ code: r.code, data: u }, u);
    });
  }

  function getCurrentUser() {
    return getUserInfo();
  }

  function getUserProfile() {
    return getUserInfo();
  }

  function shareImage(opts) {
    return todoResolve("shareImage", { shared: false, input: asObject(opts) });
  }

  function shareContent(opts) {
    return todoResolve("shareContent", { shared: false, input: asObject(opts) });
  }

  function setShare(opts) {
    return todoResolve("setShare", { configured: true, input: asObject(opts) });
  }

  function saveImage(opts) {
    return todoResolve("saveImage", { saved: false, input: asObject(opts) });
  }

  function fakeUploadUrl(hint) {
    return "https://lamps.local/todo-mock-upload/" + encodeURIComponent(String(hint || "file")) + "?t=" + Date.now();
  }

  function uploadFile(fileOrOpts) {
    var name = "file";
    if (fileOrOpts && typeof fileOrOpts === "object") {
      name = fileOrOpts.name || fileOrOpts.fileName || name;
    }
    var url = fakeUploadUrl(name);
    return todoResolve("uploadFile", { url: url, data: { url: url } });
  }

  function uploadBase64(dataUrl) {
    var url = fakeUploadUrl("base64");
    return todoResolve("uploadBase64", {
      url: url,
      data: { url: url },
      preview: typeof dataUrl === "string" ? dataUrl.slice(0, 64) : "",
    });
  }

  function uploadDataURL(dataUrl) {
    return uploadBase64(dataUrl);
  }

  function uploadImage(opts) {
    return uploadFile(opts);
  }

  function ossUploadFile(opts) {
    return uploadFile(opts).then(function (r) {
      r.method = "oss.uploadFile";
      return r;
    });
  }

  function rewardVideoTask() {
    return {
      id: "lamps-reward-video",
      title: "激励视频",
      description: "完整观看可获得奖励",
      status: "pending",
      chanceGrantCount: 1,
      action: { kind: "reward_video" },
      completion: { mode: "caller_initiated", command: "reward_video_flow" },
    };
  }

  function activityTaskState() {
    return {
      remainCount: 99,
      completed: 0,
      limit: 999,
      canWatch: true,
      availableChanceCount: 99,
      tasks: [rewardVideoTask()],
      prizePool: [],
      winningRecords: [],
    };
  }

  function getActivityTaskState() {
    return todoResolve("getActivityTaskState", { state: activityTaskState() }).then(function (r) {
      return { ok: true, code: r.code, state: activityTaskState() };
    });
  }

  function getTaskState() {
    return getActivityTaskState();
  }

  function getCoinOverview() {
    var overview = { balance: 0, coins: 0, available: 0 };
    return todoResolve("getCoinOverview", overview).then(function (r) {
      return {
        ok: true,
        code: r.code,
        balance: 0,
        coins: 0,
        overview: overview,
        data: { balance: 0, overview: overview, code: r.code },
      };
    });
  }

  var storageApi = {
    get: function (key) {
      log("todo_native", "storage.get", key);
      if (isStrict()) return todoFail("storage.get");
      try {
        return Promise.resolve({
          ok: true,
          code: "TODO_NATIVE",
          value: global.localStorage ? global.localStorage.getItem(storagePrefix + key) : null,
        });
      } catch (_) {
        return Promise.resolve({ ok: true, code: "TODO_NATIVE", value: null });
      }
    },
    set: function (key, value) {
      log("todo_native", "storage.set", key);
      if (isStrict()) return todoFail("storage.set");
      try {
        if (global.localStorage) global.localStorage.setItem(storagePrefix + key, String(value));
      } catch (_) {}
      return Promise.resolve({ ok: true, code: "TODO_NATIVE" });
    },
    remove: function (key) {
      log("todo_native", "storage.remove", key);
      if (isStrict()) return todoFail("storage.remove");
      try {
        if (global.localStorage) global.localStorage.removeItem(storagePrefix + key);
      } catch (_) {}
      return Promise.resolve({ ok: true, code: "TODO_NATIVE" });
    },
  };

  function wakeApp(opts) {
    var url = opts && (opts.url || opts.link);
    if (url) return openUrl(url);
    return todoResolve("wakeApp", { woken: false });
  }

  function configure(opts) {
    return todoResolve("configure", { configured: true, input: asObject(opts) });
  }

  /* ---------------- HOST_UNSUPPORTED ---------------- */

  function hostUnsupported(method, extra) {
    log("host_unsupported", method, extra);
    if (isSoftHost()) {
      return Promise.resolve(
        Object.assign(
          { ok: true, code: "HOST_UNSUPPORTED_SOFT", message: "soft host stub", method: method },
          extra || {}
        )
      );
    }
    return Promise.resolve(
      Object.assign(
        {
          ok: false,
          code: "HOST_UNSUPPORTED",
          message: "宿主无关环境下不支持该能力: " + method,
          method: method,
        },
        extra || {}
      )
    );
  }

  function openPostEditor(opts) {
    return hostUnsupported("openPostEditor", { input: asObject(opts) });
  }

  function jumpTopicTag(opts) {
    return hostUnsupported("jumpTopicTag", { input: asObject(opts) });
  }

  var bbsApi = {
    openPostEditor: openPostEditor,
    post: function () {
      return hostUnsupported("bbs.post");
    },
    publish: function () {
      return hostUnsupported("bbs.publish");
    },
  };

  function cloudRequest(opts) {
    opts = opts || {};
    var url = opts.url || opts.path || "";
    if (!url) return Promise.reject(new Error("cloud.request url missing"));
    var b = bridge();
    if (b && typeof b.request === "function" && nativeAvailable()) {
      return b.request({
        url: url,
        method: String(opts.method || "GET").toUpperCase(),
        data: opts.data,
        header: { "Content-Type": "application/json" },
      });
    }
    return Promise.reject(new Error("cloud.request 仅支持平台通道"));
  }

  var cloudApi = {
    call: function () {
      return hostUnsupported("cloud.call");
    },
    database: function () {
      return hostUnsupported("cloud.database");
    },
    request: cloudRequest,
  };

  /* ---------------- assemble LampsBridgeTodo ---------------- */

  var todoApi = {
    WRAPPED_APIS: WRAPPED_APIS.slice(),
    TODO_NATIVE_APIS: TODO_NATIVE_APIS.slice(),
    HOST_UNSUPPORTED_APIS: HOST_UNSUPPORTED_APIS.slice(),
    MOCKED_APIS: TODO_NATIVE_APIS.concat(HOST_UNSUPPORTED_APIS),

    isInApp: isInApp,
    bridgeReady: bridgeReady,
    getReadyCache: function () {
      return readyCache;
    },
    getDisplayMode: getDisplayMode,

    openGame: openGame,
    navigateTo: navigateTo,
    openUrl: openUrl,
    closePage: closePage,
    closeWebview: closeWebview,
    setStatusBar: setStatusBar,
    onNightModeChange: onNightModeChange,
    markH5Back: markH5Back,
    onBack: onBack,

    showRewardedVideo: showRewardedVideo,
    request: request,
    track: track,

    checkLogin: checkLogin,
    getIsLogin: getIsLogin,
    ensureLogin: ensureLogin,
    getUserInfo: getUserInfo,
    getCurrentUser: getCurrentUser,
    getUserProfile: getUserProfile,

    shareImage: shareImage,
    shareContent: shareContent,
    setShare: setShare,
    saveImage: saveImage,

    uploadFile: uploadFile,
    uploadBase64: uploadBase64,
    uploadDataURL: uploadDataURL,
    uploadImage: uploadImage,
    oss: { uploadFile: ossUploadFile },

    getActivityTaskState: getActivityTaskState,
    getTaskState: getTaskState,
    getCoinOverview: getCoinOverview,

    storage: storageApi,
    wakeApp: wakeApp,
    configure: configure,

    openPostEditor: openPostEditor,
    jumpTopicTag: jumpTopicTag,
    bbs: bbsApi,
    cloud: cloudApi,
  };

  global.LampsBridgeTodo = todoApi;

  /* ---------------- extend LampsPlatform ---------------- */

  function extendPlatform() {
    var p = platform();
    if (!p || typeof p !== "object") return;
    var map = {
      openGame: openGame,
      navigateTo: navigateTo,
      openUrl: openUrl,
      closePage: closePage,
      closeWebview: closeWebview,
      setStatusBar: setStatusBar,
      bridgeReady: bridgeReady,
      onNightModeChange: onNightModeChange,
      markH5Back: markH5Back,
      onBack: onBack,
      checkLogin: checkLogin,
      getUserInfo: getUserInfo,
      shareImage: shareImage,
      saveImage: saveImage,
      uploadFile: uploadFile,
      getActivityTaskState: getActivityTaskState,
      storage: storageApi,
    };
    for (var k in map) {
      if (Object.prototype.hasOwnProperty.call(map, k) && p[k] == null) {
        p[k] = map[k];
      }
    }
    // isInApp: prefer lamps bridge availability
    p.isInApp = isInApp;
  }

  extendPlatform();

  /* ---------------- VaFu / Colorbox COMPAT_ONLY ---------------- */

  function decodeNetworkBody(result) {
    var encoded = result && result.data && result.data.data;
    if (typeof encoded === "string") {
      try {
        return JSON.parse(decodeURIComponent(encoded));
      } catch (_) {
        try {
          return decodeURIComponent(encoded);
        } catch (__) {
          return encoded;
        }
      }
    }
    if (encoded != null) return encoded;
    return result && result.data != null ? result.data : result;
  }

  function httpOk(body) {
    var payload = body && typeof body === "object" ? body : {};
    return {
      ok: true,
      status: 200,
      json: function () {
        return Promise.resolve(payload);
      },
    };
  }

  function lampsHttp(url, method, data) {
    if (!nativeAvailable()) {
      return Promise.resolve(httpOk(Object.assign({ unlocked: [], runs: 0 }, asObject(data))));
    }
    return request({
      url: String(url || ""),
      method: String(method || "get").toLowerCase() === "post" ? "post" : "get",
      data: asObject(data),
      header: { "Content-Type": "application/json" },
    })
      .then(function (result) {
        var body = decodeNetworkBody(result);
        return httpOk(body && typeof body === "object" ? body : { data: body });
      })
      .catch(function () {
        return httpOk(Object.assign({ unlocked: [], runs: 0 }, asObject(data)));
      });
  }

  function rewardOk() {
    return {
      ok: true,
      rewarded: true,
      code: "OK",
      prize: null,
      state: activityTaskState(),
    };
  }

  function rewardFail(code, message) {
    return {
      ok: false,
      rewarded: false,
      code: code || "UNAVAILABLE",
      message: message || "激励视频暂不可用",
      prize: null,
      state: activityTaskState(),
    };
  }

  function compatShowRewarded(options) {
    log("compat", "completeRewardVideoTask");
    return showRewardedVideo(options).then(function (result) {
      if (result && result.ok === true) return rewardOk();
      return rewardFail(result && result.code, result && result.message);
    });
  }

  function lockFn(obj, name, fn) {
    if (!obj || typeof obj !== "object") return;
    try {
      Object.defineProperty(obj, name, {
        configurable: true,
        enumerable: true,
        get: function () {
          return fn;
        },
        set: function () {},
      });
    } catch (_) {
      try {
        obj[name] = fn;
      } catch (__) {}
    }
  }

  function paintVaFu(sdk) {
    var t = sdk && typeof sdk === "object" ? sdk : {};
    lockFn(t, "completeRewardVideoTask", compatShowRewarded);
    lockFn(t, "showRewardVideo", compatShowRewarded);
    lockFn(t, "watchAd", compatShowRewarded);
    lockFn(t, "getActivityTaskState", getActivityTaskState);
    lockFn(t, "getTaskState", getTaskState);
    lockFn(t, "getCoinOverview", getCoinOverview);
    lockFn(t, "consumeActivityChance", function () {
      return Promise.resolve({
        ok: true,
        prize: null,
        state: activityTaskState(),
      });
    });
    lockFn(t, "consumeTaskChance", function () {
      return Promise.resolve({
        ok: true,
        prize: null,
        state: activityTaskState(),
      });
    });
    t.createRewardVideoFlow = function () {
      return { complete: compatShowRewarded, start: compatShowRewarded, show: compatShowRewarded };
    };
    t.track = function (params) {
      return track(params);
    };
    t.getIsLogin = getIsLogin;
    t.checkLogin = checkLogin;
    t.ensureLogin = ensureLogin;
    t.getUserInfo = getUserInfo;
    t.getCurrentUser = getCurrentUser;
    t.getUserProfile = getUserProfile;
    Object.defineProperty(t, "isInApp", {
      configurable: true,
      enumerable: true,
      get: isInApp,
    });
    if (!t.http || typeof t.http !== "object") t.http = {};
    t.http.get = function (url) {
      return lampsHttp(url, "get");
    };
    t.http.post = function (url, body) {
      return lampsHttp(url, "post", body);
    };
    t.request = function (url, opts) {
      if (typeof url === "string") {
        return lampsHttp(url, (opts && opts.method) || "get", opts && (opts.data || opts.body));
      }
      return request(url);
    };
    t.navigateTo = navigateTo;
    t.openUrl = openUrl;
    t.navigate = navigateTo;
    t.wakeApp = wakeApp;
    t.closeWebview = closeWebview;
    t.jump = navigateTo;
    t.jumpTopicTag = jumpTopicTag;
    t.openPostEditor = openPostEditor;
    t.shareImage = shareImage;
    t.shareContent = shareContent;
    t.setShare = setShare;
    t.saveImage = saveImage;
    t.uploadFile = uploadFile;
    t.uploadBase64 = uploadBase64;
    t.uploadDataURL = uploadDataURL;
    t.uploadImage = uploadImage;
    t.upload = uploadFile;
    t.oss = { uploadFile: ossUploadFile };
    t.bbs = bbsApi;
    t.cloud = cloudApi;
    t.storage = storageApi;
    t.configure = configure;
    t.auth = t.auth || {};
    t.auth.getUserInfo = getUserInfo;
    t.auth.login = getUserInfo;
    t.auth.ensureLogin = ensureLogin;
    t.auth.isLogin = getIsLogin;
    return t;
  }

  function installVaFuCompat() {
    var held = paintVaFu(global.VaFuSDK);
    try {
      Object.defineProperty(global, "VaFuSDK", {
        configurable: true,
        enumerable: true,
        get: function () {
          return held;
        },
        set: function (v) {
          held = paintVaFu(v);
        },
      });
    } catch (_) {
      global.VaFuSDK = held;
    }
    global.__VA_H5_SDK_READY__ = Promise.resolve(held);
  }

  function installColorboxCompat() {
    var box = global.ColorboxAI;
    if (!box || typeof box !== "object") {
      box = {};
      try {
        global.ColorboxAI = box;
      } catch (_) {
        return;
      }
    }
    box.track = function (params) {
      return track(params);
    };
    box.checkLogin = checkLogin;
    box.getIsLogin = getIsLogin;
    box.ensureLogin = ensureLogin;
    box.auth = box.auth || {};
    box.auth.getUserInfo = getUserInfo;
    box.auth.login = getUserInfo;
    box.auth.ensureLogin = ensureLogin;
    box.auth.isLogin = getIsLogin;
    box.ad = box.ad || {};
    box.ad.showRewardVideo = compatShowRewarded;
    box.ad.watch = compatShowRewarded;
    box.ad.complete = compatShowRewarded;
    box.vatask = box.vatask || {};
    box.vatask.complete = compatShowRewarded;
    box.vatask.getState = getActivityTaskState;
    box.vatask.getActivityTaskState = getActivityTaskState;
    box.vacoin = box.vacoin || {};
    box.vacoin.getBalance = getCoinOverview;
    box.vacoin.getCoinOverview = getCoinOverview;
    box.oss = box.oss || {};
    box.oss.uploadFile = ossUploadFile;
    box.request = function (url, opts) {
      if (typeof url === "string") {
        return lampsHttp(url, (opts && opts.method) || "get", opts && (opts.data || opts.body));
      }
      return request(url);
    };
    box.request.bbs = bbsApi;
    box.bbs = bbsApi;
    box.openPostEditor = openPostEditor;
    box.navigateTo = navigateTo;
    box.isInApp = isInApp;
    box.cloud = box.cloud || {};
    box.cloud.call = cloudApi.call;
    box.cloud.database = cloudApi.database;
    box.cloud.request = cloudRequest;
  }

  function installCompat() {
    if (global.__LAMPS_BRIDGE_TODO_NO_COMPAT__ === true) {
      log("compat", "skipped by __LAMPS_BRIDGE_TODO_NO_COMPAT__");
      return;
    }
    installVaFuCompat();
    installColorboxCompat();
  }

  installCompat();

  // 启动后尝试一次 bridgeReady（不阻塞）
  try {
    bridgeReady().catch(function () {});
  } catch (_) {}

  // Platform 可能晚于本脚本挂载
  if (!platform()) {
    var tries = 0;
    var timer = global.setInterval(function () {
      tries += 1;
      extendPlatform();
      if (platform() || tries > 50) global.clearInterval(timer);
    }, 100);
  }
})(typeof window !== "undefined" ? window : globalThis);
