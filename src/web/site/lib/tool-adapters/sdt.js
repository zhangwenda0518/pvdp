/* Browser-local bridge adapter: sdt.js — loaded via registry manifest (adapter / adapter_script). */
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

      var cfg = runnerFor('sdt');
      var params = job.params || {};
      var input = find((cfg.inputs && cfg.inputs[0] && cfg.inputs[0].selector) || '#input');
      var runBtn = find(cfg.run || '#run');
      var statusEl = find(cfg.status || '#status');
      await waitFor(function () { return input && runBtn && statusEl; }, 20000, 250, ctx);
      if (params.mode) {
        setValue((cfg.params && cfg.params.mode) || '#modeSelect', params.mode, 'change');
        await sleep(80);
      }
      if (params.metric) setValue((cfg.params && cfg.params.metric) || '#metricSelect', params.metric, 'change');
      if (params.order_mode) setValue((cfg.params && cfg.params.order_mode) || '#orderMode', params.order_mode, 'change');
      if (params.codon_table) setValue('#codonTable', params.codon_table, 'change');
      var threshold = params.cluster_threshold != null ? params.cluster_threshold : params.threshold;
      if (threshold != null) setValue('threshold', threshold, 'input');
      input.value = String(job.inputs[0].content || '');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(120);
      ctx.status('running SDT (MUSCLE wasm + NJ)…');
      runBtn.click();
      await waitFor(function () {
        var txt = String(statusEl.textContent || '').trim();
        if (/^Error:/i.test(txt) || /^Codon input:/i.test(txt) ||
            /Need at least|Too many sequences|Empty sequence/.test(txt)) {
          throw new Error(txt);
        }
        return new RegExp(cfg.success || '^Done\\b').test(txt);
      }, 20 * 60 * 1000, 300, ctx);
      var ids = (cfg.downloads && cfg.downloads.length) ? cfg.downloads :
        ['#dlTsv', '#dlMat', '#dlSdt', '#downloadAlignedFasta', '#dlPng', '#dlSvg', '#dlCol'];
      for (var i = 0; i < ids.length; i++) {
        var btn = find(ids[i]);
        if (btn && !btn.disabled) {
          btn.click();
          await sleep(280);
        }
      }
      await appendOutput(cfg.status_output || 'sdt_status.txt', 'SDT status: ' + String(statusEl.textContent || '').trim() + '\n', 'text/plain');
  
    }
  };
  global.PVDBToolAdapters.sdt = adapter;
})(window);
