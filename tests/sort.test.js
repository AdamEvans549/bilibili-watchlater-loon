'use strict';

// 本地验证：用 Node（本机为 DSH Desktop 的 Electron-as-Node）直接运行
//   tests/sort.test.js
// 不需要 Loon 环境；Loon 运行时入口在脚本末尾会被 $done/$response 触发。

var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var api = require('../bilibili-watchlater-sort.js');

// 与油猴脚本 list 页字段构造一致的夹具数据
var fixture = [
  { bvid: 'BV1', title: 'B 视频（长期）', owner: { name: 'UP_B' }, duration: 600, pubdate: 300, progress: 100, videos: 3 },
  { bvid: 'BV2', title: 'A 视频', owner: { name: 'UP_C' }, duration: 100, pubdate: 500, progress: -1, videos: 1 },
  { bvid: 'BV3', title: 'C 视频', owner: { name: 'UP_A' }, duration: 100, pubdate: 100, progress: 50, videos: 1 },
  { bvid: 'BV4', title: 'D 视频', owner: { name: 'UP_B' }, duration: 300, pubdate: 500, progress: 0, videos: 1 }
];

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function order(list) {
  return list.map(function (item) { return item.bvid; }).join(',');
}

var passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('ok - ' + name);
}

test('normalizeSortType: 显示名与内部键名都归一', function () {
  assert.strictEqual(api.normalizeSortType('默认'), 'serial');
  assert.strictEqual(api.normalizeSortType('默认↓'), 'serial:R');
  assert.strictEqual(api.normalizeSortType('时长↓'), 'duration:R');
  assert.strictEqual(api.normalizeSortType('duration:R'), 'duration:R');
  assert.strictEqual(api.normalizeSortType('duration:r'), 'duration:R');
  assert.strictEqual(api.normalizeSortType('VTITLE:R'), 'vTitle:R');
  assert.strictEqual(api.normalizeSortType('标题↓'), 'vTitle:R');
  assert.strictEqual(api.normalizeSortType('uploader'), 'uploader');
  assert.strictEqual(api.normalizeSortType('unknown'), null);
  assert.strictEqual(api.normalizeSortType(''), null);
});

test('readSortArgument: 对象 / 字符串 / JSON / sort= / 裸值', function () {
  assert.strictEqual(api.readSortArgument({ sort: '时长' }), '时长');
  assert.strictEqual(api.readSortArgument('{"sort":"发布"}'), '发布');
  assert.strictEqual(api.readSortArgument('sort=时长↓'), '时长↓');
  assert.strictEqual(api.readSortArgument('sort=%E6%97%B6%E9%95%BF%E2%86%93'), '时长↓');
  assert.strictEqual(api.readSortArgument('进度'), '进度');
  assert.strictEqual(api.readSortArgument(null), null);
  assert.strictEqual(api.readSortArgument(''), null);
});

test('isTargetUrl: 只匹配稍后再看列表接口', function () {
  assert.strictEqual(api.isTargetUrl('https://api.bilibili.com/x/v2/history/toview'), true);
  assert.strictEqual(api.isTargetUrl('https://api.bilibili.com/x/v2/history/toview?access_key=abc&pn=1'), true);
  assert.strictEqual(api.isTargetUrl('https://api.bilibili.com/x/v2/history/toview/web?jsonp=jsonp'), true);
  assert.strictEqual(api.isTargetUrl('https://api.bilibili.com/x/v2/history/toview/v2/list'), true);
  assert.strictEqual(api.isTargetUrl('https://api.bilibili.com/x/v2/history/toview/v2/list?access_key=abc&start_key=xyz&ts=1'), true);
  assert.strictEqual(api.isTargetUrl('https://api.bilibili.com/x/v2/history/toview/v2/list/'), true);
  assert.strictEqual(api.isTargetUrl('http://app.bilibili.com/x/v2/history/toview'), true);
  assert.strictEqual(api.isTargetUrl('https://api.bilibili.com/x/v2/history/toview/add'), false);
  assert.strictEqual(api.isTargetUrl('https://api.bilibili.com/x/v2/history/toview/del'), false);
  assert.strictEqual(api.isTargetUrl('https://api.bilibili.com/x/v2/history/toview/webx'), false);
  assert.strictEqual(api.isTargetUrl('https://api.bilibili.com/x/v2/history/toview/v2/list/del'), false);
  assert.strictEqual(api.isTargetUrl('https://api.bilibili.com/x/v2/history/toview/v2/listx'), false);
  assert.strictEqual(api.isTargetUrl('https://evil.example.com/x/v2/history/toview'), false);
});

var expected = {
  'serial': 'BV1,BV2,BV3,BV4',
  'serial:R': 'BV4,BV3,BV2,BV1',
  'duration': 'BV2,BV3,BV4,BV1',   // 100,100,300,600；相等的 BV2/BV3 保持原索引
  'duration:R': 'BV1,BV4,BV2,BV3',
  'pubtime': 'BV3,BV1,BV2,BV4',    // 100,300,500,500
  'pubtime:R': 'BV2,BV4,BV1,BV3',
  'progress': 'BV4,BV3,BV2,BV1',   // 0,50,100(全片),600(多P已看→全片)
  'progress:R': 'BV1,BV2,BV3,BV4',
  'uploader': 'BV3,BV1,BV4,BV2',   // A,B,B,C
  'uploader:R': 'BV2,BV1,BV4,BV3',
  'vTitle': 'BV2,BV1,BV3,BV4',     // A,B,C,D
  'vTitle:R': 'BV4,BV3,BV1,BV2'
};

test('sortWatchlaterList: 12 种排序结果全部符合原脚本语义', function () {
  Object.keys(expected).forEach(function (sortType) {
    var input = clone(fixture);
    var snapshot = JSON.stringify(input);
    var sorted = api.sortWatchlaterList(input, sortType);
    assert.strictEqual(order(sorted), expected[sortType], sortType);
    assert.strictEqual(JSON.stringify(input), snapshot, sortType + ' 不应修改原数组');
  });
});

test('getItemSortValue: 字段缺失时不抛异常', function () {
  var list = [{}, { duration: 5, owner: {} }, null, { duration: '10', pubdate: '20', progress: 5, videos: 2 }];
  var sorted = api.sortWatchlaterList(list, 'duration');
  assert.strictEqual(sorted.length, 4);
  assert.strictEqual(sorted[sorted.length - 1].duration, '10');
  // 字符串字段比较空值也能排
  assert.strictEqual(api.sortWatchlaterList(clone(fixture), 'uploader').length, 4);
});

test('applySortToPayload: 修改 data.list、报告 changed、错误码/无列表跳过', function () {
  var payload = { code: 0, message: '0', data: { count: 4, list: clone(fixture) } };
  var r = api.applySortToPayload(payload, '时长↓');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.changed, true);
  assert.strictEqual(r.count, 4);
  assert.strictEqual(r.sortType, 'duration:R');
  assert.strictEqual(order(payload.data.list), expected['duration:R']);

  var same = { code: 0, data: { list: clone(fixture) } };
  var r2 = api.applySortToPayload(same, '默认');
  assert.strictEqual(r2.ok, true);
  assert.strictEqual(r2.changed, false);

  var badCode = { code: -101, message: '账号未登录', data: null };
  assert.strictEqual(api.applySortToPayload(badCode, '时长').ok, false);

  var noList = { code: 0, data: {} };
  assert.strictEqual(api.applySortToPayload(noList, '时长').ok, false);

  var single = { code: 0, data: { list: [{ bvid: 'BV9', duration: 1 }] } };
  var r3 = api.applySortToPayload(single, '时长');
  assert.strictEqual(r3.ok, true);
  assert.strictEqual(r3.changed, false);

  // 也兼容 { sort: '...' } 形式（与插件 [Argument] 对象一致）
  var objArg = { code: 0, data: { list: clone(fixture) } };
  var r4 = api.applySortToPayload(objArg, { sort: '时长↓' });
  assert.strictEqual(r4.ok, true);
  assert.strictEqual(order(objArg.data.list), expected['duration:R']);
});

// 用 vm 模拟 Loon 响应脚本运行时
var scriptSource = fs.readFileSync(path.join(__dirname, '..', 'bilibili-watchlater-sort.js'), 'utf8');
function assertDoneEmpty(calls) {
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(typeof calls[0], 'object');
  assert.strictEqual(Object.keys(calls[0]).length, 0);
}

function makeMockStore(initial) {
  var data = {};
  if (initial) Object.keys(initial).forEach(function (k) { data[k] = initial[k]; });
  return {
    data: data,
    read: function (key) { return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null; },
    write: function (value, key) { data[key] = String(value); return true; }
  };
}

function runLoon(responseBody, url, argument, extra) {
  var doneCalls = [];
  var logs = [];
  var sandbox = {
    $request: { url: url, headers: (extra && extra.headers) || {} },
    $response: { body: responseBody },
    $argument: argument,
    $done: function (value) { doneCalls.push(value); },
    console: {
      log: function (msg) { logs.push(String(msg)); },
      error: function (msg) { logs.push('ERROR: ' + String(msg)); }
    }
  };
  if (extra && extra.httpClient) sandbox.$httpClient = extra.httpClient;
  if (extra && extra.store) sandbox.$persistentStore = extra.store;
  vm.runInNewContext(scriptSource, sandbox);
  return { doneCalls: doneCalls, logs: logs };
}

function runLoonRequest(url, argument, extra) {
  var doneCalls = [];
  var logs = [];
  var sandbox = {
    $request: { url: url, headers: (extra && extra.headers) || {}, method: 'GET' },
    $argument: argument,
    $done: function (value) { doneCalls.push(value); },
    console: {
      log: function (msg) { logs.push(String(msg)); },
      error: function (msg) { logs.push('ERROR: ' + String(msg)); }
    }
  };
  if (extra && extra.store) sandbox.$persistentStore = extra.store;
  if (extra && extra.httpClient) sandbox.$httpClient = extra.httpClient;
  vm.runInNewContext(scriptSource, sandbox);
  return { doneCalls: doneCalls, logs: logs };
}

test('Loon 运行时: 命中列表接口时改写 body，且只调用一次 $done', function () {
  var body = JSON.stringify({ code: 0, data: { count: 4, list: clone(fixture) } });
  var result = runLoon(body, 'https://api.bilibili.com/x/v2/history/toview?access_key=x', { sort: '时长↓' });
  assert.strictEqual(result.doneCalls.length, 1);
  assert.strictEqual(typeof result.doneCalls[0].body, 'string');
  var payload = JSON.parse(result.doneCalls[0].body);
  assert.strictEqual(order(payload.data.list), expected['duration:R']);
  assert.ok(result.logs.join(' ').indexOf('时长↓') >= 0);
});

test('Loon 运行时: 默认排序顺序未变时原样放行', function () {
  var body = JSON.stringify({ code: 0, data: { count: 4, list: clone(fixture) } });
  var result = runLoon(body, 'https://api.bilibili.com/x/v2/history/toview', { sort: '默认' });
  assert.strictEqual(result.doneCalls.length, 1);
  assertDoneEmpty(result.doneCalls);
});

test('Loon 运行时: 非列表 URL、非 JSON、未知排序名都安全放行', function () {
  var body = JSON.stringify({ code: 0, data: { list: clone(fixture) } });

  var r1 = runLoon(body, 'https://api.bilibili.com/x/v2/history/toview/add', { sort: '时长' });
  assertDoneEmpty(r1.doneCalls);

  var r2 = runLoon('<html>not json</html>', 'https://api.bilibili.com/x/v2/history/toview', { sort: '时长' });
  assertDoneEmpty(r2.doneCalls);

  var r3 = runLoon(body, 'https://api.bilibili.com/x/v2/history/toview', { sort: '不存在的排序' });
  assertDoneEmpty(r3.doneCalls);
  assert.ok(r3.logs.join(' ').indexOf('未知排序方式') >= 0);

  var r4 = runLoon(body, 'https://api.bilibili.com/x/v2/history/toview'); // $argument 缺失
  assertDoneEmpty(r4.doneCalls);

  var r5 = runLoon('{"code":0,"data":{"count":0,"list":[]}}', 'https://api.bilibili.com/x/v2/history/toview', { sort: '时长' });
  assertDoneEmpty(r5.doneCalls);
});

test('Loon 运行时: /toview/web 分页接口也能按标题倒序重排当前页', function () {
  var page = clone(fixture);
  // 新网页接口字段里没有 pubdate，排序时按 0 处理；这里只验证 title/进度等共有字段
  var body = JSON.stringify({ code: 0, data: { count: 100, list: page } });
  var result = runLoon(body, 'https://api.bilibili.com/x/v2/history/toview/web?jsonp=jsonp&pn=1', { sort: '标题↓' });
  assert.strictEqual(result.doneCalls.length, 1);
  assert.strictEqual(order(JSON.parse(result.doneCalls[0].body).data.list), expected['vTitle:R']);
});

test('Loon 运行时: App 的 /toview/v2/list 接口被命中，按真实字段重排当前页并保留分页字段', function () {
  // 字段取自 B 站 App 实际响应（精简）
  var appList = [
    { aid: 1, bvid: 'BV1', title: 'B 视频', owner: { name: 'UP_B' }, duration: 604, pubdate: 1797848314, progress: -1, videos: 1 },
    { aid: 2, bvid: 'BV2', title: 'A 视频', owner: { name: 'UP_C' }, duration: 436, pubdate: 1796355000, progress: 3, videos: 1 },
    { aid: 3, bvid: 'BV3', title: 'C 视频', owner: { name: 'UP_A' }, duration: 1184, pubdate: 1796376600, progress: 0, videos: 5 }
  ];
  var body = JSON.stringify({
    code: 0, message: 'OK', ttl: 1,
    data: { has_more: true, next_key: 'nk', split_key: 'sk', show_count: 3, tab_type: 1, list: appList }
  });
  var result = runLoon(body, 'https://api.bilibili.com/x/v2/history/toview/v2/list?access_key=x&start_key=&sort_field=1', { sort: '时长↓' });
  assert.strictEqual(result.doneCalls.length, 1);
  var payload = JSON.parse(result.doneCalls[0].body);
  assert.strictEqual(order(payload.data.list), 'BV3,BV1,BV2');
  assert.strictEqual(payload.data.has_more, true);
  assert.strictEqual(payload.data.next_key, 'nk');

  var r2 = runLoon(body, 'https://api.bilibili.com/x/v2/history/toview/v2/list?start_key=abc', { sort: '发布↓' });
  assert.strictEqual(order(JSON.parse(r2.doneCalls[0].body).data.list), 'BV1,BV3,BV2');

  var r3 = runLoon(body, 'https://api.bilibili.com/x/v2/history/toview/v2/list?start_key=abc', { sort: '进度' });
  // 进度：BV3=0，BV2=3，BV1 已看完(-1)→按全片 604
  assert.strictEqual(order(JSON.parse(r3.doneCalls[0].body).data.list), 'BV3,BV2,BV1');
});

test('parseQuery / 翻页 URL: 首次请求判断与 next_key 拼接', function () {
  var q = api.parseQuery('https://api.bilibili.com/x/v2/history/toview/v2/list?access_key=a%2Bb&start_key=&sort_field=1');
  assert.strictEqual(q.access_key, 'a+b');
  assert.strictEqual(q.start_key, '');
  assert.strictEqual(api.isFirstPageRequest('https://api.bilibili.com/x/v2/history/toview/v2/list?access_key=x&start_key='), true);
  assert.strictEqual(api.isFirstPageRequest('https://api.bilibili.com/x/v2/history/toview/v2/list?access_key=x'), true);
  assert.strictEqual(api.isFirstPageRequest('https://api.bilibili.com/x/v2/history/toview/v2/list?access_key=x&start_key=k1'), false);
  assert.strictEqual(
    api.buildNextPageUrl('ak 1', '301_123_0_0'),
    'https://api.bilibili.com/x/v2/history/toview/v2/list?access_key=ak%201&start_key=301_123_0_0'
  );
  var h = api.buildPageRequestHeaders({ headers: { 'User-Agent': 'UA1', Host: 'api.bilibili.com', 'X-Test': 'v' } });
  assert.strictEqual(h['User-Agent'], 'UA1');
  assert.strictEqual(h['app-key'], 'iphone');
  assert.strictEqual(h['X-Test'], 'v');
  assert.strictEqual(h.Host, undefined);
});

function makeMockHttpClient(pages) {
  var calls = [];
  return {
    calls: calls,
    get: function (opts, cb) {
      calls.push(opts);
      var page = pages[calls.length - 1];
      if (typeof page === 'function') page = page(opts);
      if (page === undefined || page === null) { cb('network error', null, null); return; }
      cb(null, { status: 200 }, typeof page === 'string' ? page : JSON.stringify(page));
    }
  };
}

test('Loon 运行时: 首次请求 App 列表时自动拉齐所有分页并整体排序', function () {
  var page1 = {
    code: 0, data: {
      has_more: true, next_key: 'k1', show_count: 5,
      list: [
        { bvid: 'BV1', duration: 100, title: 'A' },
        { bvid: 'BV2', duration: 500, title: 'B' }
      ]
    }
  };
  var http = makeMockHttpClient([
    { code: 0, data: { has_more: true, next_key: 'k2', list: [
      { bvid: 'BV3', duration: 300, title: 'C' },
      { bvid: 'BV1', duration: 100, title: 'A' },   // 重复条目应去掉
      { bvid: 'BV4', duration: 800, title: 'D' }
    ] } },
    { code: 0, data: { has_more: false, next_key: '', list: [
      { bvid: 'BV5', duration: 50, title: 'E' }
    ] } }
  ]);
  var result = runLoon(
    JSON.stringify(page1),
    'https://api.bilibili.com/x/v2/history/toview/v2/list?access_key=ak1&start_key=&sort_field=1',
    { sort: '时长↓' },
    { httpClient: http, headers: { 'X-Test': '1', Host: 'api.bilibili.com' } }
  );
  assert.strictEqual(result.doneCalls.length, 1);
  var payload = JSON.parse(result.doneCalls[0].body);
  assert.strictEqual(order(payload.data.list), 'BV4,BV2,BV3,BV1,BV5');
  assert.strictEqual(payload.data.has_more, false);
  assert.strictEqual(payload.data.next_key, '');
  assert.strictEqual(payload.data.list.length, 5);
  assert.strictEqual(payload.data.show_count, 5);

  assert.strictEqual(http.calls.length, 2);
  assert.ok(http.calls[0].url.indexOf('access_key=ak1') >= 0);
  assert.ok(http.calls[0].url.indexOf('start_key=k1') >= 0);
  assert.ok(http.calls[1].url.indexOf('start_key=k2') >= 0);
  assert.strictEqual(http.calls[0].headers['app-key'], 'iphone');
  assert.strictEqual(http.calls[0].headers['X-Test'], '1');
  assert.strictEqual(http.calls[0].headers.Host, undefined);
  assert.ok(result.logs.join(' ').indexOf('合并 2 个后续分页共 5 条') >= 0);
});

test('Loon 运行时: 翻页失败时回退为只排当前页并保留分页字段', function () {
  var page1 = {
    code: 0, data: {
      has_more: true, next_key: 'k1', show_count: 9,
      list: [
        { bvid: 'BV1', duration: 100, title: 'A' },
        { bvid: 'BV2', duration: 500, title: 'B' }
      ]
    }
  };
  var http = makeMockHttpClient([null]);
  var result = runLoon(
    JSON.stringify(page1),
    'https://api.bilibili.com/x/v2/history/toview/v2/list?access_key=ak1&start_key=',
    { sort: '时长↓' },
    { httpClient: http }
  );
  assert.strictEqual(result.doneCalls.length, 1);
  var payload = JSON.parse(result.doneCalls[0].body);
  assert.strictEqual(order(payload.data.list), 'BV2,BV1');
  assert.strictEqual(payload.data.has_more, true);
  assert.strictEqual(payload.data.next_key, 'k1');
  assert.ok(result.logs.join(' ').indexOf('全量拉取失败') >= 0);
});

test('Loon 运行时: 后续分页请求 / 默认排序 / 非 App 接口不会触发后台翻页', function () {
  var page = {
    code: 0, data: {
      has_more: true, next_key: 'k1',
      list: [
        { bvid: 'BV1', duration: 100 },
        { bvid: 'BV2', duration: 500 }
      ]
    }
  };
  var http = makeMockHttpClient([]);
  var r1 = runLoon(
    JSON.stringify(page),
    'https://api.bilibili.com/x/v2/history/toview/v2/list?access_key=ak1&start_key=k0',
    { sort: '时长↓' },
    { httpClient: http }
  );
  assert.strictEqual(http.calls.length, 0);
  assert.strictEqual(order(JSON.parse(r1.doneCalls[0].body).data.list), 'BV2,BV1');
  assert.strictEqual(JSON.parse(r1.doneCalls[0].body).data.has_more, true);

  var r2 = runLoon(
    JSON.stringify(page),
    'https://api.bilibili.com/x/v2/history/toview/v2/list?access_key=ak1&start_key=',
    { sort: '默认' },
    { httpClient: http }
  );
  assert.strictEqual(http.calls.length, 0);
  assertDoneEmpty(r2.doneCalls);

  var r3 = runLoon(
    JSON.stringify(page),
    'https://api.bilibili.com/x/v2/history/toview/web?access_key=ak1',
    { sort: '时长↓' },
    { httpClient: http }
  );
  assert.strictEqual(http.calls.length, 0);
  assert.strictEqual(order(JSON.parse(r3.doneCalls[0].body).data.list), 'BV2,BV1');
});

test('插件文件: 新旧两版 URL 正则都覆盖 App 列表接口', function () {
  var dir = path.join(__dirname, '..');
  var appUrl = 'https://api.bilibili.com/x/v2/history/toview/v2/list?start_key=&split_key=&ts=1';
  var lpx = fs.readFileSync(path.join(dir, 'BilibiliWatchlaterSort.lpx'), 'utf8');
  var legacy = fs.readFileSync(path.join(dir, 'BilibiliWatchlaterSort-legacy.plugin'), 'utf8');
  var lpxLine = lpx.split(/\r?\n/).filter(function (line) {
    return line.indexOf('${url} ~=') >= 0 && line.indexOf('toview') >= 0 && line.indexOf('response if') === 0;
  })[0] || '';
  var lpxMatch = lpxLine.match(/\$\{url\} ~= \/(.+?)\/i then script/);
  var legacyMatch = legacy.match(/^http-response (\S+) script-path=/m);
  assert.ok(lpxMatch, 'lpx 缺少列表 response if 正则');
  assert.ok(legacyMatch, 'legacy 缺少 http-response 正则');
  assert.ok(new RegExp(lpxMatch[1], 'i').test(appUrl), 'lpx 正则未命中 App v2/list');
  assert.ok(new RegExp(legacyMatch[1]).test(appUrl), 'legacy 正则未命中 App v2/list');
  assert.ok(!new RegExp(lpxMatch[1], 'i').test('https://api.bilibili.com/x/v2/history/toview/v2/list/del'), 'lpx 不应命中 /del');
  assert.ok(!new RegExp(legacyMatch[1]).test('https://api.bilibili.com/x/v2/history/toview/v2/list/del'), 'legacy 不应命中 /del');
});

test('我的页入口: sections_v2 注入“稍后再看排序”到更多服务首位，并复刻去广告清理', function () {
  var payload = {
    code: 0,
    data: {
      mid: 1, answer: {}, live_tip: 1, vip_section: {}, vip_section_v2: {}, modular_vip_section: {},
      vip_type: 0, vip: { status: 0, type: 0 }, sections_v2: [{ title: '旧', items: [] }]
    }
  };
  var r = api.applyMinePayload(payload, '时长↓');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.sortType, 'duration:R');
  assert.strictEqual(payload.data.answer, undefined);
  assert.strictEqual(payload.data.live_tip, undefined);
  assert.strictEqual(payload.data.vip_section, undefined);
  assert.strictEqual(payload.data.vip_section_v2, undefined);
  assert.strictEqual(payload.data.modular_vip_section, undefined);
  assert.strictEqual(payload.data.vip_type, 2);
  assert.strictEqual(payload.data.vip.status, 1);
  assert.strictEqual(payload.data.vip.type, 2);
  assert.strictEqual(payload.data.vip.due_date, 9005270400000);
  assert.strictEqual(payload.data.vip.role, 15);

  var sections = payload.data.sections_v2;
  assert.strictEqual(sections.length, 3);
  var more = sections[2];
  assert.strictEqual(more.title, '更多服务');
  assert.strictEqual(more.items[0].id, 2831);
  assert.strictEqual(more.items[0].title, '稍后再看排序 · 时长↓');
  assert.strictEqual(more.items[0].uri, 'https://api.bilibili.com/__watchlater_sort__');
  assert.strictEqual(more.items[1].id, 407);
  assert.strictEqual(more.items[2].id, 410);
  assert.strictEqual(sections[0].items.length, 4);
  assert.strictEqual(sections[0].items[3].id, 2830);
  // 不污染默认常量（再次生成应干净）
  var fresh = api.buildSections('默认');
  assert.strictEqual(fresh[2].items[0].title, '稍后再看排序 · 默认');
  assert.strictEqual(fresh[2].items.length, 3);
  assert.strictEqual(api.DEFAULT_SECTIONS[2].items.length, 2);
});

test('Loon 运行时: 我的页响应（mine 与 %6dine 变体）都注入入口', function () {
  var mineBody = JSON.stringify({
    code: 0,
    data: { answer: {}, vip_type: 0, vip: { status: 0 }, sections_v2: [], mid: 9 }
  });
  var urls = [
    'https://app.bilibili.com/x/v2/account/mine?access_key=ak&ts=1',
    'https://app.bilibili.com/x/v2/account/%6dine?access_key=ak&ts=1'
  ];
  urls.forEach(function (u) {
    var result = runLoon(mineBody, u, { sort: '发布↓' });
    assert.strictEqual(result.doneCalls.length, 1);
    var payload = JSON.parse(result.doneCalls[0].body);
    var more = payload.data.sections_v2[2];
    assert.strictEqual(more.items[0].title, '稍后再看排序 · 发布↓');
    assert.strictEqual(more.items[0].uri, 'https://api.bilibili.com/__watchlater_sort__');
    assert.ok(result.logs.join(' ').indexOf('我的页入口已注入') >= 0);
  });
  // 未知接口 path 不处理
  var r = runLoon(mineBody, 'https://app.bilibili.com/x/v2/account/other', { sort: '发布↓' });
  assertDoneEmpty(r.doneCalls);
});

test('设置优先级: persistentStore 覆盖插件参数', function () {
  var body = JSON.stringify({ code: 0, data: { count: 4, list: clone(fixture) } });
  var store = makeMockStore({ bilibili_watchlater_sort: 'duration:R' });
  var result = runLoon(body, 'https://api.bilibili.com/x/v2/history/toview', { sort: '标题' }, { store: store });
  assert.strictEqual(order(JSON.parse(result.doneCalls[0].body).data.list), expected['duration:R']);
  assert.ok(result.logs.join(' ').indexOf('时长↓') >= 0);

  // 持久化值无效时回退到插件参数
  var badStore = makeMockStore({ bilibili_watchlater_sort: 'bogus' });
  var result2 = runLoon(body, 'https://api.bilibili.com/x/v2/history/toview', { sort: '标题' }, { store: badStore });
  assert.strictEqual(order(JSON.parse(result2.doneCalls[0].body).data.list), expected['vTitle']);

  // 我的页标题跟随持久化设置
  var mineBody = JSON.stringify({ code: 0, data: { sections_v2: [] } });
  var mine = runLoon(mineBody, 'https://app.bilibili.com/x/v2/account/%6dine?x=1', { sort: '标题' }, { store: store });
  var payload = JSON.parse(mine.doneCalls[0].body);
  assert.strictEqual(payload.data.sections_v2[2].items[0].title, '稍后再看排序 · 时长↓');
});

test('设置页: request script 返回本地 HTML，选择/重置写入 persistentStore', function () {
  var store = makeMockStore({});
  var r1 = runLoonRequest('https://api.bilibili.com/__watchlater_sort__?sort=duration%3AR', { sort: '标题' }, { store: store });
  assert.strictEqual(r1.doneCalls.length, 1);
  var resp = r1.doneCalls[0].response;
  assert.ok(resp, '应返回 response 对象');
  assert.strictEqual(resp.status, 200);
  assert.ok(/text\/html/.test(resp.headers['Content-Type']));
  assert.ok(resp.body.indexOf('稍后再看排序') >= 0);
  assert.ok(resp.body.indexOf('时长↓') >= 0);
  assert.ok(resp.body.indexOf('class="btn on"') >= 0, '当前排序应高亮');
  assert.ok(resp.body.indexOf('?sort=duration%3AR') >= 0);
  assert.strictEqual(store.data.bilibili_watchlater_sort, 'duration:R');

  // 再次打开页面：应显示已自定义且高亮时长↓
  var r2 = runLoonRequest('https://api.bilibili.com/__watchlater_sort__', { sort: '标题' }, { store: store });
  assert.ok(r2.doneCalls[0].response.body.indexOf('已自定义') >= 0);

  // 重置：清空存储并回落到插件参数（标题）
  var r3 = runLoonRequest('https://api.bilibili.com/__watchlater_sort__?sort=__reset__', { sort: '标题' }, { store: store });
  assert.strictEqual(store.data.bilibili_watchlater_sort, '');
  var html3 = r3.doneCalls[0].response.body;
  assert.ok(html3.indexOf('跟随插件参数') >= 0);
  assert.ok(html3.indexOf('当前生效：<b>标题</b>') >= 0);

  // 无效 sort 值不写存储、不报错
  var r4 = runLoonRequest('https://api.bilibili.com/__watchlater_sort__?sort=nope', { sort: '标题' }, { store: store });
  assert.strictEqual(store.data.bilibili_watchlater_sort, '');
  assert.strictEqual(r4.doneCalls.length, 1);

  // 非设置 URL 的 request script 不响应（Loon 不会把其它请求交给本脚本）
  var r5 = runLoonRequest('https://api.bilibili.com/x/v2/history/toview?access_key=x', { sort: '标题' }, { store: store });
  assert.strictEqual(r5.doneCalls.length, 0);
});

test('我的页 RE: 过滤/直通逻辑', function () {
  assert.strictEqual(api.isMineUrl('https://app.bilibili.com/x/v2/account/mine?access_key=x'), true);
  assert.strictEqual(api.isMineUrl('https://app.bilibili.com/x/v2/account/%6dine?access_key=x'), true);
  assert.strictEqual(api.isMineUrl('https://api.bilibili.com/x/v2/account/mine?access_key=x'), false);
  assert.strictEqual(api.isMineUrl('https://app.bilibili.com/x/v2/account/mine2'), false);
  assert.strictEqual(api.isSettingsUrl('https://api.bilibili.com/__watchlater_sort__?sort=vTitle'), true);
  assert.strictEqual(api.isSettingsUrl('https://api.bilibili.com/__watchlater_sort__x'), false);
  assert.strictEqual(api.isTargetUrl('https://app.bilibili.com/x/v2/account/mine?access_key=x'), false);
});

test('我的页 request script: 自行拉取原始 mine 并本地响应（注入入口 + 排序标题）', function () {
  var store = makeMockStore({});
  var calls = [];
  var mock = {
    get: function (opts, cb) {
      calls.push(opts);
      cb(null, { status: 200 }, JSON.stringify({
        code: 0,
        data: {
          answer: { id: 1 },
          live_tip: { x: 1 },
          vip_section: {},
          vip_section_v2: {},
          modular_vip_section: {},
          vip: { status: 0, type: 0 },
          sections_v2: [{ title: '原板块', items: [] }]
        }
      }));
    }
  };
  var r = runLoonRequest('https://app.bilibili.com/x/v2/account/mine?access_key=x', { sort: '时长↓' }, { store: store, httpClient: mock });
  assert.strictEqual(r.doneCalls.length, 1);
  var resp = r.doneCalls[0].response;
  assert.ok(resp, '应返回本地 response');
  assert.strictEqual(resp.status, 200);
  assert.ok(/application\/json/.test(resp.headers['Content-Type']));
  var payload = JSON.parse(resp.body);
  assert.strictEqual(payload.code, 0);
  assert.strictEqual(payload.data.sections_v2.length, 3);
  assert.strictEqual(payload.data.sections_v2[2].items[0].title, '稍后再看排序 · 时长↓');
  assert.strictEqual(payload.data.sections_v2[2].items[0].uri, api.SETTINGS_URI);
  assert.strictEqual(payload.data.sections_v2[2].items[0].id, 2831);
  assert.strictEqual(payload.data.answer, undefined);
  assert.strictEqual(payload.data.vip.status, 1);
  assert.strictEqual(payload.data.vip.due_date, 9005270400000);
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].url, 'https://app.bilibili.com/x/v2/account/mine?access_key=x');
  assert.strictEqual(calls[0].headers['app-key'], 'iphone');
  assert.ok(calls[0].headers['user-agent']);
  assert.strictEqual(calls[0].headers.host, undefined);
});

test('我的页 request script: 拉取失败/非 JSON/接口报错时原样放行一次', function () {
  var store = makeMockStore({});
  var errMock = { get: function (opts, cb) { cb('network fail'); } };
  var r1 = runLoonRequest('https://app.bilibili.com/x/v2/account/mine?access_key=x', { sort: '时长↓' }, { store: store, httpClient: errMock });
  assert.strictEqual(r1.doneCalls.length, 1);
  assertDoneEmpty(r1.doneCalls);

  var badJson = { get: function (opts, cb) { cb(null, { status: 200 }, '<html>bad</html>'); } };
  var r2 = runLoonRequest('https://app.bilibili.com/x/v2/account/mine?access_key=x', { sort: '时长↓' }, { store: store, httpClient: badJson });
  assertDoneEmpty(r2.doneCalls);

  var badCode = { get: function (opts, cb) { cb(null, { status: 200 }, JSON.stringify({ code: -101, message: '账号未登录' })); } };
  var r3 = runLoonRequest('https://app.bilibili.com/x/v2/account/mine?access_key=x', { sort: '时长↓' }, { store: store, httpClient: badCode });
  assertDoneEmpty(r3.doneCalls);

  var noClient = runLoonRequest('https://app.bilibili.com/x/v2/account/mine?access_key=x', { sort: '时长↓' }, { store: store });
  assertDoneEmpty(noClient.doneCalls);
});

test('插件文件: 所有候选排序名都能被脚本识别', function () {
  var dir = path.join(__dirname, '..');
  var files = ['BilibiliWatchlaterSort.lpx', 'BilibiliWatchlaterSort-legacy.plugin'];
  files.forEach(function (f) {
    var text = fs.readFileSync(path.join(dir, f), 'utf8');
    var m = text.match(/^sort\s*=\s*select,(.+?),type=/m);
    assert.ok(m, f + ' 缺少 sort select 参数');
    var candidates = m[1].split(',').map(function (s) { return s.trim().replace(/^"|"$/g, ''); });
    assert.strictEqual(candidates.length, 12, f + ' 候选数量');
    candidates.forEach(function (c) {
      assert.ok(api.normalizeSortType(c), f + ' 候选未被识别: ' + c);
    });
  });
});

console.log('\n全部通过：' + passed + ' 项');
