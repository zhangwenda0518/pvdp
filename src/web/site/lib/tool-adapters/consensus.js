/* Browser-local bridge adapter: consensus.js — loaded via registry manifest (adapter / adapter_script). */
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
        return document.getElementById('mode-contigs') && document.getElementById('input-files');
      }, 30000, 300, ctx);
      var cfg = runnerFor('consensus');
      var params = job.params || {};
      var inputs = job.inputs || [];
      var refs = inputs.filter(function (x) {
        return x.role === 'reference' || /^ref/i.test(x.name || '') || params.reference === x.name;
      });
      var main = inputs.filter(function (x) { return refs.indexOf(x) < 0; });
      if (!main.length && inputs.length > 1) {
        main = [inputs[0]];
        refs = [inputs[1]];
      }
      var mode = String(params.input_mode || '').toLowerCase();
      if (!mode) {
        var ext = extOf(main[0] && main[0].name);
        mode = ['.fastq', '.fq', '.bam', '.sam'].indexOf(ext) >= 0 ? 'reads' : 'contigs';
      }
      if (mode === 'contigs') {
        var radio = find((cfg.mode && cfg.mode.contigs) || '#mode-contigs');
        if (radio && !radio.checked) { radio.click(); await sleep(250); }
      }
      if (params.contig_min_support != null) setValue('contig-min-support', params.contig_min_support, 'change');
      if (refs.length) {
        var refEl = find((cfg.inputs && cfg.inputs[1] && cfg.inputs[1].selector) || '#reference-file');
        if (refEl) {
          setFiles(refEl, refs.map(function (x) { return makeFile(x.name, x.content, x.mime || 'text/plain'); }));
          await sleep(350);
        }
      }
      var inEl = find((cfg.inputs && cfg.inputs[0] && cfg.inputs[0].selector) || '#input-files');
      if (!inEl) throw new Error('Consensus input file control not found');
      setFiles(inEl, main.map(function (x) { return makeFile(x.name, x.content, x.mime || 'text/plain'); }));
      await sleep(350);
      var runBtn = find(cfg.run || 'button[data-testid="run"]') ||
        Array.prototype.slice.call(document.querySelectorAll('button')).filter(function (b) {
          return /Run ViralWasm-Consensus/i.test(b.textContent || '');
        })[0];
      if (!runBtn) throw new Error('Consensus Run button not found');
      ctx.status('running Consensus Genome (minimap2 / ViralConsensus wasm)…');
      runBtn.click();
      await waitFor(function () {
        var out = find(cfg.status || '#output-text');
        var txt = out ? String(out.value || '') : '';
        var errEl = document.querySelector('.alert-danger');
        if (errEl && String(errEl.textContent || '').trim()) throw new Error(String(errEl.textContent).trim());
        if (/Done! Time Elapsed:/i.test(txt)) return true;
        if (/Invalid input|Error:/i.test(txt) && !/Deleting old files/.test(txt)) {
          // only throw on terminal error lines
          var lines = txt.split(/\r?\n/).filter(function (l) { return /Invalid input|Error:/i.test(l); });
          if (lines.length) throw new Error(lines[lines.length - 1]);
        }
        return false;
      }, 25 * 60 * 1000, 500, ctx);
      // Trigger the result download buttons; anchor click capture saves each blob.
      var dlButtons = Array.prototype.slice.call(document.querySelectorAll(cfg.downloads || '#result button')).filter(function (b) {
        return /^Download\b/i.test(String(b.textContent || '').trim());
      });
      for (var i = 0; i < dlButtons.length; i++) {
        dlButtons[i].click();
        await sleep(450);
      }
      var out = find(cfg.status || '#output-text');
      if (out) await appendOutput('consensus_log.txt', String(out.value || ''), 'text/plain');
  
    }
  };
  global.PVDBToolAdapters.consensus = adapter;
})(window);
