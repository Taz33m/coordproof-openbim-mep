"""Render an offline review. Only escaped text from reports enters the page."""

from __future__ import annotations

import base64
import hashlib
from collections.abc import Iterator
from html import escape
from typing import Any

STYLE = """
*{box-sizing:border-box}
:root{color-scheme:dark;--ink:#eef1f3;--muted:#b3bac3;--line:#33373c;--blue:#71b6ff;--panel:#1b1d20}
body{margin:0;background:radial-gradient(#ffffff18 .65px,transparent .85px) 0 0/9px 9px #101113;color:var(--ink);font:15px/1.5 system-ui,sans-serif}
main,header>div{max-width:1100px;margin:auto;padding:28px clamp(16px,4vw,42px)}
header{border-bottom:1px solid var(--line);background:linear-gradient(115deg,#101113,#152338a3)}
header strong,header span,header p,nav,small,aside,#save{font-family:ui-monospace,monospace}
header strong:before{content:"";display:inline-block;vertical-align:middle;margin-right:10px;width:27px;height:13px;transform:skewX(-24deg);background:repeating-linear-gradient(90deg,#58aaff 0 3px,transparent 3px 5px)}
header strong{letter-spacing:.1em;font-size:13px}
header span{color:var(--blue);margin-left:12px}
h1{font-size:clamp(30px,5vw,46px);letter-spacing:-.04em;margin:20px 0 4px;font-weight:550;line-height:1.2}
h2{font-size:18px;margin:0}
p{margin:6px 0}
header p{color:var(--muted)}
code{font:13px/1.5 ui-monospace,monospace}
small{display:block;font-size:13px;color:var(--muted)}
main,header{overflow-wrap:anywhere}
nav,.tools{display:flex;flex-wrap:wrap;gap:12px;align-items:center}
nav button{flex:1;min-width:100px;padding:12px 18px;text-align:left}
input::placeholder{color:var(--muted)}
button,input{color:var(--ink);font:inherit;background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:9px 12px}
button{cursor:pointer;font-weight:600}
button[aria-pressed=true]{border-color:var(--blue);box-shadow:inset 0 0 0 1px var(--blue);background:#142842;color:#9acbff}
button strong{color:var(--ink);display:block;font-size:28px;line-height:1.3}
button:disabled{opacity:.5;cursor:default}
button:enabled:hover{border-color:var(--blue)}
:focus-visible{outline:3px solid #2b71c1;outline-offset:3px}
.tools{margin:26px 0 12px;justify-content:space-between}
#pages button+button{margin-left:6px}
#save{font-size:14px;color:var(--blue)}
input{width:min(100%,340px);background:#121417}
details[open]{border-color:#4d5b70}
details{background:var(--panel);border:1px solid var(--line);margin-top:8px;border-radius:8px}
summary{cursor:pointer;padding:16px}
summary::marker{color:var(--blue)}
.row{display:inline-grid;width:calc(100% - 26px);vertical-align:middle;grid-template-columns:125px 1fr 1fr;align-items:center;gap:16px}
.row b{min-width:0}
.row small{font-weight:400;margin-top:3px}
.badge{border-radius:4px;padding:4px 10px;font-size:13px;font-weight:650;width:fit-content}
.new{color:#ffae64;background:#432914}
.persistent{color:#ccd4df;background:#353b45}
.resolved{color:#85bfff;background:#163455}
section{border-top:1px solid var(--line);padding:16px 20px}
.compare{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:24px;margin-bottom:16px}
aside{font-size:13px;color:var(--muted);margin:24px 0 10px}
pre{white-space:pre-wrap;padding:15px}
footer{margin-top:30px;font-size:14px}
@media(max-width:700px){.compare,.row{grid-template-columns:1fr;gap:10px}nav button{min-width:42%}input{width:100%}}
#print{display:none}
@media print{
:root{color-scheme:light;--ink:#111;--muted:#333;--line:#aaa;--blue:#184d8e;--panel:white}
body,header{background:white;color:black}header p,header span{color:black}
.tools,#save,#help,#results,nav{display:none}
#print{display:block;font-size:11px;padding:0}
details{break-inside:avoid}
}
"""

SCRIPT = r"""
function readReport(text) {
  // JSON.parse rounds integers beyond 2^53. Only scan tokens if a number
  // could need that precision. Keep all numeric spellings on this path.
  if (!/[:,\[]-?\d{16}/.test(text)) return JSON.parse(text);
  let inString = false;
  const tokens = /\\.|"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
  return JSON.parse(text.replace(tokens, token => {
    if (token === '"') inString = !inString;
    if (inString || token === '"' || token.startsWith('\\')) return token;
    return '"' + token + '"';
  }));
}
const source = document.getElementById('report');
const report = readReport(source.textContent);
const controls = document.querySelectorAll('nav button');
const search = document.querySelector('input');
const results = document.getElementById('results');
const previous = document.getElementById('previous');
const next = document.getElementById('next');
const labels = report.current.inputs.map(input => input.label);
const pageSize = 50;
const expanded = new Set();
const searchText = new Map();
let matches, offset, pendingSearch, appliedHash;

// Report fields are always text, including labels and IFC names.
function node(tag, text) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  return el;
}
function elementName(element) {
  return element.name || element.ifc_class;
}
function evidence(title, row) {
  const box = node('div');
  box.append(node('b', title));
  if (!row) {
    box.append(node('p', 'Pair absent from this report.'));
    return box;
  }
  box.append(' · ' + row.clash_type);
  if (row.clash_type !== 'collision') box.append(' · ' + row.distance_mm + ' mm');
  for (const side of ['a', 'b']) {
    const line = node('p', side.toUpperCase() + ' · ' + elementName(row[side]));
    line.append(node('small', 'XYZ in mm · ' + row['point_' + side + '_mm'].join(', ')));
    box.append(line);
  }
  box.append(node('code', row.clash_id));
  return box;
}
function card(change) {
  const row = change.current || change.baseline;
  const details = node('details');
  details.dataset.status = change.status;
  details.open = expanded.has(change.pair_id);
  details.addEventListener('toggle', () => {
    if (details.open) expanded.add(change.pair_id);
    else expanded.delete(change.pair_id);
  });
  const summary = node('summary');
  const line = node('span');
  line.className = 'row';
  const badge = node('span', change.status[0].toUpperCase() + change.status.slice(1));
  badge.className = 'badge ' + change.status;
  line.append(badge);
  [row.a, row.b].forEach((element, index) => {
    const name = node('b', elementName(element));
    name.append(node('small', labels[index] + ' · ' + element.ifc_class));
    line.append(name);
  });
  summary.append(line);
  const section = node('section');
  const comparison = node('div');
  comparison.className = 'compare';
  comparison.append(evidence('Baseline', change.baseline), evidence('Current', change.current));
  section.append(comparison);
  for (const [label, id] of [['A GlobalId', row.a.global_id], ['B GlobalId', row.b.global_id], ['Pair ID', change.pair_id]]) {
    const field = node('small', label + ' · ');
    field.append(node('code', id));
    section.append(field);
  }
  details.append(summary, section);
  return details;
}
function showPage(start) {
  offset = start;
  const count = matches.length;
  const end = Math.min(offset + pageSize, count);
  results.replaceChildren(...matches.slice(offset, end).map(card));
  const range = count > pageSize ? (offset + 1) + '–' + end + ' of ' : '';
  document.querySelector('h2').textContent = range + count + (count === 1 ? ' pair' : ' pairs');
  document.getElementById('empty').hidden = count > 0;
  document.getElementById('pages').hidden = count <= pageSize;
  previous.disabled = offset === 0;
  next.disabled = end >= count;
}
function searchable(change) {
  // Build search text only for statuses a reviewer actually searches.
  if (!searchText.has(change)) {
    const fields = [change.pair_id, change.status];
    for (const row of [change.baseline, change.current]) {
      if (!row) continue;
      fields.push(row.clash_id, row.clash_type, row.distance_mm, row.point_a_mm.join(', '), row.point_b_mm.join(', '));
      for (const el of [row.a, row.b]) fields.push(el.name, el.ifc_class, el.global_id);
    }
    searchText.set(change, fields.join(' ').toLowerCase());
  }
  return searchText.get(change);
}
function filter() {
  cancelAnimationFrame(pendingSearch);
  pendingSearch = null;
  appliedHash = location.hash;
  const active = Array.from(controls).find(button => button.dataset.filter === location.hash.slice(1)) || controls[0];
  for (const button of controls) button.setAttribute('aria-pressed', String(button === active));
  const status = active.dataset.filter;
  const query = search.value.toLowerCase().trim();
  const allNames = !query || labels.some(label => label.toLowerCase().includes(query));
  matches = report.changes.filter(change =>
    (status === 'all' || status === change.status) && (allNames || searchable(change).includes(query))
  );
  showPage(0);
}
for (const button of controls) {
  button.addEventListener('click', () => {
    location.hash = button.dataset.filter;
    filter();
  });
}
window.addEventListener('hashchange', () => {
  if (appliedHash !== location.hash) filter();
});
search.addEventListener('input', () => {
  cancelAnimationFrame(pendingSearch);
  if (report.changes.length > 500) pendingSearch = requestAnimationFrame(filter);
  else filter();
});
previous.addEventListener('click', () => showPage(offset - pageSize));
next.addEventListener('click', () => showPage(offset + pageSize));
// Print every match as text without creating thousands of interactive cards.
const printList = document.getElementById('print');
window.addEventListener('beforeprint', () => {
  if (pendingSearch != null) filter();
  const status = document.querySelector('[aria-pressed=true]').dataset.filter;
  const total = matches.length + (matches.length === 1 ? ' pair' : ' pairs');
  const lines = [total + ' · ' + status + (search.value ? ' · ' + search.value : '')];
  for (const change of matches) {
    const row = change.current || change.baseline;
    lines.push('', change.status + ' · ' + change.pair_id);
    for (const el of [row.a, row.b]) lines.push(elementName(el) + ' · ' + el.global_id);
    for (const [title, item] of [['Baseline', change.baseline], ['Current', change.current]]) {
      if (!item) continue;
      const metric = item.clash_type === 'collision' ? 'collision' : item.clash_type + ' · ' + item.distance_mm + ' mm';
      lines.push(title + ' · ' + metric + ' · ' + item.clash_id,
        'A XYZ (mm) ' + item.point_a_mm.join(', ') + ' · B XYZ (mm) ' + item.point_b_mm.join(', '));
    }
  }
  printList.textContent = lines.join('\n');
});
window.addEventListener('afterprint', () => { printList.textContent = ''; });
document.getElementById('save').addEventListener('click', () => {
  // Preserve the original bytes, even for numbers beyond JavaScript's precision.
  const link = node('a');
  link.href = URL.createObjectURL(new Blob([source.textContent], {type: 'application/json'}));
  link.download = 'changes.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
});
filter();
document.getElementById('raw').hidden = true;
"""


def _source(title: str, source: dict[str, Any]) -> str:
    rows = [f"<div><b>{title}</b>", f"<p>Report SHA-256</p><code>{source['report_sha256']}</code>"]
    for side in source["inputs"]:
        classes = escape(", ".join(side["selected_classes"]))
        rows.append(
            f"<p>{escape(side['label'])} · {escape(side['ifc_schema'])} · {classes}</p>"
            f"<small>Project · {side['project_global_ids'][0]}</small>"
            f"<small>Model SHA-256</small><code>{side['sha256']}</code>"
        )
    return "".join(rows) + "</div>"


def render(report: dict[str, Any], payload: Iterator[str]) -> Iterator[str]:
    script_hash = base64.b64encode(hashlib.sha256(SCRIPT.encode()).digest()).decode("ascii")
    counts = report["summary"]
    labels = [side["label"] for side in report["current"]["inputs"]]
    mode = report["configuration"]["mode"]
    params = " · ".join(
        f"{key} = {value}" for key, value in sorted(report["configuration"]["parameters"].items())
    )
    total = len(report["changes"])
    buttons = "".join(
        f'<button data-filter="{key}" aria-pressed="{str(key == "all").lower()}">{key.title()}<strong>{n}</strong></button>'
        for key, n in [("all", total), *((s, counts[s]) for s in ("new", "persistent", "resolved"))]
    )
    yield f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-{script_hash}'; base-uri 'none'; form-action 'none'">
<title>Clash review · CoordProof</title><style>{STYLE}</style></head><body>
<header><div><strong>COORDPROOF</strong><span>Revision review</span>
<h1>{escape(labels[0])} × {escape(labels[1])}</h1>
<p>{mode.title()} · Baseline {counts["baseline_count"]} → Current {counts["current_count"]} · {counts["new"]} new {"pair" if counts["new"] == 1 else "pairs"}</p></div></header>
<main><noscript><style>.tools,#save,#help{{display:none}}</style>Open the comparison data below to inspect all pairs. Enable JavaScript for search and filtering.</noscript>
<nav aria-label="Filter by status">{buttons}</nav>
<div class="tools"><h2 aria-live="polite">{total} pairs</h2>
<div id="pages" hidden><button id="previous">Previous</button><button id="next">Next</button></div>
<input type="search" placeholder="Find an element, GlobalId or pair ID" aria-label="Search pairs"></div>
<p id="empty" hidden>No matching pairs.</p>
<div id="results"></div>
<pre id="print"></pre>
<aside id="help">Expand a pair to compare contact points and IDs. Resolved means the pair disappeared from the current report. Check for removed or renumbered elements before signing off.</aside>
<footer><button id="save">Download all pairs as JSON</button><details><summary>Model fingerprints and test settings</summary>
<section><p>{mode.title()} · {escape(params)} · IfcOpenShell {escape(report["generator"]["ifcopenshell_version"])}</p>
<div class="compare">{_source("Baseline", report["baseline"])}{_source("Current", report["current"])}</div>
</section></details></footer>
<details id="raw"><summary>All comparison data (JSON)</summary><pre id="report">"""
    yield from payload
    yield f"""</pre></details></main><script>{SCRIPT}</script></body></html>
"""
