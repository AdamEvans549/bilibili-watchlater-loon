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
  // 我的页接口：原路径 mine 会被“去广告”插件的 Response Rewrite 命中并禁用 Response Script，
  // 因此在 [Rewrite] 里把 mine 改成等价的 %6dine 以绕过它（我们脚本里复刻了它的清理逻辑）。
  var MINE_URL_RE = /^https?:\/\/app\.bilibili\.com\/x\/v2\/account\/(?:mine|%6dine|\.\/mine|\/\/mine)\/?(?:\?.*)?$/i;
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

  function readStoredSort() {
    try {
      if (typeof $persistentStore !== 'undefined' && $persistentStore && typeof $persistentStore.read === 'function') {
        var v = $persistentStore.read(SORT_STORE_KEY);
        if (v !== null && v !== undefined) return String(v);
      }
    } catch (e) { /* 忽略存储异常 */ }
    return null;
  }

  function writeStoredSort(value) {
    try {
      if (typeof $persistentStore !== 'undefined' && $persistentStore && typeof $persistentStore.write === 'function') {
        return !!$persistentStore.write(value == null ? '' : String(value), SORT_STORE_KEY);
      }
    } catch (e) { /* 忽略存储异常 */ }
    return false;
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

  // ===== 「我的」页注入 =====

  function isMineUrl(url) {
    return typeof url === 'string' && MINE_URL_RE.test(url);
  }

  function isSettingsUrl(url) {
    return typeof url === 'string' && SETTINGS_URL_RE.test(url);
  }

  function buildEntryTitle(sortType) {
    var label = SORT_LABEL[sortType] || SORT_LABEL[DEFAULT_SORT];
    return '稍后再看排序 · ' + label;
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

  /**
   * 处理「我的」页接口响应：
   * 1) 复刻“去广告”插件 mine jq 的清理逻辑（绕过它后页面观感保持不变）；
   * 2) 重建 sections_v2，并在“更多服务”首位插入“稍后再看排序 · 当前方式”入口。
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

  function buildSettingsHtml(effectiveSort, sourceLabel) {
    var html = '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<title>稍后再看排序</title><style>' +
      'body{font-family:-apple-system,"PingFang SC",sans-serif;background:#f6f7f9;color:#18191c;margin:0;padding:18px;}' +
      'h1{font-size:22px;margin:6px 0 4px;}p{color:#61666d;font-size:14px;line-height:1.6;margin:6px 0 0;}' +
      '.now{background:#fff;border-radius:12px;padding:14px 16px;margin:14px 0;font-size:15px;line-height:1.7;}' +
      '.now b{color:#fb7299;}.src{color:#9499a0;font-size:13px;}' +
      '.grid{display:grid;grid-template-columns:repeat(2,1fr);gap:10px;}' +
      'a.btn{display:block;text-align:center;padding:14px 8px;background:#fff;border-radius:12px;color:#18191c;' +
      'text-decoration:none;font-size:16px;border:1px solid #e3e5e7;}' +
      'a.btn.on{background:#fb7299;color:#fff;border-color:#fb7299;font-weight:600;}' +
      'a.reset{display:block;text-align:center;padding:13px;margin-top:14px;background:#fff;border-radius:12px;' +
      'color:#61666d;text-decoration:none;font-size:15px;}' +
      'small{display:block;color:#9499a0;margin-top:16px;font-size:13px;line-height:1.7;}' +
      '</style></head><body><h1>稍后再看排序</h1>' +
      '<p>选择排序方式后，回到 App 重新进入「稍后再看」即可生效。</p>' +
      '<div class="now">当前生效：<b>' + htmlEscape(SORT_LABEL[effectiveSort] || effectiveSort) + '</b>' +
      '<br><span class="src">来源：' + htmlEscape(sourceLabel) + '</span></div><div class="grid">';
    for (var i = 0; i < SORT_ORDER.length; i++) {
      var key = SORT_ORDER[i];
      var cls = key === effectiveSort ? 'btn on' : 'btn';
      html += '<a class="' + cls + '" href="' + SETTINGS_URI + '?sort=' + encodeURIComponent(key) + '">' +
        htmlEscape(SORT_LABEL[key] || key) + '</a>';
    }
    html += '</div><a class="reset" href="' + SETTINGS_URI + '?sort=__reset__">恢复跟随插件参数</a>' +
      '<small>「默认」= 添加顺序；带 ↓ 表示倒序。设置保存在本机 Loon 持久化存储，重启 VPN 不丢失；' +
      '脚本排序规则与原版 BilibiliWatchlaterPlus 油猴脚本一致。</small></body></html>';
    return html;
  }

  function handleSettingsRequest(done) {
    var request = (typeof $request !== 'undefined' && $request) ? $request : null;
    var query = parseQuery(request && request.url);
    var action = query.sort;
    if (typeof action === 'string' && action !== '') {
      if (action === '__reset__' || action.toLowerCase() === 'reset') {
        writeStoredSort('');
      } else {
        var normalized = normalizeSortType(action);
        if (normalized) writeStoredSort(normalized);
      }
    }
    var rawArg = (typeof $argument !== 'undefined') ? $argument : null;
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
    var result = applySortToPayload(payload, sortType);
    if (!result.ok || !result.changed) return {};
    console.log(LOG_PREFIX + (SORT_LABEL[sortType] || sortType) +
      ' (' + sortType + ')，已重排 ' + result.count + ' 条');
    return { body: JSON.stringify(payload) };
  }

  /** 异步路径：首次请求 App 列表时拉齐所有分页再整体排序 */
  function runLoonResponse(done) {
    var response = (typeof $response !== 'undefined' && $response) ? $response : null;
    if (!response) { done({}); return; }
    var request = (typeof $request !== 'undefined' && $request) ? $request : null;
    var url = request && typeof request.url === 'string' ? request.url : '';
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

    var canFetch = isAppV2ListUrl(url) && isFirstPageRequest(url) && sortType !== DEFAULT_SORT &&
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
              var r = applySortToPayload(fullPayload, sortType);
              if (r.ok && r.changed) {
                console.log(LOG_PREFIX + (SORT_LABEL[sortType] || sortType) + ' (' + sortType + ')，已合并 '
                  + meta.pages + ' 个后续分页共 ' + r.count + ' 条并整体重排');
                done({ body: JSON.stringify(fullPayload) });
              } else {
                done({});
              }
            } else {
              console.log(LOG_PREFIX + '全量拉取失败（' + (err || '未取得全部分页') + '），仅排序当前页 '
                + payload.data.list.length + ' 条');
              done(finishSyncSort(payload, sortType));
            }
          });
      } catch (e) {
        if (!called) {
          called = true;
          console.log(LOG_PREFIX + '全量拉取异常（' + String(e && e.message ? e.message : e) + '），仅排序当前页');
          done(finishSyncSort(payload, sortType));
        }
      }
      return;
    }
    done(finishSyncSort(payload, sortType));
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
      SORT_ORDER: SORT_ORDER,
      DEFAULT_SECTIONS: DEFAULT_SECTIONS,
      readStoredSort: readStoredSort,
      writeStoredSort: writeStoredSort,
      resolveSortType: resolveSortType,
      isMineUrl: isMineUrl,
      isSettingsUrl: isSettingsUrl,
      buildEntryTitle: buildEntryTitle,
      buildSections: buildSections,
      applyMinePayload: applyMinePayload,
      htmlEscape: htmlEscape,
      buildSettingsHtml: buildSettingsHtml,
      handleSettingsRequest: handleSettingsRequest,
      handleMineRequest: handleMineRequest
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
        if (isSettingsUrl($request.url)) {
          // 设置页：request 阶段本地响应，不访问网络
          handleSettingsRequest(loonFinish);
        } else if (isMineUrl($request.url)) {
          // 我的页：request 阶段自行拉取原始响应，注入入口后本地响应
          var loonRequestArg = (typeof $argument !== 'undefined') ? $argument : null;
          var loonHttpClient = (typeof $httpClient !== 'undefined') ? $httpClient : null;
          handleMineRequest(loonFinish, loonRequestArg, loonHttpClient, $request);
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
