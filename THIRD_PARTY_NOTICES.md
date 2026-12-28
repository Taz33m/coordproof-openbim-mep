# Third-party notices

CoordProof calls or imports the following projects. Their own licenses govern
their code; they are not bundled or relicensed by CoordProof unless a release
explicitly says otherwise.

The standalone verifier links Rust packages listed in
[`verifier/Cargo.lock`](verifier/Cargo.lock). The direct dependencies declare
the following SPDX license expressions in their crates.io package manifests.
Run `cargo metadata --locked --format-version 1 --manifest-path verifier/Cargo.toml`
and inspect each package's `license` field to check the versions listed here.

| Crate | License expression |
| --- | --- |
| [rustix 1.1.7](https://crates.io/crates/rustix/1.1.7) | Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT |
| [serde 1.0.230](https://crates.io/crates/serde/1.0.230) | MIT OR Apache-2.0 |
| [serde_json 1.0.157](https://crates.io/crates/serde_json/1.0.157) | MIT OR Apache-2.0 |
| [sha2 0.11.3](https://crates.io/crates/sha2/0.11.3) | MIT OR Apache-2.0 |

| Project | Role | License/source |
| --- | --- | --- |
| IfcOpenShell | IFC4 generation and inspection | LGPL-3.0-or-later; <https://ifcopenshell.org/> |
| pytest | Runtime assertion rewriting used by IfcOpenShell's EXPRESS-rule validator | MIT; <https://pytest.org/> |
| bcf-client | Optional BCF 3.0 issue-package writer | GPL-3.0; <https://pypi.org/project/bcf-client/> |
| CadQuery | Parametric B-rep assets | Apache-2.0; <https://github.com/CadQuery/cadquery> |
| Open CASCADE / OCP | Geometry kernel bindings | LGPL-2.1 with exception; <https://dev.opencascade.org/> |
| ezdxf | DXF generation and parsing | MIT; <https://github.com/mozman/ezdxf> |
| ReportLab | PDF generation | BSD; <https://www.reportlab.com/> |
| Pillow | Review-image generation | [MIT-CMU](https://github.com/python-pillow/Pillow/blob/f1d7ae17507a9131ee5f7599dd045a6ef4d40e08/LICENSE) |
| FreeCAD | Native CAD review model | LGPL-2.0-or-later; <https://www.freecad.org/> |
| OpenSCAD | Declarative solid assets | GPL-2.0-or-later; <https://openscad.org/> |
| QCAD | Optional DXF-to-PDF exporter | Edition-dependent; <https://www.qcad.org/> |
| OpenCAD | Optional feature-tree pilot | Pinned source repository; <https://github.com/caid-technologies/OpenCAD> |

The pinned OpenCAD revision currently has inconsistent package metadata: its
repository `LICENSE` is Apache-2.0 while `pyproject.toml` declares MIT. CoordProof
therefore keeps it optional, unbundled, and pinned until upstream clarifies.

Dependency lists are informational, not legal advice. Release maintainers should
recheck versions and license texts when producing redistributed binaries.

## Website

The site serves Latin WOFF2 files for [Michroma](docs/assets/michroma-LICENSE.txt)
and [IBM Plex Mono](docs/assets/ibm-plex-mono-LICENSE.txt) from Fontsource. Each
font is distributed under the SIL Open Font License 1.1 with its notice alongside
the file. [Dither UI](https://dither-ui.com/) inspired the visual design.
The WebGL model, shaders and page controls were written for CoordProof.
The launch film was composed in [Remotion](https://www.remotion.dev/).
