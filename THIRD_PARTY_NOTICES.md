# Third-party notices

CoordProof calls or imports the following projects. Their own licenses govern
their code; they are not bundled or relicensed by CoordProof unless a release
explicitly says otherwise.

The standalone verifier links Rust packages listed in
[`verifier/Cargo.lock`](verifier/Cargo.lock). Its direct dependencies include
[Rustix](https://github.com/bytecodealliance/rustix),
[Serde](https://github.com/serde-rs/serde),
[serde_json](https://github.com/serde-rs/json), and
[RustCrypto SHA-2](https://github.com/RustCrypto/hashes/tree/master/sha2).
Their licenses are independent of the Python distribution.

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
