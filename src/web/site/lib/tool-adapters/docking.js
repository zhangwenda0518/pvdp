/* Browser-local bridge adapter: docking.js — loaded via registry manifest (adapter / adapter_script). */
(function (global) {
  'use strict';
  global.PVDBToolAdapters = global.PVDBToolAdapters || {};
  var adapter = {
    run: async function (env) {
      var job = env.job;
      var ctx = env.ctx;
      var appendOutput = env.appendOutput;
      var h = env.helpers;
      var find = h.find;
      var waitFor = h.waitFor;
      var sleep = h.sleep;
      var setValue = h.setValue;
      var makeFile = h.makeFile;
      var setFiles = h.setFiles;
      var extOf = h.extOf;
      var runnerFor = h.runnerFor;
      var toolFromLocation = h.toolFromLocation;

      await waitFor(function () {
        return document.getElementById('recFile') && document.getElementById('ligFile') &&
          document.getElementById('runBtn');
      }, 25000, 300, ctx);
      var cfg = runnerFor('docking');
      var inputs = job.inputs || [];
      var rec = inputs.filter(function (x) {
        return x.role === 'receptor' || ['.pdb', '.cif', '.mmcif', '.ent'].indexOf(extOf(x.name)) >= 0;
      })[0];
      var lig = inputs.filter(function (x) {
        return x.role === 'ligand' || ['.sdf', '.mol', '.mol2', '.smi', '.smiles', '.txt'].indexOf(extOf(x.name)) >= 0;
      })[0];
      if (!rec || !lig) throw new Error('Docking needs both a receptor (.pdb/.cif) and a ligand (.sdf/.smi/.txt) input');
      setFiles(find((cfg.inputs && cfg.inputs[0] && cfg.inputs[0].selector) || '#recFile'), [makeFile(rec.name, rec.content, rec.mime || 'text/plain')]);
      setFiles(find((cfg.inputs && cfg.inputs[1] && cfg.inputs[1].selector) || '#ligFile'), [makeFile(lig.name, lig.content, lig.mime || 'text/plain')]);
      await sleep(250);
      var params = job.params || {};
      if (params.exhaustiveness != null) setValue((cfg.params && cfg.params.exhaustiveness) || '#exh', params.exhaustiveness, 'change');
      else if (params.exh != null) setValue((cfg.params && cfg.params.exhaustiveness) || '#exh', params.exh, 'change');
      if (params.engine) setValue((cfg.params && cfg.params.engine) || '#engine', params.engine, 'change');
      var runBtn = find(cfg.run || '#runBtn');
      await waitFor(function () { return !runBtn.disabled; }, 10000, 150, ctx);
      ctx.status('running browser docking (AutoDock Vina wasm)…');
      runBtn.click();
      await waitFor(function () {
        var badge = find(cfg.status || '#statusBadge');
        var txt = String(badge ? badge.textContent : '').trim();
        if (txt === '失败' || /失败|error/i.test(txt)) {
          var line = String((find('#statusLine') || {}).textContent || txt);
          throw new Error(line);
        }
        var res = document.getElementById('resPanel');
        return txt === '完成' || (res && !res.hidden);
      }, 25 * 60 * 1000, 500, ctx);
      var links = Array.prototype.slice.call(document.querySelectorAll(cfg.downloads || '#downloads a[download]'));
      for (var i = 0; i < links.length; i++) {
        links[i].click();
        await sleep(250);
      }
      var scores = [];
      Array.prototype.slice.call(document.querySelectorAll('#scoreRows tr')).forEach(function (tr) {
        scores.push(Array.prototype.slice.call(tr.children).map(function (td) { return String(td.textContent || '').trim(); }));
      });
      var summary = {
        job_id: String((find('#jobNo') || {}).textContent || ''),
        engine: String((find('#engineName') || {}).textContent || ''),
        box_center: String((find('#boxCenter') || {}).textContent || ''),
        box_size: String((find('#boxSize') || {}).textContent || ''),
        elapsed: String((find('#elapsed') || {}).textContent || ''),
        scores: scores
      };
      await appendOutput('docking_summary.json', JSON.stringify(summary, null, 2) + '\n', 'application/json');
  
    }
  };
  global.PVDBToolAdapters.docking = adapter;
})(window);
