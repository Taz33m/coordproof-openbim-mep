"""Read native FreeCAD geometry without loading macros or running the GUI."""

from __future__ import annotations

import io
import math
import zipfile
from dataclasses import dataclass
from pathlib import Path

import ifcopenshell
import ifcopenshell.geom
from defusedxml import ElementTree
from ifcopenshell.util.element import remove_deep2
from ifcopenshell.util.placement import get_local_placement
from ifcopenshell.util.unit import calculate_unit_scale

import cadquery as cq


@dataclass(frozen=True)
class NativePart:
    shape: cq.Shape
    occurrence_id: str
    type_id: str
    role: str


def _insert(mapping: dict, label: str, value) -> None:
    if not label or label in mapping:
        raise ValueError(f"Missing or duplicate FreeCAD part label {label!r}")
    mapping[label] = value


def read_fcstd(path: Path) -> dict[str, NativePart]:
    """Parse identity and BRep members directly, without extracting the archive."""
    result = {}
    with zipfile.ZipFile(path) as archive:
        names = archive.namelist()
        if (
            len(names) != len(set(names))
            or sum(i.file_size for i in archive.infolist()) > 64 * 1024**2
        ):
            raise ValueError("Duplicate or oversized FCStd members")
        root = ElementTree.fromstring(archive.read("Document.xml"))
        declared = {
            x.attrib["name"] for x in root.findall("./Objects/Object[@type='Part::Feature']")
        }
        used = set()
        for entry in root.findall("./ObjectData/Object"):
            if entry.attrib["name"] not in declared:
                continue
            props = {
                p.attrib["name"]: p[0] for p in entry.findall("./Properties/Property") if len(p)
            }

            def value(name, props=props):
                return props[name].attrib["value"]

            member = props["Shape"].attrib["file"]
            if not member.endswith(".Shape.brp") or member in used:
                raise ValueError(f"Invalid or shared BRep for {entry.attrib['name']}")
            used.add(member)
            shape = cq.Shape.importBrep(io.BytesIO(archive.read(member)))
            # The macro constructs shapes in world coordinates. Any later object
            # transform would invalidate direct measurements of the stored BRep.
            placement = props["Placement"].attrib
            if (
                any(float(placement[k]) != 0 for k in ("Px", "Py", "Pz", "Q0", "Q1", "Q2"))
                or abs(float(placement["Q3"])) != 1
            ):
                raise ValueError(f"Unexpected FreeCAD placement on {value('Label')}")
            item = NativePart(shape, value("AssetID"), value("AssetTypeID"), value("PartRole"))
            _insert(result, value("Label"), item)
        if len(result) != len(declared):
            raise ValueError("Missing native part data")
    return result


def read_step(path: Path) -> dict[str, cq.Shape]:
    """Resolve instance labels and world placements of a flat leaf-only assembly."""
    from OCP.IFSelect import IFSelect_RetDone
    from OCP.STEPCAFControl import STEPCAFControl_Reader
    from OCP.TCollection import TCollection_ExtendedString
    from OCP.TDataStd import TDataStd_Name
    from OCP.TDF import TDF_LabelSequence
    from OCP.TDocStd import TDocStd_Document
    from OCP.XCAFDoc import XCAFDoc_DocumentTool

    doc = TDocStd_Document(TCollection_ExtendedString("XmlXCAF"))
    reader = STEPCAFControl_Reader()
    reader.SetNameMode(True)
    if reader.ReadFile(str(path)) != IFSelect_RetDone or not reader.Transfer(doc):
        raise ValueError("Cannot import assembly STEP")
    tool = XCAFDoc_DocumentTool.ShapeTool_s(doc.Main())
    roots = TDF_LabelSequence()
    tool.GetFreeShapes(roots)
    labels = TDF_LabelSequence()
    if roots.Length() != 1 or not tool.GetComponents_s(roots.Value(1), labels):
        raise ValueError("Expected a single STEP assembly")
    parent = tool.GetShape_s(roots.Value(1)).Location()
    result = {}
    for index in range(1, labels.Length() + 1):
        component = labels.Value(index)
        name = TDataStd_Name()
        if not component.FindAttribute(TDataStd_Name.GetID_s(), name):
            raise ValueError("STEP part missing instance label")
        instance = tool.GetShape_s(component).Moved(parent)
        _insert(result, name.Get().ToExtString(), cq.Shape.cast(instance))
    return result


def read_review_ifc(path: Path) -> dict[str, cq.Shape]:
    """Resolve placements and units with IfcOpenShell, retaining curved geometry."""
    model = ifcopenshell.open(path)
    settings = ifcopenshell.geom.settings()
    settings.set("use-world-coords", True)
    settings.set("reorient-shells", True)
    settings.set("iterator-output", ifcopenshell.ifcopenshell_wrapper.SERIALIZED)
    result = {}
    for product in model.by_type("IfcElement"):
        representation = ifcopenshell.geom.create_shape(settings, product)
        brep = representation.geometry.brep_data.encode()
        shape = cq.Shape.importBrep(io.BytesIO(brep))
        _insert(result, product.Name, shape.scale(1000))
    return result


def preserve_round_profiles(source: Path, review: Path) -> None:
    """Replace coarse FreeCAD triangulations with measured solid or annular sweeps."""
    native = read_fcstd(source)
    model = ifcopenshell.open(review)
    scale = 0.001 / calculate_unit_scale(model)
    for product in model.by_type("IfcElement"):
        shape = native[product.Name].shape
        circles = [e for e in shape.Edges() if e.geomType() == "CIRCLE"]
        if not circles:
            continue
        centers = sorted({edge.arcCenter().toTuple() for edge in circles})
        radii = sorted({edge.radius() for edge in circles})
        if len(centers) != 2 or len(radii) not in {1, 2} or len(circles) != 2 * len(radii):
            raise ValueError(f"Unsupported circular shape on {product.Name}")
        start, end = map(cq.Vector, centers)
        axis = end - start
        outer = radii[-1]
        inner = radii[0] if len(radii) == 2 else 0
        volume = math.pi * (outer**2 - inner**2) * axis.Length
        if not math.isclose(volume, shape.Volume(), rel_tol=1e-8):
            raise ValueError(f"Non-prismatic round profile on {product.Name}")
        placement = get_local_placement(product.ObjectPlacement)
        if any(placement[i, j] != int(i == j) for i in range(4) for j in range(4)):
            raise ValueError(f"Expected review IFC in world coordinates on {product.Name}")
        if inner:
            profile = model.createIfcCircleHollowProfileDef(
                "AREA", None, None, outer * scale, (outer - inner) * scale
            )
        else:
            profile = model.createIfcCircleProfileDef("AREA", None, None, outer * scale)
        z = axis.normalized()
        ref = cq.Vector(1, 0, 0) if abs(z.x) < 0.9 else cq.Vector(0, 1, 0)
        x = (ref - z.multiply(ref.dot(z))).normalized()
        position = model.createIfcAxis2Placement3D(
            model.createIfcCartesianPoint(start.multiply(scale).toTuple()),
            model.createIfcDirection(z.toTuple()),
            model.createIfcDirection(x.toTuple()),
        )
        body = model.createIfcExtrudedAreaSolid(
            profile, position, model.createIfcDirection((0.0, 0.0, 1.0)), axis.Length * scale
        )
        (representation,) = product.Representation.Representations
        original = representation.Items
        representation.Items = [body]
        representation.RepresentationType = "SweptSolid"
        for item in original:
            remove_deep2(model, item)
    model.write(str(review))
