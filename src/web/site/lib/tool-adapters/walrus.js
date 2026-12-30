/* Browser-local bridge adapter: walrus.js — loaded via registry manifest (adapter / adapter_script). */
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

      var cfg = runnerFor('walrus');
      await waitFor(function () {
        return find((cfg.inputs && cfg.inputs[0] && cfg.inputs[0].selector) || '#pasteSeqTextarea') &&
          (typeof global.applyPastedSequences === 'function' || find('#fileInput'));
      }, 30000, 300, ctx);
      // Wait for the WASM worker to finish booting.
      await waitFor(function () {
        var led = find('#wasmLed');
        var txt = String((find(cfg.ready || '#wasmStatusText') || {}).textContent || '');
        if (led && /ready/.test(led.className || '')) return true;
        return /Engine Ready|Ready •/.test(txt) && !/Booting/i.test(txt);
      }, 150000, 400, ctx);
      if (typeof global.setLaunchMode === 'function') global.setLaunchMode('full_auto');
      var labelEl = find('#pasteLabelInput');
      var seqEl = find((cfg.inputs && cfg.inputs[0] && cfg.inputs[0].selector) || '#pasteSeqTextarea');
      if (!labelEl || !seqEl) throw new Error('WALRUS paste controls not found');
      labelEl.value = String(job.inputs[0].name || 'local_job.fa').replace(/\.[^.]+$/, '');
      seqEl.value = String(job.inputs[0].content || '');
      seqEl.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(150);
      ctx.status('running WALRUS full auto pipeline (HyPhy wasm stages 0–4)…');
      if (typeof global.applyPastedSequences === 'function') {
        global.applyPastedSequences();
      } else if (typeof global.openPasteModal === 'function') {
        global.openPasteModal();
        await sleep(150);
        var btns = Array.prototype.slice.call(document.querySelectorAll('#pasteModal button'));
        var go = btns.filter(function (b) { return /Run Stage 0|Admission/i.test(b.textContent || ''); })[0];
        if (go) go.click(); else throw new Error('WALRUS run button not found');
      } else {
        throw new Error('WALRUS launch function unavailable');
      }
      await sleep(250);
      var pf = find('#preflightModal');
      if (pf && /open/.test(pf.className || '')) {
        var proceed = find('#pfBtnProceed');
        if (proceed) proceed.click();
      }
      await waitFor(function () {
        var tab = document.getElementById('tabFullReport');
        var iframe = document.getElementById('reportIframe');
        if (tab && !tab.disabled) return true;
        if (iframe && iframe.getAttribute('srcdoc')) return true;
        // Full-auto can legitimately stop after an early stage (e.g. cohort QA
        // gate) and show "Ready • N/5 Stages Done"; treat that as terminal.
        var txt = String((find(cfg.status || '#wasmStatusText') || {}).textContent || '');
        if (/^Ready • \d+\/5 Stages Done/.test(txt)) return true;
        return false;
      }, 25 * 60 * 1000, 500, ctx);
      await sleep(300);
      var exportNames = cfg.exports || ['exportFullPipelineHtml', 'exportFullPipelineJson',
        'exportStage0CleanFasta', 'exportStage2Newick'];
      var exports = exportNames.map(function (n) { return [n, n]; });
      for (var i = 0; i < exports.length; i++) {
        var fn = global[exports[i][0]];
        if (typeof fn === 'function') {
          try { fn(); } catch (e) { /* optional export */ }
          await sleep(350);
        }
      }
      var finalTxt = String((find(cfg.status || '#wasmStatusText') || {}).textContent || '');
      var fullTab = document.getElementById('tabFullReport');
      var fullDone = !!(fullTab && !fullTab.disabled);
      await appendOutput('walrus_status.txt',
        'WALRUS local job finished for ' + String(job.inputs[0].name || '') + '\n' +
        'status: ' + finalTxt + '\nfull_report: ' + (fullDone ? 'yes' : 'partial') + '\n', 'text/plain');
  
    }
  };
  global.PVDBToolAdapters.walrus = adapter;
})(window);
