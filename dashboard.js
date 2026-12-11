'use strict';

const endpoint = document.querySelector('meta[name="analytics-endpoint"]')?.content;
const $ = selector => document.querySelector(selector);
const gate = $('#gate');
const app = $('#dashboard');
const content = $('#content');
const filters = $('#filters');
const num = new Intl.NumberFormat('zh-CN');
const time = new Intl.DateTimeFormat('zh-CN', { timeZone:'Asia/Shanghai', dateStyle:'short', timeStyle:'short' });
const date = new Intl.DateTimeFormat('sv-SE', { timeZone:'Asia/Shanghai', year:'numeric', month:'2-digit', day:'2-digit' });
const palette = ['#326fbd', '#7953b0', '#128271', '#bc4b72', '#9a560f', '#187485'];
const format = value => value == null ? '—' : num.format(value);
const when = value => value ? time.format(new Date(value)) : '—';
const safe = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]);
const money = value => !value.ai || value.ai === value.unknownCosts ? '—' : '¥' + value.costLow.toFixed(4) +
  (value.costLow === value.costHigh ? '' : '–' + value.costHigh.toFixed(4)) + (value.unknownCosts ? '（部分）' : '');

const labels = {
  listRides:'查看车辆', getRide:'查看车辆详情', joinRide:'报名上车', leaveRide:'退出车辆', createRide:'发车',
  createReservation:'预约发车', startToday:'转为今日车', listPolls:'查看投票', getPoll:'查看投票详情', votePoll:'提交投票',
  createPoll:'发起投票', listToolRooms:'查看活动', joinToolRoom:'参加活动', getSession:'检查登录',
  getAnnouncement:'读取公告', getToolRoom:'房间详情与轮询', createForumPost:'发布帖子', createForumComment:'帖子评论',
  createAlbumPost:'发布相册', createAlbumComment:'相册评论', listForumPosts:'浏览帖子', getForumPost:'帖子详情',
  createRaffle:'发起抽奖', joinRaffle:'参加抽奖', createGroups:'发起分组', joinGroups:'参加分组',
  agentTurn:'助手对话请求', confirmAgentRide:'确认助手操作', getAgentProfile:'读取助手档案', transcribeAgentVoice:'语音转写请求',
  listAlbumPosts:'浏览相册', getAlbumPost:'相册详情', joinGroup:'注册入群', getToolNotices:'检查活动通知', chat:'发车助手', asr:'语音识别', quality:'对话质检'
};

let token = '';
let tab = 'overview';
let playerId = '';
let data = null;
let dataScope = '';
let loading = false;
let revision = 0;
let search = '';
let sort = 'activeDays';
let sortDirection = 'descending';
let thread = null;
let quality = null;
let trendRows = [];
let trendOffset = 0;
let trendRequest = 0;
const dayMs = 86400000;
const weekTints = ['#eaf2ff','#eeeafd','#e5f5f0','#fff2e2'];
const dayNames = ['周日','周一','周二','周三','周四','周五','周六'];
const product = createProductDashboard({request, content, badge:$('#review-count'), safe, when, format});

function selectTab(next) {
  const previousScope = queryScope();
  tab = next;
  const isProduct = product.valid(next);
  filters.hidden = $('#coverage').hidden = isProduct || next === 'trends';
  $('#tabs').querySelectorAll('button').forEach(button =>
    button.setAttribute('aria-pressed', String(button.dataset.tab === next)));
  if (isProduct) {
    product.show(next);
    return;
  }
  product.hide();
  if (next === 'trends') {
    loadTrends();
    return;
  }
  if (previousScope !== queryScope() || (dataScope && dataScope !== queryScope())) {
    if (dataScope !== queryScope()) content.replaceChildren();
    refresh(true);
    return;
  }
  render();
  if (tab === 'quality') loadQuality();
}

async function request(action, payload) {
  if (!endpoint?.startsWith('https://')) throw new Error('看板 HTTPS 接口尚未连接。');
  const requestToken = token;
  const result = await fetch(endpoint, {
    method:'POST', cache:'no-store', credentials:'omit',
    headers:{ 'Content-Type':'application/json', ...(requestToken ? { Authorization:'Bearer ' + requestToken } : {}) },
    body:JSON.stringify({ action, ...payload }), signal:AbortSignal.timeout(25000)
  });
  const response = await result.json().catch(() => null);
  if (result.status === 401 && action !== 'login' && requestToken === token) logout('登录已过期，请重新登录。');
  if (!result.ok || !response) throw new Error(response?.error || '看板请求失败，请重试。');
  return response;
}

function logout(message = '') {
  revision++;
  token = '';
  data = quality = thread = null;
  dataScope = '';
  trendRequest++;
  trendRows = [];
  trendOffset = 0;
  loading = false;
  playerId = search = '';
  tab = 'overview';
  product.reset();
  app.hidden = true;
  gate.hidden = false;
  content.replaceChildren();
  $('#gate-status').textContent = message;
}

function showMessage(message) {
  $('#coverage').textContent = message;
}

const offsets = new Set();
let preset = 7;
let weekAnchor = '';
const weekday = new Intl.DateTimeFormat('zh-CN',{weekday:'short',timeZone:'Asia/Shanghai'});
function syncWeek() {
  const now = Date.now();
  const ago = i => now - i * 86400000;
  const week = $('#week-days');
  if (weekAnchor !== date.format(now)) {
    weekAnchor = date.format(now);
    week.innerHTML = Array.from({length:7},(_,i)=>{
      const label = ['今天','昨天','前天','大前天'][i] || weekday.format(ago(i));
      const day = date.format(ago(i));
      return `<button type="button" data-offset="${i}" title="${day}"><span>${label}</span><small>${day.slice(5).replace('-','/')}</small></button>`;
    }).join('');
  }
  for (const button of week.children) button.setAttribute('aria-pressed', String(offsets.has(+button.dataset.offset)));
  filters.querySelectorAll('[data-days]').forEach(b=>b.setAttribute('aria-pressed',String(+b.dataset.days===preset)));
  $('#day-count').textContent = offsets.size ? '已选 ' + offsets.size + ' 天' : '可多选';
  const dates = [...offsets].map(i=>date.format(ago(i))).sort();
  if (dates.length || preset) {
    filters.elements.from.value = dates[0] || date.format(ago(preset-1));
    filters.elements.to.value = dates.at(-1) || weekAnchor;
  }
  return {from:filters.elements.from.value,to:filters.elements.to.value,...(dates.length ? {dates} : {})};
}

function setDays(days) {
  offsets.clear();
  preset = days;
  syncWeek();
}

function queryScope() {
  return tab === 'players' && !playerId ? 'playerSummary' : 'dashboard';
}

function dateSelection({from,to,dates}) {
  if (dates?.length) return dates.join('、');
  return from === to ? from : from + ' 至 ' + to;
}

async function refresh(force = false) {
  if (!token || (loading && !force)) return;
  const ticket = ++revision;
  loading = true;
  const scope = queryScope();
  const payload = { ...syncWeek(), playerId };
  const requested = dateSelection(payload);
  const displayed = data?.displayedDates;
  if (force && !product.valid(tab) && tab !== 'trends') {
    showMessage('正在查询 ' + requested + (displayed && content.firstElementChild
      ? ' · 下方仍显示 ' + displayed : '') + '…');
  }
  try {
    const response = await request(scope, payload);
    if (ticket !== revision) return;
    if (payload.dates && response.trend.map(row=>row.date).join() !== payload.dates.join()) {
      throw new Error('服务器未按所选日期返回数据，请稍后重试。');
    }
    data = {...response,displayedDates:requested};
    dataScope = scope;
    quality = null;
    $('#updated').textContent = '更新于 ' + when(data.updatedAt);
    showMessage('当前显示 ' + requested + ' · ' +
      '北京时间 · 服务端从 ' + when(data.serverSince) + ' 起记录 · 客户端从 ' + when(data.activitySince) +
      ' 起记录。估算访问与实际打开独立统计，不相加。— 表示未采集。');
    if (tab === 'quality') loadQuality();
    if (tab !== 'trends') render();
  } catch (error) {
    if (ticket === revision) showMessage(error.message + (displayed && content.firstElementChild ? ' 下方仍显示 ' + displayed + '。' : ''));
  } finally {
    if (ticket === revision) loading = false;
  }
}

function cards(entries) {
  return '<div class="cards">' + entries.map(([label, value, note]) =>
    `<article class="card metric"><h2>${safe(label)}</h2><strong>${safe(value)}</strong>${note ? `<small>${safe(note)}</small>` : ''}</article>`).join('') + '</div>';
}

function chart(title, rows, series, type = 'line', showDailyValues = false) {
  const w = showDailyValues ? 370 : 550;
  const h = showDailyValues ? 149 : 212;
  const left = 47, top = showDailyValues ? 27 : 15, bottom = showDailyValues ? 114 : 174, right = w - 14;
  const values = rows.flatMap(row => series.map(([, , value]) => value(row))).filter(Number.isFinite);
  if (!values.length) return `<section class="card"><h2>${safe(title)}</h2><p class="note">暂无记录</p></section>`;
  const max = showDailyValues ? Math.max(4, 4 * Math.ceil(Math.max(...values) / 4)) : Math.max(...values, .000001);
  const leftStep = (right - left) / Math.max(1, rows.length);
  const x = i => left + (i + .5) * leftStep;
  const y = n => bottom - (n / max) * (bottom - top);
  const grid = Array.from({length:5}, (_, i) => {
    const unit = max * i / 4;
    const value = max < 1 ? unit.toPrecision(2) : num.format(Math.round(unit * 10) / 10);
    return `<path d="M${left},${y(unit)}H${right}" stroke="#e3e8f4"/><text x="${left-7}" y="${y(unit)+4}" text-anchor="end">${safe(value)}</text>`;
  }).join('');
  const days = rows.map(row=>new Date(row.date + 'T00:00:00Z').getTime() / dayMs);
  const weekdayFor = day => (day+4)%7;
  const weeks = days.map(day=>Math.floor((day+3)/7));
  const bands = showDailyValues ? weeks.map((week,i)=>{
    if (i && weeks[i-1] === week) return '';
    const end = weeks.findIndex((next,j)=>j>i && next!==week);
    const count = (end===-1 ? weeks.length : end)-i;
    return `<rect x="${left+i*leftStep+1}" y="8" width="${count*leftStep-2}" height="139" rx="7" fill="${weekTints[week%weekTints.length]}" stroke="#cbd6eb"/>`;
  }).join('') : '';
  const axis = rows.map((row, i) => (showDailyValues || i % Math.ceil(rows.length / 6) === 0 || i === rows.length - 1)
    ? `<text x="${x(i)}" y="${showDailyValues ? 129 : 199}" text-anchor="middle">${safe(row.date.slice(5))}</text>` +
      (showDailyValues ? `<text x="${x(i)}" y="143" text-anchor="middle">${dayNames[weekdayFor(days[i])]}</text>` : '') : '').join('');
  const marks = series.map(([, color, value], seriesIndex) => {
    const points = rows.map((row, i) => Number.isFinite(value(row)) ? [x(i), y(value(row)), row.date, value(row)] : null);
    const path = points.reduce((state, point) => point
      ? { prev:true, d:state.d + (state.prev ? 'L' : 'M') + point[0] + ',' + point[1] }
      : { prev:false, d:state.d }, { prev:false, d:'' }).d;
    return (type === 'line' ? `<path d="${path}" stroke="${color}" stroke-width="2.4" fill="none"/>` : '') + points.filter(Boolean).map(([cx, cy, day, n]) => {
      const tip = `<title>${safe(day)} · ${safe(series[seriesIndex][0])} ${safe(num.format(n))}</title>`;
      const barWidth = Math.min(23, leftStep / (series.length + .6));
      return type === 'bar'
        ? `<rect x="${cx + (seriesIndex - series.length / 2) * barWidth}" y="${cy}" width="${barWidth - 1}" height="${bottom-cy}" rx="2" fill="${color}">${tip}</rect>`
        : `<circle cx="${cx}" cy="${cy}" r="3.5" fill="${color}">${tip}</circle>` +
          (showDailyValues ? `<text x="${cx}" y="${cy-10}" text-anchor="middle" style="fill:${color};font-weight:700;paint-order:stroke;stroke:#fff;stroke-width:4px">${safe(num.format(n))}</text>` : '');
    }).join('');
  }).join('');
  const legend = series.map(([name,color]) => `<span><i style="background:${color}"></i>${safe(name)}</span>`).join('');
  const plot = `<svg class="chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="${safe(title)}">${bands}${grid}${marks}${axis}</svg>`;
  return `<section class="card${showDailyValues ? ' trend-card' : ''}"><h2>${safe(title)}</h2>${showDailyValues ? plot : `<div class="legend">${legend}</div>${plot}`}</section>`;
}

function bars(title, entries) {
  const rows = entries.sort((a,b)=>b[1]-a[1]).slice(0,15);
  return `<section class="card"><h2>${safe(title)}</h2><div class="bars">${rows.length ? rows.map(([name,n]) =>
    `<div><div class="bar-top"><span>${safe(labels[name] || name)}</span><strong>${format(n)}</strong></div><div class="track"><div class="fill" style="width:${n / (rows[0][1] || 1) * 100}%"></div></div></div>`).join('') : '<p class="note">暂无记录</p>'}</div></section>`;
}

function table(headers, rows, renderHeader = label => `<th scope="col">${safe(label)}</th>`) {
  return `<div class="table-wrap"><table><thead><tr>${headers.map(renderHeader).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
}

function series(label, key, index = 0) {
  return [label,palette[index],row => row[key]];
}

function measured(row, field) {
  if (field === 'opens' || field === 'returns') return row.opens ? row[field] : null;
  if (field === 'clicks' || field === 'pages') return row.clientEvents ? row[field] : null;
  return data.serverSince && date.format(new Date(data.serverSince)) <= (row.date || data.to) ? row[field] : null;
}

const metric = (row,field) => format(measured(row,field));
const visitNote = '<p class="note">估算访问按注册玩家的服务端请求计算，间隔满 30 分钟开启新会话，跨午夜延续。房间轮询和通知检查不续期。实际打开由客户端上报，含启动和返回前台。</p>';
function visitChart(rows) {
  return chart('访问趋势',rows,[['估算访问',palette[0],r=>measured(r,'estimatedVisits')],
    ['实际打开',palette[1],r=>measured(r,'opens')],['活跃玩家',palette[2],r=>r.activePlayers || (r.serverRequests || r.clientEvents ? 0 : null)]].slice(0,playerId?2:3));
}

function serverBreakdown(row) {
  const entries = Object.entries(row.serverActions || {}).sort((a,b)=>b[1]-a[1]);
  return '<section class="card"><h2>服务端接口明细</h2><p class="note">每次请求只计一次，含自动刷新。成功次数按接口返回统计，不代表新增人数。AI 模型调用另计。</p>' +
    (entries.length ? table(['功能','请求','成功','失败'],entries.map(([key,total])=>{
      const ok = row.serverSuccess[key] || 0;
      return '<tr><td>'+safe(labels[key] || key)+'</td><td>'+format(total)+'</td><td>'+format(ok)+'</td><td>'+format(total-ok)+'</td></tr>';
    })) : '<p class="note">所选时段暂无服务端请求</p>') + '</section>';
}

function paintTrends() {
  const slider = $('#trend-slider');
  if (!slider || !trendRows.length) return;
  const count = Math.min(trendRows.length, matchMedia('(max-width: 560px)').matches ? 5 : 7);
  const lastStart = trendRows.length-count;
  trendOffset = Math.min(lastStart, Math.max(0,trendOffset));
  const rows = trendRows.slice(trendOffset,trendOffset+count);
  slider.max = String(lastStart);
  slider.value = String(trendOffset);
  slider.setAttribute('aria-valuetext',rows[0].date+' 至 '+rows.at(-1).date);
  $('#trend-range').textContent = rows[0].date+' 至 '+rows.at(-1).date;
  $('#trend-plots').innerHTML = [
    series('注册人数','registered'),
    series('活跃玩家','activePlayers',1),
    series('成功发车','published',2),
    series('上车次数','joins',3),
    series('AI API 调用','ai',4),
    series('实际打开','opens',5)
  ].map(item=>chart(item[0],rows,[item],'line',true)).join('');
}

async function loadTrends() {
  const ticket = ++trendRequest;
  content.innerHTML = '<section class="card" role="status">正在读取近两个月的趋势…</section>';
  const now = Date.now();
  const day = offset=>date.format(now-offset*dayMs);
  const ranges = [{from:day(59),to:day(30)},{from:day(29),to:day(0)}];
  try {
    const parts = await Promise.all(ranges.map(range=>request('dashboard',range)));
    if (ticket !== trendRequest || tab !== 'trends') return;
    const rows = parts.flatMap(part=>part.trend);
    if (rows.length !== 60 || rows.some((row,i)=>row.date !== day(59-i))) {
      throw new Error('趋势日期不完整，请点击立即刷新重试。');
    }
    trendRows = rows.reverse();
    content.innerHTML = `<section class="card trend-controls">
      <div class="trend-heading"><label for="trend-slider">近两个月趋势</label><output id="trend-range" for="trend-slider"></output></div>
      <input id="trend-slider" type="range" min="0" step="1" aria-label="选择六张图共同显示的日期，向右查看更早日期">
      <div class="trend-ends"><span>${day(0)} · 最新</span><span>${day(59)} · 最早</span></div>
    </section><div id="trend-plots" class="trend-plots"></div>`;
    paintTrends();
  } catch (error) {
    if (ticket === trendRequest && tab === 'trends') content.innerHTML = `<section class="card" role="status">${safe(error.message)}</section>`;
  }
}

function overview() {
  const { totals:t, trend, visitors:v } = data;
  return cards([['注册人数',format(t.registered)],['活跃玩家',format(t.activePlayers),'有访问或操作记录的去重成员'],['估算访问',metric(t,'estimatedVisits'),'服务端 · 30 分钟分段'],
    ['实际打开',metric(t,'opens'), '含访客及返回前台 ' + metric(t,'returns')],['服务端请求',metric(t,'serverRequests'),'失败 ' + metric(t,'serverFailed')],
    ['未注册访客',activity(v.unique),'打开 ' + activity(v.opens) + ' · 随后注册 ' + activity(v.converted)],['功能点击',metric(t,'clicks'),'客户端上报'],
    ['成功发车',format(t.published)],['上车次数',format(t.joins),'替补 ' + format(t.substitutes)],['AI 调用',format(t.ai)]]) +
    visitNote + '<div class="charts">' + visitChart(trend) +
    chart('每天发车与上车', trend,[series('发车','published'),series('上车','joins',2)],'bar') + '</div>' +
    bars('常用页面与功能',Object.entries(t.features));
}

function activity(value) {
  return data.activitySince && date.format(new Date(data.activitySince)) <= data.to ? format(value) : '—';
}

function ai() {
  const { totals:t, trend, unidentifiedAI:u } = data;
  return cards([['玩家提问',format(t.questions)],['对话任务',format(t.tasks)],['模型调用',format(t.ai),'失败 ' + format(t.aiFailed)],
    ['输入 Token',t.ai ? format(t.input) : '—','缺少 Token 明细 ' + format(t.unknownTokens) + ' 次'],
    ['输出 Token',t.ai ? format(t.output) : '—'],['费用估算',money(t),'未取得费率或用量 ' + format(t.unknownCosts) + ' 次'],
    ['未归属调用',format(u.ai),money(u)]]) + '<div class="charts">' +
    chart('每日 Token',trend,[series('输入','input'), series('输出','output',1)]) +
    chart('每日费用估算（元）',trend,[['下限',palette[0],row=>money(row)==='—'?null:row.costLow],
      ['上限',palette[1],row=>money(row)==='—'?null:row.costHigh]]) + '</div>' +
    bars('按用途看调用',Object.entries(t.aiPurposes)) +
    bars('玩家 AI 调用排行',data.players.filter(row=>row.ai).map(row=>[row.nickname,row.ai]));
}

function service() {
  const { totals:t, trend } = data;
  return cards([['服务端请求',metric(t,'serverRequests')],['成功',metric({...t,success:t.serverRequests-t.serverFailed},'success')],
    ['失败',metric(t,'serverFailed')],['轮询与通知检查',metric(t,'pollingRequests')]]) +
    chart('每日服务端请求',trend,[['请求',palette[0],r=>measured(r,'serverRequests')],['失败',palette[1],r=>measured(r,'serverFailed')]],'bar') +
    serverBreakdown(t) + '<details class="card"><summary>客户端业务回报（独立留档，不计入服务端）</summary>' +
    bars('客户端收到的接口响应',Object.entries(t.businessActions)) + '</details>';
}

const playerColumns = {
  nickname:'玩家', registeredAt:'注册时间', activeDays:'活跃天数', estimatedVisits:'估算访问', opens:'实际打开', clicks:'点击',
  serverRequests:'服务端请求', ai:'AI API', tokens:'Token', cost:'费用估算', questions:'提问', published:'发车'
};

function sortValue(row, field) {
  if (field === 'registeredAt') {
    const timestamp = Date.parse(row.registeredAt);
    return Number.isFinite(timestamp) ? timestamp : null;
  }
  if (field === 'tokens') return row.ai ? row.input + row.output : null;
  if (field === 'cost') return row.ai > row.unknownCosts ? row.costLow : null;
  if (['opens','clicks','estimatedVisits','serverRequests'].includes(field)) return measured(row,field);
  return row[field];
}

function comparePlayers(a, b) {
  const left = sortValue(a, sort);
  const right = sortValue(b, sort);
  if (left == null || right == null) {
    if (left == null && right != null) return 1;
    if (right == null && left != null) return -1;
  }
  const byName = a.nickname.localeCompare(b.nickname, 'zh');
  const difference = sort === 'nickname' ? byName : (left ?? 0) - (right ?? 0);
  return difference * (sortDirection === 'ascending' ? 1 : -1) || byName;
}

function selectSort(key, toggle = false) {
  if (!Object.hasOwn(playerColumns, key)) return;
  sortDirection = toggle && key === sort
    ? (sortDirection === 'ascending' ? 'descending' : 'ascending')
    : key === 'nickname' ? 'ascending' : 'descending';
  sort = key;
  render();
  if (toggle) content.querySelector(`[data-sort="${key}"]`)?.focus({ preventScroll:true });
}

function sortHeader([key, label]) {
  const current = key === sort;
  const arrow = current ? (sortDirection === 'ascending' ? '↑' : '↓') : '↕';
  const hint = key === 'cost' ? '，按估算区间下限' : '';
  return `<th scope="col"${current ? ` aria-sort="${sortDirection}"` : ''}><button class="sort-header" data-sort="${key}" title="按${label}排序${hint}">${label}<span aria-hidden="true">${arrow}</span></button></th>`;
}

function playerTable() {
  const matches = data.players.filter(row => row.nickname.toLowerCase().includes(search.toLowerCase()))
    .sort(comparePlayers);
  return `<section class="card"><h2>已注册玩家</h2><p class="note">表格统计日期 ${safe(data.displayedDates)}</p>${visitNote}<div class="list-tools"><input id="player-search" aria-label="搜索玩家" placeholder="搜索昵称" value="${safe(search)}">
    <label>排序 <select id="player-sort">${Object.entries(playerColumns).map(([key,label])=>`<option value="${key}" ${sort===key?'selected':''}>${label}</option>`).join('')}</select></label><span class="note">${format(matches.length)} 位</span></div>
    ${table(Object.entries(playerColumns),matches.map(row=>
      `<tr><td><button data-player="${safe(row.id)}">${safe(row.nickname)}</button></td><td>${when(row.registeredAt)}</td><td>${format(row.activeDays)}</td>
      <td>${metric(row,'estimatedVisits')}</td><td>${metric(row,'opens')}</td><td>${metric(row,'clicks')}</td><td>${metric(row,'serverRequests')}</td><td>${format(row.ai)}</td>
      <td>${row.ai ? format(row.input+row.output) : '—'}</td><td>${safe(money(row))}</td><td>${format(row.questions)}</td><td>${format(row.published)}</td></tr>`),sortHeader)}
    </section>`;
}

function playerDetail() {
  const p = data.detail;
  if (!p) return '<section class="card"><button data-back>返回玩家列表</button></section>';
  const opened = p.opensTimeline.slice(0,100);
  return `<div class="list-tools"><button data-back>返回玩家列表</button><h2>${safe(p.nickname)}</h2><span class="note">注册 ${when(p.registeredAt)} · 最近服务端访问 ${when(p.lastVisit)} · 最近实际打开 ${when(p.lastOpen)}</span></div>` +
    cards([['活跃天数',format(p.activeDays)],['估算访问',metric(p,'estimatedVisits')],['实际打开',metric(p,'opens'),'含返回前台 ' + metric(p,'returns')],['功能点击',metric(p,'clicks')],
      ['页面访问',metric(p,'pages')],['服务端请求',metric(p,'serverRequests'),'失败 ' + metric(p,'serverFailed')],
      ['AI 调用',format(p.ai),'输入 ' + format(p.input) + ' · 输出 ' + format(p.output) + ' Token'],
      ['费用估算',money(p)],['提问',format(p.questions),'对话任务 ' + format(p.tasks)],['成功发车',format(p.published),'上车 ' + format(p.joins)]]) +
    '<div class="charts">' + bars('页面与功能',Object.entries(p.features)) + bars('服务端请求',Object.entries(p.serverActions || {})) +
      bars('AI 调用用途',Object.entries(p.aiPurposes)) + '</div>' +
    '<div class="charts">' + visitChart(p.trend) +
      chart('接口趋势',p.trend,[['服务端',palette[0],r=>measured(r,'serverRequests')],series('AI','ai',2)],'bar') + '</div>' +
    `${visitNote}${serverBreakdown(p)}<div class="charts"><section class="card"><h2>估算访问开始时间</h2>${p.visitStarts?.length ? table(['北京时间 · 最近 100 次'],p.visitStarts.map(at=>'<tr><td>'+when(at)+'</td></tr>')) : '<p class="note">暂无新会话</p>'}</section><section class="card"><h2>实际打开明细</h2>${opened.length ? table(['北京时间','打开方式'],opened.map(row=>`<tr><td>${when(row.at)}</td><td>${row.kind==='return'?'返回前台':'启动小程序'}</td></tr>`)) : '<p class="note">暂无打开记录</p>'}
      ${p.opensTimeline.length>100?'<p class="note">显示最近 100 条，可缩小日期范围。</p>':''}</section></div>` +
    `<section class="card"><h2>玩家对话</h2>${thread ? renderThread() : '<button data-thread="latest">查看最近对话</button>'}</section>`;
}

function renderThread() {
  return (thread.before ? '<button data-thread="older">更早</button>' : '') +
    (thread.turns.length ? thread.turns.map(turn => `<article class="thread"><small>${when(turn.createdAt)} ${turn.feedback==='down'?' · 点踩':turn.feedback==='up'?' · 点赞':''}
      ${turn.quality?.state==='issue'?' · '+safe(turn.quality.category || '质检异常'):''}</small><p><strong>玩家</strong>${safe(turn.text)}</p><p><strong>助手</strong>${safe(turn.reply?.text)}</p></article>`).join('') : '<p class="note">暂无对话记录</p>') +
    (thread.after ? '<button data-thread="newer">更新</button>' : '');
}

async function loadThread(mode) {
  const id = playerId;
  const scroll = window.scrollY;
  try {
    const result = await request('conversation', { playerId:id,
      ...(mode === 'older' ? { before:thread.before } : mode === 'newer' ? { after:thread.after } : {}) });
    if (id !== playerId) return;
    thread = result;
    render();
    window.scrollTo(0,scroll);
  } catch (error) { showMessage(error.message); }
}

async function loadQuality() {
  if (!data) return;
  const {from,to,trend} = data;
  const dates = trend.map(row=>row.date);
  const ticket = revision;
  try {
    const result = await request('metrics',{from,to,...(dates.length<=7 ? {dates} : {})});
    if (tab !== 'quality' || ticket !== revision) return;
    if (result.trend.map(row=>row.date).join() !== dates.join()) throw new Error('助手质量日期不匹配，请重新查询。');
    quality = result;
    render();
  } catch (error) { if (tab==='quality') showMessage(error.message); }
}

function qualityView() {
  const t = data.totals;
  return cards([['助手回复',format(t.replies)],['当前点赞',format(t.up)],['当前点踩',format(t.down)],['质检异常',format(t.qualityIssues)]]) +
    (quality ? `<section class="card"><h2>首响和任务表现</h2><p class="note">统计日期 ${safe(quality.trend.length<=7 ? quality.trend.map(r=>r.date).join('、') : quality.startDate+' 至 '+quality.endDate)}</p>
      ${table(['指标','数值','口径'],quality.metrics.filter(row=>row.group==='应答与任务'||row.key==='aiSuccessfulPlayers').map(row=>
        `<tr><td>${safe(row.label)}</td><td>${row.value==null?'暂无':safe(row.value)+safe(row.unit)}</td><td>${safe(row.detail)}</td></tr>`))}</section>` : '');
}

function render() {
  if (!data || dataScope !== queryScope() || product.valid(tab) || tab === 'trends') return;
  const cursor = document.activeElement?.id === 'player-search' ? document.activeElement.selectionStart : null;
  const scrollLeft = content.querySelector('.table-wrap')?.scrollLeft;
  content.innerHTML = ({overview, players:()=>playerId?playerDetail():playerTable(), ai, service, quality:qualityView})[tab]();
  const tableWrap = content.querySelector('.table-wrap');
  if (scrollLeft && tableWrap) tableWrap.scrollLeft = scrollLeft;
  if (cursor !== null && $('#player-search')) {
    $('#player-search').focus({preventScroll:true});
    $('#player-search').setSelectionRange(cursor,cursor);
  }
}

$('#login').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button');
  button.disabled = true;
  $('#gate-status').textContent = '正在核验账号';
  try {
    const session = await request('login',{account:form.elements.account.value.trim(),password:form.elements.password.value});
    token = session.token;
    gate.hidden = true;
    app.hidden = false;
    selectTab('overview');
    product.refreshBadge();
    await refresh(true);
  } catch (error) {
    $('#gate-status').textContent = error.message;
  } finally {
    form.elements.password.value = '';
    button.disabled = false;
  }
});
$('#logout').addEventListener('click',()=>logout());
$('#refresh').addEventListener('click',()=>{
  if (tab === 'trends') loadTrends();
  else if (product.valid(tab)) product.show(tab);
  else refresh(true);
  if (tab !== 'best-case') product.refreshBadge();
});
$('#tabs').addEventListener('click', event => {
  const selected = event.target.closest('button[data-tab]');
  if (!selected) return;
  selectTab(selected.dataset.tab);
});
filters.addEventListener('submit',event=>{event.preventDefault();refresh(true);});
filters.addEventListener('input',()=>setDays(0));
filters.addEventListener('click',event=>{
  const button = event.target.closest('button[type="button"]');
  if (!button) return;
  if ('offset' in button.dataset) {
    const offset = Number(button.dataset.offset);
    preset = 0;
    if (offsets.has(offset)) offsets.delete(offset);
    else offsets.add(offset);
    if (!offsets.size) preset = 7;
    syncWeek();
  } else if (button.dataset.days) setDays(Number(button.dataset.days));
  else return;
  refresh(true);
});
content.addEventListener('click',event=>{
  const action = event.target.closest('button');
  if (!action) return;
  if (action.dataset.sort) {
    selectSort(action.dataset.sort, true);
  } else if (action.dataset.player) {
    playerId = action.dataset.player;
    thread = null;
    refresh(true);
  } else if ('back' in action.dataset) {
    playerId = '';
    thread = null;
    render();
    refresh(true);
  } else if (action.dataset.thread) loadThread(action.dataset.thread);
});
content.addEventListener('input',event=>{
  if (event.target.id === 'trend-slider') {
    trendOffset = Number(event.target.value);
    paintTrends();
  } else if (event.target.id === 'player-search') {
    search = event.target.value;
    render();
  }
});
content.addEventListener('change',event=>{if(event.target.id==='player-sort')selectSort(event.target.value);});
function refreshVisible() {
  if (!token || document.hidden) return;
  if (tab !== 'trends' && !product.valid(tab)) refresh();
  product.refreshBadge();
}
document.addEventListener('visibilitychange',refreshVisible);
matchMedia('(max-width: 560px)').addEventListener('change',()=>{if(tab==='trends') paintTrends();});
setInterval(refreshVisible,30000);
setDays(7);
if (location.protocol === 'file:') {
  $('#gate-status').textContent = '这是本地预览。请从 GitHub Pages 上的看板网址登录。';
} else if (!endpoint?.startsWith('https://')) {
  $('#gate-status').textContent = '看板尚未连接云端登录接口，暂时无法登录。';
} else {
  $('#login').hidden = false;
  $('#gate-status').textContent = '';
}
