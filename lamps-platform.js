/**
 * Lamps App 平台 API（各模式游戏统一入口）。
 * 底层走 window.__HOORAH_LAMPS_BRIDGE__；游戏代码只调 window.LampsPlatform。
 */
(function (global) {
  "use strict";

  var AUTO_PHASES = ["gameover", "over", "end"];
  var sessionId = null;
  var lastReportKey = null;
  var pageTrackingInstalled = false;
  var leaveReported = false;
  var pageVt = null;

  function bridge() {
    return global.__HOORAH_LAMPS_BRIDGE__;
  }

  function absorbQuery(bag, raw) {
    if (!raw) return;
    try {
      var text = String(raw);
      if (text.charAt(0) === "?") text = text.slice(1);
      if (!text) return;
      var params = new URLSearchParams(text);
      params.forEach(function (value, key) {
        if (bag[key] == null || String(bag[key]).trim() === "") {
          bag[key] = value;
        }
      });
    } catch (e) {}
  }

  function readQueryBag() {
    var bag = {};
    try {
      absorbQuery(bag, global.location && global.location.search);
    } catch (e) {}
    try {
      var hash = String((global.location && global.location.hash) || "");
      var qIndex = hash.indexOf("?");
      if (qIndex >= 0) absorbQuery(bag, hash.slice(qIndex));
    } catch (e) {}
    return bag;
  }

  function qs(name) {
    var bag = readQueryBag();
    return Object.prototype.hasOwnProperty.call(bag, name) ? bag[name] : null;
  }

  function launchParam(name, fallback) {
    var v = qs(name);
    if (v == null || String(v).trim() === "") return fallback;
    return String(v).trim();
  }

  function defaultInClient() {
    if (hasLampsSdkUa()) return "Y";
    try {
      var b = bridge();
      if (b && typeof b.isAvailable === "function" && b.isAvailable()) return "Y";
    } catch (e) {}
    return "N";
  }

  function getLaunchParams() {
    return {
      appid: launchParam("appid", ""),
      source: launchParam("source", "None"),
      inClient: launchParam("inClient", defaultInClient()),
    };
  }

  function isHttpUrl(value) {
    return /^https?:\/\//i.test(String(value || "").trim());
  }

  /** bridge 上报的 page：当前文档完整 URL，含 hash。同源且父页带 gameId 时用父页。 */
  function getPageUrl() {
    try {
      if (global.parent && global.parent !== global && global.parent.location) {
        var parentHref = String(global.parent.location.href || "");
        if (
          isHttpUrl(parentHref) &&
          (parentHref.indexOf("gameId=") !== -1 || parentHref.indexOf("#/play") !== -1)
        ) {
          return parentHref;
        }
      }
    } catch (e) {}
    try {
      var loc = global.location;
      if (!loc) return "";
      return String(loc.href || "");
    } catch (e2) {
      return "";
    }
  }

  function getBaseTrackParams() {
    var launch = getLaunchParams();
    return {
      gameId: getPublishedGameId(),
      appid: launch.appid,
      source: launch.source,
      inClient: launch.inClient,
      time: String(Math.floor(Date.now() / 1000)),
      page: getPageUrl(),
    };
  }

  function isMockEnabled() {
    if (global.__HOORAH_AD_UNLOCK_MOCK__ === true) return true;
    var v = qs("adUnlockMock") || qs("ad_unlock_mock");
    return v === "1" || v === "true";
  }

  function nonempty(value) {
    if (value == null) return "";
    return String(value).trim();
  }

  function firstNonempty(values) {
    for (var i = 0; i < values.length; i++) {
      var text = nonempty(values[i]);
      if (text) return text;
    }
    return "";
  }

  /** forward_source 第一段：workSessionId 或 gameId，均为字符串，不校验数字 */
  function getPublishedGameId() {
    var config = global.LAMPS_CONFIG || {};
    var workSessionId = firstNonempty([
      qs("workSessionId"),
      qs("worksSessionId"),
      config.workSessionId,
    ]);
    if (workSessionId) return workSessionId;
    return firstNonempty([
      qs("gameId"),
      qs("miniGameId"),
      qs("mini_game_id"),
      config.gameId,
      global.__LAMPS_GAME_ID__,
    ]);
  }

  function hasPublishedGameId() {
    return !!getPublishedGameId();
  }

  function getSessionId() {
    if (sessionId) return sessionId;
    sessionId = "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx".replace(/x/g, function () {
      return Math.floor(Math.random() * 16).toString(16);
    });
    return sessionId;
  }

  function getForwardSource(source) {
    var gameId = getPublishedGameId();
    if (!gameId) return "";
    var pre = source || "None";
    return gameId + ":" + getSessionId() + ":" + pre;
  }

  function isAvailable() {
    var b = bridge();
    return !!(b && typeof b.isAvailable === "function" && b.isAvailable());
  }

  function isPending() {
    var b = bridge();
    return !!(b && typeof b.isPending === "function" && b.isPending());
  }

  function mergeTrackPayload(data) {
    var payload = getBaseTrackParams();
    var extra = data || {};
    for (var k in extra) {
      if (Object.prototype.hasOwnProperty.call(extra, k) && extra[k] != null) {
        payload[k] = extra[k];
      }
    }
    return payload;
  }

  function track(data) {
    var payload = mergeTrackPayload(data);
    var b = bridge();
    if (!b || typeof b.track !== "function") {
      if (isMockEnabled() || !isAvailable()) {
        console.info("[LampsPlatform] track mock", payload);
      }
      return Promise.resolve({ code: 0, msg: "", data: {} });
    }
    return b.track(payload).catch(function (err) {
      console.warn("[LampsPlatform] track failed", err);
      return { code: -1, msg: String(err) };
    });
  }

  function trackAbility(type, action, extra) {
    var payload = { type: type, action: action };
    if (extra && typeof extra === "object") {
      for (var k in extra) {
        if (Object.prototype.hasOwnProperty.call(extra, k) && extra[k] != null) {
          payload[k] = extra[k];
        }
      }
    }
    return track(payload);
  }

  function hasLampsSdkUa() {
    try {
      return (
        String((global.navigator && global.navigator.userAgent) || "").indexOf(
          "LampsSDK"
        ) !== -1
      );
    } catch (e) {
      return false;
    }
  }

  function reportPageLeave() {
    if (leaveReported) return;
    leaveReported = true;
    var lt = String(Math.floor(Date.now() / 1000));
    trackAbility("report", "active_record", {
      vt: String(pageVt != null ? pageVt : lt),
      lt: lt,
    });
  }

  function installPageTracking() {
    if (pageTrackingInstalled) return;
    pageTrackingInstalled = true;
    trackAbility("report", "access");
    if (hasLampsSdkUa()) {
      trackAbility("onload", "active_record");
      return;
    }
    pageVt = Math.floor(Date.now() / 1000);
    function onLeave() {
      reportPageLeave();
    }
    if (typeof document !== "undefined" && document.addEventListener) {
      document.addEventListener("visibilitychange", function () {
        if (document.visibilityState === "hidden") onLeave();
      });
    }
    if (typeof global.addEventListener === "function") {
      global.addEventListener("pagehide", onLeave);
      global.addEventListener("beforeunload", onLeave);
    }
  }

  function reportGameResult(result) {
    var gameId = getPublishedGameId();
    if (!gameId) {
      return Promise.resolve({
        code: -1,
        msg: "GAME_ID_REQUIRED",
        skipped: true,
      });
    }
    result = result || {};
    var st = global.__LAMPS_GAME_STATE__ || {};
    var G = global.G || {};
    var score =
      result.score != null
        ? result.score
        : st.score != null
          ? st.score
          : G.score;
    var best =
      result.best != null ? result.best : G.best != null ? G.best : st.best;
    var phase =
      result.phase || st.phase || st.screen || G.phase || G.screen || "gameover";
    var payload = {
      type: "game_result",
      gameId: gameId,
      sessionId: getSessionId(),
      phase: String(phase),
      score: String(score != null ? score : 0),
      status: "completed",
    };
    if (best != null) payload.best = String(best);
    if (result.result != null) payload.result = String(result.result);
    if (result.custom && typeof result.custom === "object") {
      for (var k in result.custom) {
        if (Object.prototype.hasOwnProperty.call(result.custom, k)) {
          var v = result.custom[k];
          if (v != null) payload[k] = String(v);
        }
      }
    }
    return track(payload);
  }

  function maybeAutoReport() {
    if (!hasPublishedGameId()) return;
    var st = global.__LAMPS_GAME_STATE__;
    if (!st) return;
    var phase = String(st.phase || st.screen || "").toLowerCase();
    if (AUTO_PHASES.indexOf(phase) === -1) return;
    var key =
      phase +
      ":" +
      String(st.score != null ? st.score : 0) +
      ":" +
      String(st.day != null ? st.day : "");
    if (lastReportKey === key) return;
    lastReportKey = key;
    reportGameResult({
      score: st.score,
      phase: phase,
      custom: {
        day: st.day,
        cash: st.cash,
        gold: st.gold,
        alive: st.alive,
      },
    }).catch(function () {});
  }

  function installAutoReporter() {
    setInterval(maybeAutoReport, 500);
    document.addEventListener(
      "click",
      function () {
        setTimeout(maybeAutoReport, 0);
      },
      true
    );
  }

  function bootPlatform() {
    // 访问和停留由播放壳按正式 gameId 上报。游戏包读不到播放页地址，这里不再自动发。
    installAutoReporter();
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", bootPlatform);
    } else {
      bootPlatform();
    }
  }

  global.LampsPlatform = {
    getGameId: getPublishedGameId,
    getPublishedGameId: getPublishedGameId,
    hasPublishedGameId: hasPublishedGameId,
    getSessionId: getSessionId,
    getForwardSource: getForwardSource,
    getLaunchParams: getLaunchParams,
    getBaseTrackParams: getBaseTrackParams,
    isAvailable: isAvailable,
    isPending: isPending,
    reportGameResult: reportGameResult,
    track: track,
    trackAbility: trackAbility,
    bridge: bridge,
  };
})(typeof window !== "undefined" ? window : globalThis);
