'use strict';

function createProductDashboard({ request, content, badge, safe, when, format }) {
  const views = new Set(['best-case', 'golden', 'documents', 'safety']);
  const outcomes = { pending:'待复核', correct:'考官判对', false_positive:'考官误报', false_negative:'考官漏报' };
  const layers = { insufficient:'证据不足', retrieval:'检索', ranking:'排序', generation:'生成' };
  const kinds = { golden:'黄金测试集', documents:'产品文档', safety:'内容安全' };
  const states = { applied:'已生效', published:'已生效', passed:'已通过', failed:'未通过', rejected:'未通过',
    skipped:'已跳过', running:'验证中', pending:'待验证', no_changes:'无规则变更', deferred:'未启用，留待后续批次' };
  const batchErrors = {
    QUALITY_TOKEN_BUDGET:'达到本批 Token 预算', QUALITY_NO_CORRECTIONS:'本批未选中可用于改写规则的纠正',
    QUALITY_BATCH_INTERRUPTED:'批次运行中断', QUALITY_RULE_VERSION_CHANGED:'生效规则已变更，保留当前版本',
    QUALITY_HUMAN_REVIEW_CHANGED:'复测期间有人工结论更新', QUALITY_RULE_PROPOSAL:'规则候选未通过格式校验',
    QUALITY_VALIDATION_FAILED:'复测请求失败', QUALITY_ITERATION_FAILED:'迭代请求失败'
  };
  const order = ['pending', 'correct', 'false_positive', 'false_negative'];
  const limit = 20;
  let view = '';
  let ticket = 0;
  let session = 0;
  let status = 'all';
  let day = '';
  let page = 1;
  let section = 'cases';
  let selected = '';
  let shortlist = null;
  let query = '';
  let sourcePage = 1;
  let filterSource = '';
  let data;

  const valid = name => views.has(name);
  const option = (value, label, current) =>
    `<option value="${safe(value)}"${value === current ? ' selected' : ''}>${safe(label)}</option>`;
  const note = text => `<p class="note">${safe(text)}</p>`;
  const hasText = value => typeof value === 'string' && value.trim();
  const initialId = row => String(row.id ?? row.turnId ?? '');
  const disposition = row => row.review?.label || row.label || (row.source === 'manual' ? 'false_negative' : 'pending');
  const cell = value => Number.isFinite(value) ? format(value) : '—';
  const flowText = value => states[value] || value || '待验证';
  const batchError = value => batchErrors[value] || value;
  const resultText = value => ({ok:'正常',issue:'报告问题'})[value] || value || '—';

  function renderEvidence(turn) {
    const fields = [['preview','操作预览'], ['rideTable','车辆列表'], ['candidates','候选数据'],
      ['confirmedAction','已确认操作'], ['evidence','执行证据']].filter(([key]) => turn[key] != null);
    return fields.length ? `<details class="turn-evidence"><summary>查看操作和候选证据</summary>
      ${fields.map(([key, label]) => `<div><strong>${label}</strong><pre>${safe(JSON.stringify(turn[key],null,2))}</pre></div>`).join('')}</details>` : '';
  }

  function count(value) {
    if (!badge) return;
    badge.hidden = !(value > 0);
    badge.textContent = value > 99 ? '99+' : value > 0 ? String(value) : '';
    badge.setAttribute?.('aria-label', value > 0 ? `${value} 条待复核` : '');
  }

  function heading(title, description) {
    return `<section class="product-heading glass"><div><h2>${safe(title)}</h2>${note(description)}</div></section>`;
  }

  function radioNav(entries, current, name) {
    return `<div class="product-nav" aria-label="${safe(name)}">${entries.map(([key, label]) =>
      `<button type="button" data-product-section="${safe(key)}" aria-pressed="${key === current}">${safe(label)}</button>`).join('')}</div>`;
  }

  function pagination(total, current, action) {
    if (!Number.isFinite(total) || total <= limit) return '';
    const last = Math.ceil(total / limit);
    return `<div class="product-pages"><button type="button" data-product-page="${current - 1}" data-page-kind="${action}" ${current <= 1 ? 'disabled' : ''}>上一页</button>
      <span>第 ${current} / ${last} 页</span><button type="button" data-product-page="${current + 1}" data-page-kind="${action}" ${current >= last ? 'disabled' : ''}>下一页</button></div>`;
  }

  function contextTurn(turn, focusRevision) {
    const focus = turn.focus || (focusRevision !== undefined && focusRevision === turn.revision);
    const label = {user:'玩家', assistant:'助手', focus:'待复核问答'}[turn.role];
    return `<li class="case-turn${focus ? ' case-focus' : ''}"><small>${safe(label || (focus ? '待复核问答' : '上下文'))} · ${when(turn.createdAt || turn.at)}</small>
      ${hasText(turn.text || turn.user || turn.question || turn.userText) ? `<p>${safe(turn.text || turn.user || turn.question || turn.userText)}</p>` : ''}
      ${hasText(turn.reply?.text || turn.reply || turn.assistant || turn.replyText) ? `<p><strong>助手</strong> ${safe(turn.reply?.text || turn.reply || turn.assistant || turn.replyText)}</p>` : ''}
      ${renderEvidence(turn)}</li>`;
  }

  function reviewForm(row, candidate = false) {
    const current = row.review || {};
    const isManual = candidate || row.source === 'manual';
    const fields = isManual ? [['false_negative', outcomes.false_negative]] :
      [['correct', outcomes.correct], ['false_positive', outcomes.false_positive]];
    return `<form class="case-form" data-product-form="review" data-record="${safe(initialId(row))}" data-candidate="${candidate}">
      <div class="case-form-columns">
        <label>人工结论<select name="label" required>
          ${isManual ? '' : option('', '请选择', current.label || '')}
          ${fields.map(([key, label]) => option(key, label, current.label)).join('')}
        </select></label>
        <label>归因层<select name="layer">${Object.entries(layers).map(([key, label]) =>
          option(key, label, current.layer || 'insufficient')).join('')}</select></label>
      </div>
      <label>原因（选填）<textarea name="reason" rows="3" maxlength="1500" placeholder="记录判断依据，供考官复盘。">${safe(current.reason)}</textarea></label>
      <div class="case-submit"><button type="submit" class="primary">${candidate ? '加入漏报' : '保存复核'}</button><span class="note" role="status"></span></div>
    </form>`;
  }

  function resultLabel(row) {
    const key = disposition(row);
    return `<span class="case-pill" data-outcome="${safe(key)}">${safe(outcomes[key] || key)}</span>`;
  }

  function reviewHistory(row) {
    if (!Array.isArray(row.history) || !row.history.length) return '';
    return `<details class="product-details"><summary>人工修改记录（${row.history.length}）</summary><ol class="case-history">
      ${row.history.map(item => `<li><strong>${safe(outcomes[item.label] || item.label)}</strong> · ${safe(layers[item.layer] || item.layer)} · ${when(item.at)}
        ${item.reason ? `<p>${safe(item.reason)}</p>` : ''}</li>`).join('')}</ol></details>`;
  }

  function caseContext(row, candidate) {
    const turns = Array.isArray(row.context) ? row.context : [];
    return (turns.length ? `<ol class="case-transcript">${turns.map(turn => contextTurn(turn, row.revision)).join('')}</ol>` :
      `${row.text || row.reply ? `<ol class="case-transcript">${contextTurn(row, row.revision)}</ol>` : ''}${note('没有可用的原始上下文。')}`) +
      (row.evidenceInsufficient && turns.length && !candidate ? note('原始上下文不完整，证据不足。') : '') +
      (row.evidenceReconstructed ? note('从原对话补齐的上下文。') : '');
  }

  function caseDetail(row, candidate = false) {
    if (!row) return `<section class="card case-detail">${note(candidate ? '选择对话后，可以补录考官漏报。' : '选择一条案例查看证据和人工复核记录。')}</section>`;
    const review = row.review;
    const judgeStatus = row.learningBatch && !row.learningPending ? '考官已处理' : '考官待学习';
    const reviewStatus = {correct:'助手待修', false_positive:judgeStatus, false_negative:'助手待修 · ' + judgeStatus};
    const verdict = row.original ?? row.report ?? row;
    const title = verdict.category || row.category || (candidate ? '候选对话' : '漏报案例');
    return `<section class="card case-detail">
      <header><div><p class="note">${candidate ? '补录考官漏报' : '案例复核'} · ${when(row.createdAt || row.flaggedAt)}</p><h3>${safe(title)}</h3></div>${candidate ? '' : resultLabel(row)}</header>
      ${verdict.finding || verdict.suggestion || verdict.verdict ? `<dl class="case-evidence">
        ${verdict.verdict || verdict.severity ? `<div><dt>考官原判</dt><dd>${safe(verdict.verdict === 'issue' ? '存在问题' : verdict.verdict === 'ok' ? '未发现异常' : verdict.verdict)} ${safe(verdict.severity)}</dd></div>` : ''}
        ${verdict.intent ? `<div><dt>识别意图</dt><dd>${safe(verdict.intent)}</dd></div>` : ''}
        ${verdict.finding ? `<div><dt>判断依据</dt><dd>${safe(verdict.finding)}</dd></div>` : ''}
        ${verdict.attribution ? `<div><dt>考官归因</dt><dd>${safe(layers[verdict.attribution] || verdict.attribution)}</dd></div>` : ''}
        ${verdict.basis ? `<div><dt>支持证据</dt><dd>${safe(verdict.basis)}</dd></div>` : ''}
        ${verdict.suggestion ? `<div><dt>改进建议</dt><dd>${safe(verdict.suggestion)}</dd></div>` : ''}
        ${row.rulesVersion || verdict.rulesVersion || verdict.ruleVersion ? `<div><dt>考官规则版本</dt><dd>${safe(row.rulesVersion || verdict.rulesVersion || verdict.ruleVersion)}</dd></div>` : ''}
      </dl>` : ''}
      <h4>对话上下文</h4>
      <div data-case-context>${caseContext(row, candidate)}</div>
      ${review && !candidate ? `<div class="case-existing"><strong>当前处理</strong><p>${safe(row.statusText ||
        reviewStatus[review.label])} · ${safe(layers[review.layer] || '证据不足')} · ${when(review.at)}</p>
        ${row.learningBatch ? `<p>关联批次 ${safe(row.learningBatch)}</p>` : ''}
        ${review.reason ? `<p>${safe(review.reason)}</p>` : ''}</div>` : ''}
      ${candidate && row.source === 'judge' ? note('考官已标记这条对话，可在「每日复核」中处理。') : reviewForm(row, candidate)}
      <div data-case-history="${safe(initialId(row))}">${reviewHistory(row)}</div>
    </section>`;
  }

  function cardSummary(row, id, candidate) {
    const original = row.original ?? row.report ?? row;
    const title = original.category || row.category || (candidate ? (row.text || '候选对话') : '考官漏报');
    return `<li><button type="button" class="case-list-item" data-product-case="${safe(id)}" aria-pressed="${id === selected}">
      <span class="case-list-top"><strong>${safe(title)}</strong>${candidate ? '' : resultLabel(row)}</span>
      <span class="note">${when(row.createdAt || row.flaggedAt)}${row.feedback === 'down' ? ' · 玩家点踩' : ''}</span>
      ${original.finding || row.text ? `<span class="case-snippet">${safe(original.finding || row.text)}</span>` : ''}</button></li>`;
  }

  function caseList(result, candidate = false) {
    const rows = Array.isArray(result?.items) ? result.items : [];
    const row = rows.find(item => initialId(item) === selected) || rows[0];
    selected = row ? initialId(row) : '';
    return `<div class="case-layout"><section class="card case-list"><h3>${candidate ? '候选对话' : '案例列表'}</h3>
      ${rows.length ? `<ul>${rows.map(item => cardSummary(item, initialId(item), candidate)).join('')}</ul>` : note(candidate ? '没有找到可以补录的对话。' : '当前筛选范围内暂无案例。')}
      ${pagination(result?.total, candidate ? sourcePage : page, candidate ? 'source' : 'main')}</section>
      ${caseDetail(row, candidate)}</div>`;
  }

  function cases(result) {
    const counts = result.counts || {};
    const metrics = [['待复核', result.pending ?? counts.pending], ['当天新增', counts.addedToday], ['当天已复核', counts.reviewedToday], ['逾期待复核', counts.overdue]];
    return `<div class="product-metrics">${metrics.map(([label, amount]) => `<div class="card"><span>${label}</span><strong>${cell(amount)}</strong></div>`).join('')}</div>
      ${result.backfillComplete === false ? `<div class="product-note" role="status">${note('历史质检正在分批导入，点击「立即刷新」可继续导入。')}</div>` : ''}
      <form class="product-filters card" data-product-form="filters"><label>处理状态<select name="status">
        ${[option('all', '所有状态', status), ...order.map(key => option(key, outcomes[key], status))].join('')}
      </select></label><label>北京日期<input name="day" type="date" value="${safe(day)}"></label><button type="submit">筛选</button></form>${caseList(result)}`;
  }

  function source() {
    return `<form class="product-filters card" data-product-form="source"><label>对话来源<select name="filter">
      ${option('', '所有对话', filterSource)}${option('down', '仅点踩对话', filterSource)}</select></label>
      <label>关键词<input name="query" value="${safe(query)}" maxlength="80" placeholder="搜索玩家消息或记录 ID"></label>
      <button type="submit" class="primary">查找对话</button></form>${caseList(shortlist, true)}`;
  }

  function batchDetails(batch) {
    const state = batch.status || batch.state;
    const changes = Array.isArray(batch.changes) ? batch.changes : Array.isArray(batch.rules) ? batch.rules : [];
    const tests = batch.results || [];
    const analyses = batch.analyses || [];
    const tokenUsage = Number.isFinite(batch.inputTokens) && Number.isFinite(batch.outputTokens) ? batch.inputTokens + batch.outputTokens : null;
    const period = batch.startsAt && batch.endsAt ? `${when(batch.startsAt)} 至 ${when(batch.endsAt)}` : batch.id || batch._id || '考官迭代';
    return `<details class="card batch-record"><summary><strong>${safe(period)}</strong>
      <span class="case-pill">${safe(flowText(state))}</span></summary>
      <dl class="case-evidence">
        <div><dt>处理时间</dt><dd>${when(batch.finishedAt || batch.updatedAt || batch.createdAt)}</dd></div>
        <div><dt>原规则</dt><dd>${safe(batch.baseVersion || '—')}</dd></div>
        <div><dt>候选规则</dt><dd>${safe(batch.candidate?.version || '—')}</dd></div>
        <div><dt>复测 / Token</dt><dd>${cell(batch.validatedCount)} 条 / ${cell(tokenUsage)}</dd></div>
        ${Number.isFinite(batch.markedCount) ? `<div><dt>人工复核</dt><dd>${cell(batch.markedCount)} 条待处理 · ${cell(batch.learnedCount)} 条已处理 · ${cell(batch.deferredCount)} 条留待后续</dd></div>` : ''}
        ${batch.error ? `<div><dt>处理说明</dt><dd>${safe(batchError(batch.error))}</dd></div>` : ''}
      </dl>
      ${analyses.length ? `<h4>误判复盘</h4><ul class="case-history">${analyses.map(item =>
        `<li><strong>案例 ${safe(item.caseId)}</strong><p>${safe(item.finding)}</p></li>`).join('')}</ul>` : ''}
      ${changes.length ? `<h4>规则变更</h4><ul class="case-history">${changes.map(rule =>
        `<li><strong>${rule.action === 'remove' ? '移除' : '新增'} · ${safe(rule.id)}</strong><p>${safe(rule.rationale)}</p>
        ${rule.caseIds?.length ? `<p class="note">关联案例 ${safe(rule.caseIds.join('、'))}</p>` : ''}</li>`).join('')}</ul>` : ''}
      ${tests.length ? `<h4>复测结果</h4><ul class="case-history">${tests.map(item =>
        `<li>${item.kind === 'human' ? '人工案例' : '黄金用例'} ${safe(item.id)} · ${item.pass ? '通过' : '未通过'}
        <p>预期 ${safe(resultText(item.expected))} · 实际 ${safe(resultText(item.actual))}${item.error ? ` · ${safe(batchError(item.error))}` : ''}</p></li>`).join('')}</ul>` : ''}
    </details>`;
  }

  function batches(result) {
    const rows = result.items || [];
    return `<div class="product-note">${note(result.activeVersion ? '当前规则 ' + result.activeVersion + ' · 三天一批 · 每批最多复测 24 条' : '三天一批 · 每批最多复测 24 条')}</div>
      ${rows.length ? rows.map(batchDetails).join('') : `<section class="card">${note('暂无迭代批次。')}</section>`}
      ${pagination(result.total, page, 'main')}`;
  }

  function bestCase(result) {
    return heading('Best Case', '复核考官发现的问题、补录漏报，查看考官三天一批的改进记录。') +
      radioNav([['cases','每日复核'], ['add','补录漏报'], ['batches','考官迭代']], section, '案例栏目') +
      (section === 'add' ? source() : section === 'batches' ? batches(result) : cases(result));
  }

  function goldenList(rows, title, reviewer = false) {
    let previous = '';
    return `<section class="card golden-list"><h3>${title} <span>${format(rows.length)} 条</span></h3>
      <div>${rows.length ? rows.map(row => {
        const category = layers[row.category] || row.category || '通用';
        const startsGroup = category !== previous;
        previous = category;
        return `${startsGroup ? `<h4>${safe(category)}</h4>` : ''}<details class="golden-item">
          <summary><small>${safe(row.id)}</small><strong>${safe(row.question)}</strong>
          ${reviewer ? `<span class="case-pill">${row.status === 'confirmed' ? '人工已确认' : '待人工确认'}</span>` : ''}</summary>
          <p><strong>${reviewer ? '预期判定' : '预期回答或操作'}</strong> ${safe(row.expected)}</p>
        </details>`;
      }).join('') : note('暂无测试用例。')}</div></section>`;
  }

  function golden(result) {
    const reviewer = result.reviewer || [];
    return heading('黄金测试集', `发车助手与 LLM 考官独立评测。考官判例已人工确认 ${cell(result.confirmedReviewerCount)} / ${reviewer.length} 条。`) +
      `<div class="golden-grid">${goldenList(result.assistant || [], '发车助手')}${goldenList(reviewer, 'LLM 考官', true)}</div>`;
  }

  function documents(result) {
    const rows = result.documents || [];
    return heading('产品文档', '只读预览 CO-STAR、提示词和 PRD。') + (rows.length ? rows.map((doc, index) =>
      `<details class="card product-document"${index === 0 ? ' open' : ''}><summary><strong>${safe(doc.title)}</strong>
        ${doc.version ? `<span class="case-pill">${safe(doc.version)}</span>` : ''}</summary><pre>${safe(doc.content)}</pre></details>`).join('') :
      `<section class="card">${note('暂无可预览的文档。')}</section>`);
  }

  function safety(result) {
    return heading('内容安全', result.version ? '词库版本 ' + result.version + ' · 只读' : '查看网关词库与命中处理规则。') +
      (result.notes || []).map(text => `<div class="product-note">${note(text)}</div>`).join('') +
      ((result.groups || []).length ? result.groups.map(group => `<details class="card product-document"><summary><strong>${safe(group.label)}</strong><span class="case-pill">${safe(group.action)}</span></summary>
        <ul class="word-list">${(group.terms || []).map(term => `<li>${safe(term)}</li>`).join('')}</ul></details>`).join('') :
        `<section class="card">${note('暂无词库分组。')}</section>`);
  }

  function render() {
    if (!view || !data) return;
    const build = { 'best-case':bestCase, golden, documents, safety }[view];
    content.innerHTML = build(data);
    if (view === 'best-case' && selected && section !== 'batches') loadDetail();
  }

  async function loadDetail() {
    const candidate = section === 'add';
    const row = (candidate ? shortlist : data)?.items?.find(item => initialId(item) === selected);
    if (!row || (!candidate && !row.review)) return;
    const element = content.querySelector?.(candidate ? '[data-case-context]' : '[data-case-history]');
    if (!element) return;
    try {
      const result = await request(candidate ? 'qualitySource' : 'qualityCases',{id:selected});
      if (element.isConnected) element.innerHTML = candidate ? caseContext(result.case || row, false) : reviewHistory(result.case || row);
    } catch (error) {
      if (element.isConnected) element.insertAdjacentHTML('beforeend',note(error.message));
    }
  }

  async function show(name) {
    const navChanged = name !== view;
    view = name;
    const current = ++ticket;
    if (navChanged) data = null;
    if (!data) content.innerHTML = `<section class="card" role="status">${note('正在读取…')}</section>`;
    try {
      let result;
      if (name !== 'best-case') result = await request('productAssets', {kind:name});
      else if (section === 'batches') result = await request('qualityBatches', {page,limit});
      else if (section === 'add') {
        const candidates = await request('qualitySource', {query,page:sourcePage,limit,feedback:filterSource});
        if (current !== ticket) return;
        shortlist = candidates;
        result = {};
      } else result = await request('qualityCases', {status,page,limit,day});
      if (current !== ticket) return;
      data = result;
      if (name === 'best-case' && section === 'cases') count(result.pending ?? result.counts?.pending);
      render();
    } catch (error) {
      if (current !== ticket) return;
      content.innerHTML = heading(name === 'best-case' ? 'Best Case' : kinds[name], error.message) +
        '<div><button type="button" data-product-retry>重试</button></div>';
    }
  }

  async function refreshBadge() {
    const current = session;
    try {
      const result = await request('qualityCases', {status:'all',page:1,limit:1,summaryOnly:true});
      if (current === session) count(result.pending ?? result.counts?.pending);
    } catch { /* 主看板保留可用，进入 Best Case 后可重试。 */ }
  }

  function hide() {
    ticket++;
    view = '';
    data = null;
  }

  function reset() {
    hide();
    session++;
    section = 'cases';
    status = 'all';
    day = selected = query = filterSource = '';
    page = sourcePage = 1;
    shortlist = null;
    count(0);
  }

  content.addEventListener('click', event => {
    if (!view) return;
    const button = event.target.closest('button');
    if (!button) return;
    if (button.hasAttribute('data-product-retry')) {
      show(view);
    } else if (button.dataset.productSection) {
      section = button.dataset.productSection;
      page = sourcePage = 1;
      selected = '';
      show(view);
    } else if (button.dataset.productPage) {
      const number = Number(button.dataset.productPage);
      if (button.dataset.pageKind === 'source') sourcePage = number;
      else page = number;
      selected = '';
      show(view);
    } else if (button.dataset.productCase) {
      selected = button.dataset.productCase;
      render();
      [...content.querySelectorAll('[data-product-case]')].find(item => item.dataset.productCase === selected)?.focus({preventScroll:true});
    }
  });

  content.addEventListener('submit', async event => {
    if (!view) return;
    const form = event.target;
    const action = form.dataset.productForm;
    if (!action) return;
    event.preventDefault();
    if (action === 'filters') {
      status = form.elements.status.value;
      day = form.elements.day.value;
      selected = '';
      page = 1;
      show(view);
    } else if (action === 'source') {
      query = form.elements.query.value.trim();
      filterSource = form.elements.filter.value;
      sourcePage = 1;
      selected = '';
      show(view);
    } else if (action === 'review') {
      const candidate = form.dataset.candidate === 'true';
      const sourceRow = shortlist?.items?.find(row => initialId(row) === form.dataset.record);
      const adding = candidate && section === 'add';
      const button = form.querySelector('button[type=submit]');
      const feedback = form.querySelector('[role=status]');
      button.disabled = true;
      feedback.textContent = '正在保存';
      const current = ticket;
      try {
        const result = await request('qualityReview', {
          ...(adding ? {turnId:sourceRow?.turnId || form.dataset.record} : {id:form.dataset.record}),
          label:form.elements.label.value, layer:form.elements.layer.value, reason:form.elements.reason.value.trim()
        });
        if (current !== ticket) return;
        if (adding) {
          section = 'cases';
          status = 'false_negative';
          page = 1;
          day = '';
          selected = result.case?.id || result.id || '';
        }
        await show(view);
      } catch (error) {
        feedback.textContent = error.message;
      } finally {
        button.disabled = false;
      }
    }
  });

  return {valid, show, hide, reset, refreshBadge};
}
