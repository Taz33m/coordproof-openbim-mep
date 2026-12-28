"""Render an offline review. Only escaped text from reports enters the page."""

from __future__ import annotations

from html import escape
from typing import Any

STYLE = """
*{box-sizing:border-box}
:root{--ink:#152c34;--muted:#53686f;--line:#d5e0df;--teal:#006a64}
body{margin:0;background:#f5f7f6;color:var(--ink);font:15px/1.5 system-ui,sans-serif}
main,header>div{max-width:1100px;margin:auto;padding:28px clamp(16px,4vw,42px)}
header{background:#102f35;color:white;border-top:5px solid #5be1bc}
header strong{letter-spacing:.1em;font-size:13px}
header span{color:#a6d7ce;margin-left:12px}
h1{font-size:clamp(30px,5vw,46px);letter-spacing:-.045em;margin:24px 0 4px}
h2{font-size:18px;margin:0}
p{margin:6px 0}
header p{color:#d6e6e4}
code{font:13px/1.5 ui-monospace,monospace}
small{display:block;font-size:13px;color:var(--muted)}
main,header{overflow-wrap:anywhere}
nav,.tools{display:flex;flex-wrap:wrap;gap:12px;align-items:center}
nav button{flex:1;min-width:100px;padding:12px 18px;text-align:left}
button,input{color:var(--ink);font:inherit;background:white;border:1px solid var(--line);border-radius:8px;padding:9px 12px}
button{cursor:pointer;font-weight:600}
button[aria-pressed=true]{border-color:var(--teal);box-shadow:inset 0 0 0 1px var(--teal);background:#ecfbf7}
button strong{display:block;font-size:28px;line-height:1.3}
button:hover{border-color:var(--teal)}
:focus-visible{outline:3px solid #2b71c1;outline-offset:3px}
.tools{margin:26px 0 12px;justify-content:space-between}
input{width:min(100%,340px)}
details{background:white;border:1px solid var(--line);margin-top:8px;border-radius:8px}
summary{cursor:pointer;padding:16px}
summary::marker{color:var(--teal)}
.row{display:inline-grid;width:calc(100% - 26px);vertical-align:middle;grid-template-columns:125px 1fr 1fr;align-items:center;gap:16px}
.row b{min-width:0}
.row small{font-weight:400;margin-top:3px}
.badge{border-radius:4px;padding:4px 10px;font-size:13px;font-weight:650;width:fit-content}
.new{color:#922d1b;background:#ffe6dd}
.persistent{color:#6e4903;background:#fff0bd}
.resolved{color:#006048;background:#d8f6e9}
section{border-top:1px solid var(--line);padding:16px 20px}
.compare{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:24px;margin-bottom:16px}
aside{color:var(--muted);margin:24px 0 10px}
footer{margin-top:30px;font-size:14px}
@media(max-width:700px){.compare,.row{grid-template-columns:1fr;gap:10px}nav button{min-width:42%}input{width:100%}}
@media print{header{background:white;color:black}header p,header span{color:black}input{display:none}details{break-inside:avoid}}
"""

SCRIPT = """
const controls = document.querySelectorAll('nav button');
const search = document.querySelector('input');
const results = Array.from(document.querySelectorAll('details[data-status]'), item => ({
  item, status: item.dataset.status, text: item.textContent.toLowerCase()
}));
let statusFilter = 'all';
let pendingSearch;
function filter() {
  clearTimeout(pendingSearch);
  const query = search.value.toLowerCase().trim();
  let count = 0;
  for (const {item, status, text} of results) {
    const hide = (statusFilter !== 'all' && statusFilter !== status) || !text.includes(query);
    if (item.hidden !== hide) item.hidden = hide;
    if (!hide) count++;
  }
  document.querySelector('h2').textContent = count + (count === 1 ? ' pair' : ' pairs') + ' shown';
  document.querySelector('#empty').hidden = count > 0;
}
for (const button of controls) {
  button.addEventListener('click', () => {
    statusFilter = button.dataset.filter;
    for (const target of controls) target.setAttribute('aria-pressed', String(target === button));
    filter();
  });
}
search.addEventListener('input', () => {
  clearTimeout(pendingSearch);
  if (results.length > 500) pendingSearch = setTimeout(filter, 120);
  else filter();
});
filter();
"""


def _element(item: dict[str, Any], label: str) -> str:
    return (
        f"<b>{escape(item['name'] or item['ifc_class'])}"
        f"<small>{escape(label)} · {escape(item['ifc_class'])}</small></b>"
    )


def _evidence(title: str, row: dict[str, Any] | None) -> str:
    if row is None:
        return f"<div><b>{title}</b><p>Pair absent from this report.</p></div>"
    metric = escape(row["clash_type"])
    if row["clash_type"] != "collision":
        metric += f" · {row['distance_mm']} mm"
    cells = [f"<div><b>{title}</b> · {metric}"]
    for side in ("a", "b"):
        name = escape(row[side]["name"] or row[side]["ifc_class"])
        point = ", ".join(str(n) for n in row[f"point_{side}_mm"])
        cells.append(f"<p>{side.upper()} · {name}<small>XYZ in mm · {point}</small></p>")
    cells.append(f"<code>{escape(row['clash_id'])}</code></div>")
    return "".join(cells)


def _card(change: dict[str, Any], labels: list[str]) -> str:
    row = change["current"] or change["baseline"]
    status = change["status"]
    return f"""<details data-status="{status}">
<summary><span class="row"><span class="badge {status}">{status.title()}</span>
{_element(row["a"], labels[0])}{_element(row["b"], labels[1])}</span></summary>
<section><div class="compare">{_evidence("Baseline", change["baseline"])}{_evidence("Current", change["current"])}</div>
<small>A GlobalId · <code>{row["a"]["global_id"]}</code></small>
<small>B GlobalId · <code>{row["b"]["global_id"]}</code></small>
<small>Pair ID · <code>{change["pair_id"]}</code></small></section></details>"""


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


def render(report: dict[str, Any]) -> str:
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
    cards = "\n".join(_card(c, labels) for c in report["changes"])
    return f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Clash review · CoordProof</title><style>{STYLE}</style></head><body>
<header><div><strong>COORDPROOF</strong><span>Revision review</span>
<h1>{escape(labels[0])} × {escape(labels[1])}</h1>
<p>{mode.title()} · Baseline {counts["baseline_count"]} → Current {counts["current_count"]}</p></div></header>
<main><nav aria-label="Filter by status">{buttons}</nav>
<div class="tools"><h2 aria-live="polite">{total} pairs</h2>
<input type="search" placeholder="Find an element, GlobalId or pair ID" aria-label="Search pairs"></div>
<p id="empty" hidden>No matching pairs.</p>
{cards}
<aside>Expand a pair to compare contact points and IDs. Resolved means the pair disappeared from the current report. Check for removed or renumbered elements before signing off.</aside>
<footer><details><summary>Model fingerprints and test settings</summary>
<section><p>{mode.title()} · {escape(params)} · IfcOpenShell {escape(report["generator"]["ifcopenshell_version"])}</p>
<div class="compare">{_source("Baseline", report["baseline"])}{_source("Current", report["current"])}</div>
</section></details></footer></main><script>{SCRIPT}</script></body></html>
"""
