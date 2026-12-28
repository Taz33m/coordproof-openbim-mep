"""Project the mechanical-room contract into a dependency-free FreeCAD build plan."""

from __future__ import annotations

from dataclasses import asdict, dataclass
from math import isfinite

from project_spec import ProjectSpec


@dataclass(frozen=True)
class PartSpec:
    label: str
    occurrence_id: str
    type_id: str
    category: str
    ifc_class: str
    geometry: str
    origin_mm: tuple[float, float, float]
    dimensions_mm: tuple[float, ...]
    extrusion_axis: tuple[float, float, float]
    role: str = "occurrence"
    bore_radius_mm: float = 0
    opening: tuple[float, float, float] | None = None

    def __post_init__(self) -> None:
        if self.geometry not in {"box", "cylinder"}:
            raise ValueError(f"Unsupported FreeCAD geometry for {self.label}")
        if not all(isfinite(v) and v > 0 for v in self.dimensions_mm):
            raise ValueError(f"Invalid FreeCAD dimensions for {self.label}")
        if not 0 <= self.bore_radius_mm < self.dimensions_mm[0]:
            raise ValueError(f"Invalid FreeCAD bore for {self.label}")


def project_parts(project: ProjectSpec) -> list[PartSpec]:
    """Keep one primary solid per non-spatial occurrence and label review details."""
    occurrences = project.occurrences_by_id
    assets = project.asset_types_by_id
    parts = []
    for item in project.occurrences:
        if item.occurrence_id == project.spatial.space_occurrence_id:
            continue
        asset = assets[item.type_id]
        bore = 0.0
        opening = None
        if item.occurrence_id == "wall_south_001":
            door = occurrences["door_access_001"]
            x, y, z = item.origin_mm
            length, depth, height = item.dimensions_mm
            dx, dy, dz = door.origin_mm
            width, thickness, rise = door.dimensions_mm
            if not (
                x < dx < dx + width < x + length
                and y <= dy < dy + thickness <= y + depth
                and z == dz
                and rise < height
            ):
                raise ValueError("door_access_001 must fit inside wall_south_001 at floor level")
            # Cut through the wall, retaining the lintel and both jambs in one solid.
            opening = (dx, width, rise)
        if item.occurrence_id == "sleeve_wall_penetration_type_a":
            bore = item.dimensions_mm[0] - float(asset.parameters["sleeve_wall_mm"])
            if bore <= 0:
                raise ValueError("Sleeve wall would close the bore")
        if item.occurrence_id == "pipe_clamp_type_a":
            bore = float(asset.parameters["pipe_diameter_mm"]) / 2
        parts.append(
            PartSpec(
                item.ifc_name,
                item.occurrence_id,
                item.type_id,
                asset.category,
                asset.ifc_class,
                item.geometry,
                item.origin_mm,
                item.dimensions_mm,
                item.extrusion_axis,
                bore_radius_mm=bore,
                opening=opening,
            )
        )

    # These details are visual subdivisions or repetitions of the primary assets.
    # Locate them relative to their parent, without creating new IFC occurrences.
    def detail(parent, label, offset, size, axis=(0, 0, 1), bore=0):
        item = occurrences[parent]
        asset = assets[item.type_id]
        origin = tuple(a + b for a, b in zip(item.origin_mm, offset, strict=True))
        parts.append(
            PartSpec(
                label,
                parent,
                item.type_id,
                asset.category,
                asset.ifc_class,
                "box" if len(size) == 3 else "cylinder",
                origin,
                size,
                axis,
                "detail",
                bore,
            )
        )

    ahu = "equipment_ahu_001"
    length, width, height = occurrences[ahu].dimensions_mm
    detail(
        ahu,
        "AHU_ServicePanel_01",
        (length / 5, -width / 50, height / 7),
        (length / 3, width / 25, height * 2 / 3),
    )
    skid = "equipment_pump_skid_001"
    length, width, height = occurrences[skid].dimensions_mm
    for n, side in enumerate(("North", "South")):
        detail(
            skid,
            f"PumpSkid_Rail_{side}_01",
            (0, n * width * 0.9, 0),
            (length, width / 10, height * 2 / 3),
        )
        detail(
            skid,
            f"PumpSkid_Crossmember_{n + 1:02}",
            (length * (0.1 + 0.7 * n), 0, height * 2 / 3),
            (length / 20, width, height / 3),
        )
    for n, pump in enumerate(("pump_chws_duty_001", "pump_chws_standby_001"), 1):
        radius, depth = occurrences[pump].dimensions_mm
        axis = occurrences[pump].extrusion_axis
        detail(
            pump, f"Pump_Volute_{n:02}", tuple(v * depth for v in axis), (radius, depth / 2), axis
        )
        detail(
            pump,
            f"Pump_CouplingGuard_{n:02}",
            tuple(v * depth * 0.9 for v in axis),
            (radius * 0.75, depth / 5),
            axis,
        )
    for pipe in ("Supply", "Return"):
        parent = f"pipe_{pipe.lower()}_001"
        radius, depth = occurrences[parent].dimensions_mm
        axis = occurrences[parent].extrusion_axis
        detail(
            parent,
            f"Flange_{pipe}_01",
            tuple(v * depth / 8 for v in axis),
            (radius * 1.5, radius / 2),
            axis,
            radius,
        )
    sensor = "sensor_chws_pressure_001"
    radius, _ = occurrences[sensor].dimensions_mm
    stem = occurrences[sensor].origin_mm[2] - occurrences["pipe_supply_001"].origin_mm[2]
    detail(sensor, "Gauge_Stem_01", (0, 0, -stem), (radius / 4, stem))

    tray = "cable_tray_overhead_001"
    length, width, height = occurrences[tray].dimensions_mm
    thickness = float(assets[occurrences[tray].type_id].parameters["thickness_mm"])
    for n in range(1, 5):
        detail(
            tray,
            f"CableTray_Rung_{n:02}",
            (length * n / 5, -thickness, height - thickness),
            (8 * thickness, width + 2 * thickness, 4 * thickness),
        )
    for n in (1, 2):
        detail(
            tray,
            f"Support_CableTrayHanger_{n:02}",
            (length * n / 3, -height / 2, -height * 2),
            (height / 2, width + height, height * 3.25),
        )
    for parent, route, prefix in (
        ("support_pipe_bracket_type_a", "pipe_supply_001", "PipeBracket"),
        ("support_duct_hanger_type_a", "duct_main_001", "DuctHanger"),
    ):
        support = occurrences[parent]
        run = occurrences[route]
        end = run.origin_mm[0] + run.dimensions_mm[1 if run.geometry == "cylinder" else 0]
        span = end - support.origin_mm[0] - support.dimensions_mm[0]
        if span <= 0:
            raise ValueError(f"{parent} is beyond the end of {route}")
        for n in (1, 2):
            detail(
                parent, f"Support_{prefix}_{n + 1:02}", (span * n / 2, 0, 0), support.dimensions_mm
            )
    if len({part.label for part in parts}) != len(parts):
        raise ValueError("Duplicate FreeCAD part labels")
    return parts


def build_plan(project: ProjectSpec) -> dict:
    return {
        "systems": {item.occurrence_id: item.systems for item in project.occurrences},
        "spatial": asdict(project.spatial),
        "parts": [asdict(part) for part in project_parts(project)],
    }
