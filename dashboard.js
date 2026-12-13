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
const recent = new Map();
const pendingReads = new Map();
let expiresAt=0;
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
  const leavingDetail=next!=='players' && !!playerId;
  if (leavingDetail) {
    playerId=''; thread=null;
    dataScope='';
    data=null;
  }
  const isProduct = product.valid(next);
  filters.hidden = $('#coverage').hidden = isProduct || next === 'trends';
  $('#tabs').querySelectorAll('button').forEach(button =>
    button.setAttribute('aria-pressed', String(button.dataset.tab === next)));
  if (leavingDetail) { revision++; loading=false; }
  if (isProduct) {
    product.show(next);
    return;
  }
  product.hide();
  if (next === 'trends') {
    loadTrends();
    return;
  }
  if (leavingDetail || (!data && !loading) || previousScope !== queryScope() || (dataScope && dataScope !== queryScope())) {
    if (dataScope !== queryScope() || leavingDetail) content.replaceChildren();
    refresh(true,true);
    return;
  }
  if (['overview','analysis'].includes(tab) && data && !weeklyData) loadWeekly();
  render();
  if (tab === 'quality' && !quality) loadQuality();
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
  recent.clear(); pendingReads.clear(); expiresAt=0;
  token = '';
  weeklyTicket++; weeklyData=null;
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

async function readStats(scope,payload,reuse) {
  if (payload.playerId) return request(scope,payload);
  const key=JSON.stringify([scope,payload]);
  const full=scope==='playerSummary' && recent.get(JSON.stringify(['dashboard',{...payload,journey:true}]));
  const own=recent.get(key);
  const hit=full && (!own || full.until>own.until) ? full : own;
  if (reuse && hit && Date.now()<hit.until && Date.now()<expiresAt) return hit.data;
  if (pendingReads.has(key)) return pendingReads.get(key);
  const pending=request(scope,payload);
  pendingReads.set(key,pending);
  try {
    const value=await pending;
    if (pendingReads.get(key)===pending) {
      recent.delete(key);
      recent.set(key,{data:value,until:Date.now()+20000});
      if (recent.size>6) recent.delete(recent.keys().next().value);
    }
    return value;
  } finally {
    if (pendingReads.get(key)===pending) pendingReads.delete(key);
  }
}
async function refresh(force = false,reuse=false) {
  if (!token || (loading && !force)) return;
  const ticket = ++revision;
  loading = true;
  const scope = queryScope();
  const payload = { ...syncWeek(), playerId, journey:scope==='dashboard' && !playerId };
  if (['overview','analysis'].includes(tab) && !weeklyData) loadWeekly();
  const requested = dateSelection(payload);
  const displayed = data?.displayedDates;
  if (force && !product.valid(tab) && tab !== 'trends') {
    showMessage('正在查询 ' + requested + (displayed && content.firstElementChild
      ? ' · 下方仍显示 ' + displayed : '') + '…');
  }
  try {
    const response = await readStats(scope,payload,reuse);
    if (ticket !== revision) return;
    if (payload.dates && response.trend.map(row=>row.date).join() !== payload.dates.join()) {
      throw new Error('服务器未按所选日期返回数据，请稍后重试。');
    }
    data = {...response,displayedDates:requested};
    if (data.journeyStats) {
      const stops=data.journeyStats.groups[entry].stops;
      drop=Number(stops[1].count>stops[0].count);
    }
    dataScope = scope;
    quality = null;
    $('#updated').textContent = '更新于 ' + when(data.updatedAt);
    showMessage('当前显示 ' + requested + ' · ' +
      '北京时间 · 服务端从 ' + when(data.serverSince) + ' 起记录 · 客户端从 ' + when(data.activitySince) +
      ' 起记录。估算访问与实际打开独立统计，不相加。— 表示未采集。');
    if (tab === 'quality') loadQuality();
    if (tab !== 'trends') render();
  } catch (error) {
    if (ticket === revision && token) showMessage(error.message + (displayed && content.firstElementChild ? ' 下方仍显示 ' + displayed + '。' : ''));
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
  if (['opens','returns','clicks','pages'].includes(field)) return row.clientEvents ? row[field] : null;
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
    ['活跃玩家',palette[1],row=>row.activePlayers || (row.clientEvents || row.serverRequests ? 0 : null)],
    series('成功发车','published',2),
    series('上车次数','joins',3),
    series('AI API 调用','ai',4),
    ['实际打开',palette[5],row=>row.clientEvents?row.opens:null]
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

let weeks=4, weeklyData, weeklyTicket=0, entry='all', drop=0;
const pct=(value,total)=>total?(value*100/total).toFixed(1)+'%':'—';
function choices(name,options,current) {
  return '<div class="j-options">'+Object.entries(options).map(([key,label])=>
    '<button data-'+name+'="'+key+'" aria-pressed="'+(String(current)===key)+'">'+label+'</button>').join('')+'</div>';
}
async function loadWeekly() {
  const ticket=++weeklyTicket;
  let response;
  try { response=await request('weekly',{weeks}); }
  catch (_) { response={failed:true}; }
  if (ticket!==weeklyTicket || !token) return;
  weeklyData=response;
  const panel=$('#weekly');
  if (panel) panel.innerHTML=weeklyPanel();
}
function weeklyPanel() {
  const head='<div class="j-title"><h2>注册后每周表现</h2>'+choices('weeks',{4:'4 周',8:'8 周',12:'12 周'},weeks)+'</div>';
  const w=weeklyData;
  if (!w) return head+'<p class="note">正在核对注册后的完整周…</p>';
  if (w.failed) return head+'<p>留存暂时不可用。<button data-weeks="'+weeks+'">重试</button></p>';
  const hint='<p class="note">独立于上方日期 · 同一批 '+w.size+' 人 · 观察期不足 '+w.pending+' 人 · 采集不完整 '+w.incomplete+' 人</p>';
  if (!w.size) return head+hint+'<p class="j-empty">待观察 · 暂无完整一周的样本</p>';
  const rows=w.rows.map((r,i)=>'<tr><th>第 '+(i+1)+' 周</th>'+
    [r.opens,r.joins,r.core].map(v=>'<td><b>'+v+' 人</b><br>'+pct(v,w.size)+'<i style="width:'+pct(v,w.size)+'"></i></td>').join('')+
    '<td>'+(r.days/w.size).toFixed(1)+' 天</td></tr>').join('');
  return head+hint+'<div class="j-table"><table><thead><tr><th>注册后</th><th>打开</th><th>上车</th><th>上车或发车</th><th>人均打开</th></tr></thead><tbody>'+rows+'</tbody></table></div>'+
    (w.complete<weeks?'<p class="note">第 '+(w.complete+1)+' 至 '+weeks+' 周待观察</p>':'')+
    '<p class="note">注册当天起每 7 个自然日一周，限注册后记录。人均天数含未回访玩家。上车和发车均不含预约。</p>';
}
function reachPanel(j) {
  const a=j.audit, p=a?.reach;
  if (!p) return '<p class="note">暂无分段统计，请刷新后查看。</p>';
  return '<h3>全部入口 · 独立人数</h3><p class="note">各项按注册玩家独立去重，包含旧版。详情含已满、已加入等车次。各项没有先后关系，不能相除计算转化率。</p>'+
    cards([['打开小程序',a.registeredEvents?format(p.open):'—'],['到达首页',a.registeredEvents?format(p.home):'—'],['查看详情',a.registeredEvents?format(p.detail):'—'],['成功上车',format(j.joined),'不含预约和车头'],['进入发车编辑页',a.registeredEvents?format(p.edit):'—','含编辑已有车次'],['成功发车',format(j.hosts),'不含预约'],['进入助手',a.registeredEvents?format(p.agent):'—']])+
    '<p class="note">带访问编号的事件 '+format(a.withSession)+' / '+format(a.events)+' 条 · 带操作编号的上车日志 '+format(a.joinWithId)+' / '+format(a.joinLogs)+' 条</p>';
}
function auditPanel(j) {
  const a=j?.audit;
  if (!a) return '';
  const steps={supply:'列表供给',card:'选择车辆',detail:'详情状态',attempt:'尝试上车',game:'选择游戏',time:'选择时间',publish:'提交发车',invalid:'校验未通过',published:'发车返回成功',publishFailed:'发车失败',ask:'助手提问',reply:'助手回复',preview:'生成预览',confirm:'确认操作',confirmed:'确认返回',aiFailed:'助手异常',voice:'录音',transcribed:'语音转写',voiceFailed:'录音失败',visibleEnd:'页面结束'};
  return '<h3>采集检查 · 全部入口</h3><p class="note">含访客及新版过程事件。未收到记录可能是没有发生，也可能是未上报。基础事件数不含下方过程事件。</p>'+
    cards([['含访问编号',format(a.withSession),'共 '+format(a.events)+' 条事件'],['含版本号',format(a.versioned),'共 '+format(a.events)+' 条事件'],['含操作编号',format(a.joinWithId),'共 '+format(a.joinLogs)+' 条上车成功日志']])+
    table(['过程事件','收到条数'],Object.entries(steps).map(([k,label])=>'<tr><td>'+label+'</td><td>'+ (a.steps[k]?format(a.steps[k]):'未收到')+'</td></tr>'))+
    '<p class="note">详情或上车缺车次编号 '+format(a.missingRide)+' 条 · 上车请求缺操作编号 '+format(a.missingOperation)+' 条</p>';
}
function funnelPanel(j,mode='all') {
  const f=j.groups[entry], base=f.counts[0], loss=f.stops[drop];
  const head='<div class="j-title"><h2>'+(mode==='path'?'未转化玩家路径':'上车转化')+'</h2><strong>'+(mode==='path'?'':'总转化 ')+ (!base?'—':mode==='path'?loss.count+' 人':pct(f.counts[2],base))+'</strong></div>'+
    choices('entry',{all:'全部',home:'首页',share:'分享',agent:'助手详情',other:'其他'},entry);
  if (!base) return head+'<p class="note">'+(!j.tracked?'未采到可关联的注册玩家访问记录。':'此入口暂无可加入车次的详情样本。')+'无法计算转化和流失。</p>'+reachPanel(j);
  const bars=f.counts.map((value,i)=>'<div class="j-step"><span>'+['查看可上车详情','点击我要上车','上车成功'][i]+'</span>'+
    '<div><i style="width:'+(base?value*100/base:0)+'%"></i></div><b>'+value+' 人</b><span>'+(i?pct(value,f.counts[i-1]):'起点')+'</span></div>').join('');
  const paths=loss.paths.map(([path,count,samples])=>{
    const traces=(samples||[]).map(({player,trace})=>{
      const name=data.players?.find(p=>p.id===player)?.nickname || '玩家';
      return '<p><b>'+safe(name)+'</b><br>'+trace.map(e=>safe(when(e.at))+' '+safe(e.label)).join('<br>')+'</p>';
    }).join('');
    const title=safe(path)+' <b>'+count+' 人</b>';
    return '<li>'+(traces?'<details><summary>'+title+'</summary><small>附近操作 · 最多 3 个样本</small>'+traces+'</details>':title)+'</li>';
  }).join('');
  if (mode==='steps') return head+bars+reachPanel(j)+'<p class="note">条长表示相对起点的比例，右侧百分比相对上一步。排除自己的车、已加入、满员、结束和预约车。</p><button data-module="4">查看未转化玩家的后续路径 →</button>';
  return head+(mode==='path'?'':bars)+'<p class="note">仅统计新版访问，同人同车同次访问按序匹配，按人去重。排除本人、已加入、满员、结束和预约车。</p>'+
    choices('drop',{0:'查看未点击 · '+f.stops[0].count+' 人',1:'点击未成功 · '+f.stops[1].count+' 人'},drop)+
    '<h3>后续路径 · 前三条</h3>'+(paths?'<ol>'+paths+'</ol>':'<p class="note">此步骤没有待排查的玩家。</p>')+
    '<p class="note">只看所选日期，同一玩家取最远一步的最后一次记录。无后续记录不代表主动退出。</p>';
}
const lessons = [
  ["埋点与明细","Event Tracking","系统记录了一件什么事？","一条事件只描述一次动作。先确定谁、何时、从哪来、对哪辆车做了什么，再用操作号把点击和服务端结果连起来。","groupSettings.events、members、rideOperationLogs","事件粒度 · 一行一次动作","先按玩家和事件 ID 去重。重复上报同一条只留一次，连续点两次仍是两条。","如果详情有记录、成功日志也有，先查玩家、车次、会话和操作号能否对齐。","找出甲的上车过程","同一个操作号 a1 把点击与成功配对。房间、聊天原文和昵称都不需要进入分析表。","SELECT minute, event, ride, op\nFROM events\nWHERE player='甲' AND day=1\nORDER BY minute",[{"minute":1,"event":"注册","ride":null,"op":null},{"minute":2,"event":"打开","ride":null,"op":null},{"minute":3,"event":"可上车详情","ride":"R1","op":null},{"minute":4,"event":"可上车详情","ride":"R1","op":null},{"minute":5,"event":"点击上车","ride":"R1","op":"a1"},{"minute":6,"event":"上车成功","ride":"R1","op":"a1"}]],
  ["新增与活跃","User Acquisition · DAU","有多少人来用？","新增看第一次注册，日活看当天有合格活动的注册玩家。选多天时，同一个人可以贡献多个活跃人日，区间人数仍只算一人。","members.createdAt、客户端事件、服务端有效请求、业务日志和助手提问","玩家日粒度 · 每天每人一行","DAU = 当天去重活跃玩家数。日均 DAU = 每日 DAU 之和 ÷ 完整统计天数。区间活跃按整个区间再次去重。","日活下降，先核对是否漏采，再分开看新注册和老玩家回访。打开次数、服务端请求量都不能代替人数。","按天给玩家去重","甲在第 1 天和第 8 天都活跃，两天合计贡献 2 个活跃人日，跨天去重只算 1 人。示例只用打开、点击和成功上车代表有效活动。","SELECT day, COUNT(DISTINCT player) AS dau\nFROM events\nWHERE event IN ('打开','点击上车','上车成功')\nGROUP BY day ORDER BY day",[{"day":1,"dau":3},{"day":8,"dau":2}]],
  ["行为与访问","Event Analysis · PV / UV","玩家做了什么，做了几次？","PV 是页面展示次数，UV 是去重访客数。事件次数可以重复，人数要去重。一次会话内可以浏览多页，也可以多次打开同一页。","groupSettings 的 open、page、click、journey 和服务端请求","事件、玩家、会话三种粒度","打开含启动和返回前台。页面展示按 onShow 计。估算访问按已注册玩家有效服务端请求间隔满 30 分钟切分，自动轮询不续期。","打开多、点击少，先看首页有没有可上车的车辆。估算访问和实际打开分列，不相加。","同一批详情记录，换三个统计单位","甲在同一次访问里看了两次。用事件数衡量频率，用去重人数衡量覆盖面，用会话数衡量访问批次。","SELECT COUNT(*) AS views,\n       COUNT(DISTINCT player) AS users,\n       COUNT(DISTINCT session) AS visits\nFROM events WHERE event='可上车详情'",[{"views":4,"users":3,"visits":3}]],
  ["转化漏斗","Funnel Analysis","哪一步掉人最多？","漏斗要求步骤有先后关系。先查看可上车的详情，再点击，最后由服务端确认。跳过详情的直接上车不进入这条漏斗。","详情 detail、点击 attempt、服务端 rider_joined","同一玩家 × 同一访问 × 同一车次","分步转化率 = 本步人数 ÷ 上一步人数。总转化率 = 成功人数 ÷ 详情人数。先串联，再按人去重。分母为空显示 —。","点击前流失先看供给和选车行为，点击后未成功先查错误码及成功日志。入口之间有人重叠，不能把各入口人数直接相加。","先配对，再去重","甲和乙都点了，只有甲匹配到服务端成功。总转化率为 1 ÷ 3，点击到成功转化率为 1 ÷ 2。","SELECT COUNT(DISTINCT v.player) AS viewed,\n       COUNT(DISTINCT c.player) AS clicked,\n       COUNT(DISTINCT s.player) AS joined\nFROM events v\nLEFT JOIN events c ON c.player=v.player\n AND c.session=v.session AND c.ride=v.ride\n AND c.minute>v.minute AND c.event='点击上车'\nLEFT JOIN events s ON s.player=c.player\n AND s.ride=c.ride AND s.op=c.op\n AND s.minute>=c.minute AND s.event='上车成功'\nWHERE v.event='可上车详情' AND v.day=1",[{"viewed":3,"clicked":2,"joined":1}]],
  ["路径与归因","Path Analysis · Drop-off","没走完的人，接着去了哪里？","只查看停在某一步的玩家。路径按时间还原动作，归因还要寻找错误码或其他证据。最后一条记录不能证明玩家主动退出。","漏斗停留步骤、同一访问的后续事件、服务端失败码","每人取最远步骤的最后一次记录","某路径占比 = 走该路径的人数 ÷ 停在所选步骤的人数。只展示前三条路径，样本最多 3 人。","明确的满员错误可以解释这次失败。返回首页只能说明玩家去了哪里，不能说明他不喜欢这个游戏。","按时间找下一步","乙点击后收到满员，丙看完详情回到首页。示例演示如何找相邻事件，线上还会限定未完成的人群。","WITH path AS (\n SELECT player, event, LEAD(event) OVER (\n   PARTITION BY player, session ORDER BY minute\n ) AS next_event FROM events\n)\nSELECT player, event, next_event FROM path\nWHERE event IN ('可上车详情','点击上车')",[{"player":"丙","event":"可上车详情","next_event":"返回首页"},{"player":"乙","event":"可上车详情","next_event":"点击上车"},{"player":"乙","event":"点击上车","next_event":"满员"},{"player":"甲","event":"可上车详情","next_event":"可上车详情"},{"player":"甲","event":"可上车详情","next_event":"点击上车"},{"player":"甲","event":"点击上车","next_event":"上车成功"}]],
  ["回访与留存","Retention · Cohort","注册后还会回来吗？","同期群是按同一条件选出的一批人。这里按注册后的第几周比较，只纳入有完整观察期的人。切换周数可能改变样本。","members.createdAt、实际打开、上车及发车日志、journey-day-v1","玩家 × 注册后周次","注册当天为第 1 天。第 2 周打开留存 = 第 8 至 14 天打开过的样本人数 ÷ 全部样本人数。人均打开天数包含没回来的人。","打开留存稳定，上车留存下降，优先查可上车的车辆供给及转化。首周含注册当天，未满观察期不填零。","把没回来的人留在分母","甲、乙、丙在同一天注册，都已满两周。只有甲和乙在第二周打开过，留存率为 66.7%。","WITH cohort AS (\n SELECT DISTINCT player FROM events WHERE event='注册'\n)\nSELECT COUNT(DISTINCT e.player) AS returned,\n       COUNT(DISTINCT c.player) AS eligible\nFROM cohort c LEFT JOIN events e\n ON e.player=c.player AND e.day BETWEEN 8 AND 14\n AND e.event='打开'",[{"returned":2,"eligible":3}]],
  ["组队与成团","Outcome · North Star Metric","到底帮玩家组了多少次队？","北极星指标衡量产品为玩家创造的核心价值。这里用每周有效组队人次近似衡量组队成果。选择其他日期时展示对应期间的人次。","rides 当前名单、出发时间、最低人数、删除原因；操作人数来自 rideOperationLogs","每辆车先判定成团，再汇总人次","已到出发时间的单次车，正式成员去重后达到最低人数且至少 2 人。成团率 = 达标车辆数 ÷ 纳入车辆数。","系统自动清理的单人车保留在分母，手动删除和取消排除。按出发日看成团，按操作日看发车和上车。当前名单不能证明实际游戏出勤。","按车汇总后再计算达标人数","甲成功加入 R1，连同车头共 2 人，达到最低人数。R2 只有车头。下列示例已筛掉未到点、取消和手动删除的车。","WITH rides(ride, members, minimum) AS (\n VALUES ('R1',2,2), ('R2',1,0)\n)\nSELECT COUNT(*) AS rides,\n SUM(CASE WHEN members>=2 AND members>=minimum\n     THEN 1 ELSE 0 END) AS formed,\n SUM(CASE WHEN members>=2 AND members>=minimum\n     THEN members ELSE 0 END) AS participants\nFROM rides",[{"rides":2,"formed":1,"participants":2}]],
  ["助手与服务","AI Quality · Reliability","助手办成事了吗，代价多大？","一项任务可以包含多轮提问，一轮提问也可能触发多次模型调用。接口返回成功只说明请求完成，任务完成还要看对应的业务结果。","rideAgentProfiles、rideAgentTurns、groupSettings 中的服务端请求","请求、回复、任务分开统计","调用失败率 = 失败调用 ÷ 全部调用。反馈点踩占比 = 踩 ÷（赞 + 踩）。未评价不算点赞。费用是估算，实际扣费看供应商账单。","调用失败多，先查业务接口和模型错误。调用正常但点踩高，再看助手质量与对话。当前还没有完整的 AI 任务转化漏斗。","一次提问产生几次调用","示例里乙问了一次，模型调用两次。不能把两次调用当成两位用户或两次成功任务。","SELECT COUNT(DISTINCT player) AS users,\n SUM(CASE WHEN event='提问' THEN 1 ELSE 0 END) AS questions,\n SUM(CASE WHEN event='模型调用' THEN 1 ELSE 0 END) AS calls\nFROM events WHERE event IN ('提问','模型调用')",[{"users":1,"questions":1,"calls":2}]]
];
const exampleEvents = [{"day":1,"minute":1,"player":"甲","session":"A","ride":null,"event":"注册","op":null},{"day":1,"minute":1,"player":"乙","session":"B","ride":null,"event":"注册","op":null},{"day":1,"minute":1,"player":"丙","session":"C","ride":null,"event":"注册","op":null},{"day":1,"minute":2,"player":"甲","session":"A","ride":null,"event":"打开","op":null},{"day":1,"minute":2,"player":"乙","session":"B","ride":null,"event":"打开","op":null},{"day":1,"minute":2,"player":"丙","session":"C","ride":null,"event":"打开","op":null},{"day":1,"minute":3,"player":"甲","session":"A","ride":"R1","event":"可上车详情","op":null},{"day":1,"minute":4,"player":"甲","session":"A","ride":"R1","event":"可上车详情","op":null},{"day":1,"minute":4,"player":"乙","session":"B","ride":"R1","event":"可上车详情","op":null},{"day":1,"minute":4,"player":"丙","session":"C","ride":"R1","event":"可上车详情","op":null},{"day":1,"minute":5,"player":"甲","session":"A","ride":"R1","event":"点击上车","op":"a1"},{"day":1,"minute":5,"player":"丙","session":"C","ride":null,"event":"返回首页","op":null},{"day":1,"minute":6,"player":"甲","session":"A","ride":"R1","event":"上车成功","op":"a1"},{"day":1,"minute":7,"player":"乙","session":"B","ride":"R1","event":"点击上车","op":"b1"},{"day":1,"minute":8,"player":"乙","session":"B","ride":"R1","event":"满员","op":"b1"},{"day":8,"minute":1,"player":"甲","session":"D","ride":null,"event":"打开","op":null},{"day":8,"minute":2,"player":"乙","session":"E","ride":null,"event":"打开","op":null},{"day":8,"minute":3,"player":"乙","session":"E","ride":null,"event":"提问","op":null},{"day":8,"minute":4,"player":"乙","session":"E","ride":null,"event":"模型调用","op":null},{"day":8,"minute":5,"player":"乙","session":"E","ride":null,"event":"模型调用","op":null}];
let moduleIndex=0, lessonOpen=false, showSource=false;
function studyTable(rows) {
  return table(Object.keys(rows[0]),rows.map(row=>'<tr>'+Object.values(row).map(v=>'<td>'+safe(v??'—')+'</td>').join('')+'</tr>'));
}
function moduleData(i) {
  const {totals:t,trend,journeyStats:j,visitors:v}=data;
  const none='<p class="note">暂未接入新版统计，无法匹配历史行为。</p>';
  const clean = trend.filter(r=>data.serverSince && data.activitySince &&
    r.date>date.format(new Date(data.serverSince)) && r.date>date.format(new Date(data.activitySince)) &&
    r.date<date.format(Date.now()));
  const gaps=clean.some(r=>!r.clientEvents && !r.serverRequests && !r.activePlayers);
  const average=clean.length && !gaps?(clean.reduce((s,r)=>s+r.activePlayers,0)/clean.length).toFixed(1):'—';
  switch(i) {
    case 0: return '<div class="map-flow">'+[
      ['原始记录','一次动作一条记录','打开与点击事件'],
      ['清洗与关联','去重，按身份和时间关联','匹配车次和操作号'],
      ['汇总指标','选定粒度和计算规则','区分次数与去重人数'],
      ['分析与决策','比较差异，寻找证据','核对未上车的原因']
    ].map(([name,meaning,example],n)=>'<div><small>0'+(n+1)+'</small><b>'+name+'</b>'+meaning+'<em>'+example+'</em></div>').join('')+'</div>'+
      '<p class="note">下方统计按所选日期汇总，切换日期可对照变化。</p>'+
      cards([['基础事件',activity(t.clientEvents),'原有打开、页面、点击、业务回报'],['服务端请求',metric(t,'serverRequests'),'含自动请求'],['新版覆盖人数',j?.audit?.events || j?.tracked?format(j.tracked):'—','有会话标识的注册玩家']])+auditPanel(j)+
      '<div class="map-gloss"><p><b>事件 Event</b>　发生了什么，如查看详情。</p><p><b>维度 Dimension</b>　按什么分类，如日期、入口、车次。</p><p><b>指标 Metric</b>　怎么量化，如去重查看人数。</p><p><b>口径 Definition</b>　算谁、算多久、排除谁，如只看能上车的注册玩家。</p></div>';
    case 1: return cards([['新增注册',format(t.registered),'首次建档，缺失时用入群时间'],[trend.length===1?'当日活跃 DAU':'区间去重活跃',format(t.activePlayers),'按玩家去重'],['日均 DAU',average,gaps?'存在无记录日，无法核准均值':'排除采集首日和今天 · '+clean.length+' 天'],['未注册访客',activity(v.unique),'按打开时的注册状态']])+
      '<p class="note">活跃包含注册后的打开、点击、有效业务操作、非轮询请求及助手提问。仅展示页面不单独算活跃。</p>'+
      table(['北京时间','新增注册','日活 DAU','实际打开次数'],trend.map(r=>'<tr><td>'+safe(r.date)+'</td><td>'+format(r.registered)+'</td><td>'+format(r.activePlayers || (r.clientEvents||r.serverRequests?0:null))+'</td><td>'+format(measured(r,'opens'))+'</td></tr>'));
    case 2: return cards([['实际打开',activity(t.opens),'启动和返回前台，含访客'],['页面展示 PV',activity(t.pages),'同页再次展示会再计'],['功能点击',activity(t.clicks),'按点击事件计次'],['估算访问',metric(t,'estimatedVisits'),'服务端按 30 分钟划分']])+
      (j?.tracked?'<p class="note">新版注册玩家独立去重 · 到首页 '+j.home+' 人，列表有可上车车辆 '+j.supply+' 人，看过满员详情 '+j.full+' 人。三组不要求按顺序发生。</p>':'')+
      bars('页面和操作频次 · 前 15 项',Object.entries(t.features));
    case 3: case 4: return j?'<div id="funnel" class="map-funnel">'+funnelPanel(j,i===4?'path':'steps')+'</div>':none;
    case 5: return '<div id="weekly">'+weeklyPanel()+'</div>';
    case 6: if(!j) return none;
      return cards([['有效组队人次',format(j.formation.participants),'按出发日'],['成团率',pct(j.formation.formed,j.formation.total),j.formation.formed+' 辆达标 / '+j.formation.total+' 辆纳入'],['发车人数',format(j.hosts),'按操作日，不含预约'],['上车人数',format(j.joined),'按操作日，不含预约和车头']]);
    case 7: return cards([['提问轮次',format(t.questions),'发起的对话轮次'],['AI 调用',format(t.ai),'含语音识别等用途'],['调用失败率',pct(t.aiFailed,t.ai),t.aiFailed+' 次失败'],['反馈点踩占比',pct(t.down,t.down+t.up),'赞 '+t.up+' · 踩 '+t.down],['费用估算',money(t),'人民币 · 非结算金额']])+bars('模型调用用途',Object.entries(t.aiPurposes || {}));
  }
}
let measure='views';
function countingLab() {
  const views=exampleEvents.filter(r=>r.event==='可上车详情');
  const clicked=exampleEvents.filter(r=>r.event==='点击上车');
  const ids=rows=>new Set(rows.map(r=>r.player)).size;
  const parts={
    views:['详情次数',views.length+' 次','甲两次，乙和丙各一次。每发生一次就加一。','COUNT(*)'],
    users:['查看人数',ids(views)+' 人','按玩家去重，甲看两次也只占一个人。','COUNT(DISTINCT player)'],
    rate:['点击率',pct(ids(clicked),ids(views)),'在这组样本里甲、乙都点了上车。按人计算是 2 ÷ 3，拿四次浏览做分母会换成另一种口径。','点击玩家数 ÷ 查看玩家数']
  };
  const [,value,explain,rule]=parts[measure];
  return '<div class="map-period"><b>换一种算法，数字怎么变？</b><span>固定练习 · 同一批 4 条详情记录</span></div>'+
    choices('measure',Object.fromEntries(Object.entries(parts).map(([k,v])=>[k,v[0]])),measure)+
    '<div class="map-result"><strong>'+value+'</strong><div><b>'+rule+'</b><br>'+explain+'</div></div>';
}

function analysisHub() {
  const i=moduleIndex;
  const [name,term,q,why,source,unit,formula,check,example,explain,sql,answer]=lessons[i];
  const nav=lessons.map(([label],n)=>'<button data-module="'+n+'" aria-pressed="'+(i===n)+'"><span>0'+(n+1)+'</span>'+label+'</button>').join('');
  return '<div class="map-layout"><aside class="card map-menu"><h2>分析体系</h2>'+nav+'</aside><div class="map-body">'+
    '<section class="card map-head"><small>0'+(i+1)+'　'+term+'</small><h2>'+q+'</h2><p>'+why+'</p></section>'+
    '<section class="card map-stat"><div class="map-period"><b>'+name+'</b><span>'+(i===5?'按注册后周次 · 独立于日期筛选':safe(data.displayedDates))+'</span></div>'+moduleData(i)+'</section>'+
    '<section class="card map-def"><h3>指标口径</h3><dl>'+[['统计粒度',unit],['数据来源',source],['计算方法',formula],['排查方向',check]].map(([k,v])=>'<dt>'+k+'</dt><dd>'+v+'</dd>').join('')+'</dl></section>'+
    '<details class="card map-lesson" '+(lessonOpen?'open':'')+'><summary>SQL 练习 · '+example+' <small>模拟数据</small></summary>'+
    '<p>同一批甲、乙、丙三位玩家，注册后已观察两周。时间用第几天和当天第几分钟表示。下方用 SQLite 演示整理方法，线上由云函数读取云开发集合。</p>'+
    (i===0?'<div class="map-lab">'+countingLab()+'</div>':'')+
    '<details class="map-source" '+(showSource?'open':'')+'><summary>查看全部示例事件和字段</summary><p>day 第几天 · minute 当天第几分钟 · player 玩家 · session 访问编号 · ride 车次 · event 动作 · op 操作号</p>'+studyTable(exampleEvents)+'</details>'+
    '<pre>'+safe(sql)+'</pre><b>查询结果</b>'+studyTable(answer)+'<p>'+explain+'</p></details>'+
    '<div class="map-turn">'+(i?'<button data-module="'+(i-1)+'">← '+lessons[i-1][0]+'</button>':'')+
    '<button class="primary" data-module="'+((i+1)%lessons.length)+'">'+(i===7?'回到起点':'下一节')+' · '+lessons[(i+1)%lessons.length][0]+' →</button></div></div></div>';
}

function overview() {
  const j=data.journeyStats;
  if (!j) return basicOverview();
  const f=j.formation;
  const [before,after]=j.groups.all.stops;
  const focus=!j.groups.all.counts[0]?'当前缺少可关联的上车样本，请查看「分析体系 → 埋点与明细」。':
    before.count+after.count===0?'暂无未完成的上车路径。':
    before.count>=after.count?'优先看详情后未点击的 '+before.count+' 人，检查是否转去查看其他车次。':
    '优先看点击后未确认成功的 '+after.count+' 人，核查满员和接口失败记录。';
  return cards([['有效组队人次',format(f.participants),'按出发日 · 已到点车辆当前名单'],
    ['成团率',pct(f.formed,f.total),f.formed+' / '+f.total+' 辆 · 达到下限且至少 2 人'],
    ['活跃玩家',format(data.totals.activePlayers),'所选日期去重'],['成功上车人数',format(j.joined),'按操作日 · 不含预约和车头'],
    ['发车人数',format(j.hosts),'按操作日 · 不含预约']])+
    '<div class="j-grid"><section class="card" id="funnel">'+funnelPanel(j)+'</section><section class="card" id="weekly">'+weeklyPanel()+'</section></div>'+
    '<div class="j-focus">'+focus+'</div>'+
    (j.tracked?'<p class="note">新版埋点覆盖的已注册玩家 · 打开 '+j.opened+' 人 · 到首页 '+j.home+' 人 · 列表有可上车车辆 '+j.supply+' 人 · 看过满员详情 '+j.full+' 人。各项独立去重，分享可跳过首页。</p>':'')+
    '<details class="j-base"><summary>展开基础统计、访问趋势和常用功能</summary>'+basicOverview()+'</details>';
}

function basicOverview() {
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
    '<p class="note">调用含对话、质检和语音识别。未归属调用已计入总数，不计入玩家排行。费用为估算，以服务商账单为准。</p>'+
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
  content.innerHTML = ({overview, analysis:analysisHub, players:()=>playerId?playerDetail():playerTable(), ai, service, quality:qualityView})[tab]();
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
    expiresAt=Number(session.expires) || Date.now()+20000;
    gate.hidden = true;
    app.hidden = false;
    selectTab('overview');
    product.refreshBadge();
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
  else { if (['overview','analysis'].includes(tab)) weeklyData=null; refresh(true); }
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
  refresh(true,true);
});
content.addEventListener('click',event=>{
  const action = event.target.closest('button');
  if (!action) return;
  if (action.dataset.measure) {
    measure=action.dataset.measure;
    content.querySelector('.map-lab').innerHTML=countingLab();
  } else if ('module' in action.dataset) {
    moduleIndex=Number(action.dataset.module);
    render();
    const hub=content.querySelector('.map-layout');
    if (hub && hub.getBoundingClientRect().top<0) hub.scrollIntoView({block:'start'});
  } else if (action.dataset.weeks) {
    weeks=Number(action.dataset.weeks);
    weeklyData=null;
    $('#weekly').innerHTML=weeklyPanel();
    loadWeekly();
  } else if (action.dataset.entry || action.dataset.drop) {
    if (action.dataset.entry) entry=action.dataset.entry;
    const f=data.journeyStats.groups[entry];
    drop=action.dataset.drop?Number(action.dataset.drop):Number(f.stops[1].count>f.stops[0].count);
    $('#funnel').innerHTML=funnelPanel(data.journeyStats,tab==='analysis'?(moduleIndex===4?'path':'steps'):'all');
  } else if (action.dataset.sort) {
    selectSort(action.dataset.sort, true);
  } else if (action.dataset.player) {
    playerId = action.dataset.player;
    thread = null;
    content.replaceChildren();
    refresh(true);
  } else if ('back' in action.dataset) {
    playerId = '';
    thread = null;
    content.replaceChildren();
    refresh(true,true);
  } else if (action.dataset.thread) loadThread(action.dataset.thread);
});
content.addEventListener('toggle',event=>{
  if (!event.target.isConnected) return;
  if (event.target.matches('.map-lesson')) lessonOpen=event.target.open;
  if (event.target.matches('.map-source')) showSource=event.target.open;
},true);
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
  if (expiresAt && Date.now()>=expiresAt) return logout('登录已过期，请重新登录。');
  if (tab !== 'trends' && !product.valid(tab) && !content.querySelector('details[open]') && !thread && !filters.contains(document.activeElement)) refresh();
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
