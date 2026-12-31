#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Check that analysis-page AI Summary colours match the rendered page chrome.

The check mirrors the visual audit used for PlantVirusDB analysis tools:

1. Open the page at a desktop viewport and prepare a result.
2. Open the AI Summary panel with a local mock response (no LLM quota used).
3. Read the rendered AI Summary accent colour (button icon, panel title, bar).
4. Sample saturated colours from the page's actual header/nav/sidebar pixels.
5. Pass when the page chrome contains the AI Summary accent; flag a mismatch
   when a different hue clearly dominates the page chrome.

Typical use after wiring a new tool to ``tool-ai-summary.js``::

    python scripts/check_ai_summary_theme.py /tools/new-tool/
    python scripts/check_ai_summary_theme.py https://plantvirusdb.top/tools/new-tool/

For pages that need an example button or explicit run button::

    python scripts/check_ai_summary_theme.py /tools/new-tool/ \
        --click "#load-example" --click "#run"

The script can also check the known PlantVirusDB analysis pages in one call::

    python scripts/check_ai_summary_theme.py --all

Known short aliases are listed by ``--list``.
"""
from __future__ import annotations

import argparse
import colorsys
import io
import json
import math
import os
import re
import sys
import time
from pathlib import Path
from urllib.parse import urlparse


DEFAULT_BASE = "https://plantvirusdb.top"
VIEWPORT = {"width": 1440, "height": 1000}
DEFAULT_WAIT_MS = 90_000
DEFAULT_SUMMARY_TIMEOUT_MS = 30_000
DEFAULT_MIN_CHROME_PIXELS = 250
DEFAULT_HUE_TOLERANCE = 50
# The PVDP site deliberately pairs these shared cool colours (teal/green brand
# accents plus blue primary controls); the default green AI Summary panel is
# compatible with both on standard pages.
DEFAULT_THEME_COMPATIBLE_RANGE = (135.0, 250.0)

# Stable analysis pages that load tool-ai-summary.js.  Evolution result tabs are
# job-specific URLs and are checked by passing the job URL directly.
DEFAULT_PAGES = [
    "/tools/virus-extract/",
    "/tools/virus-assembly/",
    "/tools/sdt/",
    "/tools/phylo/",
    "/tools/phylo-marker/",
    "/primers/search",
    "/tools/wasm-consensus/",
    "/primers/design",
    "/tools/vhir-app/",
    "/primers/vhir",
    "/identify/",
    "/taxablast/",
    "/orfann/",
    "/analyze/",
    "/tools/walrus/app/",
    "/docking/wasm/",
]

ALIASES = {
    "virus-extract": "/tools/virus-extract/",
    "virus-assembly": "/tools/virus-assembly/",
    "sdt": "/tools/sdt/",
    "phylo": "/tools/phylo/",
    "phylo-marker": "/tools/phylo-marker/",
    "primers-search": "/primers/search",
    "wasm-consensus": "/tools/wasm-consensus/",
    "primers-design": "/primers/design",
    "vhir-app": "/tools/vhir-app/",
    "primers-vhir": "/primers/vhir",
    "identify": "/identify/",
    "taxablast": "/taxablast/",
    "orfann": "/orfann/",
    "analyze": "/analyze/",
    "walrus": "/tools/walrus/app/",
    "docking": "/docking/wasm/",
}

MOCK_SUMMARY = {
    "generated_by": "theme_audit_fixture",
    "background": "Background paragraph rendered only to verify the AI Summary theme.",
    "input": "Input paragraph rendered only to verify the AI Summary theme.",
    "method": "Method paragraph rendered only to verify the AI Summary theme.",
    "output": "Output paragraph rendered only to verify the AI Summary theme.",
    "discussion": "Discussion paragraph rendered only to verify the AI Summary theme.",
}

JS_DISMISS = """
(() => {
  try {
    document.querySelectorAll('.driver-popover-close-btn').forEach(b => b.click());
    document.querySelectorAll('.driver-overlay, #driver-popover-content, .driver-popover').forEach(e => e.remove());
    const c = Array.from(document.querySelectorAll('button')).find(
      b => /accept necessary cookies/i.test(b.textContent || '')
    );
    if (c) c.click();
  } catch (e) {}
})()
"""

JS_CHROME_RECTS = """
() => {
  const selectors = [
    'header', 'nav', 'aside',
    '[role="banner"]', '[role="navigation"]', '[role="complementary"]',
    '.site-header', '.site-nav', '.pvdb-nav', '.sidebar', '.side-nav',
    '.side-panel', '.brand', '.logo', '#site-header', '#site-nav'
  ];
  const seen = new Set();
  const rects = [];
  const vw = window.innerWidth, vh = window.innerHeight;
  for (const sel of selectors) {
    for (const el of document.querySelectorAll(sel)) {
      if (seen.has(el)) continue;
      seen.add(el);
      if (el.closest('.pv-ai-summary-panel, .pv-ai-summary-slot')) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 12 || r.height < 12) continue;
      const x = Math.max(0, r.left), y = Math.max(0, r.top);
      const x2 = Math.min(vw, r.right), y2 = Math.min(vh, r.bottom);
      const w = x2 - x, h = y2 - y;
      if (w < 8 || h < 8) continue;
      // Ignore a wrapper that accidentally covers most of the viewport.
      if (w * h > vw * vh * 0.55) continue;
      rects.push({x, y, w, h});
    }
  }
  return rects;
}
"""

JS_EXCLUDE_RECTS = """
() => {
  const out = [];
  for (const el of document.querySelectorAll('.pv-ai-summary-panel, .pv-ai-summary-slot')) {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || r.width < 2 || r.height < 2) continue;
    const x = Math.max(0, r.left), y = Math.max(0, r.top);
    const x2 = Math.min(window.innerWidth, r.right), y2 = Math.min(window.innerHeight, r.bottom);
    if (x2 > x && y2 > y) out.push({x, y, w: x2 - x, h: y2 - y});
  }
  return out;
}
"""

JS_SUMMARY_STYLES = """
() => {
  const visible = el => {
    const cs = getComputedStyle(el), r = el.getBoundingClientRect();
    return cs.display !== 'none' && cs.visibility !== 'hidden' &&
           r.width > 0 && r.height > 0;
  };
  const btn = Array.from(document.querySelectorAll('.pv-ai-summary-btn')).find(visible) ||
              document.querySelector('.pv-ai-summary-btn');
  const panels = Array.from(document.querySelectorAll('.pv-ai-summary-panel')).filter(visible);
  const panel = panels[panels.length - 1] || document.querySelector('.pv-ai-summary-panel');
  const out = {button: null, panel: null, sections: 0};
  if (btn) {
    const cs = getComputedStyle(btn);
    const svg = btn.querySelector('svg');
    out.button = {
      className: String(btn.className || ''),
      color: cs.color,
      backgroundColor: cs.backgroundColor,
      borderColor: cs.borderColor,
      svgFill: svg ? getComputedStyle(svg).fill : ''
    };
  }
  if (panel) {
    const cs = getComputedStyle(panel);
    const title = panel.querySelector('.pv-ai-summary-title');
    const label = panel.querySelector('.pv-ai-summary-label');
    const badge = panel.querySelector('.pv-ai-summary-badge');
    const badgeDot = badge ? getComputedStyle(badge, '::before') : null;
    out.sections = panel.querySelectorAll('.pv-ai-summary-section').length;
    out.panel = {
      className: String(panel.className || ''),
      backgroundColor: cs.backgroundColor,
      borderColor: cs.borderColor,
      beforeBackground: getComputedStyle(panel, '::before').backgroundImage,
      titleColor: title ? getComputedStyle(title).color : '',
      labelColor: label ? getComputedStyle(label).color : '',
      badgeColor: badge ? getComputedStyle(badge).color : '',
      badgeBackground: badge ? getComputedStyle(badge).backgroundColor : '',
      badgeDotBackground: badgeDot ? badgeDot.backgroundColor : ''
    };
  }
  const btnClasses = btn ? String(btn.className || '').split(/\\s+/) : [];
  const panelClasses = panel ? String(panel.className || '').split(/\\s+/) : [];
  const themeClass = btnClasses.concat(panelClasses).find(c => c.startsWith('pv-ai-summary-theme-')) || '';
  return {
    url: location.href,
    title: document.title,
    scriptPresent: !!document.querySelector('script[src*="tool-ai-summary.js"]'),
    version: (window.PVDBToolSummary && window.PVDBToolSummary.version) || null,
    themeClass,
    button: out.button,
    panel: out.panel,
    sections: out.sections
  };
}
"""

JS_SURFACE_COLORS = """
() => {
  const out = [];
  const isVisible = el => {
    const cs = getComputedStyle(el), r = el.getBoundingClientRect();
    return cs.display !== 'none' && cs.visibility !== 'hidden' &&
           Number(cs.opacity) !== 0 && r.width >= 8 && r.height >= 8;
  };
  const bgOf = el => {
    const v = getComputedStyle(el).backgroundColor;
    return (!v || v === 'transparent') ? 'rgba(0, 0, 0, 0)' : v;
  };
  for (const el of document.querySelectorAll('body *')) {
    if (el.closest('.pv-ai-summary-panel, .pv-ai-summary-slot')) continue;
    if (!isVisible(el)) continue;
    const r = el.getBoundingClientRect();
    const x = Math.max(0, r.left), y = Math.max(0, r.top);
    const x2 = Math.min(innerWidth, r.right), y2 = Math.min(innerHeight, r.bottom);
    if (x2 - x < 8 || y2 - y < 8) continue;
    const bg = bgOf(el);
    if (bg === 'rgba(0, 0, 0, 0)') continue;
    const parentBg = el.parentElement ? bgOf(el.parentElement) : 'rgba(0, 0, 0, 0)';
    // Count each coloured surface once, not every nested child carrying the
    // same inherited/duplicated background.
    if (bg === parentBg) continue;
    out.push({
      bg,
      area: Math.round((x2 - x) * (y2 - y)),
      tag: el.tagName,
      cls: String(el.className || '').slice(0, 80)
    });
  }
  return out;
}
"""

JS_CLICK_TEXT = """
([pattern, selector]) => {
  let rx;
  try { rx = new RegExp(pattern, 'i'); } catch (e) { return false; }
  const els = Array.from(document.querySelectorAll(selector));
  for (const e of els) {
    const cs = getComputedStyle(e), r = e.getBoundingClientRect();
    if (cs.display === 'none' || cs.visibility === 'hidden' || r.width < 2 || r.height < 2) continue;
    if (e.disabled) continue;
    const text = (e.textContent || e.value || '').trim();
    if (rx.test(text)) { e.click(); return true; }
  }
  return false;
}
"""

_RGB_RE = re.compile(r"rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)")
_HEX_RE = re.compile(r"#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b")


def parse_css_color(value):
    """Return an (r, g, b) tuple for a CSS rgb()/hex colour, else None."""
    if not value:
        return None
    text = str(value)
    m = _RGB_RE.search(text)
    if m:
        return tuple(max(0, min(255, int(round(float(x))))) for x in m.groups())
    m = _HEX_RE.search(text)
    if m:
        h = m.group(1)
        if len(h) == 3:
            h = "".join(c * 2 for c in h)
        return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))
    return None


def color_hsv(value):
    """Return (hue_degrees, saturation, value) for a CSS colour, else None."""
    rgb = parse_css_color(value)
    if rgb is None:
        return None
    h, s, v = colorsys.rgb_to_hsv(*(c / 255.0 for c in rgb))
    return h * 360.0, s, v


def circular_distance(a, b):
    d = abs(float(a) - float(b)) % 360.0
    return min(d, 360.0 - d)


def hue_family(hue):
    """Coarse colour family for human-readable reports and suggestions."""
    h = float(hue) % 360.0
    if h < 20 or h >= 345:
        return "red"
    if h < 45:
        return "orange/amber"
    if h < 75:
        return "yellow/lime"
    if h < 200:
        return "green/teal"
    if h < 260:
        return "blue"
    if h < 285:
        return "purple"
    return "magenta/pink"


def summarize_histogram(hist, accent_hue, min_pixels=DEFAULT_MIN_CHROME_PIXELS,
                        tolerance=DEFAULT_HUE_TOLERANCE, default_theme=False):
    """Compare a 36-bin (10 degree) chrome hue histogram with the accent hue.

    The status is deliberately conservative:
    * ``inconclusive`` when the sampled chrome has too few saturated pixels.
    * ``mismatch`` only when one different hue cluster clearly dominates.
    * ``pass`` when the accent is represented in the chrome or no single
      non-matching hue dominates (mixed palettes are common on PVDP pages).
    * For pages using the default green AI Summary theme, the shared PVDP
      cool palette (teal/green plus blue primary controls) is also compatible.
    """
    hist = [int(x or 0) for x in hist]
    if len(hist) != 36:
        raise ValueError("hist must contain 36 hue bins")
    total = sum(hist)
    base = {
        "accent_hue": round(float(accent_hue), 1) if accent_hue is not None else None,
        "pixel_count": total,
        "tolerance": tolerance,
    }
    if accent_hue is None:
        base.update({
            "status": "error",
            "reason": "could not determine the rendered AI Summary accent colour",
        })
        return base
    base["summary_family"] = hue_family(accent_hue)
    if total < min_pixels:
        base.update({
            "status": "inconclusive",
            "reason": "too few saturated chrome pixels to judge the page theme",
        })
        return base

    # Find the strongest +/-30 degree window in the page chrome.  Break ties
    # toward the tallest individual bin, then use the vector mean of the
    # winning cluster so a 30-degree bin is not reported 30 degrees off.
    best_members, best_key = [], (-1, -1)
    for i in range(36):
        center = i * 10.0 + 5.0
        members = [j for j, n in enumerate(hist)
                   if n and circular_distance(center, j * 10.0 + 5.0) <= 30.0]
        weight = sum(hist[j] for j in members)
        key = (weight, hist[i])
        if key > best_key:
            best_key, best_members = key, members
    best_weight = best_key[0]
    sx = sy = 0.0
    for j in best_members:
        angle = math.radians(j * 10.0 + 5.0)
        sx += hist[j] * math.cos(angle)
        sy += hist[j] * math.sin(angle)
    best_center = math.degrees(math.atan2(sy, sx)) % 360.0 if (sx or sy) else 0.0

    match_weight = 0
    for j, n in enumerate(hist):
        # A histogram bin is 10 degrees wide; allow half a bin of overlap.
        if n and circular_distance(accent_hue, j * 10.0 + 5.0) <= tolerance + 5.0:
            match_weight += n

    dominant_share = best_weight / float(total)
    match_share = match_weight / float(total)
    distance = circular_distance(accent_hue, best_center)
    base.update({
        "dominant_hue": round(best_center, 1),
        "dominant_share": round(dominant_share, 4),
        "match_share": round(match_share, 4),
        "hue_distance": round(distance, 1),
        "page_family": hue_family(best_center),
        "histogram": hist,
        "default_theme": bool(default_theme),
    })
    if match_share >= 0.35:
        base.update({"status": "pass", "reason": "AI Summary accent is represented in the page chrome"})
    elif (default_theme and
          DEFAULT_THEME_COMPATIBLE_RANGE[0] <= best_center <= DEFAULT_THEME_COMPATIBLE_RANGE[1]):
        base.update({
            "status": "pass",
            "reason": "page uses the shared PVDP blue/green/teal palette with the default AI Summary theme",
        })
    elif dominant_share >= 0.30 and distance > tolerance:
        base.update({
            "status": "mismatch",
            "reason": "a different hue clearly dominates the page chrome",
            "suggested_theme_family": hue_family(best_center),
        })
    else:
        base.update({
            "status": "pass",
            "reason": "mixed page palette; no non-matching hue dominates",
        })
    return base


def histogram_from_surfaces(surfaces):
    """Weight visible coloured DOM surfaces (buttons, chips, headers, cards)."""
    hist = [0] * 36
    for item in surfaces or []:
        hsv = color_hsv(item.get("bg"))
        if not hsv:
            continue
        hue, sat, val = hsv
        if sat <= 0.22 or val <= 0.12 or val >= 0.96:
            continue
        # Area-weighted, capped so one full-width table header does not swamp
        # every other real brand surface on the page.
        weight = max(1, int(min(int(item.get("area", 0)), 40_000) / 10.0))
        hist[int(hue % 360.0) // 10] += weight
    return hist


def solid_histogram_from_image(image, regions, excludes=None, step=2):
    """Count solid colour blocks (logo/buttons), rejecting thin text glyphs.

    A saturated pixel is accepted only when a decent share of its local
    neighbourhood has a very similar RGB value.  This removes antialiased text
    and shaded data visualisations while keeping brand fills and logos.
    """
    hist = [0] * 36
    excludes = excludes or []
    w, h = image.size
    radius = 2  # in step-2 pixels -> +/-4 source pixels

    def inside_exclude(x, y):
        for ex in excludes:
            if (ex["x"] <= x < ex["x"] + ex["w"] and
                    ex["y"] <= y < ex["y"] + ex["h"]):
                return True
        return False

    seen = set()
    for reg in regions:
        x0 = max(0, int(reg.get("x", 0)))
        y0 = max(0, int(reg.get("y", 0)))
        x1 = min(w, int(reg.get("x", 0) + reg.get("w", 0)))
        y1 = min(h, int(reg.get("y", 0) + reg.get("h", 0)))
        if x1 <= x0 or y1 <= y0:
            continue
        for y in range(y0 + step // 2, y1, step):
            for x in range(x0 + step // 2, x1, step):
                key = (x, y)
                if key in seen or inside_exclude(x, y):
                    continue
                seen.add(key)
                r, g, b = image.getpixel((x, y))
                hh, ss, vv = colorsys.rgb_to_hsv(r / 255.0, g / 255.0, b / 255.0)
                if ss <= 0.22 or vv <= 0.12 or vv >= 0.96:
                    continue
                same = 0
                samples = 0
                for dy in range(-radius, radius + 1):
                    for dx in range(-radius, radius + 1):
                        nx, ny = x + dx * step, y + dy * step
                        if nx < 0 or ny < 0 or nx >= w or ny >= h:
                            continue
                        samples += 1
                        nr, ng, nb = image.getpixel((nx, ny))
                        if abs(nr - r) + abs(ng - g) + abs(nb - b) <= 45:
                            same += 1
                if samples and same / float(samples) >= 0.45:
                    hist[int((hh * 360.0) % 360.0) // 10] += 1
    return hist


def pick_summary_accent(styles):
    """Pick the most chromatic rendered AI Summary accent colour."""
    candidates = []
    button = styles.get("button") or {}
    panel = styles.get("panel") or {}
    for label, value in [
        ("button svg fill", button.get("svgFill")),
        ("button text", button.get("color")),
        ("button border", button.get("borderColor")),
        ("panel title", panel.get("titleColor")),
        ("panel label", panel.get("labelColor")),
        ("panel badge dot", panel.get("badgeDotBackground")),
        ("panel top bar", panel.get("beforeBackground")),
    ]:
        hsv = color_hsv(value)
        if not hsv:
            continue
        hue, sat, val = hsv
        if sat < 0.16 or val < 0.10:
            continue
        score = sat * (0.35 + 0.65 * val)
        candidates.append((score, hue, sat, val, label, value))
    if not candidates:
        return None
    _, hue, sat, val, label, value = max(candidates, key=lambda x: x[0])
    return {
        "hue": round(hue, 1),
        "family": hue_family(hue),
        "saturation": round(sat, 3),
        "value": round(val, 3),
        "source": label,
        "css": value if len(str(value)) < 160 else str(value)[:157] + "...",
    }


def resolve_target(target, base_url):
    raw = target.strip()
    if raw in ALIASES:
        raw = ALIASES[raw]
    if raw.startswith("http://") or raw.startswith("https://"):
        url = raw
    else:
        if not raw.startswith("/"):
            raw = "/" + raw
        url = base_url.rstrip("/") + raw
    parsed = urlparse(url)
    path = parsed.path.rstrip("/") or "/"
    return url, path


def click_text(page, pattern, attempts=3, delay_ms=700):
    for _ in range(max(1, attempts)):
        try:
            ok = page.evaluate(JS_CLICK_TEXT, [pattern, "button, a, [role='button'], label"])
        except Exception:
            ok = False
        if ok:
            page.wait_for_timeout(200)
            return True
        page.wait_for_timeout(delay_ms)
    return False


def dismiss_overlays(page):
    try:
        page.evaluate(JS_DISMISS)
    except Exception:
        pass


def wait_js(page, expression, timeout=60_000):
    try:
        page.wait_for_function(expression, timeout=timeout)
        return True
    except Exception:
        return False


def prepare_known(page, path, repo_root):
    """Best-effort example/run preparation for the known PlantVirusDB tools."""
    p = "/" + path.strip("/")
    done = []
    if p in ("/tools/virus-extract", "/tools/virus-assembly"):
        page.click("#load-example", timeout=60_000)
        page.wait_for_timeout(600)
        page.click("#run-btn", timeout=60_000)
        done += ["#load-example", "#run-btn"]
    elif p == "/tools/sdt":
        page.click("#loadExample", timeout=60_000)
        wait_js(
            page,
            "() => { const b=document.getElementById('run'); "
            "const ta=document.querySelector('textarea'); "
            "return !!(b && !b.disabled) && !!ta && (ta.value||'').length > 30; }",
        )
        page.wait_for_timeout(800)
        page.click("#run", timeout=60_000)
        done += ["#loadExample", "#run"]
    elif p == "/tools/wasm-consensus":
        if click_text(page, r"Example\s*·\s*Sequencing reads", attempts=4):
            page.wait_for_timeout(2000)
            dismiss_overlays(page)
            if click_text(page, r"Run ViralWasm-Consensus", attempts=4):
                done += ["example", "run"]
    elif p == "/primers/design":
        if click_text(page, r"Load TMV Example Sequence", attempts=4):
            page.wait_for_timeout(1500)
            page.click("#designBtn", timeout=60_000)
            done += ["example", "#designBtn"]
    elif p == "/primers/vhir":
        page.click("#exampleBtn", timeout=60_000)
        page.wait_for_timeout(2500)
        page.click("#runBtn", timeout=60_000)
        done += ["#exampleBtn", "#runBtn"]
    elif p == "/tools/vhir-app":
        page.click("#example", timeout=60_000)
        wait_js(
            page,
            "() => { const s=document.getElementById('file-stats'); "
            "return !!(s && (s.textContent || '').trim().length > 0); }",
        )
        page.wait_for_timeout(500)
        page.click("#run", timeout=60_000)
        done += ["#example", "#run"]
    elif p == "/identify":
        ok = page.evaluate(
            """() => {
                const b = Array.from(document.querySelectorAll('.ex-btn'))
                    .find(x => (x.textContent || '').trim() === 'TMV');
                if (!b) return false; b.click(); return true;
            }"""
        )
        if ok:
            page.click("#goBtn", timeout=60_000)
            done += ["TMV", "#goBtn"]
    elif p == "/taxablast":
        page.click("#load-example", timeout=60_000)
        page.click("#submit-btn", timeout=60_000)
        done += ["#load-example", "#submit-btn"]
    elif p == "/orfann":
        page.click("#examples .ex-chip", timeout=60_000)
        wait_js(
            page,
            "() => { const ta=document.querySelector('#orfann-seq, textarea'); "
            "return !!(ta && (ta.value || '').trim().length > 30); }",
        )
        page.wait_for_timeout(800)
        page.click("#submit-btn", timeout=60_000)
        done += ["#examples .ex-chip", "#submit-btn"]
    elif p == "/analyze":
        page.click("#quick-demo", timeout=60_000)
        page.click("#submit-btn", timeout=60_000)
        done += ["#quick-demo", "#submit-btn"]
    elif p == "/tools/walrus/app":
        page.click('button[data-w-act="launchSampleFromLanding"][data-w-a2="1"]', timeout=60_000)
        done += ["launchSampleFromLanding"]
    elif p == "/docking/wasm":
        receptor = repo_root / "src/web/site/docking/demo/receptor_7XCD.pdb"
        ligand = repo_root / "src/web/site/docking/demo/F27.sdf"
        if receptor.exists() and ligand.exists():
            page.set_input_files("#recFile", str(receptor))
            page.set_input_files("#ligFile", str(ligand))
            try:
                page.select_option("#exh", "4")
            except Exception:
                pass
            page.click("#runBtn", timeout=60_000)
            done += ["#recFile", "#ligFile", "#runBtn"]
    elif p in ("/tools/phylo", "/tools/phylo-marker", "/primers/search",
               "/tools/evolution/app"):
        pass
    return done


def auto_prepare(page):
    """Heuristics for a newly added tool that uses an example/run button."""
    done = []
    example_selectors = [
        "#load-example", "#loadExample", "#example", "#exampleBtn",
        "#quick-demo", "#examples .ex-chip",
    ]
    for sel in example_selectors:
        loc = page.locator(sel).first
        try:
            if loc.count() and loc.is_visible() and loc.is_enabled():
                loc.click(timeout=5000)
                done.append(sel)
                page.wait_for_timeout(1000)
                dismiss_overlays(page)
                break
        except Exception:
            pass
    if not done:
        if click_text(page, r"(load|try|use)\s+(an?\s+|the\s+)?(example|demo)", attempts=2):
            done.append("text:example")
            page.wait_for_timeout(1000)
            dismiss_overlays(page)

    run_selectors = ["#run-btn", "#runBtn", "#run", "#submit-btn", "#designBtn", "#goBtn"]
    for sel in run_selectors:
        loc = page.locator(sel).first
        try:
            if loc.count() and loc.is_visible() and loc.is_enabled():
                loc.click(timeout=5000)
                done.append(sel)
                page.wait_for_timeout(600)
                break
        except Exception:
            pass
    if not any(s in done for s in run_selectors):
        if click_text(page, r"^\s*(run|start|analy[sz]e|design|search|classify|submit)\b", attempts=2):
            done.append("text:run")
    return done


def install_summary_mock(page):
    def handle(route):
        body = json.dumps({"ok": True, "summary": MOCK_SUMMARY})
        route.fulfill(status=200, content_type="application/json", body=body)
    page.route("**/api/tools/ai-summary", handle)


def sample_chrome(page, out_dir=None, slug="page"):
    """Screenshot the viewport at top and return (hist, regions, excludes, shot)."""
    from PIL import Image  # local import keeps --help fast
    page.evaluate("() => window.scrollTo(0, 0)")
    page.wait_for_timeout(250)
    shot = page.screenshot(full_page=False)
    image = Image.open(io.BytesIO(shot)).convert("RGB")
    regions = page.evaluate(JS_CHROME_RECTS) or []
    if not regions:
        regions = page.evaluate(
            """() => {
                const vw = innerWidth, vh = innerHeight;
                return [
                  {x: 0, y: 0, w: vw, h: Math.max(80, Math.round(vh * 0.12))},
                  {x: 0, y: 0, w: Math.min(320, Math.round(vw * 0.22)), h: vh}
                ];
            }"""
        )
    excludes = page.evaluate(JS_EXCLUDE_RECTS) or []
    chrome_hist = solid_histogram_from_image(image, regions, excludes, step=2)
    surfaces = page.evaluate(JS_SURFACE_COLORS) or []
    surface_hist = histogram_from_surfaces(surfaces)
    hist = [chrome_hist[i] + surface_hist[i] for i in range(36)]
    shot_path = None
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)
        shot_path = os.path.join(out_dir, f"{slug}_chrome.png")
        with open(shot_path, "wb") as fh:
            fh.write(shot)
    return hist, regions, excludes, shot_path, chrome_hist, surface_hist


def check_one(browser, target, args):
    repo_root = Path(__file__).resolve().parents[1]
    url, path = resolve_target(target, args.base_url)
    alias = next((k for k, v in ALIASES.items() if v.rstrip("/") == path), None)
    known_paths = {v.rstrip("/") for v in ALIASES.values()}
    known_paths.add("/tools/evolution/app")
    is_known_page = path.rstrip("/") in known_paths
    slug = re.sub(r"[^a-zA-Z0-9]+", "_", (alias or path)).strip("_") or "page"
    result = {
        "target": target,
        "url": url,
        "path": path,
        "alias": alias,
        "actions": [],
        "status": "error",
        "page_errors": [],
        "console_errors": [],
    }
    t0 = time.time()
    ctx = browser.new_context(
        viewport=VIEWPORT,
        device_scale_factor=1,
        locale="en-US",
        color_scheme="light",
    )
    ctx.set_default_timeout(60_000)
    page = ctx.new_page()
    page.on("pageerror", lambda e: result["page_errors"].append(str(e)[:240]))
    page.on("console", lambda m: result["console_errors"].append(m.text[:200])
            if m.type == "error" else None)
    try:
        if not args.real_api:
            install_summary_mock(page)
        page.goto(url, wait_until="domcontentloaded", timeout=60_000)
        page.wait_for_timeout(1800)
        dismiss_overlays(page)

        # Explicit actions win; otherwise use a known preset, then auto-prepare.
        explicit = bool(args.click or args.click_text or args.eval)
        if explicit:
            for sel in args.click or []:
                page.locator(sel).first.click(timeout=60_000)
                result["actions"].append("click:" + sel)
            for text in args.click_text or []:
                ok = click_text(page, text, attempts=4)
                result["actions"].append("click_text:%s:%s" % (text, ok))
            for js in args.eval or []:
                page.evaluate(js)
                result["actions"].append("eval")
        elif not args.no_preset:
            prepared = prepare_known(page, path, repo_root)
            result["actions"] += ["preset:" + x for x in prepared]

        page.wait_for_timeout(300)
        dismiss_overlays(page)

        # If the page is still waiting for a result, optionally try safe
        # example/run buttons once (new tools can rely on this or --click).
        try:
            page.wait_for_selector(".pv-ai-summary-btn", state="visible", timeout=2500)
            visible_btn = True
        except Exception:
            visible_btn = False
        if (not visible_btn and not explicit and not is_known_page
                and not args.no_auto_prepare):
            prepared = auto_prepare(page)
            result["actions"] += ["auto:" + x for x in prepared]

        try:
            page.wait_for_selector(".pv-ai-summary-btn", state="visible", timeout=args.wait_ms)
        except Exception:
            result["status"] = "error"
            result["reason"] = (
                "AI Summary button did not become visible. Prepare the result with "
                "--click/--click-text/--eval or increase --wait-ms."
            )
            result["secs"] = round(time.time() - t0, 1)
            return result

        btn = page.locator(".pv-ai-summary-btn").first
        if not args.no_open:
            btn.click(timeout=15_000)
            try:
                page.wait_for_selector(
                    ".pv-ai-summary-panel .pv-ai-summary-section",
                    state="visible", timeout=args.summary_timeout_ms,
                )
            except Exception:
                # Keep going if an error/warning panel is rendered: its colours
                # still use the same theme and are useful for the audit.
                pass
            try:
                page.wait_for_selector(".pv-ai-summary-panel", state="visible", timeout=3000)
                page.wait_for_timeout(250)
            except Exception:
                pass

        styles = page.evaluate(JS_SUMMARY_STYLES)
        result["script_present"] = bool(styles.get("scriptPresent"))
        result["script_version"] = styles.get("version")
        result["theme_class"] = styles.get("themeClass") or None
        result["summary_sections"] = styles.get("sections", 0)
        result["text"] = styles.get("title") or ""
        result["opened"] = not args.no_open
        result["button"] = styles.get("button")
        result["panel"] = styles.get("panel")
        accent = pick_summary_accent(styles)
        result["accent"] = accent

        out_dir = args.out_dir
        if out_dir:
            out_dir = os.path.join(out_dir)
        hist, regions, excludes, chrome_shot, chrome_hist, surface_hist = sample_chrome(
            page, out_dir, slug
        )
        if out_dir:
            result["chrome_regions"] = len(regions)
        if out_dir and styles.get("panel"):
            try:
                panel_shot = os.path.join(out_dir, f"{slug}_summary.png")
                page.locator(".pv-ai-summary-panel").last.screenshot(path=panel_shot)
                result["summary_screenshot"] = panel_shot
            except Exception as exc:
                result["screenshot_warning"] = str(exc)[:180]
        if chrome_shot:
            result["chrome_screenshot"] = chrome_shot

        if accent is None:
            result["status"] = "error"
            result["reason"] = "could not read the rendered AI Summary accent colour"
        else:
            audit = summarize_histogram(
                hist,
                accent["hue"],
                min_pixels=args.min_chrome_pixels,
                tolerance=args.hue_tolerance,
                default_theme=not bool(result.get("theme_class")),
            )
            result["palette"] = audit
            result["palette"]["chrome_pixel_histogram"] = chrome_hist
            result["palette"]["surface_histogram"] = surface_hist
            result["status"] = audit["status"]
            if audit.get("reason"):
                result["reason"] = audit["reason"]
            if audit["status"] == "mismatch":
                result["suggestion"] = (
                    "page chrome is %s (~%s°), AI Summary is %s (~%s°). "
                    "Add a custom AI Summary theme matching this page's brand."
                    % (audit.get("page_family"), int(round(audit.get("dominant_hue", 0))),
                       accent["family"], int(round(accent["hue"])))
                )
        if not result["script_present"]:
            result["status"] = "error"
            result["reason"] = "page does not load tool-ai-summary.js"
    except Exception as exc:
        result["status"] = "error"
        result["reason"] = str(exc)[:300]
    finally:
        result["secs"] = round(time.time() - t0, 1)
        result["console_errors"] = result["console_errors"][:5]
        result["page_errors"] = result["page_errors"][:5]
        ctx.close()
    return result


def format_line(res):
    status = str(res.get("status", "error")).upper()
    name = res.get("alias") or res.get("path") or res.get("target")
    accent = res.get("accent") or {}
    pal = res.get("palette") or {}
    if res.get("status") in ("pass", "mismatch"):
        theme = res.get("theme_class") or "default"
        return (
            "%-11s %-18s summary=%s(%s°) page=%s(%s°) match=%s%% theme=%s"
            % (
                status, name,
                accent.get("family", "?"), int(round(accent.get("hue", 0))),
                pal.get("page_family", "?"), int(round(pal.get("dominant_hue", 0))),
                int(round(pal.get("match_share", 0) * 100)),
                theme,
            )
        )
    if res.get("status") == "inconclusive":
        return "%-11s %-18s summary=%s(%s°) pixels=%s (not enough chrome colour)" % (
            status, name,
            accent.get("family", "?"), int(round(accent.get("hue", 0))),
            pal.get("pixel_count", 0),
        )
    return "%-11s %-18s %s" % (status, name, res.get("reason", "unknown error"))


def main(argv=None):
    ap = argparse.ArgumentParser(
        description=("Check whether AI Summary colours match the rendered page chrome. "
                     "Pass page paths/URLs, or use --all for the known analysis pages."),
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    ap.add_argument("targets", nargs="*", help="site path, full URL, or short alias")
    ap.add_argument("--all", action="store_true", help="check all known analysis pages")
    ap.add_argument("--list", action="store_true", help="list known aliases and pages")
    ap.add_argument("--base-url", default=DEFAULT_BASE)
    ap.add_argument("--click", action="append", metavar="SELECTOR",
                    help="CSS selector to click before waiting for results (repeatable)")
    ap.add_argument("--click-text", action="append", metavar="REGEX",
                    help="visible button/link text regex to click (repeatable)")
    ap.add_argument("--eval", action="append", metavar="JS",
                    help="JavaScript to run to prepare the page (repeatable)")
    ap.add_argument("--wait-ms", type=int, default=DEFAULT_WAIT_MS,
                    help="max wait for the AI Summary button")
    ap.add_argument("--summary-timeout-ms", type=int, default=DEFAULT_SUMMARY_TIMEOUT_MS,
                    help="max wait for the rendered summary sections")
    ap.add_argument("--no-open", action="store_true",
                    help="only inspect the trigger button; do not open the panel")
    ap.add_argument("--real-api", action="store_true",
                    help="use the live /api/tools/ai-summary instead of a local mock")
    ap.add_argument("--no-auto-prepare", action="store_true",
                    help="do not try automatic example/run buttons for unknown pages")
    ap.add_argument("--no-preset", action="store_true",
                    help="do not use built-in preparation steps for known pages")
    ap.add_argument("--min-chrome-pixels", type=int, default=DEFAULT_MIN_CHROME_PIXELS)
    ap.add_argument("--hue-tolerance", type=int, default=DEFAULT_HUE_TOLERANCE)
    ap.add_argument("--out-dir", help="save chrome and AI Summary screenshots here")
    ap.add_argument("--json", dest="json_path", help="write full JSON report")
    ap.add_argument("--headful", action="store_true", help="show the browser window")
    ap.add_argument("--browser", choices=("chromium", "chrome", "msedge"), default="chromium")
    ap.add_argument("--strict", action="store_true", help="exit 1 on inconclusive results")
    args = ap.parse_args(argv)

    if args.list:
        print("Known aliases:")
        for k in sorted(ALIASES):
            print("  %-16s %s" % (k, ALIASES[k]))
        print("\nDefault --all pages:")
        for p in DEFAULT_PAGES:
            print("  " + p)
        print("\nNew tool example:")
        print('  python scripts/check_ai_summary_theme.py /tools/new-tool/ --click "#run"')
        return 0

    targets = list(args.targets)
    if args.all:
        targets = DEFAULT_PAGES + targets
    if not targets:
        ap.error("pass a page path/URL or --all (use --list for known pages)")

    try:
        from playwright.sync_api import sync_playwright
    except Exception as exc:
        print("Playwright is required: %s" % exc, file=sys.stderr)
        print("Install with: pip install playwright pillow && python -m playwright install chromium",
              file=sys.stderr)
        return 2

    reports = []
    exit_code = 0
    with sync_playwright() as pw:
        launch_kwargs = {"headless": not args.headful}
        if args.browser != "chromium":
            launch_kwargs["channel"] = args.browser
        browser = pw.chromium.launch(**launch_kwargs)
        try:
            for target in targets:
                res = check_one(browser, target, args)
                reports.append(res)
                print(format_line(res), flush=True)
                if res.get("status") not in ("pass", "inconclusive") and exit_code == 0:
                    exit_code = 1
                if args.strict and res.get("status") == "inconclusive" and exit_code == 0:
                    exit_code = 1
        finally:
            browser.close()

    if args.json_path:
        with open(args.json_path, "w", encoding="utf-8", newline="\n") as fh:
            json.dump(reports, fh, ensure_ascii=False, indent=2)
            fh.write("\n")
        print("saved %s (%d page%s)" % (args.json_path, len(reports),
                                        "" if len(reports) == 1 else "s"))

    mismatches = sum(1 for r in reports if r.get("status") == "mismatch")
    errors = sum(1 for r in reports if r.get("status") == "error")
    inconclusive = sum(1 for r in reports if r.get("status") == "inconclusive")
    passed = sum(1 for r in reports if r.get("status") == "pass")
    print("SUMMARY pass=%d mismatch=%d inconclusive=%d error=%d" % (
        passed, mismatches, inconclusive, errors))
    return exit_code


if __name__ == "__main__":
    sys.exit(main())
