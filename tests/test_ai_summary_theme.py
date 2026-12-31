# -*- coding: utf-8 -*-
"""Unit tests for the AI Summary theme compatibility audit script."""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

import check_ai_summary_theme as theme  # noqa: E402


def _hist(bin_index, count=1000):
    hist = [0] * 36
    if isinstance(bin_index, int):
        hist[bin_index] = count
    else:
        for idx, n in zip(bin_index, count):
            hist[idx] = n
    return hist


def test_hue_family_and_circular_distance_wrap():
    assert theme.hue_family(155) == "green/teal"
    assert theme.hue_family(205) == "blue"
    assert theme.hue_family(308) == "magenta/pink"
    assert theme.hue_family(25) == "orange/amber"
    assert theme.circular_distance(355, 5) == 10
    assert theme.circular_distance(170, 155) == 15


def test_css_color_parsing():
    assert theme.parse_css_color("rgb(162, 1, 141)") == (162, 1, 141)
    assert theme.parse_css_color("#a2018d") == (162, 1, 141)
    assert theme.parse_css_color("rgba(15, 106, 73, 0.5)") == (15, 106, 73)
    assert theme.parse_css_color("transparent") is None
    hsv = theme.color_hsv("#17875c")
    assert hsv is not None
    assert 150 <= hsv[0] <= 165


def test_magenta_page_with_default_green_summary_is_mismatch():
    # Hue bin 30 covers 300-310 degrees: the VHIR magenta page family.
    out = theme.summarize_histogram(_hist(30), 155.0, default_theme=True)
    assert out["status"] == "mismatch"
    assert out["page_family"] == "magenta/pink"
    assert out["suggested_theme_family"] == "magenta/pink"
    assert out["match_share"] < 0.05


def test_magenta_page_with_magenta_summary_passes():
    out = theme.summarize_histogram(_hist(30), 308.0, default_theme=False)
    assert out["status"] == "pass"
    assert out["match_share"] > 0.9
    assert out["page_family"] == "magenta/pink"


def test_shared_pvdp_cool_palette_is_compatible_with_default_theme():
    # Blue controls are part of the shared PVDP palette and coexist with the
    # default green/teal AI Summary panel.
    out = theme.summarize_histogram(_hist(23), 155.0, default_theme=True)
    assert out["status"] == "pass"
    assert "shared PVDP" in out["reason"]


def test_orange_brand_page_with_default_green_is_mismatch():
    out = theme.summarize_histogram(_hist(3), 155.0, default_theme=True)
    assert out["status"] == "mismatch"
    assert out["suggested_theme_family"] == "orange/amber"


def test_mixed_palette_without_dominant_nonmatching_hue_passes():
    hist = _hist([15, 16, 30], [200, 200, 120])
    out = theme.summarize_histogram(hist, 155.0, default_theme=False)
    assert out["status"] == "pass"


def test_neutral_or_too_sparse_page_is_inconclusive():
    out = theme.summarize_histogram([0] * 36, 155.0, min_pixels=250)
    assert out["status"] == "inconclusive"
    assert "too few" in out["reason"]


def test_surface_histogram_ignores_neutral_fills_and_keeps_brand_colour():
    surfaces = [
        {"bg": "rgb(255, 255, 255)", "area": 50000},   # white card
        {"bg": "rgb(247, 247, 247)", "area": 50000},   # page ground
        {"bg": "rgb(162, 1, 141)", "area": 5000},      # magenta CTA
        {"bg": "rgb(15, 118, 110)", "area": 3000},     # teal control
    ]
    hist = theme.histogram_from_surfaces(surfaces)
    assert sum(hist) > 0
    assert hist[30] > 0      # 300-310 degrees
    assert hist[17] > 0      # 170-180 degrees
    assert sum(hist[:17]) == 0


def test_pick_summary_accent_prefers_rendered_svg_colour():
    styles = {
        "button": {"svgFill": "rgb(162, 1, 141)", "color": "rgb(123, 1, 99)"},
        "panel": {"titleColor": "rgb(107, 2, 89)", "beforeBackground": "linear-gradient(90deg, rgb(123, 1, 99), rgb(162, 1, 141))"},
    }
    accent = theme.pick_summary_accent(styles)
    assert accent is not None
    assert accent["family"] == "magenta/pink"
    assert accent["source"] in ("button svg fill", "button text", "panel title", "panel top bar")
    assert 300 <= accent["hue"] <= 315


def test_known_registry_includes_vhir_app():
    assert theme.ALIASES["vhir-app"] == "/tools/vhir-app/"
    assert "/tools/vhir-app/" in theme.DEFAULT_PAGES
    assert "/tools/virus-extract/" in theme.DEFAULT_PAGES
