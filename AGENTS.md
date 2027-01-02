# Working on CoordProof

CoordProof compares IFC clashes across revisions. Start at the repository root.
Use Python 3.11 or 3.12. See [CONTRIBUTING.md](CONTRIBUTING.md) for the development environment.

## Verify the sample without installing anything

On macOS or Linux, compare the committed JSON reports with the Python standard library.

```sh
work=$(mktemp -d) &&
  PYTHONPATH=src python3 -m coordproof compare examples/revisions/baseline.json \
    examples/revisions/current.json -o "$work/changes.json" &&
  PYTHONPATH=src python3 -m coordproof review "$work/changes.json"
```

Expect one new, two persistent and one resolved pair. Both inputs have three clashes.
Adding `--fail-on-new` to the review returns 1 on this sample. Exit 2 indicates an
error, partial coverage or unverified results with the gate enabled.
To check raw IFC geometry, use the [installed CLI](README.md#use-your-own-ifc-models).

## Find the relevant code

| Task | Implementation | Focused check |
| --- | --- | --- |
| Browser comparison, 3D review and BCF | `docs/app/`, [browser guide](web/README.md) | `cd web && npm ci --ignore-scripts && npm test` with Node 24 and Chrome installed |
| CLI clash detection | `tools/external_ifc_clash.py` | `.venv/bin/python -m pytest tests/test_external_ifc_clash.py` |
| Revision matching and review gate | `src/coordproof/revisions.py`, `src/coordproof/review.py` | `.venv/bin/python -m pytest tests/test_revision_comparison.py tests/test_review.py` |
| ProjectSpec and reproducible evidence | `spec/`, `tools/project_spec.py`, `src/coordproof/evidence.py` | `make validate` and `make preflight` |

Serve the site with `python3 -m http.server 8000 --bind 127.0.0.1 --protocol HTTP/1.1 --directory docs`.
Open `http://127.0.0.1:8000/app/?sample` to exercise real IFC input.
Rebuild browser dependencies with `npm run build` from `web/`. Avoid editing generated vendor files.

## Preserve review evidence

- Keep client models, reports, issue archives and screenshots out of source control.
  Use the bundled examples or synthetic data for regressions.
- Keep ordered project IDs, element GlobalIds and comparison settings consistent.
  The CLI compares reports. The browser can also check for missing current elements.
  A missing pair in a CLI report alone cannot prove a fix.
- When changing geometry, check the relevant [benchmarks](benchmarks/README.md).
  Distinguish controlled changes from successive project revisions.
