# -*- coding: utf-8 -*-
"""AUTO-GENERATED from data/site/tool_registry.json — do not edit by hand.

Regenerate with: python scripts/build_tool_registry.py
"""
from __future__ import annotations

LOCAL_BROWSER_TOOLS = {
    'sdt': {'name': 'Sequence Demarcation (SDT)', 'launch_url': '/tools/sdt/'},
    'phylo': {'name': 'Phylogeny & Synteny', 'launch_url': '/tools/phylo/'},
    'consensus': {'name': 'Consensus Genome', 'launch_url': '/tools/wasm-consensus/'},
    'virus_extract': {'name': 'Virus-Extract (Kun-peng WASM)', 'launch_url': '/tools/virus-extract/'},
    'virus_assembly': {'name': 'Virus Assembly', 'launch_url': '/tools/virus-assembly/'},
    'walrus': {'name': 'Virus-Genetics (WALRUS)', 'launch_url': '/tools/walrus/'},
    'docking': {'name': 'Browser Docking (WASM)', 'launch_url': '/docking/wasm/'},
}

LOCAL_BROWSER_TOOL_IDS = tuple(LOCAL_BROWSER_TOOLS.keys())

LOCAL_BROWSER_MAX_INPUTS = {
    'sdt': 4,
    'phylo': 4,
    'consensus': 4,
    'virus_extract': 2,
    'virus_assembly': 2,
    'walrus': 4,
    'docking': 4,
}

LOCAL_BROWSER_REUSE_LAST_FOLDER_TOOLS = frozenset(('virus_extract', 'virus_assembly'))

LOCAL_BROWSER_PATHS = {
    'sdt': '/tools/sdt/',
    'phylo': '/tools/phylo/',
    'consensus': '/tools/wasm-consensus/',
    'virus_extract': '/tools/virus-extract/',
    'virus_assembly': '/tools/virus-assembly/',
    'walrus': '/tools/walrus/app/index.html',
    'docking': '/docking/wasm/',
}
