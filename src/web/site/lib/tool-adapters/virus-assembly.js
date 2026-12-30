/* Browser-local bridge adapter: virus-assembly.js — loaded via registry manifest (adapter / adapter_script). */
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
        return document.getElementById('input-files') && document.getElementById('run-btn') && global.PVDBVirusAssembly;
      }, 30000, 250, ctx);
      var toolId = env.toolId || toolFromLocation() || 'virus_assembly';
      var toolPage = toolId === 'virus_extract' ? '/tools/virus-extract/' : '/tools/virus-assembly/';
      var cfg = runnerFor(toolId);
      var input = find((cfg.inputs && cfg.inputs[0] && cfg.inputs[0].selector) || '#input-files');
      var runBtn = find(cfg.run || '#run-btn');
      var statusEl = find(cfg.status || '#status');
      var params = job.params || {};
      var files = (job.inputs || []).map(function (x) {
        return makeFile(x.name, x.content, x.mime || (/\.fa(sta)?$/i.test(x.name || '') ? 'text/x-fasta' : 'text/plain'));
      });
      if (params.use_last_folder === true) {
        // Path reuse: no sequence content crosses the bridge; wait for the page
        // to restore the persisted folder handle from IndexedDB.
        ctx.status('Reusing the last selected local input/output folder…');
        try {
          await waitFor(function () {
            var panel = document.getElementById('folder-panel');
            return panel && !panel.hidden;
          }, 15000, 250, ctx);
        } catch (e) {
          if (ctx && ctx.cancelled) throw e;
          throw new Error('No restored input/output folder permission found. Open ' + toolPage + ' once, click "Choose input/output folder…" and grant read-write permission (or pass inputs with files); browser security requires that one user gesture.');
        }
        var restoredR1 = document.getElementById('folder-r1');
        if (!restoredR1 || !restoredR1.value) {
          throw new Error('The restored folder contains no selectable FASTQ/FASTA input files. Add R1/R2 reads to that folder or choose it again on ' + toolPage + '.');
        }
      } else {
        if (!files.length) throw new Error((toolId === 'virus_extract' ? 'Virus-Extract' : 'Virus-Assembly') + ' needs at least one FASTQ/FASTA input file');
        setFiles(input, files);
        input.dispatchEvent(new Event('change', {bubbles: true}));
        await sleep(150);
      }
      if (params.sample_pct !== undefined && params.sample_pct !== null) {
        var sampleSel = document.getElementById('sample-pct');
        var customInput = document.getElementById('sample-pct-custom');
        var customField = document.getElementById('sample-custom-field');
        if (sampleSel && sampleSel.tagName === 'SELECT' && customInput) {
          var desiredSample = String(params.sample_pct);
          var hasPreset = Array.prototype.some.call(sampleSel.options, function (o) {
            return o.value === desiredSample;
          });
          if (!hasPreset) {
            sampleSel.value = 'custom';
            customInput.value = desiredSample;
            if (customField) customField.hidden = false;
          }
        }
      }
      var pmap = {
        sample_pct: '#sample-pct', max_pairs: '#max-pairs', already_viral: '#already-viral',
        preprocess: '#preprocess', prep_qtrim: '#prep-qtrim', prep_minlen: '#prep-minlen',
        prep_adapters: '#prep-adapters', prep_dedupe: '#prep-dedupe', prep_entropy: '#prep-entropy',
        assembler: '#assembler', spades_mode: '#spades-mode', threads: '#threads', kmers: '#kmers',
        min_count: '#min-count', min_contig_len: '#min-contig-len', max_tip_len: '#max-tip-len',
        prune_level: '#prune-level', prune_depth: '#prune-depth', bubble_level: '#bubble-level',
        merge_len: '#merge-len', merge_similar: '#merge-similar', disconnect_ratio: '#disconnect-ratio',
        low_local_ratio: '#low-local-ratio', cleaning_rounds: '#cleaning-rounds',
        spades_disable_rr: '#spades-disable-rr', spades_cov_cutoff: '#spades-cov-cutoff',
        spades_strand: '#spades-strand'
      };
      Object.keys(pmap).forEach(function (key) {
        if (params[key] !== undefined && params[key] !== null) {
          setValue((cfg.params && cfg.params[key]) || pmap[key], params[key], 'change');
        }
      });
      await sleep(120);
      ctx.status('running ' + (toolId === 'virus_extract' ? 'Virus-Extract (Kun-peng wasm)' : 'Virus-Assembly (Kun-peng + MEGAHIT/SPAdes wasm)') + '…');
      runBtn.click();
      await waitFor(function () {
        var txt = String(statusEl ? statusEl.textContent : '').trim();
        if (/^Error:/i.test(txt)) throw new Error(txt);
        return new RegExp(cfg.success || '^Completed').test(txt);
      }, 45 * 60 * 1000, 500, ctx);
      var links = Array.prototype.slice.call(document.querySelectorAll(cfg.downloads || '#downloads a[download]'));
      for (var i = 0; i < links.length; i++) {
        links[i].click();
        await sleep(220);
      }
      var res = global.PVDBVirusAssembly && global.PVDBVirusAssembly.getLastResult
        ? global.PVDBVirusAssembly.getLastResult() : null;
      await appendOutput(cfg.status_output || 'virus_assembly_status.txt',
        'Virus-Assembly local job finished for ' + files.map(function (f) { return f.name; }).join(', ') + '\n' +
        'status: ' + String(statusEl ? statusEl.textContent : '').trim() + '\n' +
        (res && res.meta ? 'summary: ' + JSON.stringify(res.meta.assembly || {}) + '\n' : ''), 'text/plain');
  
    }
  };
  global.PVDBToolAdapters.virus_assembly = adapter;
  global.PVDBToolAdapters.virus_extract = adapter;
})(window);
