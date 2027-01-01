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
    $request: {
      url: url,
      headers: (extra && extra.headers) || {},
      method: (extra && extra.method) || 'GET',
      body: extra && extra.body
    },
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

test('我的页入口: sections_v2 注入固定名“稍后再看设置”到更多服务首位，并复刻去广告清理', function () {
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
  assert.strictEqual(more.items[0].title, '稍后再看设置');
  assert.strictEqual(more.items[0].uri, 'https://api.bilibili.com/__watchlater_sort__');
  assert.strictEqual(more.items[1].id, 407);
  assert.strictEqual(more.items[2].id, 410);
  assert.strictEqual(sections[0].items.length, 4);
  assert.strictEqual(sections[0].items[3].id, 2830);
  // 不污染默认常量（再次生成应干净）
  var fresh = api.buildSections('默认');
  assert.strictEqual(fresh[2].items[0].title, '稍后再看设置');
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
    assert.strictEqual(more.items[0].title, '稍后再看设置');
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

  // 我的页入口标题固定，不随持久化设置变化
  var mineBody = JSON.stringify({ code: 0, data: { sections_v2: [] } });
  var mine = runLoon(mineBody, 'https://app.bilibili.com/x/v2/account/%6dine?x=1', { sort: '标题' }, { store: store });
  var payload = JSON.parse(mine.doneCalls[0].body);
  assert.strictEqual(payload.data.sections_v2[2].items[0].title, '稍后再看设置');
});

test('设置页: request script 返回本地 HTML，选择/重置写入 persistentStore', function () {
  var store = makeMockStore({});
  var r1 = runLoonRequest('https://api.bilibili.com/__watchlater_sort__?sort=duration%3AR', { sort: '标题' }, { store: store });
  assert.strictEqual(r1.doneCalls.length, 1);
  var resp = r1.doneCalls[0].response;
  assert.ok(resp, '应返回 response 对象');
  assert.strictEqual(resp.status, 200);
  assert.ok(/text\/html/.test(resp.headers['Content-Type']));
  assert.ok(resp.body.indexOf('稍后再看设置') >= 0);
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
  assert.strictEqual(api.isMineUrl('https://app.bilibili.com/x/v2/account/mine/ipad?access_key=x'), true);
  assert.strictEqual(api.isMineUrl('https://app.bilibili.com/x/v2/account/%6dine/ipad?access_key=x'), true);
  assert.strictEqual(api.isMineUrl('https://api.bilibili.com/x/v2/account/mine?access_key=x'), false);
  assert.strictEqual(api.isMineUrl('https://app.bilibili.com/x/v2/account/mine2'), false);
  assert.strictEqual(api.isMineUrl('https://app.bilibili.com/x/v2/account/mine/ipadx'), false);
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
  assert.strictEqual(payload.data.sections_v2[2].items[0].title, '稍后再看设置');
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

test('我的页 iPad: /mine/ipad 保留 ipad_* 原结构，只在 ipad_more_sections 首位插入入口', function () {
  function makeIpadPayload() {
    return {
      code: 0,
      data: {
        mid: 1,
        vip_type: 2,
        vip: { status: 1, type: 2, due_date: 1840982400000 },
        modular_vip_section: { foo: 1 },
        use_modular_vip_section: false,
        ipad_section_style: 1,
        ipad_sections: [
          { id: 781, title: '离线缓存', uri: 'bilibili://user_center/download' },
          { id: 782, title: '历史记录', uri: 'bilibili://user_center/history' },
          { id: 783, title: '我的收藏', uri: 'bilibili://user_center/favourite' },
          { id: 784, title: '稍后再看', uri: 'bilibili://user_center/watch_later' }
        ],
        ipad_upper_sections: [
          { id: 785, title: '投稿', uri: '/uper/user_center/add_archive' },
          { id: 786, title: '创作首页', uri: '/uper/homevc' }
        ],
        ipad_recommend_sections: [
          { id: 789, title: '我的关注', uri: 'bilibili://user_center/myfollows' },
          { id: 790, title: '我的消息', uri: 'bilibili://link/im_home' }
        ],
        ipad_more_sections: [
          { id: 797, title: '我的客服', uri: 'bilibili://user_center/feedback', icon: 'x', mng_resource: { icon_id: 0, icon: '' }, corner_pixel: 0, biz_type: 0 },
          { id: 1070, title: '青少年守护', uri: 'https://www.bilibili.com/h5/teenagers/home?navhide=1' },
          { id: 798, title: '设置', uri: 'bilibili://user_center/setting' }
        ]
      }
    };
  }
  var payload = makeIpadPayload();
  var original = JSON.parse(JSON.stringify(payload));
  var r = api.applyMinePayload(payload, '时长↓');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.sortType, 'duration:R');
  // 手机版字段不被强行塞入
  assert.strictEqual(payload.data.sections_v2, undefined);
  // 其它 ipad_* 结构与顺序原样保留
  assert.deepStrictEqual(payload.data.ipad_sections, original.data.ipad_sections);
  assert.deepStrictEqual(payload.data.ipad_upper_sections, original.data.ipad_upper_sections);
  assert.deepStrictEqual(payload.data.ipad_recommend_sections, original.data.ipad_recommend_sections);
  assert.deepStrictEqual(payload.data.vip, original.data.vip);
  assert.deepStrictEqual(payload.data.modular_vip_section, original.data.modular_vip_section);
  // 更多服务首位插入入口，原有条目不丢
  var more = payload.data.ipad_more_sections;
  assert.strictEqual(more.length, 4);
  assert.strictEqual(more[0].id, 2831);
  assert.strictEqual(more[0].title, '稍后再看设置');
  assert.strictEqual(more[0].uri, 'https://api.bilibili.com/__watchlater_sort__');
  assert.ok(/^https?:\/\//.test(more[0].icon));
  assert.deepStrictEqual(more[0].mng_resource, { icon_id: 0, icon: '' });
  assert.strictEqual(more[0].corner_pixel, 0);
  assert.strictEqual(more[0].biz_type, 0);
  assert.deepStrictEqual([more[1].id, more[2].id, more[3].id], [797, 1070, 798]);
  // 重复调用不产生重复入口
  api.applyMinePayload(payload, '发布↓');
  assert.strictEqual(payload.data.ipad_more_sections.length, 4);
  assert.strictEqual(payload.data.ipad_more_sections.filter(function (it) { return it.id === 2831; }).length, 1);
});

test('我的页 request script iPad: 自行拉取 /mine/ipad 并本地响应注入入口', function () {
  var store = makeMockStore({});
  var calls = [];
  var ipadPayload = {
    code: 0,
    data: {
      vip_type: 2,
      vip: { status: 1, type: 2, due_date: 1840982400000 },
      ipad_section_style: 1,
      ipad_sections: [{ id: 781, title: '离线缓存', uri: 'bilibili://user_center/download' }],
      ipad_recommend_sections: [{ id: 789, title: '我的关注' }],
      ipad_more_sections: [{ id: 797, title: '我的客服' }, { id: 1070, title: '青少年守护' }, { id: 798, title: '设置' }]
    }
  };
  var mock = {
    get: function (opts, cb) {
      calls.push(opts);
      cb(null, { status: 200 }, JSON.stringify(ipadPayload));
    }
  };
  var r = runLoonRequest('https://app.bilibili.com/x/v2/account/mine/ipad?access_key=x', { sort: '时长↓' }, { store: store, httpClient: mock });
  assert.strictEqual(r.doneCalls.length, 1);
  var resp = r.doneCalls[0].response;
  assert.ok(resp, '应返回本地 response');
  assert.strictEqual(resp.status, 200);
  assert.ok(/application\/json/.test(resp.headers['Content-Type']));
  var payload = JSON.parse(resp.body);
  assert.strictEqual(payload.data.sections_v2, undefined);
  assert.deepStrictEqual(payload.data.ipad_sections, ipadPayload.data.ipad_sections);
  assert.strictEqual(payload.data.ipad_more_sections.length, 4);
  assert.strictEqual(payload.data.ipad_more_sections[0].title, '稍后再看设置');
  assert.strictEqual(payload.data.ipad_more_sections[0].uri, api.SETTINGS_URI);
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].url, 'https://app.bilibili.com/x/v2/account/mine/ipad?access_key=x');
  assert.ok(r.logs.join(' ').indexOf('我的页入口已注入') >= 0);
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

test('登录态: 从请求头收集 Cookie/UA，解析 csrf，标记已看条目', function () {
  assert.strictEqual(api.getHeader({ 'User-Agent': 'UA', 'cookie': 'a=1' }, 'user-agent'), 'UA');
  assert.strictEqual(api.getHeader({ Cookie: ['a=1', 'b=2'] }, 'COOKIE'), 'a=1; b=2');
  assert.strictEqual(api.getHeader(null, 'cookie'), '');
  var cookies = api.parseCookies('DedeUserID=99; bili_jct=csrf123; SESSDATA=x%3Dy; bili_jct=dup');
  assert.strictEqual(cookies.DedeUserID, '99');
  assert.strictEqual(cookies.bili_jct, 'csrf123');
  assert.strictEqual(cookies.SESSDATA, 'x%3Dy');

  var store = makeMockStore({});
  var r = runLoonRequest('https://api.bilibili.com/__watchlater_sort__', { sort: '时长' }, {
    store: store,
    headers: { cookie: 'DedeUserID=99; bili_jct=csrf123', 'User-Agent': 'BiliApp/9.0' }
  });
  assert.strictEqual(r.doneCalls.length, 1);
  var saved = JSON.parse(store.data[api.AUTH_KEY]);
  assert.strictEqual(saved.cookie, 'DedeUserID=99; bili_jct=csrf123');
  assert.strictEqual(saved.ua, 'BiliApp/9.0');

  // 非哔哩哔哩 UA 不覆盖已保存的 App UA
  runLoonRequest('https://api.bilibili.com/__watchlater_sort__', { sort: '时长' }, {
    store: store,
    headers: { cookie: 'DedeUserID=99; bili_jct=csrf123', 'User-Agent': 'Safari/1' }
  });
  assert.strictEqual(JSON.parse(store.data[api.AUTH_KEY]).ua, 'BiliApp/9.0');

  assert.strictEqual(api.isWatchedItem({ progress: -1 }), true);
  assert.strictEqual(api.isWatchedItem({ progress: 0 }), false);
  assert.strictEqual(api.isWatchedItem({}), false);
  assert.strictEqual(api.isWatchedItem(null), false);
});

test('自动移除已看: 响应中过滤已看条目并调用 del 接口，记录历史', function () {
  var store = makeMockStore({
    bilibili_watchlater_auto_remove_v1: '1',
    bilibili_watchlater_auth_v1: JSON.stringify({ cookie: 'DedeUserID=99; bili_jct=csrfA', ua: 'BiliApp/9.0' })
  });
  var posts = [];
  var http = {
    post: function (opts, cb) {
      posts.push(opts);
      cb(null, { status: 200 }, JSON.stringify({ code: 0, message: '0' }));
    }
  };
  var body = JSON.stringify({ code: 0, data: { count: 4, list: clone(fixture) } });
  var result = runLoon(body, 'https://api.bilibili.com/x/v2/history/toview?access_key=x', { sort: '时长' }, {
    httpClient: http, store: store
  });
  assert.strictEqual(result.doneCalls.length, 1);
  var payload = JSON.parse(result.doneCalls[0].body);
  assert.strictEqual(order(payload.data.list), 'BV3,BV4,BV1');   // BV2(progress=-1) 被过滤
  assert.strictEqual(posts.length, 1);
  assert.strictEqual(posts[0].url, 'https://api.bilibili.com/x/v2/history/toview/del');
  assert.ok(posts[0].body.indexOf('csrf=csrfA') >= 0);
  assert.ok(posts[0].body.indexOf('bvid=BV2') >= 0);
  var hist = JSON.parse(store.data[api.HISTORY_KEY]);
  assert.strictEqual(hist.length, 1);
  assert.strictEqual(hist[0].bvid, 'BV2');
  assert.strictEqual(hist[0].reason, '自动移除已看');
  assert.ok(result.logs.join(' ').indexOf('自动移除已看') >= 0);
  // 完整列表被缓存（不含已移除条目）
  var cached = JSON.parse(store.data[api.CACHE_KEY]).items;
  assert.strictEqual(cached.length, 3);
  assert.strictEqual(cached.filter(function (x) { return x.bvid === 'BV2'; }).length, 0);
});

test('自动移除已看: 缺少登录态时只从本次列表隐藏并提示', function () {
  var store = makeMockStore({ bilibili_watchlater_auto_remove_v1: '1' });
  var called = 0;
  var http = { post: function () { called++; } };
  var body = JSON.stringify({ code: 0, data: { count: 4, list: clone(fixture) } });
  var result = runLoon(body, 'https://api.bilibili.com/x/v2/history/toview', { sort: '默认' }, {
    httpClient: http, store: store
  });
  assert.strictEqual(result.doneCalls.length, 1);
  assert.strictEqual(order(JSON.parse(result.doneCalls[0].body).data.list), 'BV1,BV3,BV4');
  assert.strictEqual(called, 0);
  assert.ok(result.logs.join(' ').indexOf('缺少登录态') >= 0);
});

function makeApiMock(opts) {
  opts = opts || {};
  var calls = [];
  return {
    calls: calls,
    get: function (o, cb) {
      calls.push({ method: 'GET', opts: o });
      if (opts.get) { opts.get(o, cb); return; }
      cb(null, { status: 200 }, JSON.stringify({ code: 0, data: { list: [], medias: [], has_more: false } }));
    },
    post: function (o, cb) {
      calls.push({ method: 'POST', opts: o });
      if (opts.post) { opts.post(o, cb); return; }
      cb(null, { status: 200 }, JSON.stringify({ code: 0, message: '0' }));
    }
  };
}

function apiRequest(actionPayload, store, http, sort, headers) {
  return runLoonRequest(api.SETTINGS_API_URI, { sort: sort || '时长↓' }, {
    store: store, httpClient: http, method: 'POST', body: JSON.stringify(actionPayload),
    headers: headers || { cookie: 'DedeUserID=99; bili_jct=csrf123', 'User-Agent': 'BiliApp/9.0' }
  });
}

function apiResponse(fire) {
  assert.strictEqual(fire.doneCalls.length, 1);
  var resp = fire.doneCalls[0].response;
  assert.ok(resp && /application\/json/.test(resp.headers['Content-Type']));
  return JSON.parse(resp.body);
}

test('设置 API: state / setAutoRemove / saveTpl / history / 未知操作', function () {
  var store = makeMockStore({ bilibili_watchlater_sort: 'duration:R' });
  var http = makeApiMock({});
  var r1 = apiResponse(apiRequest({ action: 'state' }, store, http));
  assert.strictEqual(r1.ok, true);
  assert.strictEqual(r1.sort, 'duration:R');
  assert.strictEqual(r1.autoRemove, false);
  assert.strictEqual(r1.hasCsrf, true);
  assert.strictEqual(r1.exportTpl, api.DEFAULT_EXPORT_TPL);

  var r2 = apiResponse(apiRequest({ action: 'setAutoRemove', value: '1' }, store, http));
  assert.strictEqual(r2.ok, true);
  assert.strictEqual(r2.autoRemove, true);
  assert.strictEqual(store.data[api.AUTO_REMOVE_KEY], '1');
  var r3 = apiResponse(apiRequest({ action: 'setAutoRemove', value: '0' }, store, http));
  assert.strictEqual(r3.autoRemove, false);
  assert.strictEqual(store.data[api.AUTO_REMOVE_KEY], '0');

  var r4 = apiResponse(apiRequest({ action: 'saveTpl', template: 'https://x.test/${ITEM.bvid}' }, store, http));
  assert.strictEqual(r4.ok, true);
  assert.strictEqual(store.data[api.EXPORT_TPL_KEY], 'https://x.test/${ITEM.bvid}');
  var r5 = apiResponse(apiRequest({ action: 'saveTpl', template: '' }, store, http));
  assert.strictEqual(r5.template, api.DEFAULT_EXPORT_TPL);
  var r6 = apiResponse(apiRequest({ action: 'saveTpl', template: new Array(503).join('x') }, store, http));
  assert.strictEqual(r6.ok, false);
  assert.ok(r6.error.indexOf('模板过长') >= 0);

  // 直接向 sandbox store 写历史（Node 侧 $persistentStore 未定义，store 在 vm 沙箱里）
  store.data[api.HISTORY_KEY] = JSON.stringify([{ key: 'bvid:BV1', bvid: 'BV1', aid: 1, title: 'A' }]);
  var r7 = apiResponse(apiRequest({ action: 'history' }, store, http));
  assert.strictEqual(r7.ok, true);
  assert.strictEqual(r7.items.length, 1);
  var r8 = apiResponse(apiRequest({ action: 'clearHistory' }, store, http));
  assert.strictEqual(r8.ok, true);
  assert.strictEqual(store.data[api.HISTORY_KEY], '[]');
  var r9 = apiResponse(apiRequest({ action: 'nope' }, store, http));
  assert.strictEqual(r9.ok, false);
  assert.ok(r9.error.indexOf('未知操作') >= 0);
});

test('设置 API: delHistory 单条删除移除记录（不需要网络）', function () {
  var store = makeMockStore({});
  store.data[api.HISTORY_KEY] = JSON.stringify([
    { key: 'bvid:BV1', bvid: 'BV1', aid: 1, title: 'A' },
    { key: 'bvid:BV2', bvid: 'BV2', aid: 2, title: 'B' },
    { key: 'bvid:BV3', bvid: 'BV3', aid: 3, title: 'C' }
  ]);
  // 不传 httpClient：白名单应放行 delHistory
  var r1 = apiResponse(apiRequest({ action: 'delHistory', key: 'bvid:BV2' }, store, null));
  assert.strictEqual(r1.ok, true);
  var left = JSON.parse(store.data[api.HISTORY_KEY]);
  assert.strictEqual(left.length, 2);
  assert.strictEqual(left[0].bvid, 'BV1');
  assert.strictEqual(left[1].bvid, 'BV3');

  // 缺 key 时用 bvid 兜底；再删一条
  var r2 = apiResponse(apiRequest({ action: 'delHistory', bvid: 'BV1' }, store, null));
  assert.strictEqual(r2.ok, true);
  left = JSON.parse(store.data[api.HISTORY_KEY]);
  assert.strictEqual(left.length, 1);
  assert.strictEqual(left[0].bvid, 'BV3');

  // 缺少任何标识时报错且不改动记录
  var r3 = apiResponse(apiRequest({ action: 'delHistory' }, store, null));
  assert.strictEqual(r3.ok, false);
  assert.ok(r3.error.indexOf('缺少记录标识') >= 0);
  assert.strictEqual(JSON.parse(store.data[api.HISTORY_KEY]).length, 1);
});

test('设置 API: 移除已看完 / 清空 / 手动移除 / 恢复', function () {
  var listUrl = 'https://api.bilibili.com/x/v2/history/toview/v2/list?access_key=ak&start_key=';
  var store = makeMockStore({ bilibili_watchlater_list_url_v1: listUrl });
  var posts = [];
  var api2 = makeApiMock({
    get: function (o, cb) {
      var list = o.url.indexOf('fav') >= 0 ? [] : [
        { aid: 1, bvid: 'BV1', title: 'A', progress: -1 },
        { aid: 2, bvid: 'BV2', title: 'B', progress: 5 }
      ];
      cb(null, { status: 200 }, JSON.stringify({ code: 0, data: { has_more: false, list: list } }));
    },
    post: function (o, cb) {
      posts.push(o);
      if (o.url.indexOf('/add') >= 0 && o.body.indexOf('bvid=BVF') >= 0) {
        cb(null, { status: 200 }, JSON.stringify({ code: -400, message: '请求错误' }));
        return;
      }
      cb(null, { status: 200 }, JSON.stringify({ code: 0, message: '0' }));
    }
  });

  // 移除已看完：del {viewed:true}
  var r1 = apiResponse(apiRequest({ action: 'removeWatched' }, store, api2));
  assert.strictEqual(r1.ok, true);
  assert.strictEqual(r1.removed, 1);
  var delCall = posts.filter(function (p) { return p.url.indexOf('/del') >= 0; })[0];
  assert.ok(delCall && delCall.body.indexOf('csrf=csrf123') >= 0 && delCall.body.indexOf('viewed=true') >= 0);
  var hist = JSON.parse(store.data[api.HISTORY_KEY]);
  assert.strictEqual(hist[0].bvid, 'BV1');
  assert.strictEqual(hist[0].reason, '移除已看完');

  // 清空稍后再看
  var r2 = apiResponse(apiRequest({ action: 'clearAll' }, store, api2));
  assert.strictEqual(r2.ok, true);
  assert.strictEqual(r2.removed, 2);
  var clearCall = posts.filter(function (p) { return p.url.indexOf('/clear') >= 0; })[0];
  assert.ok(clearCall && clearCall.body.indexOf('csrf=csrf123') >= 0);
  assert.strictEqual(JSON.parse(store.data[api.CACHE_KEY]).items.length, 0);
  var hist2 = JSON.parse(store.data[api.HISTORY_KEY]);
  assert.strictEqual(hist2.length, 2);   // BV1 去重后与 BV2 一起记录
  assert.ok(hist2.every(function (h) { return h.reason === '清空稍后再看'; }));

  // 手动移除 aid=2
  var r3 = apiResponse(apiRequest({ action: 'remove', aids: [2] }, store, api2));
  assert.strictEqual(r3.ok, true);
  assert.strictEqual(r3.removed, 1);
  assert.strictEqual(r3.failed, 0);
  var hist3 = JSON.parse(store.data[api.HISTORY_KEY]);
  assert.strictEqual(hist3[0].bvid, 'BV2');
  assert.strictEqual(hist3[0].reason, '手动移除');
  // 给失败恢复目标 BVF 也补一条历史记录
  hist3.push({ key: 'bvid:BVF', bvid: 'BVF', aid: 99, title: 'F' });
  store.data[api.HISTORY_KEY] = JSON.stringify(hist3);

  // 恢复：BV1 成功、BVF 失败，成功的从历史里移除
  var r4 = apiResponse(apiRequest({
    action: 'restore',
    items: [{ key: 'bvid:BV1', bvid: 'BV1' }, { key: 'bvid:BVF', bvid: 'BVF' }]
  }, store, api2));
  assert.strictEqual(r4.ok, true);
  assert.strictEqual(r4.restored, 1);
  assert.strictEqual(r4.failed, 1);
  var hist4 = JSON.parse(store.data[api.HISTORY_KEY]);
  assert.strictEqual(hist4.filter(function (h) { return h.bvid === 'BV1'; }).length, 0);
  assert.strictEqual(hist4.filter(function (h) { return h.bvid === 'BVF'; }).length, 1);
});

test('设置 API: 导出（拉取列表/失败回退缓存）、收藏夹、批量添加', function () {
  var listUrl = 'https://api.bilibili.com/x/v2/history/toview/v2/list?access_key=ak&start_key=';
  var store = makeMockStore({ bilibili_watchlater_list_url_v1: listUrl });
  var mock = makeApiMock({
    get: function (o, cb) {
      if (o.url.indexOf('folder/created/list-all') >= 0) {
        cb(null, { status: 200 }, JSON.stringify({ code: 0, data: { list: [
          { id: 123, title: '收藏夹A', media_count: 2 }
        ] } }));
        return;
      }
      if (o.url.indexOf('fav/resource/list') >= 0) {
        var pn = /pn=(\d+)/.exec(o.url)[1];
        cb(null, { status: 200 }, JSON.stringify({ code: 0, data: {
          medias: pn === '1' ? [{ aid: 1, bvid: 'BV1', title: 'T1', upper: { name: 'UP1' } }] : [],
          has_more: pn === '1'
        } }));
        return;
      }
      if (o.url.indexOf('toview/v2/list') >= 0) {
        var list = o.url.indexOf('start_key=k2') >= 0
          ? [{ aid: 3, bvid: 'BV3', title: 'C', duration: 50, progress: 1 }]
          : [{ aid: 1, bvid: 'BV1', title: 'A', duration: 500, progress: 1 }];
        var more = o.url.indexOf('start_key=k2') < 0;
        cb(null, { status: 200 }, JSON.stringify({ code: 0, data: {
          has_more: more, next_key: more ? 'k2' : '', list: list
        } }));
        return;
      }
      cb(null, { status: 200 }, JSON.stringify({ code: 0, data: {} }));
    }
  });

  // 导出：自动翻页并按当前排序（时长↓）返回精简列表
  var r1 = apiResponse(apiRequest({ action: 'export' }, store, mock));
  assert.strictEqual(r1.ok, true);
  assert.strictEqual(r1.items.length, 2);
  assert.strictEqual(r1.items[0].bvid, 'BV1');
  assert.strictEqual(r1.items[1].bvid, 'BV3');
  assert.strictEqual(r1.template, api.DEFAULT_EXPORT_TPL);
  assert.strictEqual(JSON.parse(store.data[api.CACHE_KEY]).items.length, 2);

  // 收藏夹列表：up_mid 取自 DedeUserID
  var r2 = apiResponse(apiRequest({ action: 'favFolders' }, store, mock));
  assert.strictEqual(r2.ok, true);
  assert.strictEqual(r2.folders[0].id, 123);
  assert.strictEqual(r2.folders[0].title, '收藏夹A');
  var foldersCall = mock.calls.filter(function (c) { return c.opts.url.indexOf('folder/created') >= 0; })[0];
  assert.ok(foldersCall.opts.url.indexOf('up_mid=99') >= 0);

  // 收藏夹视频分页
  var r3 = apiResponse(apiRequest({ action: 'favItems', mediaId: 123 }, store, mock));
  assert.strictEqual(r3.ok, true);
  assert.strictEqual(r3.partial, undefined);
  assert.strictEqual(r3.items.length, 1);
  assert.strictEqual(r3.items[0].bvid, 'BV1');
  assert.strictEqual(r3.items[0].ownerName, 'UP1');

  // 批量添加（无 setTimeout 时同步顺序执行；bvid 优先，aid 兜底）
  var r4 = apiResponse(apiRequest({ action: 'add', items: [{ bvid: 'BV1' }, { aid: 9 }] }, store, mock));
  assert.strictEqual(r4.ok, true);
  assert.strictEqual(r4.added, 2);
  assert.strictEqual(r4.failed, 0);
  var adds = mock.calls.filter(function (c) { return c.method === 'POST' && c.opts.url.indexOf('/toview/add') >= 0; });
  assert.strictEqual(adds.length, 2);
  assert.ok(adds[0].opts.body.indexOf('bvid=BV1') >= 0);
  assert.ok(adds[1].opts.body.indexOf('aid=9') >= 0);
  assert.ok(adds[0].opts.body.indexOf('csrf=csrf123') >= 0);

  // 导出接口失败时回退到本地缓存
  var store2 = makeMockStore({
    bilibili_watchlater_cache_v1: JSON.stringify({ at: 1, items: [{ bvid: 'BV9', title: '缓存' }] })
  });
  var failHttp = makeApiMock({ get: function (o, cb) { cb('network fail'); } });
  var r5 = apiResponse(apiRequest({ action: 'export' }, store2, failHttp));
  assert.strictEqual(r5.ok, true);
  assert.strictEqual(r5.fromCache, true);
  assert.strictEqual(r5.items[0].bvid, 'BV9');
});

test('设置 API: 缺少登录态时返回明确错误', function () {
  var store = makeMockStore({ bilibili_watchlater_list_url_v1: 'https://api.bilibili.com/x/v2/history/toview/v2/list?access_key=ak' });
  var http = makeApiMock({});
  ['removeWatched', 'clearAll', 'restore', 'add'].forEach(function (action) {
    var payload = { action: action };
    if (action === 'restore') payload.items = [{ bvid: 'BV1', key: 'bvid:BV1' }];
    if (action === 'add') payload.items = [{ bvid: 'BV1' }];
    var r = apiResponse(apiRequest(payload, store, http, '时长↓', { 'User-Agent': 'BiliApp/9.0' }));
    assert.strictEqual(r.ok, false, action);
    assert.ok(r.error.indexOf('缺少登录态') >= 0, action);
  });
  var r2 = apiResponse(apiRequest({ action: 'state' }, store, http, '时长↓', { 'User-Agent': 'BiliApp/9.0' }));
  assert.strictEqual(r2.hasAuth, false);
  assert.strictEqual(r2.hasCsrf, false);
});

test('插件文件: 设置页 request 规则覆盖设置页与本地 API，且带 requires_body', function () {
  var lpx = fs.readFileSync(path.join(__dirname, '..', 'BilibiliWatchlaterSort.lpx'), 'utf8');
  var line = lpx.split(/\r?\n/).filter(function (l) {
    return l.indexOf('request if ${url} ~=') === 0 && l.indexOf('__watchlater_sort__') >= 0;
  })[0] || '';
  var m = line.match(/\$\{url\} ~= \/(.+?)\/i then script/);
  assert.ok(m, '缺少设置页 request 规则');
  var re = new RegExp(m[1], 'i');
  [
    'https://api.bilibili.com/__watchlater_sort__',
    'https://api.bilibili.com/__watchlater_sort__?sort=duration%3AR',
    'https://api.bilibili.com/__watchlater_sort__/',
    'https://api.bilibili.com/__watchlater_sort__/api',
    'https://api.bilibili.com/__watchlater_sort__/api?x=1'
  ].forEach(function (u) { assert.ok(re.test(u), u); });
  assert.ok(!re.test('https://api.bilibili.com/__watchlater_sort__x'));
  assert.ok(!re.test('https://api.bilibili.com/__watchlater_sort__/apix'));
  assert.ok(line.indexOf('requires_body=true') >= 0, '设置/API 规则需要读取 POST body');
});

test('插件文件: 「我的页设置入口」request 规则覆盖手机版与 iPad /mine/ipad', function () {
  var lpx = fs.readFileSync(path.join(__dirname, '..', 'BilibiliWatchlaterSort.lpx'), 'utf8');
  var line = lpx.split(/\r?\n/).filter(function (l) {
    return l.indexOf('request if ${url} ~=') === 0 && l.indexOf('account\\/(?:mine|%6dine)') >= 0;
  })[0] || '';
  var m = line.match(/\$\{url\} ~= \/(.+?)\/i then script/);
  assert.ok(m, '缺少我的页 request 规则');
  var re = new RegExp(m[1], 'i');
  [
    'https://app.bilibili.com/x/v2/account/mine?access_key=x',
    'https://app.bilibili.com/x/v2/account/%6dine?access_key=x',
    'https://app.bilibili.com/x/v2/account/mine/ipad?access_key=x',
    'https://app.bilibili.com/x/v2/account/%6dine/ipad?access_key=x'
  ].forEach(function (u) { assert.ok(re.test(u), u); });
  assert.ok(!re.test('https://app.bilibili.com/x/v2/account/mine/ipadx'));
  assert.ok(!re.test('https://app.bilibili.com/x/v2/account/other'));
  assert.ok(line.indexOf('tag="我的页设置入口"') >= 0);
});

test('设置页 HTML: 内嵌脚本语法可解析，包含 5 个功能入口', function () {
  var html = api.buildSettingsHtml('duration:R', '跟随插件参数（可在 Loon 插件设置里修改）');
  var scripts = html.match(/<script>([\s\S]*?)<\/script>/g) || [];
  assert.ok(scripts.length >= 1);
  scripts.forEach(function (s) {
    var code = s.replace(/^<script>/, '').replace(/<\/script>$/, '');
    new vm.Script(code);
  });
  ['管理', '导出', '批量添加', '移除记录', 'removeWatched', 'clearAll', 'favFolders', 'favItems', 'restore',
    '加回稍后再看', 'bilibili://video/', '看视频', '全部加回稍后再看', 'data-del', 'delHistory', '>删除<'].forEach(function (k) {
    assert.ok(html.indexOf(k) >= 0, k);
  });
});

test('iPad 标签栏: 识别 tab/v2 与 iPad UA', function () {
  assert.strictEqual(api.isTabV2Url('https://app.bilibili.com/x/resource/show/tab/v2?access_key=x'), true);
  assert.strictEqual(api.isTabV2Url('https://app.bilibili.com/x/resource/show/tab/v2'), true);
  assert.strictEqual(api.isTabV2Url('https://app.bilibili.com/x/resource/patch/tab/v2?x=1'), false);
  assert.strictEqual(api.isTabV2Url('https://app.bilibili.com/x/resource/show/tab/v2x'), false);
  assert.strictEqual(api.isIpadBilibiliRequest({ headers: { 'User-Agent': 'bili-universal/92501100 CFNetwork/1.0 Darwin/27.0.0 os/ipad model/iPad Pro 11-Inch 3G mobi_app/ipad' } }), true);
  assert.strictEqual(api.isIpadBilibiliRequest({ headers: { 'user-agent': 'bili-universal/92501100 os/ios model/iPhone 18 Pro Max mobi_app/iphone' } }), false);
  assert.strictEqual(api.isIpadBilibiliRequest({}), false);
});

test('iPad 标签栏: iPad 请求拉取原始响应并由本地原样响应', function () {
  var orig = {
    code: 0, message: '0', ttl: 1,
    data: {
      tab: [{ id: 4175, name: '直播' }, { id: 4176, name: '推荐' }, { id: 4177, name: '热门' }, { id: 4178, name: '追番' }, { id: 4179, name: '影视' }],
      bottom: [{ id: 4180, name: '首页', uri: 'bilibili://main/home/' }, { id: 4181, name: '分区', uri: 'bilibili://pegasus/channel/' }, { id: 4182, name: '动态' }, { id: 4183, name: '我的', uri: 'bilibili://ipad_user_center/' }]
    }
  };
  var calls = [];
  var doneCalls = [];
  var http = {
    get: function (opts, cb) {
      calls.push(opts);
      cb(null, { status: 200, headers: { 'Content-Type': 'application/json' } }, JSON.stringify(orig));
    }
  };
  var request = {
    url: 'https://app.bilibili.com/x/resource/show/tab/v2?access_key=ak',
    headers: { 'User-Agent': 'bili-universal/92501100 os/ipad model/iPad Pro 11-Inch 3G', 'Cookie': 'SESSDATA=x', 'app-key': 'iphone' }
  };
  api.handleTabV2Request(function (v) { doneCalls.push(v); }, http, request);
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].url, request.url);
  assert.strictEqual(calls[0].headers['User-Agent'], request.headers['User-Agent']);
  assert.strictEqual(calls[0].headers['Cookie'], 'SESSDATA=x');
  assert.ok(!calls[0].headers['host']);
  assert.strictEqual(doneCalls.length, 1);
  assert.strictEqual(doneCalls[0].response.status, 200);
  assert.strictEqual(doneCalls[0].response.headers['Content-Type'], 'application/json; charset=utf-8');
  var out = JSON.parse(doneCalls[0].response.body);
  assert.deepStrictEqual(out, orig);
  assert.strictEqual(out.data.bottom[3].uri, 'bilibili://ipad_user_center/');
});

test('iPad 标签栏: 非 iPad / 失败 / 异常响应都原样放行', function () {
  var calls = 0;
  var http = { get: function (opts, cb) { calls++; cb(null, { status: 200 }, '{"code":0,"data":{}}'); } };
  var doneCalls = [];
  api.handleTabV2Request(function (v) { doneCalls.push(v); }, http, {
    url: 'https://app.bilibili.com/x/resource/show/tab/v2?x=1',
    headers: { 'user-agent': 'bili-universal/92501100 os/ios model/iPhone 18 Pro Max mobi_app/iphone' }
  });
  assert.strictEqual(calls, 0);
  assert.deepStrictEqual(doneCalls, [{}]);

  var ipadReq = { url: 'https://app.bilibili.com/x/resource/show/tab/v2?x=1', headers: { 'user-agent': 'bili-universal/92501100 os/ipad model/iPad' } };
  var noCalls = [];
  api.handleTabV2Request(function (v) { noCalls.push(v); }, { get: function (o, cb) { cb('timeout'); } }, ipadReq);
  assert.deepStrictEqual(noCalls, [{}]);

  var badJson = [];
  api.handleTabV2Request(function (v) { badJson.push(v); }, { get: function (o, cb) { cb(null, { status: 200 }, '<html>'); } }, ipadReq);
  assert.deepStrictEqual(badJson, [{}]);

  var badCode = [];
  api.handleTabV2Request(function (v) { badCode.push(v); }, { get: function (o, cb) { cb(null, { status: 200 }, '{"code":-400,"message":"x"}'); } }, ipadReq);
  assert.deepStrictEqual(badCode, [{}]);
});

test('插件文件: iPad 标签栏 request 规则覆盖 tab/v2，且脚本 URL 带版本号', function () {
  var lpx = fs.readFileSync(path.join(__dirname, '..', 'BilibiliWatchlaterSort.lpx'), 'utf8');
  var line = lpx.split(/\r?\n/).filter(function (l) {
    return l.indexOf('request if ${url} ~=') === 0 && l.indexOf('show\\/tab\\/v2') >= 0;
  })[0] || '';
  var m = line.match(/\$\{url\} ~= \/(.+?)\/i then script/);
  assert.ok(m, '缺少 iPad 标签栏 request 规则');
  var re = new RegExp(m[1], 'i');
  assert.ok(re.test('https://app.bilibili.com/x/resource/show/tab/v2?access_key=x'));
  assert.ok(re.test('https://app.bilibili.com/x/resource/show/tab/v2'));
  assert.ok(!re.test('https://app.bilibili.com/x/resource/patch/tab/v2?x=1'));
  assert.ok(line.indexOf('tag="iPad标签栏修复"') >= 0);
  var scriptLines = lpx.split(/\r?\n/).filter(function (l) {
    return l.indexOf('#') !== 0 && l.indexOf('then script("') >= 0 && l.indexOf('bilibili-watchlater-sort.js') >= 0;
  });
  assert.ok(scriptLines.length >= 4, '应有至少 4 条 script 规则');
  var urls = [];
  scriptLines.forEach(function (l) {
    var um = l.match(/bilibili-watchlater-sort\.js(\?v=[0-9]+)?/);
    assert.ok(um, 'script 规则缺少脚本 URL');
    urls.push(um[0]);
  });
  urls.forEach(function (u) { assert.ok(u.indexOf('?v=') > 0, '插件脚本 URL 需要带版本号: ' + u); });
});

test('原生手动删除: URL 识别、表单解析与 aid 提取', function () {
  assert.strictEqual(api.isToviewDeleteUrl('https://api.bilibili.com/x/v2/history/toview/v2/dels?access_key=x'), true);
  assert.strictEqual(api.isToviewDeleteUrl('https://api.bilibili.com/x/v2/history/toview/del?x=1'), true);
  assert.strictEqual(api.isToviewDeleteUrl('https://api.bilibili.com/x/v2/history/toview/dels'), true);
  assert.strictEqual(api.isToviewDeleteUrl('https://api.bilibili.com/x/v2/history/toview/v2/list?x=1'), false);
  assert.strictEqual(api.isToviewDeleteUrl('https://api.bilibili.com/x/v2/history/toview/add'), false);
  assert.strictEqual(api.isToviewClearUrl('https://api.bilibili.com/x/v2/history/toview/clear?access_key=x'), true);
  assert.strictEqual(api.isToviewClearUrl('https://api.bilibili.com/x/v2/history/toview/clearx'), false);
  assert.deepStrictEqual(api.parseFormBody('resources=114563051757530%2C114782682223162&viewed=true&csrf=abc'),
    { resources: '114563051757530,114782682223162', viewed: 'true', csrf: 'abc' });
  assert.deepStrictEqual(api.collectDeleteAids({ resources: '1,2' }), ['1', '2']);
  assert.deepStrictEqual(api.collectDeleteAids({ aid: 3, aids: ['4', '5'], viewed: 'true' }), ['3', '4', '5']);
  assert.deepStrictEqual(api.collectDeleteAids(api.parseRequestParams('{"aid":7}')), ['7']);
  assert.deepStrictEqual(api.collectDeleteAids({}), []);
});

test('原生手动删除: App 的 v2/dels 请求写入移除记录并清理缓存，同时放行原请求', function () {
  var cacheItems = [
    { aid: 114563051757530, bvid: 'BV1Y9jhzvEFD', title: '这个完全胡来的游戏居然能做到第4部？', ownerName: '黑椒墨鱼', duration: 261, progress: -1, pubdate: 1748145900, videos: 1 },
    { aid: 114782682223162, bvid: 'BV1Hx3xzDEct', title: '这游戏玩多了真的会做噩梦！', ownerName: '黑椒墨鱼', duration: 285, progress: 0, pubdate: 1751538600, videos: 1 }
  ];
  var store = makeMockStore({});
  store.data[api.CACHE_KEY] = JSON.stringify({ at: 1, items: cacheItems });
  var result = runLoonRequest('https://api.bilibili.com/x/v2/history/toview/v2/dels?access_key=x', { sort: '时长↓' },
    { method: 'POST', body: 'resources=114782682223162', store: store });
  assertDoneEmpty(result.doneCalls);
  var hist = JSON.parse(store.data[api.HISTORY_KEY]);
  assert.strictEqual(hist.length, 1);
  assert.strictEqual(hist[0].key, 'bvid:BV1Hx3xzDEct');
  assert.strictEqual(hist[0].aid, 114782682223162);
  assert.strictEqual(hist[0].title, '这游戏玩多了真的会做噩梦！');
  assert.strictEqual(hist[0].ownerName, '黑椒墨鱼');
  assert.strictEqual(hist[0].reason, '手动移除');
  assert.ok(hist[0].removedAt > 0);
  var restCache = JSON.parse(store.data[api.CACHE_KEY]).items;
  assert.strictEqual(restCache.length, 1);
  assert.strictEqual(restCache[0].bvid, 'BV1Y9jhzvEFD');
  assert.ok(result.logs.join(' ').indexOf('手动移除') >= 0);
});

test('原生手动删除: 缓存里没有的 aid 也记录最小条目；旧版 del 的 viewed=true 只记已看完', function () {
  var store = makeMockStore({});
  store.data[api.CACHE_KEY] = JSON.stringify({ at: 1, items: [
    { aid: 11, bvid: 'BV11', title: '已看完的视频', ownerName: 'UP1', duration: 100, progress: -1, pubdate: 1, videos: 1 },
    { aid: 22, bvid: 'BV22', title: '没看完的视频', ownerName: 'UP2', duration: 200, progress: 5, pubdate: 2, videos: 1 }
  ] });
  var r1 = runLoonRequest('https://api.bilibili.com/x/v2/history/toview/v2/dels?x=1', null,
    { method: 'POST', body: 'resources=999', store: store });
  assertDoneEmpty(r1.doneCalls);
  var h1 = JSON.parse(store.data[api.HISTORY_KEY]);
  assert.strictEqual(h1.length, 1);
  assert.strictEqual(h1[0].key, 'aid:999');
  assert.strictEqual(h1[0].title, '视频 999');
  assert.strictEqual(h1[0].reason, '手动移除');

  var st2 = makeMockStore({});
  st2.data[api.CACHE_KEY] = JSON.stringify({ at: 1, items: [
    { aid: 11, bvid: 'BV11', title: '已看完的视频', ownerName: 'UP1', duration: 100, progress: -1, pubdate: 1, videos: 1 },
    { aid: 22, bvid: 'BV22', title: '没看完的视频', ownerName: 'UP2', duration: 200, progress: 5, pubdate: 2, videos: 1 }
  ] });
  var r2 = runLoonRequest('https://api.bilibili.com/x/v2/history/toview/del?x=1', null,
    { method: 'POST', body: 'csrf=abc&viewed=true', store: st2 });
  assertDoneEmpty(r2.doneCalls);
  var h2 = JSON.parse(st2.data[api.HISTORY_KEY]);
  assert.strictEqual(h2.length, 1);
  assert.strictEqual(h2[0].bvid, 'BV11');
  assert.strictEqual(h2[0].reason, '移除已看完');
  var c2 = JSON.parse(st2.data[api.CACHE_KEY]).items;
  assert.strictEqual(c2.length, 1);
  assert.strictEqual(c2[0].bvid, 'BV22');
});

test('原生手动删除: clear 接口记录手动清空并清空缓存', function () {
  var store = makeMockStore({});
  store.data[api.CACHE_KEY] = JSON.stringify({ at: 1, items: [
    { aid: 1, bvid: 'BV1', title: 'A', ownerName: 'U1', duration: 10, progress: 1, pubdate: 10, videos: 1 },
    { aid: 2, bvid: 'BV2', title: 'B', ownerName: 'U2', duration: 20, progress: 2, pubdate: 20, videos: 1 }
  ] });
  var r = runLoonRequest('https://api.bilibili.com/x/v2/history/toview/clear?access_key=x', null,
    { method: 'POST', body: 'csrf=abc', store: store });
  assertDoneEmpty(r.doneCalls);
  var hist = JSON.parse(store.data[api.HISTORY_KEY]);
  assert.strictEqual(hist.length, 2);
  assert.strictEqual(hist[0].reason, '手动清空');
  assert.strictEqual(hist[1].reason, '手动清空');
  assert.deepStrictEqual(JSON.parse(store.data[api.CACHE_KEY]).items, []);
});

test('插件文件: 原生删除 / 清空 request 规则齐全，全部脚本 URL 已升级版本号', function () {
  var lpx = fs.readFileSync(path.join(__dirname, '..', 'BilibiliWatchlaterSort.lpx'), 'utf8');
  var delLine = lpx.split(/\r?\n/).filter(function (l) {
    return l.indexOf('request if ${url} ~=') === 0 && l.indexOf('dels?') >= 0;
  })[0] || '';
  var m = delLine.match(/\$\{url\} ~= \/(.+?)\/i then script/);
  assert.ok(m, '缺少手动删除 request 规则');
  var re = new RegExp(m[1], 'i');
  assert.ok(re.test('https://api.bilibili.com/x/v2/history/toview/v2/dels?access_key=x'));
  assert.ok(re.test('https://api.bilibili.com/x/v2/history/toview/del?access_key=x'));
  assert.ok(!re.test('https://api.bilibili.com/x/v2/history/toview/v2/list?access_key=x'));
  assert.ok(delLine.indexOf('requires_body=true') >= 0);
  assert.ok(delLine.indexOf('tag="记录手动删除"') >= 0);
  var clearLine = lpx.split(/\r?\n/).filter(function (l) {
    return l.indexOf('request if ${url} ~=') === 0 && l.indexOf('toview\\/clear') >= 0;
  })[0] || '';
  assert.ok(clearLine.indexOf('tag="记录手动清空"') >= 0);
  assert.ok(clearLine.indexOf('requires_body=true') >= 0);
  var urls = lpx.split(/\r?\n/).filter(function (l) {
    return l.indexOf('#') !== 0 && l.indexOf('then script("') >= 0;
  }).map(function (l) { return l.match(/bilibili-watchlater-sort\.js\?v=([0-9]+)/)[0]; });
  assert.ok(urls.length >= 6);
  urls.forEach(function (u) { assert.strictEqual(u, 'bilibili-watchlater-sort.js?v=20270102'); });
});

console.log('\n全部通过：' + passed + ' 项');
