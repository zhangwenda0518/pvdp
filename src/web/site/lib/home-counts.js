(function () {
  const filters = document.querySelector('.pv-filters');
  const buttons = filters.querySelectorAll('button');
  const links = document.querySelectorAll('.pv-origins a');
  function selectTopic(index) {
    buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
    links.forEach(link => { link.hidden = !link.dataset.topic.split(' ').includes(buttons[index].dataset.filter); });
  }
  buttons.forEach((button, i) => button.addEventListener('click', () => selectTopic(i)));
  selectTopic(0);
  filters.hidden = false;
})();
(() => {
  const box = document.querySelector('.xp-directory');
  if (!box) return;
  const counts = new Map();
  const valid = v => Number.isSafeInteger(v) && v >= 0;
  function update(values) {
    for (const [key, v] of Object.entries(values)) if (valid(v)) counts.set(key, v.toLocaleString('en-US'));
    for (const node of box.querySelectorAll('[data-counts]')) {
      const pattern = node.dataset.counts;
      const text = pattern.replace(/[{]([a-z]+)[}]/g, (token, key) => counts.get(key) ?? token);
      if (text.includes('{') || text === node.dataset.i18n) continue;
      node.dataset.i18n = text;
      node.textContent = text.split('|')[document.documentElement.lang.startsWith('zh') ? 1 : 0];
    }
    // The top carousel and directory refer to the same collections.
    const metrics = {reference:'nr','reference/protein':'ref',structures3d:'models',literature:'papers',photos:'photos',relations:'pairs',diseases:'diseases',knowledge:'passages'};
    for (const [path,key] of Object.entries(metrics)) {
      const label = document.querySelector('.pv-metric[href="/'+path+'/"] b');
      if (label && counts.has(key)) label.textContent = counts.get(key);
    }
  }
  async function load(path, read) {
    try {
      const r = await fetch(path,{cache:'no-cache'});
      if (r.ok) update(read(await r.json()));
    } catch { /* Keep the descriptive link if this source is unavailable. */ }
  }
  load('/data/overview.json', doc => {
    const panels = new Map(doc.panels.filter(p => p.available !== false).map(p => [p.title,p.data]));
    function field(title, name) {
      const p = panels.get(title);
      const i = p?.labels?.indexOf(name);
      if (i >= 0 && p.labels.length === p.values?.length) return p.values[i];
    }
    function sum(title) {
      const p = panels.get(title);
      if (p?.values?.length && p.values.length === p.labels?.length && p.values.every(valid)) return p.values.reduce((a,b) => a+b,0);
    }
    const total = sum('Genome molecule types');
    const gallery = panels.get('Symptom photographs');
    return {
      nr: field('Reference resources','Ref seq (non-redundant)'), ref:field('Reference resources','Reference proteins'),
      total: total === sum('Record source') ? total : undefined,
      diseases:field('Quarantine and disease','Disease entities'),
      pairs:field('Virus–host–vector–transmission','Host–virus links'),
      photos: gallery?.photos === sum('Photo sources') ? gallery?.photos : undefined,
      hosts:gallery?.hosts, passages:sum('Knowledge base passages')
    };
  });
  load('/structures3d/atlas/data/stats.json', s => {
    if (!valid(s.proteins) || !valid(s.own) || !valid(s.none) || s.own+s.none !== s.proteins || !s.proteins) return {};
    const label = document.querySelector('.pv-metric[href="/structures3d/"] small');
    if (label) {
      const n=s.proteins.toLocaleString('en-US'), pct=(100*s.own/s.proteins).toFixed(1)+'%';
      label.dataset.i18n = n+' Atlas proteins · '+pct+'|图谱共 '+n+' 个蛋白 · '+pct;
      label.textContent = label.dataset.i18n.split('|')[document.documentElement.lang.startsWith('zh') ? 1 : 0];
    }
    return {models:s.own};
  });
  load('/literature/data/stats.json', s => s.ai_summarized <= s.master_total ? {papers:s.master_total, summaries:s.ai_summarized} : {});
  const profiles = () => load('/data/virus_pages/index.json', s => s.count === s.entities?.length ? {profiles:s.count} : {});
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { io.disconnect(); profiles(); }
    }, {rootMargin:'450px'});
    io.observe(box);
  } else profiles();
})();
