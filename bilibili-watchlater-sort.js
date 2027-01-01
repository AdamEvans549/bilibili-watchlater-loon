/**
 * BilibiliWatchlaterPlus → Loon 移植版：稍后再看列表排序
 *
 * 原理：Loon 以 MITM 方式读取 B 站稍后再看列表接口的响应 JSON，按原油猴脚本
 * (BilibiliWatchlaterPlus) 的排序规则重排 data.list 后返回给客户端。
 *
 * 覆盖接口：
 *   GET https://api.bilibili.com/x/v2/history/toview          （App / 旧版网页，全量列表）
 *   GET https://api.bilibili.com/x/v2/history/toview/web      （新版网页，分页；仅对当前页排序）
 *   GET https://api.bilibili.com/x/v2/history/toview/v2/list  （新版 App，分页；首次请求时
 *        脚本用同一登录态自动拉取后续分页，合并后整体排序并一次性返回；拉取失败则退化为只排当前页）
 *
 * 排序类型（与油猴脚本 Enums.sortType 一致，支持 :R 倒序后缀）：
 *   serial      添加顺序（默认）          serial:R    添加顺序倒序
 *   duration    时长（秒）升序            duration:R  时长降序
 *   pubtime     发布时间（pubdate）升序   pubtime:R   发布时间降序
 *   progress    观看进度升序              progress:R  观看进度降序
 *   uploader    UP 主名称                 uploader:R  UP 主名称倒序
 *   vTitle      标题                      vTitle:R    标题倒序
 *
 * 排序语义对齐原脚本（BilibiliWatchlaterPlus.user.js）：
 *   - 数值字段：duration、pubdate，缺失按 0 处理；
 *   - 进度字段（list 页第 5477–5483 行）：
 *       p = progress < 0 ? duration : progress;
 *       progress = (videos > 1 && p > 0) ? duration : p;
 *   - 字符串字段：vTitle=title、uploader=owner.name，使用 localeCompare；
 *   - 倒序（:R）只是把比较结果取反（默认/升序仍按原索引稳定排序）。
 *
 * $argument：插件 [Argument] 传入的对象 { sort: "时长↓" }，也兼容字符串
 *   "sort=时长↓"、JSON 字符串、或直接是排序名/内部键名（如 duration:R）。
 */

(function () {
  'use strict';

  var DEFAULT_SORT = 'serial';
  var LOG_PREFIX = '[B站稍后再看排序] ';

  // 显示名（Loon [Argument] 下拉候选值）与内部键名（油猴脚本 sortType）的映射
  var SORT_ALIASES = {
    '默认': 'serial',
    '默认↓': 'serial:R',
    '时长': 'duration',
    '时长↓': 'duration:R',
    '发布': 'pubtime',
    '发布↓': 'pubtime:R',
    '进度': 'progress',
    '进度↓': 'progress:R',
    'up主': 'uploader',
    'up主↓': 'uploader:R',
    '标题': 'vTitle',
    '标题↓': 'vTitle:R',
    'serial': 'serial',
    'serial:r': 'serial:R',
    'serial↓': 'serial:R',
    'duration': 'duration',
    'duration:r': 'duration:R',
    'duration↓': 'duration:R',
    'pubtime': 'pubtime',
    'pubtime:r': 'pubtime:R',
    'pubtime↓': 'pubtime:R',
    'progress': 'progress',
    'progress:r': 'progress:R',
    'progress↓': 'progress:R',
    'uploader': 'uploader',
    'uploader:r': 'uploader:R',
    'uploader↓': 'uploader:R',
    'vtitle': 'vTitle',
    'vtitle:r': 'vTitle:R',
    'vtitle↓': 'vTitle:R',
    'title': 'vTitle',
    'title:r': 'vTitle:R',
    'title↓': 'vTitle:R'
  };

  var SORT_LABEL = {
    'serial': '默认',
    'serial:R': '默认↓',
    'duration': '时长',
    'duration:R': '时长↓',
    'pubtime': '发布',
    'pubtime:R': '发布↓',
    'progress': '进度',
    'progress:R': '进度↓',
    'uploader': 'UP主',
    'uploader:R': 'UP主↓',
    'vTitle': '标题',
    'vTitle:R': '标题↓'
  };

  // 只处理稍后再看“列表”接口；/add、/del、/clear 等不会命中
  var LIST_URL_RE = /^https?:\/\/(?:api|app)\.bilibili\.com\/x\/v2\/history\/toview(?:\/web|\/v2\/list)?\/?(?:\?.*)?$/i;
  var APP_V2_LIST_URL_RE = /^https?:\/\/(?:api|app)\.bilibili\.com\/x\/v2\/history\/toview\/v2\/list\/?(?:\?.*)?$/i;
  var APP_V2_LIST_BASE = 'https://api.bilibili.com/x/v2/history/toview/v2/list';
  var DEFAULT_APP_UA = 'bili-universal/92501100 CFNetwork/1.0 Darwin/27.0.0 os/ios model/iPhone 18 Pro Max mobi_app/iphone build/92501100 osVer/27.0.1 network/1 channel/AppStore request_type/ktor';
  var MAX_EXTRA_PAGES = 20;
  var MAX_TOTAL_ITEMS = 2000;

  // ===== 「我的」页内嵌入口 + 设置页 =====
  var SORT_STORE_KEY = 'bilibili_watchlater_sort';
  var SETTINGS_URI = 'https://api.bilibili.com/__watchlater_sort__';
  var SETTINGS_URL_RE = /^https?:\/\/api\.bilibili\.com\/__watchlater_sort__\/?(?:\?.*)?$/i;
  var SETTINGS_API_URI = 'https://api.bilibili.com/__watchlater_sort__/api';
  var SETTINGS_API_URL_RE = /^https?:\/\/api\.bilibili\.com\/__watchlater_sort__\/api\/?(?:\?.*)?$/i;
  // 我的页接口：原路径 mine 会被“去广告”插件的 Response Rewrite 命中并禁用 Response Script，
  // 因此在 [Rewrite] 里把 mine 改成等价的 %6dine 以绕过它（我们脚本里复刻了它的清理逻辑）。
  var MINE_URL_RE = /^https?:\/\/app\.bilibili\.com\/x\/v2\/account\/(?:mine|%6dine|\.\/mine|\/\/mine)(?:\/ipad)?\/?(?:\?.*)?$/i;
  // App 首页/标签栏配置接口。iPad 版必须保留原始标签（顶部 5 个 tab、底部 4 个 tab，
  // 其中“我的”指向 bilibili://ipad_user_center/）；部分去广告插件用手机版固定标签结构
  // 覆盖它，会把 iPad 底栏（分区/我的）改坏，导致“我的”入口消失。
  var TAB_V2_URL_RE = /^https?:\/\/app\.bilibili\.com\/x\/resource\/show\/tab\/v2(?:\?.*)?$/i;
  // 原生 App 手动删除 / 清空稍后再看的接口：
  //   新版 App 删除单条：POST /x/v2/history/toview/v2/dels（body: resources=<aid>）
  //   旧版 App 删除 / 移除已看完：POST /x/v2/history/toview/del（body: aid=... 或 viewed=true）
  //   清空：POST /x/v2/history/toview/clear
  var TOVIEW_DELS_RE = /^https?:\/\/api\.bilibili\.com\/x\/v2\/history\/toview\/(?:v2\/)?dels?(?:\?.*)?$/i;
  var TOVIEW_CLEAR_RE = /^https?:\/\/api\.bilibili\.com\/x\/v2\/history\/toview\/clear(?:\?.*)?$/i;
  var ENTRY_ITEM_ID = 2831;
  var SORT_ORDER = ['serial', 'serial:R', 'duration', 'duration:R', 'pubtime', 'pubtime:R',
    'progress', 'progress:R', 'uploader', 'uploader:R', 'vTitle', 'vTitle:R'];
  // 与“哔哩哔哩去广告”插件 mine_Bilibili_remove_ads.jq 生成的 sections_v2 保持一致（按 2026-12-30 抓包）。
  var DEFAULT_SECTIONS = [
    {
      items: [
        { id: 396, title: '离线缓存', uri: 'bilibili://user_center/download', icon: 'http://i0.hdslb.com/bfs/archive/5fc84565ab73e716d20cd2f65e0e1de9495d56f8.png', common_op_item: {} },
        { id: 397, title: '历史记录', uri: 'bilibili://user_center/history', icon: 'http://i0.hdslb.com/bfs/archive/8385323c6acde52e9cd52514ae13c8b9481c1a16.png', common_op_item: {} },
        { id: 3072, title: '我的收藏', uri: 'bilibili://user_center/favourite?version=2', icon: 'http://i0.hdslb.com/bfs/archive/d79b19d983067a1b91614e830a7100c05204a821.png', common_op_item: {} },
        { id: 2830, title: '稍后再看', uri: 'bilibili://user_center/watch_later_v2', icon: 'http://i0.hdslb.com/bfs/archive/63bb768caa02a68cb566a838f6f2415f0d1d02d6.png', need_login: 1, common_op_item: {} }
      ],
      style: 1, button: {}
    },
    {
      title: '推荐服务',
      items: [
        { id: 402, title: '个性装扮', uri: 'https://www.bilibili.com/h5/mall/home?navhide=1&f_source=shop&from=myservice', icon: 'http://i0.hdslb.com/bfs/archive/0bcad10661b50f583969b5a188c12e5f0731628c.png', common_op_item: {} },
        { id: 622, title: '会员购', uri: 'bilibili://mall/home', icon: 'http://i0.hdslb.com/bfs/archive/19c794f01def1a267b894be84427d6a8f67081a9.png', common_op_item: {} },
        { id: 404, title: '我的钱包', uri: 'bilibili://bilipay/mine_wallet', icon: 'http://i0.hdslb.com/bfs/archive/f416634e361824e74a855332b6ff14e2e7c2e082.png', common_op_item: {} },
        { id: 406, title: '我的直播', uri: 'bilibili://user_center/live_center', icon: 'http://i0.hdslb.com/bfs/archive/1db5791746a0112890b77a0236baf263d71ecb27.png', common_op_item: {} }
      ],
      style: 1, button: {}
    },
    {
      title: '更多服务',
      items: [
        { id: 407, title: '联系客服', uri: 'bilibili://user_center/feedback', icon: 'http://i0.hdslb.com/bfs/archive/7ca840cf1d887a45ee1ef441ab57845bf26ef5fa.png', common_op_item: {} },
        { id: 410, title: '设置', uri: 'bilibili://user_center/setting', icon: 'http://i0.hdslb.com/bfs/archive/e932404f2ee62e075a772920019e9fbdb4b5656a.png', common_op_item: {} }
      ],
      style: 2, button: {}
    }
  ];

  function hasOwn(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }

  function trimString(value) {
    return typeof value === 'string' ? value.replace(/^\s+|\s+$/g, '') : '';
  }

  /** 把任意用户输入（显示名/内部键名/带 :R 或 ↓）归一为内部排序键；无法识别返回 null */
  function normalizeSortType(input) {
    var raw = trimString(input);
    if (!raw) return null;
    var key = raw.toLowerCase();
    return hasOwn(SORT_ALIASES, key) ? SORT_ALIASES[key] : null;
  }

  /** 从 $argument（对象 / 字符串）中读出排序方式；没有则返回 null */
  function readSortArgument(rawArg) {
    var value = null;
    if (rawArg && typeof rawArg === 'object' && !Array.isArray(rawArg)) {
      value = rawArg.sort;
    } else if (typeof rawArg === 'string') {
      var s = rawArg.replace(/^\s+|\s+$/g, '');
      if (!s) return null;
      if (s.charAt(0) === '{') {
        try {
          var parsed = JSON.parse(s);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            value = parsed.sort;
          }
        } catch (e) {
          // 不是 JSON，继续按其他格式解析
        }
      }
      if (value == null) {
        var m = s.match(/(?:^|[&,;\s])sort\s*=\s*([^&,;]+)/i);
        if (m) {
          var v = m[1].replace(/^\s+|\s+$/g, '').replace(/^["']|["']$/g, '');
          try {
            v = decodeURIComponent(v);
          } catch (e2) {
            // 保留原值
          }
          value = v;
        }
      }
      if (value == null) value = s; // 直接传了显示名或内部键名
    }
    return value == null ? null : String(value);
  }

  function toNumber(value) {
    if (value === null || value === undefined || value === '') return null;
    var n = typeof value === 'number' ? value : Number(value);
    return isFinite(n) ? n : null;
  }

  /**
   * 计算单条稍后再看数据在某个排序键下的值。
   * 对齐油猴脚本 list 页的卡片字段构造（vTitle/uploader/duration/pubtime/progress）。
   */
  function getItemSortValue(item, baseKey, index) {
    if (baseKey === 'serial') return index;
    if (!item || typeof item !== 'object') {
      return (baseKey === 'uploader' || baseKey === 'vTitle') ? '' : 0;
    }
    if (baseKey === 'duration') {
      var d = toNumber(item.duration);
      return d == null ? 0 : d;
    }
    if (baseKey === 'pubtime') {
      var t = toNumber(item.pubdate);
      return t == null ? 0 : t;
    }
    if (baseKey === 'progress') {
      var duration = toNumber(item.duration);
      if (duration == null) duration = 0;
      var p = toNumber(item.progress);
      if (p == null) p = 0;
      if (p < 0) p = duration; // 已看完（progress < 0）按全片进度算
      var videos = toNumber(item.videos);
      if (videos == null) videos = 1;
      return (videos > 1 && p > 0) ? duration : p; // 多 P 且已开始看：按全片进度算
    }
    if (baseKey === 'uploader') {
      var owner = item.owner;
      var name = owner && typeof owner === 'object' ? owner.name : null;
      return name == null ? '' : String(name);
    }
    if (baseKey === 'vTitle') {
      return item.title == null ? '' : String(item.title);
    }
    return 0;
  }

  function compareText(a, b) {
    try {
      return a.localeCompare(b);
    } catch (e) {
      return a < b ? -1 : (a > b ? 1 : 0);
    }
  }

  /** 返回重排后的新数组（不修改原数组），稳定且可复现 */
  function sortWatchlaterList(list, sortType) {
    var type = normalizeSortType(sortType) || DEFAULT_SORT;
    var reverse = /:R$/.test(type);
    var baseKey = type.replace(/:R$/, '');

    var rows = [];
    for (var i = 0; i < list.length; i++) {
      rows.push({
        item: list[i],
        index: i,
        value: getItemSortValue(list[i], baseKey, i)
      });
    }
    rows.sort(function (a, b) {
      var r;
      if (typeof a.value === 'string' && typeof b.value === 'string') {
        r = compareText(a.value, b.value);
      } else {
        r = a.value - b.value;
      }
      if (r !== 0 && reverse) r = -r;
      if (r !== 0) return r;
      return a.index - b.index; // 相等时保持原顺序
    });

    var out = [];
    for (var j = 0; j < rows.length; j++) out.push(rows[j].item);
    return out;
  }

  /**
   * 对整份接口响应做排序。
   * 返回 { ok, changed, count, sortType, reason? }；ok=false 表示不是可处理的稍后再看列表。
   */
  function applySortToPayload(payload, sortArg) {
    if (!payload || typeof payload !== 'object') {
      return { ok: false, reason: '响应不是 JSON 对象' };
    }
    if (payload.code !== undefined && Number(payload.code) !== 0) {
      return { ok: false, reason: '接口返回 code=' + payload.code };
    }
    var data = payload.data;
    if (!data || typeof data !== 'object' || !Array.isArray(data.list)) {
      return { ok: false, reason: '响应中没有 data.list' };
    }
    var sortType = normalizeSortType(readSortArgument(sortArg)) || DEFAULT_SORT;

    var original = data.list;
    var sorted = sortWatchlaterList(original, sortType);
    var changed = false;
    for (var i = 0; i < sorted.length; i++) {
      if (sorted[i] !== original[i]) {
        changed = true;
        break;
      }
    }
    data.list = sorted;
    return { ok: true, changed: changed, count: sorted.length, sortType: sortType };
  }

  function isTargetUrl(url) {
    return typeof url === 'string' && LIST_URL_RE.test(url);
  }

  // ===== 设置持久化 =====

  function storeRead(key) {
    try {
      if (typeof $persistentStore !== 'undefined' && $persistentStore && typeof $persistentStore.read === 'function') {
        var v = $persistentStore.read(key);
        if (v !== null && v !== undefined) return String(v);
      }
    } catch (e) { /* 忽略存储异常 */ }
    return null;
  }

  function storeWrite(key, value) {
    try {
      if (typeof $persistentStore !== 'undefined' && $persistentStore && typeof $persistentStore.write === 'function') {
        return !!$persistentStore.write(value == null ? '' : String(value), key);
      }
    } catch (e) { /* 忽略存储异常 */ }
    return false;
  }

  function readStoredSort() {
    return storeRead(SORT_STORE_KEY);
  }

  function writeStoredSort(value) {
    return storeWrite(SORT_STORE_KEY, value == null ? '' : String(value));
  }

  /**
   * 排序优先级：设置页保存的值（persistentStore）> 插件 [Argument] > 默认（添加顺序）。
   * 返回 { sortType, source }，source ∈ 'store' | 'argument' | 'default'。
   */
  function resolveSortType(rawArg) {
    var stored = normalizeSortType(readStoredSort());
    if (stored) return { sortType: stored, source: 'store' };
    var input = readSortArgument(rawArg);
    var fromArg = normalizeSortType(input);
    if (fromArg) return { sortType: fromArg, source: 'argument' };
    if (input) {
      console.log(LOG_PREFIX + '未知排序方式 "' + input + '"，回退到默认（添加顺序）');
    }
    return { sortType: DEFAULT_SORT, source: 'default' };
  }

  // ===== 增强功能：自动移除已看 / 移除记录 / 导出 / 批量添加 =====
  var AUTH_KEY = 'bilibili_watchlater_auth_v1';
  var LIST_URL_KEY = 'bilibili_watchlater_list_url_v1';
  var CACHE_KEY = 'bilibili_watchlater_cache_v1';
  var HISTORY_KEY = 'bilibili_watchlater_history_v1';
  var AUTO_REMOVE_KEY = 'bilibili_watchlater_auto_remove_v1';
  var EXPORT_TPL_KEY = 'bilibili_watchlater_export_tpl_v1';
  var HISTORY_LIMIT = 300;
  var DEFAULT_EXPORT_TPL = 'https://www.bilibili.com/video/${ITEM.bvid}';
  var TOVIEW_DEL_URL = 'https://api.bilibili.com/x/v2/history/toview/del';
  var TOVIEW_ADD_URL = 'https://api.bilibili.com/x/v2/history/toview/add';
  var TOVIEW_CLEAR_URL = 'https://api.bilibili.com/x/v2/history/toview/clear';
  var FAV_FOLDERS_URL = 'https://api.bilibili.com/x/v3/fav/folder/created/list-all';
  var FAV_RESOURCE_URL = 'https://api.bilibili.com/x/v3/fav/resource/list';
  var WEB_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

  function getHeader(headers, name) {
    if (!headers || typeof headers !== 'object') return '';
    var target = String(name).toLowerCase();
    for (var k in headers) {
      if (hasOwn(headers, k) && String(k).toLowerCase() === target) {
        var v = headers[k];
        if (Array.isArray(v)) v = v.join('; ');
        return v == null ? '' : String(v);
      }
    }
    return '';
  }

  function parseCookies(cookie) {
    var out = {};
    if (typeof cookie !== 'string' || !cookie) return out;
    var parts = cookie.split(';');
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      var eq = p.indexOf('=');
      if (eq <= 0) continue;
      var k = p.slice(0, eq).replace(/^\s+|\s+$/g, '');
      var v = p.slice(eq + 1).replace(/^\s+|\s+$/g, '');
      if (k && !hasOwn(out, k)) out[k] = v;
    }
    return out;
  }

  function loadAuth() {
    var out = { cookie: '', ua: '', csrf: '' };
    var raw = storeRead(AUTH_KEY);
    if (raw) {
      if (raw.charAt(0) === '{') {
        try {
          var obj = JSON.parse(raw);
          if (obj && typeof obj === 'object') {
            out.cookie = String(obj.cookie || '');
            out.ua = String(obj.ua || '');
          }
        } catch (e) { /* 旧格式按 Cookie 原文处理 */ }
      }
      if (!out.cookie && raw.charAt(0) !== '{') out.cookie = raw;
    }
    var cookies = parseCookies(out.cookie);
    out.csrf = cookies.bili_jct || '';
    return out;
  }

  /** 从经过 Loon 的请求里收集登录态（Cookie / UA），供管理页调用 B 站接口使用 */
  function rememberAuthFromRequest(request) {
    if (!request || typeof request !== 'object') return;
    var cookie = getHeader(request.headers, 'cookie');
    var ua = getHeader(request.headers, 'user-agent');
    if (!cookie && !ua) return;
    var auth = loadAuth();
    var dirty = false;
    if (cookie && cookie !== auth.cookie) { auth.cookie = cookie; dirty = true; }
    if (ua && /bili/i.test(ua) && ua !== auth.ua) { auth.ua = ua; dirty = true; }
    if (dirty) storeWrite(AUTH_KEY, JSON.stringify({ cookie: auth.cookie || '', ua: auth.ua || '' }));
  }

  function authHeaders(auth, appStyle) {
    var h = {
      'User-Agent': (auth && auth.ua) || (appStyle ? DEFAULT_APP_UA : WEB_UA),
      'Referer': 'https://www.bilibili.com/'
    };
    if (appStyle) h['app-key'] = 'iphone';
    else h['Origin'] = 'https://www.bilibili.com';
    if (auth && auth.cookie) h['Cookie'] = auth.cookie;
    return h;
  }

  function encodeForm(params) {
    var parts = [];
    if (!params || typeof params !== 'object') return '';
    for (var k in params) {
      if (!hasOwn(params, k) || params[k] === undefined || params[k] === null) continue;
      parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(String(params[k])));
    }
    return parts.join('&');
  }

  function parseJsonSafe(body) {
    if (body && typeof body === 'object') return body;
    if (typeof body !== 'string' || !body) return null;
    try { return JSON.parse(body); } catch (e) { return null; }
  }

  function apiCodeError(json) {
    if (!json || typeof json !== 'object') return '无响应';
    if (Number(json.code) === 0) return null;
    return (json.message || json.msg || '接口返回异常') + '（code=' + json.code + '）';
  }

  /** 调用 B 站接口（GET 或表单 POST）；callback(err, json) */
  function apiCall(http, method, url, auth, params, cb) {
    if (!http) { cb('网络组件不可用'); return; }
    var m = method === 'POST' ? 'post' : 'get';
    if (typeof http[m] !== 'function') { cb('网络组件不支持 ' + m); return; }
    var headers = authHeaders(auth, false);
    var opts = { url: url, headers: headers };
    if (m === 'post') {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      opts.body = encodeForm(params || {});
    }
    try {
      http[m](opts, function (err, resp, body) {
        if (err) { cb(String(err)); return; }
        var status = resp && (resp.status !== undefined ? resp.status : resp.statusCode);
        if (status !== undefined && status !== null && Number(status) !== 200) { cb('HTTP ' + status); return; }
        var json = parseJsonSafe(body);
        if (!json || typeof json !== 'object') { cb('接口返回不是 JSON'); return; }
        cb(null, json);
      });
    } catch (e) {
      cb(String(e && e.message ? e.message : e));
    }
  }

  function toSummary(item) {
    var it = item && typeof item === 'object' ? item : {};
    var ownerName = it.owner && typeof it.owner === 'object' ? (it.owner.name || '')
      : (it.ownerName || (typeof it.owner === 'string' ? it.owner : ''));
    return {
      aid: it.aid,
      bvid: it.bvid || '',
      title: it.title || '',
      ownerName: String(ownerName || ''),
      duration: toNumber(it.duration) || 0,
      progress: toNumber(it.progress) || 0,
      pubdate: toNumber(it.pubdate) || 0,
      videos: toNumber(it.videos) || 1
    };
  }

  function itemKey(item) {
    if (!item || typeof item !== 'object') return '';
    if (item.bvid) return 'bvid:' + item.bvid;
    if (item.aid !== undefined && item.aid !== null && item.aid !== '') return 'aid:' + item.aid;
    return '';
  }

  function isWatchedItem(item) {
    if (!item || typeof item !== 'object') return false;
    var p = toNumber(item.progress);
    return p !== null && p < 0;
  }

  function loadHistory() {
    var raw = storeRead(HISTORY_KEY);
    if (!raw) return [];
    try {
      var parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) { return []; }
  }

  function saveHistory(list) {
    storeWrite(HISTORY_KEY, JSON.stringify(Array.isArray(list) ? list.slice(0, HISTORY_LIMIT) : []));
  }

  function recordHistory(items, reason) {
    if (!items || !items.length) return;
    var arr = loadHistory();
    var now = Date.now();
    for (var i = 0; i < items.length; i++) {
      var s = items[i] && items[i].key ? items[i] : toSummary(items[i]);
      var key = itemKey(s);
      if (!key) continue;
      for (var j = arr.length - 1; j >= 0; j--) {
        if (arr[j] && (arr[j].key === key || itemKey(arr[j]) === key)) arr.splice(j, 1);
      }
      arr.unshift({
        key: key, aid: s.aid, bvid: s.bvid || '', title: s.title || '',
        ownerName: s.ownerName || '', duration: s.duration || 0, progress: s.progress,
        pubdate: s.pubdate || 0, removedAt: now, reason: reason || ''
      });
    }
    saveHistory(arr);
  }

  function removeHistoryKey(key) {
    if (!key) return;
    var arr = loadHistory();
    var kept = [];
    for (var i = 0; i < arr.length; i++) {
      if (!arr[i]) continue;
      if (arr[i].key === key || itemKey(arr[i]) === key) continue;
      kept.push(arr[i]);
    }
    saveHistory(kept);
  }

  function loadCacheItems() {
    var raw = storeRead(CACHE_KEY);
    if (!raw) return [];
    try {
      var obj = JSON.parse(raw);
      return obj && Array.isArray(obj.items) ? obj.items : [];
    } catch (e) { return []; }
  }

  function saveCache(items) {
    storeWrite(CACHE_KEY, JSON.stringify({ at: Date.now(), items: items || [] }));
  }

  function cacheRemoveKeys(keys) {
    if (!keys || !keys.length) return;
    var set = {};
    for (var i = 0; i < keys.length; i++) if (keys[i]) set[keys[i]] = true;
    var cur = loadCacheItems();
    var kept = [];
    for (var j = 0; j < cur.length; j++) {
      if (!set[itemKey(cur[j])]) kept.push(cur[j]);
    }
    saveCache(kept);
  }

  /** 列表完整（没有下一页）时缓存一份精简列表，供管理页快速展示与导出使用 */
  function saveCacheFromPayloadIfComplete(payload) {
    if (!payload || !payload.data || !Array.isArray(payload.data.list)) return;
    var d = payload.data;
    if (d.has_more && d.next_key) return;
    var items = [];
    for (var i = 0; i < d.list.length; i++) items.push(toSummary(d.list[i]));
    saveCache(items);
  }

  function autoRemoveEnabled() {
    return storeRead(AUTO_REMOVE_KEY) === '1';
  }

  /** 从列表响应里滤掉已看完（progress < 0）的条目，返回被移除的原始条目 */
  function filterWatchedFromPayload(payload, autoOn) {
    if (!autoOn || !payload || !payload.data || !Array.isArray(payload.data.list)) return [];
    var kept = [], removed = [];
    for (var i = 0; i < payload.data.list.length; i++) {
      var it = payload.data.list[i];
      if (isWatchedItem(it)) removed.push(it); else kept.push(it);
    }
    if (removed.length) payload.data.list = kept;
    return removed;
  }

  function deleteToview(http, auth, params, cb) {
    var p = { csrf: auth && auth.csrf };
    if (params) for (var k in params) if (hasOwn(params, k)) p[k] = params[k];
    apiCall(http, 'POST', TOVIEW_DEL_URL, auth, p, function (err, json) {
      if (err) { cb(err); return; }
      cb(apiCodeError(json));
    });
  }

  function addToview(http, auth, item, cb) {
    var p = { csrf: auth && auth.csrf };
    if (item && item.bvid) p.bvid = item.bvid;
    else if (item && item.aid !== undefined && item.aid !== null && item.aid !== '') p.aid = item.aid;
    else { cb('缺少 bvid/aid'); return; }
    apiCall(http, 'POST', TOVIEW_ADD_URL, auth, p, function (err, json) {
      if (err) { cb(err); return; }
      cb(apiCodeError(json));
    });
  }

  /** 顺序删除已看条目（每个删完再下一个），全部结束（含失败）后调用 callback */
  function runAutoRemoveDeletes(removed, callback) {
    var cb = callback || function () {};
    if (!removed || !removed.length) { cb(); return; }
    var http = (typeof $httpClient !== 'undefined') ? $httpClient : null;
    var auth = loadAuth();
    if (!http || !auth.csrf) {
      console.log(LOG_PREFIX + '自动移除：缺少登录态，仅从本次列表隐藏 ' + removed.length + ' 条（未从服务器移除）');
      cb();
      return;
    }
    var i = 0;
    function next() {
      if (i >= removed.length) { cb(); return; }
      var it = removed[i++];
      var params = {};
      if (it.aid !== undefined && it.aid !== null && it.aid !== '') params.aid = it.aid;
      else if (it.bvid) params.bvid = it.bvid;
      else { next(); return; }
      deleteToview(http, auth, params, function (err) {
        if (err) console.log(LOG_PREFIX + '自动移除失败 aid=' + it.aid + '：' + err);
        else console.log(LOG_PREFIX + '自动移除已看：' + (it.title || it.bvid || it.aid));
        next();
      });
    }
    next();
  }

  /**
   * 从已保存的请求地址向上游拉取完整稍后再看列表（自动翻完所有分页）。
   * callback(err, rawItems)。
   */
  function fetchFullList(http, auth, listUrl, cb) {
    if (!http || typeof http.get !== 'function') { cb('网络组件不可用'); return; }
    if (!listUrl) { cb('还没有同步到列表地址，请先在 App 打开一次「稍后再看」'); return; }
    var headers = authHeaders(auth, true);
    try {
      http.get({ url: listUrl, headers: headers }, function (err, resp, body) {
        if (err) { cb('请求失败: ' + err); return; }
        var status = resp && (resp.status !== undefined ? resp.status : resp.statusCode);
        if (status !== undefined && status !== null && Number(status) !== 200) { cb('HTTP ' + status); return; }
        var json = parseJsonSafe(body);
        if (!json || Number(json.code) !== 0 || !json.data || !Array.isArray(json.data.list)) {
          cb('列表接口返回异常' + (json && json.code !== undefined ? '（code=' + json.code + '）' : ''));
          return;
        }
        fetchAllWatchlaterPayload(json, listUrl, headers, function (opts, c) { http.get(opts, c); },
          function (err2, full, meta) {
            if (err2) { cb(err2); return; }
            if (!meta || !meta.complete) { cb('未取得全部分页'); return; }
            cb(null, full.data.list);
          });
      });
    } catch (e) {
      cb(String(e && e.message ? e.message : e));
    }
  }

  // ===== 「我的」页注入 =====

  function isMineUrl(url) {
    return typeof url === 'string' && MINE_URL_RE.test(url);
  }

  function isTabV2Url(url) {
    return typeof url === 'string' && TAB_V2_URL_RE.test(url);
  }

  function isToviewDeleteUrl(url) {
    return typeof url === 'string' && TOVIEW_DELS_RE.test(url);
  }

  function isToviewClearUrl(url) {
    return typeof url === 'string' && TOVIEW_CLEAR_RE.test(url);
  }

  function isToviewWriteUrl(url) {
    return isToviewDeleteUrl(url) || isToviewClearUrl(url);
  }

  function parseFormBody(text) {
    var out = {};
    if (typeof text !== 'string' || !text) return out;
    var parts = text.split('&');
    for (var i = 0; i < parts.length; i++) {
      if (!parts[i]) continue;
      var eq = parts[i].indexOf('=');
      var k = eq < 0 ? parts[i] : parts[i].slice(0, eq);
      var v = eq < 0 ? '' : parts[i].slice(eq + 1);
      try {
        k = decodeURIComponent(k.replace(/\+/g, ' '));
        v = decodeURIComponent(v.replace(/\+/g, ' '));
      } catch (e) {}
      out[k] = v;
    }
    return out;
  }

  function parseRequestParams(body) {
    if (body && typeof body === 'object') return body;
    if (typeof body !== 'string' || !body) return {};
    var trimmed = body.replace(/^\s+|\s+$/g, '');
    if (trimmed.charAt(0) === '{') {
      var json = parseJsonSafe(trimmed);
      if (json && typeof json === 'object') return json;
    }
    return parseFormBody(trimmed);
  }

  function collectDeleteAids(params) {
    var ids = [];
    function push(v) {
      if (v === undefined || v === null || v === '') return;
      if (Array.isArray(v)) {
        for (var i = 0; i < v.length; i++) push(v[i]);
        return;
      }
      var parts = String(v).split(',');
      for (var j = 0; j < parts.length; j++) {
        var p = parts[j].replace(/^\s+|\s+$/g, '');
        if (p && ids.indexOf(p) < 0) ids.push(p);
      }
    }
    push(params.resources);
    push(params.aid);
    push(params.aids);
    push(params.avid);
    push(params.aid_list);
    return ids;
  }

  /** 请求是否来自 iPad 版 B 站（App 的 UA 里带 model/iPad，兼容旧版带 iPad 的写法） */
  function isIpadBilibiliRequest(request) {
    if (!request || typeof request !== 'object') return false;
    var ua = getHeader(request.headers, 'user-agent');
    return /ipad/i.test(ua);
  }

  function isSettingsUrl(url) {
    return typeof url === 'string' && SETTINGS_URL_RE.test(url);
  }

  function isSettingsApiUrl(url) {
    return typeof url === 'string' && SETTINGS_API_URL_RE.test(url);
  }

  function buildEntryTitle(sortType) {
    // 固定入口名，不随当前排序方式变化
    return '稍后再看设置';
  }

  function buildSections(sortType) {
    var sections = JSON.parse(JSON.stringify(DEFAULT_SECTIONS));
    var entry = {
      id: ENTRY_ITEM_ID,
      title: buildEntryTitle(sortType),
      uri: SETTINGS_URI,
      icon: 'http://i0.hdslb.com/bfs/archive/63bb768caa02a68cb566a838f6f2415f0d1d02d6.png',
      common_op_item: {}
    };
    var more = null;
    for (var i = 0; i < sections.length; i++) {
      if (sections[i] && sections[i].title === '更多服务' && Array.isArray(sections[i].items)) {
        more = sections[i];
        break;
      }
    }
    if (!more) {
      more = { title: '更多服务', items: [], style: 2, button: {} };
      sections.push(more);
    }
    var items = [entry];
    for (var j = 0; j < more.items.length; j++) {
      if (more.items[j] && more.items[j].id !== ENTRY_ITEM_ID) items.push(more.items[j]);
    }
    more.items = items;
    return sections;
  }

  /** iPad「我的」页入口条目（结构与 ipad_more_sections 里的原始条目一致） */
  function buildIpadEntry(sortType) {
    return {
      id: ENTRY_ITEM_ID,
      title: buildEntryTitle(sortType),
      uri: SETTINGS_URI,
      icon: 'http://i0.hdslb.com/bfs/feed-admin/928ba9f559b02129e51993efc8afe95014edec94.png',
      mng_resource: { icon_id: 0, icon: '' },
      corner_pixel: 0,
      biz_type: 0
    };
  }

  /**
   * 处理「我的」页接口响应：
   * - 手机版：复刻“去广告”插件 mine jq 的清理逻辑，重建 sections_v2，
   *   并在“更多服务”首位插入“稍后再看设置”入口；
   * - iPad 版（/account/mine/ipad，响应带 ipad_* 字段）：保留原 ipad_* 数据结构，
   *   只在 ipad_more_sections 首位插入入口，绝不把 ipad_* 覆盖成手机版结构。
   */
  function applyMinePayload(payload, sortArg) {
    if (!payload || typeof payload !== 'object') {
      return { ok: false, reason: '响应不是 JSON 对象' };
    }
    if (payload.code !== undefined && Number(payload.code) !== 0) {
      return { ok: false, reason: '接口返回 code=' + payload.code };
    }
    var data = payload.data;
    if (!data || typeof data !== 'object') {
      return { ok: false, reason: '响应中没有 data' };
    }
    var sortType = normalizeSortType(readSortArgument(sortArg)) || DEFAULT_SORT;
    var isIpad = Array.isArray(data.ipad_sections) || Array.isArray(data.ipad_more_sections) ||
      Array.isArray(data.ipad_recommend_sections) || data.ipad_section_style !== undefined;
    if (isIpad) {
      var oldMore = Array.isArray(data.ipad_more_sections) ? data.ipad_more_sections : [];
      var newMore = [buildIpadEntry(sortType)];
      for (var n = 0; n < oldMore.length; n++) {
        if (oldMore[n] && oldMore[n].id !== ENTRY_ITEM_ID) newMore.push(oldMore[n]);
      }
      data.ipad_more_sections = newMore;
      return { ok: true, changed: true, sortType: sortType };
    }
    delete data.answer;
    delete data.live_tip;
    delete data.vip_section;
    delete data.vip_section_v2;
    delete data.modular_vip_section;
    data.vip_type = 2;
    if (data.vip && typeof data.vip === 'object' && Number(data.vip.status) === 0) {
      data.vip.status = 1;
      data.vip.type = 2;
      data.vip.due_date = 9005270400000;
      data.vip.role = 15;
    }
    data.sections_v2 = buildSections(sortType);
    return { ok: true, changed: true, sortType: sortType };
  }

  // ===== 设置页（Loon request script 本地响应） =====

  function htmlEscape(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /** 设置页内嵌在 App WebView 里执行的客户端脚本（字符串化后塞进 HTML） */
  function settingsPageClient() {
    var API = 'https://api.bilibili.com/__watchlater_sort__/api';
    var state = { autoRemove: false, exportTpl: '', exportItems: [], exportLoaded: false,
      manageLoaded: false, listItems: [], favItems: [], historyItems: [] };
    function $(id) { return document.getElementById(id); }
    function each(sel, fn) {
      var list = document.querySelectorAll(sel);
      for (var i = 0; i < list.length; i++) fn(list[i], i);
    }
    function esc(s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
        return c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;';
      });
    }
    function api(action, data, cb) {
      var body = {}, k;
      if (data) for (k in data) if (Object.prototype.hasOwnProperty.call(data, k)) body[k] = data[k];
      body.action = action;
      fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        .then(function (r) { return r.json(); })
        .then(function (j) { cb(null, j); })
        .catch(function (e) { cb(e || '网络错误'); });
    }
    function msg(id, text, bad) {
      var n = $(id); if (!n) return;
      n.textContent = text || ''; n.className = 'msg' + (bad ? ' bad' : '');
    }
    function fmtTime(sec) {
      sec = Math.floor(Number(sec) || 0);
      var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
      function p(n) { return (n < 10 ? '0' : '') + n; }
      return (h > 0 ? h + ':' : '') + p(m) + ':' + p(s);
    }
    function fmtStamp(ts) {
      var d = new Date(Number(ts) || 0);
      function p(n) { return (n < 10 ? '0' : '') + n; }
      return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
    }
    function switchTab(name) {
      each('.tab', function (b) { b.className = 'tab' + (b.getAttribute('data-tab') === name ? ' on' : ''); });
      each('.panel', function (p) { p.style.display = p.id === 'panel-' + name ? '' : 'none'; });
      if (name === 'manage' && !state.manageLoaded) loadList();
      if (name === 'history') loadHistory();
      if (name === 'export' && !state.exportLoaded) loadExport();
      if (name === 'batch') loadFolders();
    }
    each('.tab', function (b) {
      b.addEventListener('click', function () { switchTab(b.getAttribute('data-tab')); });
    });

    // ----- 状态 / 自动移除 -----
    function setAutoButton() {
      var b = $('btn-auto'); if (!b) return;
      b.textContent = state.autoRemove ? '已开启' : '已关闭';
      b.className = 'btn2' + (state.autoRemove ? ' on' : '');
    }
    function loadState() {
      api('state', null, function (err, j) {
        if (err || !j || !j.ok) return;
        state.autoRemove = !!j.autoRemove;
        state.exportTpl = j.exportTpl || '';
        setAutoButton();
        if (!j.hasAuth) msg('msg-manage', '还没同步到 B 站登录态：请先回到 App 打开一次「稍后再看」列表再回来。', true);
        else if (!j.hasCsrf) msg('msg-manage', '登录态不完整（缺少 bili_jct），请在 App 里重新打开本页面再试。', true);
      });
    }
    function toggleAuto() {
      api('setAutoRemove', { value: state.autoRemove ? '0' : '1' }, function (err, j) {
        if (err || !j || !j.ok) { msg('msg-manage', (j && j.error) || err || '设置失败', true); return; }
        state.autoRemove = !!j.autoRemove; setAutoButton();
        msg('msg-manage', state.autoRemove ? '已开启自动移除已看' : '已关闭自动移除已看', false);
      });
    }

    // ----- 管理 -----
    function renderList(items) {
      var box = $('list-box'); state.listItems = items || [];
      $('count-list').textContent = '共 ' + state.listItems.length + ' 条';
      if (!state.listItems.length) { box.innerHTML = '<div class="sub">列表为空</div>'; return; }
      var h = '';
      for (var i = 0; i < state.listItems.length; i++) {
        var it = state.listItems[i];
        var prog = it.progress < 0 ? '已看完' : (it.duration ? Math.min(100, Math.max(0, Math.round(it.progress / it.duration * 100))) + '%' : '');
        h += '<label class="item"><input type="checkbox" class="chk" data-aid="' + esc(it.aid) + '">' +
          '<span class="ititle">' + esc(it.title) + '</span><span class="isub">' + esc(it.ownerName || '') + ' · ' +
          fmtTime(it.duration) + (prog ? ' · ' + prog : '') + '</span>' +
          '<button class="btn2 tiny" data-remove-aid="' + esc(it.aid) + '">移除</button></label>';
      }
      box.innerHTML = h;
    }
    function loadList() {
      state.manageLoaded = true;
      $('list-box').innerHTML = '<div class="sub">正在加载…</div>';
      api('list', null, function (err, j) {
        if (err || !j || !j.ok) { $('list-box').innerHTML = ''; msg('msg-manage', (j && j.error) || err || '加载失败', true); return; }
        renderList(j.items);
      });
    }
    function removeAids(aids) {
      if (!aids.length) return;
      msg('msg-manage', '正在移除 ' + aids.length + ' 条…', false);
      api('remove', { aids: aids }, function (err, j) {
        if (err || !j || !j.ok) { msg('msg-manage', (j && j.error) || err || '移除失败', true); return; }
        msg('msg-manage', '已移除 ' + j.removed + ' 条' + (j.failed ? '，失败 ' + j.failed + ' 条' : ''), !!j.failed);
        loadList();
      });
    }
    $('btn-auto').addEventListener('click', toggleAuto);
    $('btn-reload-list').addEventListener('click', loadList);
    $('btn-remove-selected').addEventListener('click', function () {
      var aids = [];
      each('.chk', function (c) { if (c.checked) aids.push(c.getAttribute('data-aid')); });
      if (!aids.length) { msg('msg-manage', '先勾选要移除的视频', true); return; }
      if (confirm('确定移除选中的 ' + aids.length + ' 条？')) removeAids(aids);
    });
    $('list-box').addEventListener('click', function (e) {
      var t = e.target;
      if (t && t.getAttribute && t.getAttribute('data-remove-aid') !== null && t.getAttribute('data-remove-aid') !== '') {
        var aid = t.getAttribute('data-remove-aid');
        if (confirm('确定从稍后再看移除这一条？')) removeAids([aid]);
      }
    });
    $('btn-remove-watched').addEventListener('click', function () {
      if (!confirm('确定移除所有已看完的视频？')) return;
      msg('msg-manage', '正在移除已看完…', false);
      api('removeWatched', null, function (err, j) {
        if (err || !j || !j.ok) { msg('msg-manage', (j && j.error) || err || '操作失败', true); return; }
        msg('msg-manage', j.removed > 0 ? ('已移除已看完 ' + j.removed + ' 条') : (j.message || '没有已看完的视频'), false);
        loadList();
      });
    });
    $('btn-clear-all').addEventListener('click', function () {
      if (!confirm('确定清空稍后再看全部内容？可在「移除记录」里逐条恢复。')) return;
      msg('msg-manage', '正在清空…', false);
      api('clearAll', null, function (err, j) {
        if (err || !j || !j.ok) { msg('msg-manage', (j && j.error) || err || '操作失败', true); return; }
        msg('msg-manage', '已清空 ' + j.removed + ' 条，可在「移除记录」里恢复', false);
        loadList();
      });
    });

    // ----- 导出 -----
    function applyTpl(tpl, it) {
      return String(tpl).replace(/\$\{ITEM\.([A-Za-z0-9_.]+)\}/g, function (m, path) {
        if (path === 'owner.name' || path === 'ownerName' || path === 'owner') return it.ownerName || '';
        if (path === 'bvid' || path === 'title' || path === 'aid' || path === 'duration' || path === 'pubdate' || path === 'progress') {
          return String(it[path] == null ? '' : it[path]);
        }
        return '';
      });
    }
    function renderExport() {
      var tpl = $('tpl-input').value || state.exportTpl;
      var mode = $('export-mode').value;
      var items = state.exportItems || [];
      if (mode === 'json') { $('export-out').value = JSON.stringify(items, null, 2); return; }
      var lines = [];
      for (var i = 0; i < items.length; i++) lines.push(applyTpl(tpl, items[i]));
      $('export-out').value = lines.join('\n');
    }
    function loadExport() {
      state.exportLoaded = true;
      msg('msg-export', '正在读取完整列表…', false);
      api('export', null, function (err, j) {
        if (err || !j || !j.ok) { msg('msg-export', (j && j.error) || err || '导出失败', true); return; }
        state.exportItems = j.items || [];
        state.exportTpl = j.template || '';
        $('tpl-input').value = state.exportTpl;
        renderExport();
        msg('msg-export', '共 ' + state.exportItems.length + ' 条' + (j.fromCache ? '（来自本地缓存）' : ''), false);
      });
    }
    $('btn-export').addEventListener('click', function () {
      if (!state.exportLoaded) loadExport(); else renderExport();
    });
    $('export-mode').addEventListener('change', renderExport);
    $('btn-save-tpl').addEventListener('click', function () {
      api('saveTpl', { template: $('tpl-input').value }, function (err, j) {
        if (err || !j || !j.ok) { msg('msg-export', (j && j.error) || err || '保存失败', true); return; }
        state.exportTpl = j.template; $('tpl-input').value = j.template;
        msg('msg-export', '模板已保存', false);
      });
    });
    $('btn-copy').addEventListener('click', function () {
      var ta = $('export-out');
      ta.focus(); ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      if (!ok && navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(ta.value).then(function () { msg('msg-export', '已复制', false); }, function () { msg('msg-export', '复制失败，请长按文本框手动复制', true); });
        return;
      }
      msg('msg-export', ok ? '已复制' : '复制失败，请长按文本框手动复制', !ok);
    });

    // ----- 批量添加 -----
    function loadFolders() {
      var sel = $('fav-select');
      api('favFolders', null, function (err, j) {
        if (err || !j || !j.ok) { msg('msg-batch', (j && j.error) || err || '收藏夹加载失败', true); return; }
        var h = '<option value="">选择收藏夹（' + (j.folders || []).length + ' 个）</option>';
        for (var i = 0; i < j.folders.length; i++) {
          var f = j.folders[i];
          h += '<option value="' + esc(f.id) + '">' + esc(f.title) + '（' + (f.media_count || 0) + '）</option>';
        }
        sel.innerHTML = h;
      });
    }
    function renderFav() {
      var box = $('fav-box'); var kw = ($('fav-filter').value || '').replace(/^\s+|\s+$/g, '').toLowerCase();
      var h = '', shown = 0;
      for (var i = 0; i < state.favItems.length; i++) {
        var it = state.favItems[i];
        if (kw && String(it.title || '').toLowerCase().indexOf(kw) < 0) continue;
        shown++;
        h += '<label class="item"><input type="checkbox" class="favchk" data-row="' + i + '">' +
          '<span class="ititle">' + esc(it.title) + '</span><span class="isub">' + esc(it.ownerName || '') + '</span></label>';
      }
      box.innerHTML = h || '<div class="sub">没有视频</div>';
      $('fav-count').textContent = '显示 ' + shown + ' / 共 ' + state.favItems.length + ' 条';
    }
    $('btn-fav-load').addEventListener('click', function () {
      var id = $('fav-select').value;
      if (!id) { msg('msg-batch', '先选择收藏夹', true); return; }
      msg('msg-batch', '正在读取收藏夹视频…', false);
      api('favItems', { mediaId: id }, function (err, j) {
        if (err || !j || !j.ok) { msg('msg-batch', (j && j.error) || err || '读取失败', true); return; }
        state.favItems = j.items || [];
        renderFav();
        msg('msg-batch', '共 ' + state.favItems.length + ' 条' + (j.partial ? '（仅读取了前 25 页）' : ''), false);
      });
    });
    $('fav-filter').addEventListener('input', renderFav);
    $('btn-fav-add').addEventListener('click', function () {
      var items = [];
      each('.favchk', function (c) {
        if (c.checked) {
          var it = state.favItems[Number(c.getAttribute('data-row'))];
          if (it) items.push({ bvid: it.bvid, aid: it.aid, title: it.title });
        }
      });
      if (!items.length) { msg('msg-batch', '先勾选要添加的视频', true); return; }
      msg('msg-batch', '正在添加 ' + items.length + ' 条…', false);
      api('add', { items: items }, function (err, j) {
        if (err || !j || !j.ok) { msg('msg-batch', (j && j.error) || err || '添加失败', true); return; }
        msg('msg-batch', '已添加 ' + j.added + ' 条' + (j.failed ? '，失败 ' + j.failed + ' 条' : ''), !!j.failed);
      });
    });
    function extractBvids(text) {
      var re = /bv[0-9A-Za-z]{10}/ig, out = [], seen = {}, m;
      while ((m = re.exec(String(text || '')))) {
        var v = 'BV' + m[0].slice(2);
        if (!seen[v]) { seen[v] = true; out.push(v); }
      }
      return out;
    }
    $('btn-text-parse').addEventListener('click', function () {
      var ids = extractBvids($('bvtxt').value);
      $('bv-preview').textContent = ids.length ? ('提取到 ' + ids.length + ' 个 BV 号：' + ids.join(' ')) : '没有提取到 BV 号';
    });
    $('btn-text-add').addEventListener('click', function () {
      var ids = extractBvids($('bvtxt').value);
      if (!ids.length) { msg('msg-batch', '没有提取到 BV 号', true); return; }
      var items = [];
      for (var i = 0; i < ids.length; i++) items.push({ bvid: ids[i] });
      msg('msg-batch', '正在添加 ' + items.length + ' 条…', false);
      api('add', { items: items }, function (err, j) {
        if (err || !j || !j.ok) { msg('msg-batch', (j && j.error) || err || '添加失败', true); return; }
        msg('msg-batch', '已添加 ' + j.added + ' 条' + (j.failed ? '，失败 ' + j.failed + ' 条' : ''), !!j.failed);
      });
    });

    // ----- 移除记录 -----
    function renderHistory(items) {
      var box = $('history-box'); state.historyItems = items || [];
      $('count-history').textContent = '共 ' + state.historyItems.length + ' 条';
      if (!state.historyItems.length) { box.innerHTML = '<div class="sub">暂无移除记录</div>'; return; }
      var h = '';
      for (var i = 0; i < state.historyItems.length; i++) {
        var it = state.historyItems[i];
        var title = it.title || it.bvid || ('av' + (it.aid === undefined || it.aid === null ? '' : it.aid));
        var jump = '';
        if (it.bvid) jump = 'bilibili://video/' + encodeURIComponent(it.bvid);
        else if (it.aid !== undefined && it.aid !== null && it.aid !== '') jump = 'bilibili://video/av' + encodeURIComponent(String(it.aid));
        h += '<div class="item hist-item"><div class="hist-main">' +
          (jump ? '<a class="ititle hist-title" href="' + esc(jump) + '" title="点击跳转到视频">' + esc(title) + '</a>'
                : '<span class="ititle">' + esc(title) + '</span>') +
          '<span class="isub">' + fmtStamp(it.removedAt) + (it.reason ? ' · ' + esc(it.reason) : '') + '</span>' +
          '</div><div class="hist-actions">' +
          (jump ? '<a class="btn2 tiny hist-jump" href="' + esc(jump) + '">看视频</a>' : '') +
          '<button class="btn2 tiny" data-restore="' + i + '">加回稍后再看</button>' +
          '<button class="btn2 tiny danger" data-del="' + i + '">删除</button>' +
          '</div></div>';
      }
      box.innerHTML = h;
    }
    function loadHistory() {
      api('history', null, function (err, j) {
        if (err || !j || !j.ok) { msg('msg-history', (j && j.error) || err || '加载失败', true); return; }
        renderHistory(j.items);
      });
    }
    function restoreItems(items) {
      if (!items.length) return;
      msg('msg-history', '正在加回稍后再看 ' + items.length + ' 条…', false);
      api('restore', { items: items }, function (err, j) {
        if (err || !j || !j.ok) { msg('msg-history', (j && j.error) || err || '加回失败', true); return; }
        msg('msg-history', '已加回稍后再看 ' + j.restored + ' 条' + (j.failed ? '，失败 ' + j.failed + ' 条' : ''), !!j.failed);
        loadHistory();
      });
    }
    $('history-box').addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.getAttribute) return;
      if (t.getAttribute('data-restore') !== null) {
        var it = state.historyItems[Number(t.getAttribute('data-restore'))];
        if (it) restoreItems([{ key: it.key, bvid: it.bvid, aid: it.aid, title: it.title }]);
        return;
      }
      if (t.getAttribute('data-del') !== null) {
        var di = Number(t.getAttribute('data-del'));
        var dit = state.historyItems[di];
        if (!dit) return;
        if (!confirm('确定删除这条移除记录？（不会影响稍后再看列表）')) return;
        api('delHistory', { key: dit.key }, function (err, j) {
          if (err || !j || !j.ok) { msg('msg-history', (j && j.error) || err || '删除失败', true); return; }
          loadHistory();
          msg('msg-history', '已删除该条记录', false);
        });
      }
    });
    $('btn-restore-all').addEventListener('click', function () {
      var items = [];
      for (var i = 0; i < state.historyItems.length; i++) {
        var it = state.historyItems[i];
        items.push({ key: it.key, bvid: it.bvid, aid: it.aid, title: it.title });
      }
      if (!items.length) { msg('msg-history', '没有可加回的记录', true); return; }
      if (confirm('确定把全部 ' + items.length + ' 条加回稍后再看？')) restoreItems(items);
    });
    $('btn-clear-history').addEventListener('click', function () {
      if (!confirm('确定清空移除记录？（不会影响稍后再看列表）')) return;
      api('clearHistory', null, function (err, j) {
        if (err || !j || !j.ok) { msg('msg-history', (j && j.error) || err || '操作失败', true); return; }
        renderHistory([]);
        msg('msg-history', '记录已清空', false);
      });
    });

    loadState();
  }

  function buildSettingsHtml(effectiveSort, sourceLabel) {
    var html = '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<title>稍后再看设置</title><style>' +
      'body{font-family:-apple-system,"PingFang SC",sans-serif;background:#f6f7f9;color:#18191c;margin:0;padding:14px 14px 40px;}' +
      'h1{font-size:22px;margin:6px 0 4px;}p.lead{color:#61666d;font-size:13px;line-height:1.6;margin:4px 0 0;}' +
      '.now{background:#fff;border-radius:12px;padding:12px 14px;margin:12px 0;font-size:14px;line-height:1.7;}' +
      '.now b{color:#fb7299;}.src{color:#9499a0;font-size:12px;}' +
      '.tabs{display:flex;gap:6px;overflow-x:auto;margin:10px 0;}' +
      '.tab{flex:1 0 auto;padding:9px 10px;border-radius:10px;border:1px solid #e3e5e7;background:#fff;color:#61666d;font-size:14px;}' +
      '.tab.on{background:#fb7299;color:#fff;border-color:#fb7299;font-weight:600;}' +
      '.grid{display:grid;grid-template-columns:repeat(2,1fr);gap:10px;}' +
      'a.btn{display:block;text-align:center;padding:13px 8px;background:#fff;border-radius:12px;color:#18191c;' +
      'text-decoration:none;font-size:16px;border:1px solid #e3e5e7;}' +
      'a.btn.on{background:#fb7299;color:#fff;border-color:#fb7299;font-weight:600;}' +
      'a.reset{display:block;text-align:center;padding:12px;margin-top:12px;background:#fff;border-radius:12px;color:#61666d;text-decoration:none;font-size:15px;}' +
      'small{display:block;color:#9499a0;margin-top:14px;font-size:12px;line-height:1.7;}' +
      '.card{background:#fff;border-radius:12px;padding:12px 14px;margin:10px 0;}' +
      '.rowline{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:8px;}' +
      '.sub{color:#9499a0;font-size:12px;line-height:1.6;}' +
      '.btns{display:flex;flex-wrap:wrap;gap:8px;margin:8px 0;align-items:center;}' +
      '.btn2{padding:9px 12px;border-radius:10px;border:1px solid #e3e5e7;background:#fff;color:#18191c;font-size:14px;}' +
      '.btn2.on{background:#fb7299;color:#fff;border-color:#fb7299;}' +
      '.btn2.danger{color:#f25d8e;}' +
      '.btn2.tiny{padding:4px 8px;font-size:12px;margin-left:auto;flex:0 0 auto;}' +
      '.input{width:100%;box-sizing:border-box;padding:9px 10px;border-radius:10px;border:1px solid #e3e5e7;font-size:14px;background:#fff;color:#18191c;}' +
      'select.input{width:auto;max-width:100%;}' +
      '.textarea{width:100%;box-sizing:border-box;padding:9px 10px;border-radius:10px;border:1px solid #e3e5e7;font-size:13px;background:#fff;color:#18191c;margin-top:6px;font-family:ui-monospace,Menlo,monospace;}' +
      '.msg{font-size:13px;color:#2b8a3e;margin:6px 0;min-height:18px;}' +
      '.msg.bad{color:#d9304f;}' +
      '.items{margin-top:6px;}' +
      '.item{display:flex;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid #f1f2f3;font-size:14px;}' +
      '.item input{margin:0;flex:0 0 auto;}' +
      '.ititle{flex:1 1 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}' +
      '.isub{color:#9499a0;font-size:11px;flex:0 0 auto;max-width:38%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}' +
      '.hist-item{flex-direction:column;align-items:stretch;gap:6px;}' +
      '.hist-main{display:flex;align-items:center;gap:8px;min-width:0;}' +
      '.hist-actions{display:flex;align-items:center;justify-content:flex-end;gap:8px;}' +
      '.hist-actions .btn2.tiny{margin-left:0;}' +
      '.hist-title{color:#008ac5;text-decoration:none;}' +
      'a.btn2{text-decoration:none;display:inline-flex;align-items:center;}' +
      '</style></head><body><h1>稍后再看设置</h1>' +
      '<p class="lead">排序立即生效；管理、导出、批量添加与移除记录都在这里操作。</p>' +
      '<div class="now">当前生效：<b>' + htmlEscape(SORT_LABEL[effectiveSort] || effectiveSort) + '</b>' +
      '<br><span class="src">来源：' + htmlEscape(sourceLabel) + '</span></div>' +
      '<div class="tabs">' +
      '<button class="tab on" data-tab="sort">排序</button>' +
      '<button class="tab" data-tab="manage">管理</button>' +
      '<button class="tab" data-tab="export">导出</button>' +
      '<button class="tab" data-tab="batch">批量添加</button>' +
      '<button class="tab" data-tab="history">移除记录</button>' +
      '</div>' +
      '<div id="panel-sort" class="panel"><div class="grid">';
    for (var i = 0; i < SORT_ORDER.length; i++) {
      var key = SORT_ORDER[i];
      var cls = key === effectiveSort ? 'btn on' : 'btn';
      html += '<a class="' + cls + '" href="' + SETTINGS_URI + '?sort=' + encodeURIComponent(key) + '">' +
        htmlEscape(SORT_LABEL[key] || key) + '</a>';
    }
    html += '</div><a class="reset" href="' + SETTINGS_URI + '?sort=__reset__">恢复跟随插件参数</a>' +
      '<small>「默认」= 添加顺序；带 ↓ 表示倒序。设置保存在本机 Loon 持久化存储，重启 VPN 不丢失；' +
      '脚本排序规则与原版 BilibiliWatchlaterPlus 油猴脚本一致。切换设置后回到 App 重新进入「稍后再看」生效。</small></div>' +
      '<div id="panel-manage" class="panel" style="display:none">' +
      '<div class="card"><div class="rowline"><div><b>自动移除已看</b><div class="sub">打开稍后再看列表时，已看完（进度 100%）的视频会自动从列表中移除并记入「移除记录」。</div></div>' +
      '<button id="btn-auto" class="btn2">…</button></div></div>' +
      '<div class="card"><div class="rowline"><b>批量操作</b></div><div class="btns">' +
      '<button id="btn-remove-watched" class="btn2">移除已看完</button>' +
      '<button id="btn-clear-all" class="btn2 danger">清空稍后再看</button>' +
      '<button id="btn-reload-list" class="btn2">刷新列表</button></div>' +
      '<div id="msg-manage" class="msg"></div></div>' +
      '<div class="card"><div class="rowline"><b>稍后再看列表</b><span id="count-list" class="sub"></span></div>' +
      '<div id="list-box" class="items"><div class="sub">切到本页自动加载…</div></div>' +
      '<div class="btns"><button id="btn-remove-selected" class="btn2 danger">移除选中</button></div></div></div>' +
      '<div id="panel-export" class="panel" style="display:none">' +
      '<div class="card"><div class="sub">导出模板（每行一条，可用 ${ITEM.bvid} ${ITEM.title} ${ITEM.aid} ${ITEM.owner.name} ${ITEM.duration} ${ITEM.pubdate} ${ITEM.progress}）</div>' +
      '<input id="tpl-input" class="input" type="text" style="margin-top:6px">' +
      '<div class="btns"><button id="btn-save-tpl" class="btn2">保存模板</button>' +
      '<select id="export-mode" class="input"><option value="tpl">按模板</option><option value="json">JSON</option></select>' +
      '<button id="btn-export" class="btn2">重新生成</button><button id="btn-copy" class="btn2">复制</button></div>' +
      '<div id="msg-export" class="msg"></div>' +
      '<textarea id="export-out" class="textarea" rows="10" readonly></textarea></div></div>' +
      '<div id="panel-batch" class="panel" style="display:none">' +
      '<div class="card"><b>从收藏夹添加</b>' +
      '<div class="btns"><select id="fav-select" class="input"><option value="">加载收藏夹…</option></select>' +
      '<button id="btn-fav-load" class="btn2">加载视频</button></div>' +
      '<div id="msg-batch" class="msg"></div>' +
      '<input id="fav-filter" class="input" type="text" placeholder="按标题关键字筛选">' +
      '<div id="fav-box" class="items"></div>' +
      '<div class="btns"><button id="btn-fav-add" class="btn2">添加选中</button><span id="fav-count" class="sub"></span></div></div>' +
      '<div class="card"><b>从文本添加</b>' +
      '<div class="sub">粘贴含 BV 号的文本或 BV 号列表，自动提取并加入稍后再看</div>' +
      '<textarea id="bvtxt" class="textarea" rows="4" placeholder="BV1xx411c7mD ..."></textarea>' +
      '<div class="btns"><button id="btn-text-add" class="btn2">提取并添加</button><button id="btn-text-parse" class="btn2">仅提取</button></div>' +
      '<div id="bv-preview" class="sub"></div></div></div>' +
      '<div id="panel-history" class="panel" style="display:none">' +
      '<div class="card"><div class="rowline"><b>移除记录</b><span id="count-history" class="sub"></span></div>' +
      '<div id="msg-history" class="msg"></div>' +
      '<div id="history-box" class="items"><div class="sub">切到本页自动加载…</div></div>' +
      '<div class="btns"><button id="btn-restore-all" class="btn2">全部加回稍后再看</button>' +
      '<button id="btn-clear-history" class="btn2 danger">清空记录</button></div></div></div>' +
      '<script>(' + settingsPageClient.toString() + ')();</script></body></html>';
    return html;
  }

  function sendSettingsJson(done, obj) {
    done({
      response: {
        status: 200,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
        body: JSON.stringify(obj)
      }
    });
  }

  /** 设置页内部的本地 API（POST JSON body：{action:...}），请求阶段直接本地响应 */
  function handleSettingsApiRequest(done, sortArg, httpClient, request) {
    var req = request || (typeof $request !== 'undefined' ? $request : null);
    rememberAuthFromRequest(req);
    var http = httpClient || (typeof $httpClient !== 'undefined' ? $httpClient : null);
    var payload = parseJsonSafe(req && req.body) || {};
    var action = String(payload.action || '');
    var auth = loadAuth();
    var finished = false;
    function finish(obj) { if (finished) return; finished = true; sendSettingsJson(done, obj); }
    function fail(text) { finish({ ok: false, error: text }); }
    if (!http && action !== 'state' && action !== 'history' && action !== 'delHistory' && action !== 'clearHistory' && action !== 'setAutoRemove' && action !== 'saveTpl') {
      fail('网络组件不可用');
      return;
    }
    var listUrl = storeRead(LIST_URL_KEY);
    var eff = resolveSortType(sortArg);
    if (action === 'state') {
      finish({
        ok: true, sort: eff.sortType, sortLabel: SORT_LABEL[eff.sortType] || eff.sortType, sortSource: eff.source,
        autoRemove: autoRemoveEnabled(), hasAuth: !!auth.cookie, hasCsrf: !!auth.csrf,
        exportTpl: storeRead(EXPORT_TPL_KEY) || DEFAULT_EXPORT_TPL
      });
      return;
    }
    if (action === 'list') {
      fetchFullList(http, auth, listUrl, function (err, items) {
        if (err) { fail(err); return; }
        saveCache(items.map(toSummary));
        var sorted = sortWatchlaterList(items, eff.sortType).map(toSummary);
        finish({ ok: true, items: sorted, total: sorted.length });
      });
      return;
    }
    if (action === 'removeWatched') {
      if (!auth.csrf) { fail('缺少登录态（bili_jct），请先回到 App 打开一次「稍后再看」或本页面后再试'); return; }
      fetchFullList(http, auth, listUrl, function (err, items) {
        if (err) { fail(err); return; }
        var watched = [];
        for (var i = 0; i < items.length; i++) if (isWatchedItem(items[i])) watched.push(items[i]);
        if (!watched.length) { finish({ ok: true, removed: 0, message: '没有已看完的视频' }); return; }
        apiCall(http, 'POST', TOVIEW_DEL_URL, auth, { csrf: auth.csrf, viewed: 'true' }, function (err2, json) {
          if (err2) { fail(err2); return; }
          var e = apiCodeError(json);
          if (e) { fail(e); return; }
          var sums = watched.map(toSummary);
          recordHistory(sums, '移除已看完');
          cacheRemoveKeys(sums.map(itemKey));
          finish({ ok: true, removed: watched.length });
        });
      });
      return;
    }
    if (action === 'clearAll') {
      if (!auth.csrf) { fail('缺少登录态（bili_jct），请先回到 App 打开一次「稍后再看」或本页面后再试'); return; }
      fetchFullList(http, auth, listUrl, function (err, items) {
        if (err) { fail(err); return; }
        apiCall(http, 'POST', TOVIEW_CLEAR_URL, auth, { csrf: auth.csrf }, function (err2, json) {
          if (err2) { fail(err2); return; }
          var e = apiCodeError(json);
          if (e) { fail(e); return; }
          recordHistory(items.map(toSummary), '清空稍后再看');
          saveCache([]);
          finish({ ok: true, removed: items.length });
        });
      });
      return;
    }
    if (action === 'remove') {
      var aids = [];
      if (Array.isArray(payload.aids)) for (var ai = 0; ai < payload.aids.length; ai++) aids.push(String(payload.aids[ai]));
      if (!aids.length) { fail('没有选中条目'); return; }
      if (!auth.csrf) { fail('缺少登录态（bili_jct），请先回到 App 打开一次「稍后再看」或本页面后再试'); return; }
      fetchFullList(http, auth, listUrl, function (err, items) {
        var byAid = {};
        if (!err && items) {
          for (var i = 0; i < items.length; i++) {
            if (items[i] && items[i].aid !== undefined && items[i].aid !== null) byAid[String(items[i].aid)] = items[i];
          }
        }
        var removed = [], failedCount = 0, idx = 0;
        function next() {
          if (idx >= aids.length) {
            var sums = removed.map(toSummary);
            recordHistory(sums, '手动移除');
            cacheRemoveKeys(sums.map(itemKey));
            finish({ ok: true, removed: removed.length, failed: failedCount });
            return;
          }
          var aid = aids[idx++];
          deleteToview(http, auth, { aid: aid }, function (e2) {
            if (e2) failedCount++; else removed.push(byAid[aid] || { aid: aid });
            next();
          });
        }
        next();
      });
      return;
    }
    if (action === 'history') {
      finish({ ok: true, items: loadHistory() });
      return;
    }
    if (action === 'delHistory') {
      var hkey = payload.key ? String(payload.key) : itemKey(payload);
      if (!hkey) { fail('缺少记录标识'); return; }
      removeHistoryKey(hkey);
      finish({ ok: true });
      return;
    }
    if (action === 'clearHistory') {
      saveHistory([]);
      finish({ ok: true });
      return;
    }
    if (action === 'restore') {
      var ritems = Array.isArray(payload.items) ? payload.items : [];
      if (!ritems.length) { fail('没有要恢复的记录'); return; }
      if (!auth.csrf) { fail('缺少登录态（bili_jct），请先回到 App 打开一次「稍后再看」或本页面后再试'); return; }
      var restored = 0, rfailed = 0, ri = 0;
      function rnext() {
        if (ri >= ritems.length) { finish({ ok: true, restored: restored, failed: rfailed }); return; }
        var it = ritems[ri++];
        addToview(http, auth, it, function (e2) {
          if (e2) rfailed++;
          else { restored++; removeHistoryKey(it.key || itemKey(it)); }
          rnext();
        });
      }
      rnext();
      return;
    }
    if (action === 'setAutoRemove') {
      var v = String(payload.value) === '1' ? '1' : '0';
      storeWrite(AUTO_REMOVE_KEY, v);
      finish({ ok: true, autoRemove: v === '1' });
      return;
    }
    if (action === 'export') {
      fetchFullList(http, auth, listUrl, function (err, items) {
        if (err) {
          var cached = loadCacheItems();
          if (cached.length) {
            finish({ ok: true, items: cached, template: storeRead(EXPORT_TPL_KEY) || DEFAULT_EXPORT_TPL, fromCache: true });
          } else fail(err);
          return;
        }
        var sums = sortWatchlaterList(items, eff.sortType).map(toSummary);
        saveCache(sums);
        finish({ ok: true, items: sums, template: storeRead(EXPORT_TPL_KEY) || DEFAULT_EXPORT_TPL });
      });
      return;
    }
    if (action === 'saveTpl') {
      var tpl = payload.template == null ? '' : String(payload.template);
      if (tpl.length > 500) { fail('模板过长（最多 500 字符）'); return; }
      if (!tpl) tpl = DEFAULT_EXPORT_TPL;
      storeWrite(EXPORT_TPL_KEY, tpl);
      finish({ ok: true, template: tpl });
      return;
    }
    if (action === 'favFolders') {
      var uid = parseCookies(auth.cookie).DedeUserID || '';
      if (!uid) { fail('未获取到登录 Cookie（DedeUserID），请先回到 App 打开一次「稍后再看」或本页面后再试'); return; }
      apiCall(http, 'GET', FAV_FOLDERS_URL + '?up_mid=' + encodeURIComponent(uid), auth, null, function (err, json) {
        if (err) { fail(err); return; }
        var e = apiCodeError(json);
        if (e) { fail(e); return; }
        var list = (json.data && json.data.list) || [], folders = [];
        for (var i = 0; i < list.length; i++) {
          folders.push({ id: list[i].id, title: list[i].title || '', media_count: list[i].media_count || 0 });
        }
        finish({ ok: true, folders: folders });
      });
      return;
    }
    if (action === 'favItems') {
      var mediaId = String(payload.mediaId || '');
      if (!mediaId) { fail('缺少收藏夹 ID'); return; }
      if (!auth.cookie) { fail('缺少登录 Cookie，请先回到 App 打开一次「稍后再看」或本页面后再试'); return; }
      var fout = [], pn = 1, MAXP = 25;
      function fstep() {
        if (pn > MAXP) { finish({ ok: true, items: fout, partial: true }); return; }
        var url = FAV_RESOURCE_URL + '?media_id=' + encodeURIComponent(mediaId) + '&pn=' + pn +
          '&ps=20&platform=web&order=mctime&desc=1';
        apiCall(http, 'GET', url, auth, null, function (err, json) {
          if (err) { if (pn === 1) fail(err); else finish({ ok: true, items: fout, partial: true }); return; }
          var e = apiCodeError(json);
          if (e) { if (pn === 1) fail(e); else finish({ ok: true, items: fout, partial: true }); return; }
          var data = json.data || {};
          var medias = Array.isArray(data.medias) ? data.medias : [];
          for (var i = 0; i < medias.length; i++) {
            var m = medias[i];
            fout.push({ aid: m.aid, bvid: m.bvid || '', title: m.title || '',
              ownerName: m.upper && m.upper.name ? m.upper.name : '' });
          }
          pn++;
          if (data.has_more) fstep(); else finish({ ok: true, items: fout });
        });
      }
      fstep();
      return;
    }
    if (action === 'add') {
      var aitems = Array.isArray(payload.items) ? payload.items : [];
      if (!aitems.length) { fail('没有选中要添加的视频'); return; }
      if (!auth.csrf) { fail('缺少登录态（bili_jct），请先回到 App 打开一次「稍后再看」或本页面后再试'); return; }
      var added = 0, afailed = 0, afails = [], aIdx = 0;
      function anext() {
        if (aIdx >= aitems.length) { finish({ ok: true, added: added, failed: afailed, failures: afails }); return; }
        var it = aitems[aIdx++];
        addToview(http, auth, it, function (e2) {
          if (e2) { afailed++; afails.push((it && (it.title || it.bvid || it.aid)) + '：' + e2); }
          else added++;
          if (typeof setTimeout === 'function') setTimeout(anext, 300); else anext();
        });
      }
      anext();
      return;
    }
    fail('未知操作: ' + action);
  }

  function handleSettingsRequest(done, sortArg, httpClient, request) {
    var req = (request || (typeof $request !== 'undefined' ? $request : null));
    var url = req && typeof req.url === 'string' ? req.url : '';
    if (isSettingsApiUrl(url)) { handleSettingsApiRequest(done, sortArg, httpClient, req); return; }
    rememberAuthFromRequest(req);
    var query = parseQuery(url);
    var action = query.sort;
    if (typeof action === 'string' && action !== '') {
      if (action === '__reset__' || action.toLowerCase() === 'reset') {
        writeStoredSort('');
      } else {
        var normalized = normalizeSortType(action);
        if (normalized) writeStoredSort(normalized);
      }
    }
    var rawArg = (sortArg !== undefined) ? sortArg : ((typeof $argument !== 'undefined') ? $argument : null);
    var stored = normalizeSortType(readStoredSort());
    var argSort = normalizeSortType(readSortArgument(rawArg));
    var effective = stored || argSort || DEFAULT_SORT;
    var source = stored ? '已自定义（保存在本机 Loon 持久化存储）'
      : (argSort ? '跟随插件参数（可在 Loon 插件设置里修改）' : '默认（添加顺序）');
    done({
      response: {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
        body: buildSettingsHtml(effective, source)
      }
    });
  }

  // ===== 「我的」页请求脚本：自己向上游取原始 mine 数据，注入入口后直接本地响应 =====
  // 背景：去广告插件的 Response Body Rewrite 会重写 mine 的 sections_v2；Loon 规定
  // Response Body Rewrite 命中时 Response Script 不执行，去广告 jq 又会覆盖 sections_v2。
  // 因此改为 request 阶段由脚本拉取原始响应、复刻去广告清理并注入入口，直接返回给 App，
  // 不进入 response 阶段，既不被去广告覆盖，也不需要把 URL 改写成 %6dine。

  function handleMineRequest(done, sortArg, httpClient, request) {
    var req = request || (typeof $request !== 'undefined' ? $request : null);
    if (!req || typeof req.url !== 'string' || !isMineUrl(req.url)) { done({}); return; }
    rememberAuthFromRequest(req);
    if (!httpClient || typeof httpClient.get !== 'function') { done({}); return; }
    var resolved = resolveSortType(sortArg);
    var fetchUrl = req.url.replace(/%6dine/i, 'mine');
    var called = false;
    function finish(value) {
      if (called) return;
      called = true;
      done(value);
    }
    try {
      httpClient.get({ url: fetchUrl, headers: buildPageRequestHeaders(req) }, function (err, response, body) {
        if (err) {
          console.log(LOG_PREFIX + '我的页原始响应拉取失败（' + String(err) + '），沿用原响应');
          finish({});
          return;
        }
        var status = response && (response.status !== undefined ? response.status : response.statusCode);
        if (status !== undefined && status !== null && Number(status) !== 200) {
          console.log(LOG_PREFIX + '我的页原始响应 HTTP ' + status + '，沿用原响应');
          finish({});
          return;
        }
        var text = typeof body === 'string' ? body : '';
        var payload;
        try {
          payload = JSON.parse(text);
        } catch (e) {
          console.log(LOG_PREFIX + '我的页原始响应不是 JSON，沿用原响应');
          finish({});
          return;
        }
        var result = applyMinePayload(payload, resolved.sortType);
        if (!result.ok) {
          console.log(LOG_PREFIX + '我的页数据无法注入（' + result.reason + '），沿用原响应');
          finish({});
          return;
        }
        console.log(LOG_PREFIX + '我的页入口已注入（当前排序：' +
          (SORT_LABEL[resolved.sortType] || resolved.sortType) + '）');
        finish({
          response: {
            status: 200,
            headers: { 'Content-Type': 'application/json; charset=utf-8' },
            body: JSON.stringify(payload)
          }
        });
      });
    } catch (e) {
      console.log(LOG_PREFIX + '我的页请求脚本异常: ' + String(e && e.message ? e.message : e));
      finish({});
    }
  }

  /**
   * iPad「我的」标签修复：
   * 去广告插件的 response.json.jq_file 会把 app.bilibili.com/x/resource/show/tab/v2
   * 改写成 iPhone 版固定标签（底部只剩 首页/动态/我的，且“我的”指向 bilibili://user_center/），
   * 导致 iPad 上分区/我的底栏被改坏、“我的”页点不进去，入口与设置页也就无从进入。
   * 这里在 request 阶段拦截 iPad 的该接口：沿用原始请求头向上游取原始响应，原样本地返回，
   * 绕开去广告插件的标签改写；非 iPad 请求直接放行，不影响手机版去广告效果。
   */
  function handleTabV2Request(done, httpClient, request) {
    var req = request || (typeof $request !== 'undefined' ? $request : null);
    if (!req || typeof req.url !== 'string' || !isTabV2Url(req.url)) { done({}); return; }
    if (!isIpadBilibiliRequest(req)) { done({}); return; }
    if (!httpClient || typeof httpClient.get !== 'function') { done({}); return; }
    var called = false;
    function finish(value) {
      if (called) return;
      called = true;
      done(value);
    }
    try {
      httpClient.get({ url: req.url, headers: buildPageRequestHeaders(req) }, function (err, response, body) {
        if (err) {
          console.log(LOG_PREFIX + 'iPad 标签栏原始响应拉取失败（' + String(err) + '），沿用原响应');
          finish({});
          return;
        }
        var status = response && (response.status !== undefined ? response.status : response.statusCode);
        if (status !== undefined && status !== null && Number(status) !== 200) {
          console.log(LOG_PREFIX + 'iPad 标签栏原始响应 HTTP ' + status + '，沿用原响应');
          finish({});
          return;
        }
        var text = typeof body === 'string' ? body : '';
        var payload;
        try {
          payload = JSON.parse(text);
        } catch (e) {
          console.log(LOG_PREFIX + 'iPad 标签栏原始响应不是 JSON，沿用原响应');
          finish({});
          return;
        }
        if (!payload || typeof payload !== 'object' || (payload.code !== undefined && Number(payload.code) !== 0) ||
            !payload.data || typeof payload.data !== 'object') {
          console.log(LOG_PREFIX + 'iPad 标签栏原始响应异常，沿用原响应');
          finish({});
          return;
        }
        console.log(LOG_PREFIX + 'iPad 原始标签栏已保留（跳过去广告插件的手机版标签改写）');
        finish({
          response: {
            status: 200,
            headers: { 'Content-Type': 'application/json; charset=utf-8' },
            body: JSON.stringify(payload)
          }
        });
      });
    } catch (e) {
      console.log(LOG_PREFIX + 'iPad 标签栏请求脚本异常: ' + String(e && e.message ? e.message : e));
      finish({});
    }
  }

  /**
   * 原生 App 手动删除 / 清空稍后再看时，request 脚本在放行前把被删条目写入「移除记录」。
   * 原请求继续照常发给 B 站，不修改请求内容；记录用缓存里的完整列表补齐标题、UP 主等信息。
   */
  function handleToviewDeleteRequest(done, request) {
    var req = request || (typeof $request !== 'undefined' ? $request : null);
    if (!req || typeof req.url !== 'string' || !isToviewWriteUrl(req.url)) { done({}); return; }
    try {
      var params = parseRequestParams(req.body);
      var clear = isToviewClearUrl(req.url);
      var aids = clear ? [] : collectDeleteAids(params);
      var viewed = String(params.viewed) === 'true';
      var cached = loadCacheItems();
      var removed = [];
      var i;
      if (clear) {
        removed = cached.slice();
      } else if (!aids.length && viewed) {
        for (i = 0; i < cached.length; i++) if (isWatchedItem(cached[i])) removed.push(cached[i]);
      } else if (aids.length) {
        var byAid = {};
        for (i = 0; i < cached.length; i++) {
          if (cached[i] && cached[i].aid !== undefined && cached[i].aid !== null) byAid[String(cached[i].aid)] = cached[i];
        }
        for (i = 0; i < aids.length; i++) {
          removed.push(byAid[aids[i]] || { aid: aids[i], title: '视频 ' + aids[i] });
        }
      }
      if (removed.length) {
        var reason = clear ? '手动清空' : (viewed && !aids.length ? '移除已看完' : '手动移除');
        var sums = removed.map(toSummary);
        recordHistory(sums, reason);
        var keys = [];
        for (i = 0; i < sums.length; i++) keys.push(itemKey(sums[i]));
        cacheRemoveKeys(keys);
        console.log(LOG_PREFIX + '已记录' + reason + ' ' + sums.length + ' 条（来自 App 原生删除请求）');
      } else {
        console.log(LOG_PREFIX + '收到 App 原生删除请求，但缓存列表中没有匹配的条目，可能缓存过期');
      }
    } catch (e) {
      console.log(LOG_PREFIX + '记录 App 原生删除异常: ' + String(e && e.message ? e.message : e));
    }
    done({});
  }

  function parseQuery(url) {
    var q = {};
    if (typeof url !== 'string') return q;
    var idx = url.indexOf('?');
    if (idx < 0) return q;
    var s = url.slice(idx + 1);
    var hash = s.indexOf('#');
    if (hash >= 0) s = s.slice(0, hash);
    var parts = s.split('&');
    for (var i = 0; i < parts.length; i++) {
      var part = parts[i];
      if (!part) continue;
      var eq = part.indexOf('=');
      var key = eq < 0 ? part : part.slice(0, eq);
      var val = eq < 0 ? '' : part.slice(eq + 1);
      try { key = decodeURIComponent(key.replace(/\+/g, ' ')); } catch (e) { /* 保留原值 */ }
      try { val = decodeURIComponent(val.replace(/\+/g, ' ')); } catch (e2) { /* 保留原值 */ }
      if (!hasOwn(q, key)) q[key] = val;
    }
    return q;
  }

  /** 是否是 App 的 /toview/v2/list 接口 */
  function isAppV2ListUrl(url) {
    return typeof url === 'string' && APP_V2_LIST_URL_RE.test(url);
  }

  /** 首次请求（无 start_key）；后续翻页请求带 start_key */
  function isFirstPageRequest(url) {
    return !parseQuery(url).start_key;
  }

  function buildNextPageUrl(accessKey, nextKey) {
    return APP_V2_LIST_BASE + '?access_key=' + encodeURIComponent(String(accessKey || '')) +
      '&start_key=' + encodeURIComponent(String(nextKey || ''));
  }

  /**
   * 为后台翻页请求构造请求头：沿用 App 原请求头（去掉 host/content-length 等），
   * 并保证带上 app-key 与 B 站 App 的 User-Agent。
   */
  function buildPageRequestHeaders(request) {
    var out = {};
    var src = request && request.headers && typeof request.headers === 'object' ? request.headers : null;
    var hasAppKey = false;
    var hasUa = false;
    if (src) {
      for (var k in src) {
        if (!hasOwn(src, k)) continue;
        var lk = String(k).toLowerCase();
        if (lk === 'host' || lk === 'content-length' || lk === 'accept-encoding' || lk === 'connection' || lk.charAt(0) === ':') continue;
        if (lk === 'app-key') hasAppKey = true;
        if (lk === 'user-agent') hasUa = true;
        out[k] = src[k];
      }
    }
    if (!hasAppKey) out['app-key'] = 'iphone';
    if (!hasUa) out['user-agent'] = DEFAULT_APP_UA;
    return out;
  }

  function listDedupeKey(item, fallback) {
    if (item && typeof item === 'object') {
      if (item.bvid) return 'bvid:' + item.bvid;
      if (item.aid !== undefined && item.aid !== null && item.aid !== '') return 'aid:' + item.aid;
      if (item.id !== undefined && item.id !== null && item.id !== '') return 'id:' + item.id;
    }
    return 'idx:' + fallback;
  }

  /** 把后续页追加到 merged，按 bvid/aid 去重 */
  function appendUniqueItems(merged, seen, items) {
    if (!Array.isArray(items)) return 0;
    var added = 0;
    for (var i = 0; i < items.length; i++) {
      var key = listDedupeKey(items[i], merged.length);
      if (hasOwn(seen, key)) continue;
      seen[key] = true;
      merged.push(items[i]);
      added++;
    }
    return added;
  }

  /**
   * 拉取 /toview/v2/list 的后续分页并合并（纯回调，便于本地测试注入 httpGet）。
   * callback(err, payload, meta)。成功时 payload.data 已合并全部条目、has_more=false；
   * 失败或达到上限时 payload 保持不变，meta.complete=false。
   */
  function fetchAllWatchlaterPayload(payload, url, headers, httpGet, callback) {
    var data = payload && payload.data;
    if (!data || !Array.isArray(data.list)) {
      callback('响应中没有 data.list', payload, { complete: false, pages: 0, count: 0 });
      return;
    }
    var query = parseQuery(url);
    var accessKey = query.access_key || '';
    var merged = data.list.slice();
    var seen = {};
    for (var i = 0; i < merged.length; i++) seen[listDedupeKey(merged[i], i)] = true;

    var nextKey = data.next_key ? String(data.next_key) : '';
    var hasMore = !!data.has_more && !!nextKey;
    if (!hasMore) {
      callback(null, payload, { complete: true, pages: 0, count: merged.length });
      return;
    }
    if (!accessKey) {
      callback('请求中缺少 access_key', payload, { complete: false, pages: 0, count: merged.length });
      return;
    }

    var pages = 0;
    var failed = false;
    function finish(err, complete) {
      if (failed) return;
      failed = true;
      if (err) {
        callback(err, payload, { complete: false, pages: pages, count: merged.length });
        return;
      }
      if (!complete) {
        callback('达到分页上限', payload, { complete: false, pages: pages, count: merged.length });
        return;
      }
      data.list = merged;
      data.has_more = false;
      data.next_key = '';
      callback(null, payload, { complete: true, pages: pages, count: merged.length });
    }

    function step() {
      if (pages >= MAX_EXTRA_PAGES || merged.length >= MAX_TOTAL_ITEMS) {
        finish(null, false);
        return;
      }
      httpGet({ url: buildNextPageUrl(accessKey, nextKey), headers: headers }, function (err, response, body) {
        if (err) { finish('请求失败: ' + err, false); return; }
        var status = response && (response.status !== undefined ? response.status : response.statusCode);
        if (status !== undefined && status !== null && Number(status) !== 200) {
          finish('HTTP ' + status, false);
          return;
        }
        var json = null;
        if (typeof body === 'string') {
          try { json = JSON.parse(body); } catch (e) { finish('下一页不是 JSON', false); return; }
        } else if (body && typeof body === 'object') {
          json = body;
        }
        if (!json || typeof json !== 'object' || Number(json.code) !== 0 || !json.data || !Array.isArray(json.data.list)) {
          finish('下一页返回异常' + (json && json.code !== undefined ? '（code=' + json.code + '）' : ''), false);
          return;
        }
        pages++;
        appendUniqueItems(merged, seen, json.data.list);
        var more = !!json.data.has_more;
        var nk = json.data.next_key ? String(json.data.next_key) : '';
        if (more && nk) {
          nextKey = nk;
          step();
        } else {
          finish(null, true);
        }
      });
    }
    step();
  }

  function finishSyncSort(payload, sortType) {
    var removed = filterWatchedFromPayload(payload, autoRemoveEnabled());
    if (removed.length) {
      var sums = removed.map(toSummary);
      recordHistory(sums, '自动移除已看');
      cacheRemoveKeys(sums.map(itemKey));
      runAutoRemoveDeletes(removed, function () {});
    }
    var result = applySortToPayload(payload, sortType);
    saveCacheFromPayloadIfComplete(payload);
    if (!result.ok || (!result.changed && !removed.length)) return {};
    console.log(LOG_PREFIX + (SORT_LABEL[sortType] || sortType) +
      ' (' + sortType + ')，已重排 ' + result.count + ' 条');
    return { body: JSON.stringify(payload) };
  }

  /**
   * 运行时会话里统一用它输出列表响应：自动移除已看（含等待服务端删除完成）、
   * 排序、缓存完整列表，然后调用 done。
   */
  function emitPayload(payload, sortType, done, metaNote) {
    var removed = filterWatchedFromPayload(payload, autoRemoveEnabled());
    var result = applySortToPayload(payload, sortType);
    if (!result.ok) { done({}); return; }
    var changed = result.changed || removed.length > 0;
    if (removed.length) {
      var sums = removed.map(toSummary);
      recordHistory(sums, '自动移除已看');
      cacheRemoveKeys(sums.map(itemKey));
    }
    saveCacheFromPayloadIfComplete(payload);
    if (!changed) { done({}); return; }
    console.log(LOG_PREFIX + (SORT_LABEL[sortType] || sortType) + ' (' + sortType + ')' +
      (metaNote ? '，' + metaNote : '') + '，已重排 ' + result.count + ' 条');
    if (removed.length) {
      var text = JSON.stringify(payload);
      runAutoRemoveDeletes(removed, function () { done({ body: text }); });
    } else {
      done({ body: JSON.stringify(payload) });
    }
  }

  /** 异步路径：首次请求 App 列表时拉齐所有分页再整体排序 */
  function runLoonResponse(done) {
    var response = (typeof $response !== 'undefined' && $response) ? $response : null;
    if (!response) { done({}); return; }
    var request = (typeof $request !== 'undefined' && $request) ? $request : null;
    var url = request && typeof request.url === 'string' ? request.url : '';
    rememberAuthFromRequest(request);
    if (isAppV2ListUrl(url) && isFirstPageRequest(url)) storeWrite(LIST_URL_KEY, url);
    var body = response.body;
    if (typeof body !== 'string' || body.length === 0) { done({}); return; }

    var payload;
    try {
      payload = JSON.parse(body);
    } catch (e) {
      done({});
      return;
    }

    var rawArg = (typeof $argument !== 'undefined') ? $argument : null;

    // 「我的」页：注入“稍后再看排序”入口
    if (isMineUrl(url)) {
      var resolvedMine = resolveSortType(rawArg);
      var mineResult = applyMinePayload(payload, resolvedMine.sortType);
      if (mineResult.ok) {
        console.log(LOG_PREFIX + '我的页入口已注入（当前排序：' +
          (SORT_LABEL[resolvedMine.sortType] || resolvedMine.sortType) + '）');
        done({ body: JSON.stringify(payload) });
      } else {
        done({});
      }
      return;
    }

    if (!isTargetUrl(url)) { done({}); return; }

    var resolved = resolveSortType(rawArg);
    var sortType = resolved.sortType;
    var autoOn = autoRemoveEnabled();

    var canFetch = isAppV2ListUrl(url) && isFirstPageRequest(url) && (sortType !== DEFAULT_SORT || autoOn) &&
      payload && payload.data && Array.isArray(payload.data.list) && payload.data.has_more && payload.data.next_key &&
      parseQuery(url).access_key &&
      typeof $httpClient !== 'undefined' && $httpClient && typeof $httpClient.get === 'function';

    if (canFetch) {
      var called = false;
      try {
        fetchAllWatchlaterPayload(payload, url, buildPageRequestHeaders(request),
          function (opts, cb) { $httpClient.get(opts, cb); },
          function (err, fullPayload, meta) {
            if (called) return;
            called = true;
            if (!err && meta && meta.complete) {
              emitPayload(fullPayload, sortType, done, '已合并 ' + meta.pages + ' 个后续分页共 ' +
                fullPayload.data.list.length + ' 条');
            } else {
              console.log(LOG_PREFIX + '全量拉取失败（' + (err || '未取得全部分页') + '），仅处理当前页 '
                + payload.data.list.length + ' 条');
              emitPayload(payload, sortType, done, '仅处理当前页');
            }
          });
      } catch (e) {
        if (!called) {
          called = true;
          console.log(LOG_PREFIX + '全量拉取异常（' + String(e && e.message ? e.message : e) + '），仅处理当前页');
          emitPayload(payload, sortType, done, '仅处理当前页');
        }
      }
      return;
    }
    emitPayload(payload, sortType, done, '');
  }

  /**
   * Loon 响应脚本主逻辑：返回 $done 的参数；返回 null 表示原样放行（$done({})）。
   * 依赖全局 $request、$response、$argument。
   */
  function buildLoonResponse() {
    var response = (typeof $response !== 'undefined' && $response) ? $response : null;
    if (!response) return null;
    var body = response.body;
    if (typeof body !== 'string' || body.length === 0) return null;

    var request = (typeof $request !== 'undefined' && $request) ? $request : null;
    var url = request && typeof request.url === 'string' ? request.url : '';
    if (!isTargetUrl(url)) return null;

    var payload;
    try {
      payload = JSON.parse(body);
    } catch (e) {
      return null;
    }

    var rawArg = (typeof $argument !== 'undefined') ? $argument : null;
    var sortInput = readSortArgument(rawArg);
    var sortType = normalizeSortType(sortInput);
    if (!sortType) {
      if (sortInput) {
        console.log(LOG_PREFIX + '未知排序方式 "' + sortInput + '"，回退到默认（添加顺序）');
      }
      sortType = DEFAULT_SORT;
    }

    var out = finishSyncSort(payload, sortType);
    return out && out.body ? out : null;
  }

  // 供本地测试（Node）使用
  if (typeof module !== 'undefined' && module && module.exports) {
    module.exports = {
      DEFAULT_SORT: DEFAULT_SORT,
      SORT_ALIASES: SORT_ALIASES,
      SORT_LABEL: SORT_LABEL,
      LIST_URL_RE: LIST_URL_RE,
      normalizeSortType: normalizeSortType,
      readSortArgument: readSortArgument,
      getItemSortValue: getItemSortValue,
      sortWatchlaterList: sortWatchlaterList,
      applySortToPayload: applySortToPayload,
      isTargetUrl: isTargetUrl,
      buildLoonResponse: buildLoonResponse,
      parseQuery: parseQuery,
      isAppV2ListUrl: isAppV2ListUrl,
      isFirstPageRequest: isFirstPageRequest,
      buildNextPageUrl: buildNextPageUrl,
      buildPageRequestHeaders: buildPageRequestHeaders,
      fetchAllWatchlaterPayload: fetchAllWatchlaterPayload,
      runLoonResponse: runLoonResponse,
      SORT_STORE_KEY: SORT_STORE_KEY,
      SETTINGS_URI: SETTINGS_URI,
      SETTINGS_URL_RE: SETTINGS_URL_RE,
      MINE_URL_RE: MINE_URL_RE,
      TAB_V2_URL_RE: TAB_V2_URL_RE,
      SORT_ORDER: SORT_ORDER,
      DEFAULT_SECTIONS: DEFAULT_SECTIONS,
      readStoredSort: readStoredSort,
      writeStoredSort: writeStoredSort,
      resolveSortType: resolveSortType,
      isMineUrl: isMineUrl,
      isTabV2Url: isTabV2Url,
      TOVIEW_DELS_RE: TOVIEW_DELS_RE,
      TOVIEW_CLEAR_RE: TOVIEW_CLEAR_RE,
      isToviewDeleteUrl: isToviewDeleteUrl,
      isToviewClearUrl: isToviewClearUrl,
      isToviewWriteUrl: isToviewWriteUrl,
      parseFormBody: parseFormBody,
      parseRequestParams: parseRequestParams,
      collectDeleteAids: collectDeleteAids,
      isIpadBilibiliRequest: isIpadBilibiliRequest,
      isSettingsUrl: isSettingsUrl,
      buildEntryTitle: buildEntryTitle,
      buildSections: buildSections,
      applyMinePayload: applyMinePayload,
      htmlEscape: htmlEscape,
      buildSettingsHtml: buildSettingsHtml,
      handleSettingsRequest: handleSettingsRequest,
      handleMineRequest: handleMineRequest,
      handleTabV2Request: handleTabV2Request,
      handleToviewDeleteRequest: handleToviewDeleteRequest,
      SETTINGS_API_URI: SETTINGS_API_URI,
      SETTINGS_API_URL_RE: SETTINGS_API_URL_RE,
      isSettingsApiUrl: isSettingsApiUrl,
      handleSettingsApiRequest: handleSettingsApiRequest,
      sendSettingsJson: sendSettingsJson,
      storeRead: storeRead,
      storeWrite: storeWrite,
      getHeader: getHeader,
      parseCookies: parseCookies,
      loadAuth: loadAuth,
      rememberAuthFromRequest: rememberAuthFromRequest,
      toSummary: toSummary,
      itemKey: itemKey,
      isWatchedItem: isWatchedItem,
      loadHistory: loadHistory,
      saveHistory: saveHistory,
      recordHistory: recordHistory,
      removeHistoryKey: removeHistoryKey,
      loadCacheItems: loadCacheItems,
      saveCache: saveCache,
      cacheRemoveKeys: cacheRemoveKeys,
      filterWatchedFromPayload: filterWatchedFromPayload,
      autoRemoveEnabled: autoRemoveEnabled,
      fetchFullList: fetchFullList,
      apiCall: apiCall,
      deleteToview: deleteToview,
      addToview: addToview,
      emitPayload: emitPayload,
      DEFAULT_EXPORT_TPL: DEFAULT_EXPORT_TPL,
      AUTO_REMOVE_KEY: AUTO_REMOVE_KEY,
      HISTORY_KEY: HISTORY_KEY,
      CACHE_KEY: CACHE_KEY,
      LIST_URL_KEY: LIST_URL_KEY,
      AUTH_KEY: AUTH_KEY,
      EXPORT_TPL_KEY: EXPORT_TPL_KEY
    };
  }

  // Loon 运行时入口：只调用一次 $done()
  if (typeof $done === 'function') {
    var loonDone = false;
    var loonFinish = function (value) {
      if (loonDone) return;
      loonDone = true;
      $done(value || {});
    };
    try {
      if (typeof $response === 'undefined' && typeof $request !== 'undefined' && typeof $request.url === 'string') {
        var loonRequestArg = (typeof $argument !== 'undefined') ? $argument : null;
        var loonHttpClient = (typeof $httpClient !== 'undefined') ? $httpClient : null;
        if (isToviewWriteUrl($request.url)) {
          // App 原生手动删除 / 清空稍后再看：先把被删条目记入移除记录，再放行原请求
          handleToviewDeleteRequest(loonFinish, $request);
        } else if (isSettingsUrl($request.url) || isSettingsApiUrl($request.url)) {
          // 设置页：request 阶段本地响应，不访问网络
          handleSettingsRequest(loonFinish, loonRequestArg, loonHttpClient, $request);
        } else if (isMineUrl($request.url)) {
          // 我的页：request 阶段自行拉取原始响应，注入入口后本地响应
          handleMineRequest(loonFinish, loonRequestArg, loonHttpClient, $request);
        } else if (isTabV2Url($request.url)) {
          // iPad 标签栏：绕开去广告插件的手机版标签改写，保留原始底栏/顶栏
          handleTabV2Request(loonFinish, loonHttpClient, $request);
        }
      } else if (typeof $response !== 'undefined') {
        runLoonResponse(loonFinish);
      }
    } catch (err) {
      console.log(LOG_PREFIX + '执行异常: ' + String(err && err.message ? err.message : err));
      loonFinish({});
    }
  }
})();
