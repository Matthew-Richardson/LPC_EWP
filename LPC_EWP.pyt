"""Edit November 2026 EWP records and export maps in ArcGIS Pro."""
from datetime import date
from html import escape
from math import isfinite
from pathlib import Path
from uuid import uuid4

import arcpy


WATERWAYS = {
    "Los Pinos River": ("Los_Pinos_River", ("LOS-PINOS-UP", "LOS-PINOS-DN")),
    "La Plata River": ("La_Plata_River", ("LA-PLATA",)),
    "Junction Creek": ("Junction_Creek", ("JUNCTION",)),
    "Tripp Creek": ("Tripp_Creek", ("TRIPP",)),
    "Animas River": ("Animas_River", ("ANIMAS",)),
    "Stevens Creek": ("Stevens_Creek", ("STEVENS",)),
    "Lightner Creek": ("Lightner_Creek", ("LIGHTNER",)),
}
COUNTY = "Countywide"
STATUS = ("Intake", "Located from DSR", "Design", "Ready for construction", "In construction", "Complete", "On hold")
MAP_STATUS = (
    ("Site intake / DSR located", (63, 42, 111), ("Intake", "Located from DSR")),
    ("Design / ready", (42, 104, 165), ("Design", "Ready for construction")),
    ("Construction", (176, 90, 6), ("In construction",)),
    ("Complete", (42, 120, 68), ("Complete",)),
    ("On hold", (127, 72, 60), ("On hold",)),
)
STATUS_FIELDS = (("DSR_Reference", "TEXT", 80), ("NRCS_Decision", "TEXT", 50),
                 ("Est_Cost", "DOUBLE", None))
TABLES = ("EWP_Waterways", "EWP_Projects", "EWP_DSR_Register", "EWP_DSR_Site_Links",
          "EWP_Work_Items", "EWP_Evidence", "EWP_Land_Rights")
# Draw order, bottom first. Site and work layers retain their source paths.
LAYERS = {
    "Reaches": ("Screening reaches", (57, 134, 168), None),
    "SupportAreas": ("Access, staging and permit areas", (174, 140, 84), None),
    "AccessLines": ("Access routes", (124, 112, 84), None),
    "WorkAreas": ("Treatment areas", (44, 132, 83), None),
    "WorkLines": ("Treatment lines", (12, 106, 58), None),
    "WorkPoints": ("Treatment points", (12, 106, 58), 7),
    "ThreatenedAssets": ("Threatened assets", (181, 58, 38), 7),
    "RoadFlags": ("Road / FHWA review flags", (194, 104, 18), 6),
    "ReferencePoints": ("Reference locations", (78, 87, 95), 5),
    "Sites": ("EWP sites", (63, 42, 111), 8),
}
LEGEND_MARKS = {"Reaches": "—", "SupportAreas": "■", "WorkAreas": "■",
                "WorkLines": "—", "AccessLines": "—"}
LAYOUTS = {"Letter": (11, 8.5), "Tabloid": (17, 11), "Arch D": (36, 24)}
SURVEY_FIELDS = ("Site_Name", "Site_Status", "DSR_Reference", "NRCS_Decision",
                 "Est_Cost", "Impairment", "Asset_At_Risk", "Threat_Description",
                 "Source_Link", "Notes")
IMPACT_FIELDS = (("Impact_ID", "TEXT", 32), ("Impact_Type", "TEXT", 60),
                 ("Location_Name", "TEXT", 140), ("Observed_On", "DATE", None),
                 ("Verification", "TEXT", 40), ("Source_Link", "TEXT", 500),
                 ("Notes", "TEXT", 450))


def parameter(label, name, datatype="GPString", required=False, choices=None, output=False):
    param = arcpy.Parameter(displayName=label, name=name, datatype=datatype,
                            parameterType="Required" if required else "Optional",
                            direction="Output" if output else "Input")
    if choices:
        param.filter.type = "ValueList"
        param.filter.list = list(choices)
    return param


def workspace_parameter():
    param = parameter("EWP file geodatabase", "database", "DEWorkspace", True)
    param.filter.list = ["Local Database"]
    return param


def waterway_parameter(include_county=False):
    choices = [COUNTY, *WATERWAYS] if include_county else list(WATERWAYS)
    return parameter("Map area" if include_county else "Waterway", "waterway",
                     required=True, choices=choices)


def database(raw):
    path = Path(raw)
    if path.suffix.lower() != ".gdb" or not arcpy.Exists(str(path / "EWP_Projects")):
        raise ValueError("Select the extracted EWP-NovFlood26 file geodatabase.")
    return path


def feature(path, key, suffix):
    return str(path / key / (key + "_" + suffix))


def new_fields(dataset, specs):
    existing = {f.name.lower() for f in arcpy.ListFields(dataset)}
    for name, kind, length in specs:
        if name.lower() not in existing:
            if length is None:
                arcpy.management.AddField(dataset, name, kind)
            else:
                arcpy.management.AddField(dataset, name, kind, field_length=length)


def prepare(path):
    paths = [feature(path, key, "Sites") for key, _ in WATERWAYS.values()]
    missing = [p for p in paths if not arcpy.Exists(p)]
    if missing:
        raise ValueError("This database is missing waterway site layers. Use EWP-NovFlood26.gdb.")
    for site_path in paths:
        new_fields(site_path, STATUS_FIELDS)
    for name, geom in (("EWP_Flood_Impact_Points", "POINT"), ("EWP_Flood_Impact_Areas", "POLYGON")):
        fc = str(path / name)
        if not arcpy.Exists(fc):
            arcpy.management.CreateFeatureclass(str(path), name, geom,
                                                 spatial_reference=arcpy.SpatialReference(26913))
        new_fields(fc, IMPACT_FIELDS)
    rights = str(path / "EWP_Land_Rights")
    if not arcpy.Exists(rights):
        arcpy.management.CreateTable(str(path), "EWP_Land_Rights")
    new_fields(rights, (
        ("Site_ID", "TEXT", 32), ("Work_ID", "TEXT", 32), ("Parcel_ID", "TEXT", 64),
        ("Right_Type", "TEXT", 60), ("Right_Status", "TEXT", 36),
        ("Agreement_Link", "TEXT", 500), ("Notes", "TEXT", 450),
    ))


def where(dataset, field, value):
    escaped = value.replace("'", "''")
    return f"{arcpy.AddFieldDelimiters(dataset, field)} = '{escaped}'"


def selection(dataset, field, values):
    return " OR ".join(where(dataset, field, value) for value in sorted(set(values))) or "1 = 0"


def site_ids(path, site_id):
    matches = []
    for key, _ in WATERWAYS.values():
        fc = feature(path, key, "Sites")
        with arcpy.da.SearchCursor(fc, ["Site_ID"], where(fc, "Site_ID", site_id)) as rows:
            matches.extend(key for _ in rows)
    return matches


def save_site(path, waterway, site_id, reach, lon, lat, values):
    key, reaches = WATERWAYS[waterway]
    fc = feature(path, key, "Sites")
    if reach and reach not in reaches:
        raise ValueError(f"Reach ID for {waterway} must be one of {', '.join(reaches)}.")
    if (lon is None) != (lat is None):
        raise ValueError("Supply both coordinates or leave both blank when updating an existing site.")
    shape = None
    if lon is not None:
        if not (-180 <= lon <= 180 and -90 <= lat <= 90):
            raise ValueError("Enter decimal-degree longitude and latitude. Longitude is negative in La Plata County.")
        shape = arcpy.PointGeometry(arcpy.Point(lon, lat), arcpy.SpatialReference(4326))
        shape = shape.projectAs(arcpy.Describe(fc).spatialReference)
    cost = values.get("Est_Cost")
    if cost is not None and (not isfinite(cost) or cost < 0):
        raise ValueError("Estimated cost must be zero or greater.")
    fields = {f.name: f for f in arcpy.ListFields(fc)}
    if any(name not in fields for name, _, _ in STATUS_FIELDS):
        raise ValueError("Run Prepare an Editing Map once before entering sites.")
    updates = {key: value for key, value in values.items() if value is not None}
    for name, value in updates.items():
        if isinstance(value, str) and len(value) > fields[name].length:
            raise ValueError(f"{name} allows {fields[name].length} characters.")
    if reach:
        updates["Reach_ID"] = reach
    if shape is not None:
        updates["SHAPE@"] = shape
    if site_id:
        matches = site_ids(path, site_id)
        if matches != [key]:
            raise ValueError("Select the existing site's waterway and enter its unique site ID.")
        if not updates:
            return site_id
        with arcpy.da.UpdateCursor(fc, list(updates), where(fc, "Site_ID", site_id)) as cursor:
            row = next(cursor, None)
            if row is None:
                raise ValueError("The site changed during this edit. Refresh the data and re-run the tool.")
            cursor.updateRow(list(updates.values()))
        return site_id
    if shape is None or not updates.get("Site_Name", "").strip():
        raise ValueError("A new site requires a name and coordinates.")
    if len(reaches) > 1 and not reach:
        raise ValueError("For Los Pinos River, select LOS-PINOS-UP or LOS-PINOS-DN.")
    site_id = "SITE-" + uuid4().hex[:20].upper()
    updates.setdefault("Reach_ID", reaches[0])
    updates.setdefault("Site_Status", "Intake")
    with arcpy.da.InsertCursor(fc, ["Site_ID", *updates]) as cursor:
        cursor.insertRow([site_id, *updates.values()])
    return site_id


def unique_name(aprx, base, layouts=False):
    items = aprx.listLayouts() if layouts else aprx.listMaps()
    names = {item.name for item in items}
    candidate, sequence = base, 2
    while candidate in names:
        candidate = f"{base} ({sequence})"
        sequence += 1
    return candidate


def map_object(aprx, title):
    obj = aprx.createMap(unique_name(aprx, title), "MAP")
    obj.spatialReference = arcpy.SpatialReference(26913)
    return obj


def add_layer(obj, source, label, rgb, size=None, group=None, query=None):
    layer = obj.addDataFromPath(source)
    layer.name = label
    if query:
        layer.definitionQuery = query
    sym = layer.symbology
    sym.updateRenderer("SimpleRenderer")
    symbol = sym.renderer.symbol
    symbol.color = {"RGB": [*rgb, 47 if arcpy.Describe(source).shapeType == "Polygon" else 100]}
    if size:
        symbol.size = size
    layer.symbology = sym
    if group:
        obj.addLayerToGroup(group, layer, "TOP")
        obj.removeLayer(layer)
        return group.listLayers()[0]
    return layer


def add_impacts(obj, path, editing=False):
    entries = []
    for name, label, color, size, mark in (
        ("EWP_Flood_Impact_Areas", "Observed flood impact areas", (107, 143, 163), None, "■"),
        ("EWP_Flood_Impact_Points", "Observed flood impact points", (82, 114, 131), 5, "●"),
    ):
        src = str(path / name)
        if arcpy.Exists(src) and (editing or int(arcpy.management.GetCount(src)[0])):
            add_layer(obj, src, label, color, size)
            entries.append((label, color, mark))
    return entries


def initial_extent():
    sr = arcpy.SpatialReference(4326)
    xy = [(-108.28, 36.995), (-108.28, 37.66), (-107.48, 37.66), (-107.48, 36.995)]
    area = arcpy.Polygon(arcpy.Array([arcpy.Point(*coord) for coord in xy]), sr)
    return area.projectAs(arcpy.SpatialReference(26913)).extent


def open_edit_map(aprx, path):
    obj = map_object(aprx, "EWP | Editing")
    try:
        add_impacts(obj, path, editing=True)
        for label, (key, _) in reversed(WATERWAYS.items()):
            group = obj.createGroupLayer(label)
            for suffix, (name, color, size) in LAYERS.items():
                src = feature(path, key, suffix)
                if arcpy.Exists(src):
                    add_layer(obj, src, name, color, size, group=group)
        for table in TABLES:
            source = str(path / table)
            if arcpy.Exists(source):
                obj.addTable(arcpy.mp.Table(source))
        obj.defaultCamera.setExtent(initial_extent())
        obj.openView()
    except Exception:
        aprx.deleteItem(obj)
        raise
    return obj


def rectangle(x, y, width, height):
    pts = [(x,y), (x,y+height), (x+width,y+height), (x+width,y), (x,y)]
    return arcpy.Polygon(arcpy.Array([arcpy.Point(*p) for p in pts]))


def label(aprx, layout, x, y, text, size, bold=False):
    return aprx.createTextElement(
        layout, arcpy.Point(x, y), "POINT", text, size,
        font_family_name="Arial", font_style_name="Bold" if bold else "Regular",
    )


def view_queries(path, site_id):
    work = str(path / "EWP_Work_Items")
    with arcpy.da.SearchCursor(work, ["Work_ID"], where(work, "Site_ID", site_id)) as rows:
        ids = [value for (value,) in rows if value]
    return ids


def add_status_layers(obj, src, query, legend):
    field = arcpy.AddFieldDelimiters(src, "Site_Status")
    defined = selection(src, "Site_Status", STATUS)
    other = f"{field} IS NULL OR NOT ({defined})"
    categories = [(name, rgb, selection(src, "Site_Status", states))
                  for name, rgb, states in MAP_STATUS]
    categories.append(("Status pending", (95, 101, 113), other))
    added = []
    for name, rgb, clause in categories:
        expression = f"({query}) AND ({clause})" if query else clause
        layer = add_layer(obj, src, name, rgb, 8, query=expression)
        if int(arcpy.management.GetCount(layer)[0]):
            legend[name] = (name, rgb, "●")
            added.append(layer)
        else:
            obj.removeLayer(layer)
    return added


def displayed_extent(frame, focus, min_width):
    if not focus:
        return initial_extent()
    extents = [frame.getLayerExtent(layer, False, False) for layer in focus]
    left, bottom = min(e.XMin for e in extents), min(e.YMin for e in extents)
    right, top = max(e.XMax for e in extents), max(e.YMax for e in extents)
    x, y = (right + left) / 2, (top + bottom) / 2
    w, h = max((right - left) * 1.15, min_width), max((top - bottom) * 1.15, min_width)
    return arcpy.Extent(x - w / 2, y - h / 2, x + w / 2, y + h / 2)


def safe_output(raw):
    output = Path(raw)
    if output.suffix.lower() != ".pdf" or not output.parent.is_dir():
        raise ValueError("Choose an existing output folder and a .pdf filename.")
    if output.exists():
        raise ValueError("That PDF exists. Choose a new filename.")
    return output


def make_product(aprx, path, area, site_id, size, output, references, messages):
    groups = list(WATERWAYS.values()) if area == COUNTY else [WATERWAYS[area]]
    if site_id and (area == COUNTY or site_ids(path, site_id) != [groups[0][0]]):
        raise ValueError("For a site map, select the site's waterway and enter its unique site ID.")
    work_ids = view_queries(path, site_id) if site_id else []
    title = f"{area} EWP" if area != COUNTY else "La Plata County EWP"
    obj = map_object(aprx, f"EWP Map | {area}")
    layout = None
    temporary = output.with_name(f".ewp-{uuid4().hex}.pdf")
    try:
        for reference in references:
            added = obj.addLayer(reference, "BOTTOM")
            for ref in added:
                if ref.supports("SHOWLABELS") and area == COUNTY:
                    ref.showLabels = False
        legend = {}
        impacts = add_impacts(obj, path)
        subject, geometry, fallback = [], [], []
        allowed = {"Reaches", "Sites", "RoadFlags", "ReferencePoints"} if area == COUNTY else set(LAYERS)
        for suffix, (name, rgb, symbol_size) in LAYERS.items():
            if suffix not in allowed:
                continue
            for key, _ in groups:
                src = feature(path, key, suffix)
                if not arcpy.Exists(src):
                    continue
                query = None
                if site_id:
                    if suffix in {"Sites", "ThreatenedAssets", "AccessLines", "SupportAreas"}:
                        query = where(src, "Site_ID", site_id)
                    elif suffix in {"WorkPoints", "WorkLines", "WorkAreas"}:
                        query = selection(src, "Work_ID", work_ids)
                if suffix == "Sites":
                    subject.extend(add_status_layers(obj, src, query, legend))
                    continue
                layer = add_layer(obj, src, name, rgb, symbol_size, query=query)
                if not int(arcpy.management.GetCount(layer)[0]):
                    obj.removeLayer(layer)
                    continue
                legend[suffix] = (name, rgb, LEGEND_MARKS.get(suffix, "●"))
                if suffix.startswith("Work"):
                    geometry.append(layer)
                if suffix in {"Reaches", "ReferencePoints"}:
                    fallback.append(layer)
        if not subject:
            messages.addWarningMessage("No EWP sites are mapped in this area. The PDF will identify the screening context.")
        width, height = LAYOUTS[size]
        layout = aprx.createLayout(width, height, "INCH",
                                   unique_name(aprx, f"EWP Layout | {area}", layouts=True))
        margin = width * 0.037
        rail = width * 0.225
        body_y = height * 0.09
        map_top = height * 0.84
        map_width = width - rail - 3 * margin
        frame = layout.createMapFrame(rectangle(margin, body_y, map_width, map_top - body_y),
                                      obj, "EWP map")
        zoom = [] if area == COUNTY else ((subject + geometry) or fallback)
        frame.camera.setExtent(displayed_extent(frame, zoom, 600 if site_id else 1800))
        scale = round(frame.camera.scale)
        factor = width / 11
        label(aprx, layout, margin, height * 0.945, escape(title), 23 * factor, True)
        subtitle = "November 2026 Flood Recovery"
        if site_id:
            subtitle += f"  |  {site_id}"
        label(aprx, layout, margin, height * 0.893, escape(subtitle), 10 * factor)
        rail_x = map_width + margin * 2
        label(aprx, layout, rail_x, map_top - 0.10 * factor, "Map key", 10 * factor, True)
        y = map_top - 0.36 * factor
        for name, rgb, mark in [*reversed(list(legend.values())), *impacts]:
            r, g, b = rgb
            text = f'<CLR red="{r}" green="{g}" blue="{b}">{mark}</CLR>  {escape(name)}'
            item = label(aprx, layout, rail_x, y, text, 8 * factor)
            while item.elementWidth > width - rail_x - margin and item.textSize > 6 * factor:
                item.textSize -= 0.25 * factor
            y -= 0.20 * factor
        label(aprx, layout, rail_x, y - 0.12 * factor,
              "↑ North  |  " + f"1:{scale:,}", 8 * factor)
        note = ("Screening map. No DSR site points mapped in this view." if not subject
                else "Planning map. Refer to the DSR and approved plans for site and work limits.")
        label(aprx, layout, margin, height * 0.055, note, 8 * factor)
        label(aprx, layout, margin, height * 0.026,
              f"La Plata County OEM  |  Prepared {date.today().isoformat()}", 7 * factor)
        pdf = arcpy.mp.CreateExportFormat("PDF", str(temporary))
        pdf.resolution = 300
        pdf.layersAndAttributes = "LAYERS_ONLY"
        layout.export(pdf)
        # ArcGIS Pro runs on Windows, where rename fails if the destination exists.
        temporary.rename(output)
    except Exception:
        if layout is not None:
            aprx.deleteItem(layout)
        aprx.deleteItem(obj)
        raise
    finally:
        temporary.unlink(missing_ok=True)
    return layout


class Toolbox:
    def __init__(self):
        self.label = "La Plata County EWP"
        self.alias = "lpcewp"
        self.tools = [PrepareEditingMap, EditSite, ExportMap]


class PrepareEditingMap:
    label = "1. Prepare an Editing Map"
    description = "Add missing tracking fields and open a map with editable waterway layers and shared tables."

    def getParameterInfo(self):
        return [workspace_parameter()]

    def execute(self, parameters, messages):
        path = database(parameters[0].valueAsText)
        aprx = arcpy.mp.ArcGISProject("CURRENT")
        prepare(path)
        obj = open_edit_map(aprx, path)
        messages.addMessage(f"Opened {obj.name}. Save the ArcGIS Pro project to retain the map.")


class EditSite:
    label = "2. Add or Update an EWP Site"
    description = "Enter a new site from coordinates or update an existing site by Site ID. Blank fields preserve current values."

    def getParameterInfo(self):
        reaches = [reach for _, pair in WATERWAYS.values() for reach in pair]
        return [
            workspace_parameter(), waterway_parameter(),
            parameter("Existing site ID (blank to add a site)", "site_id"),
            parameter("Reach ID", "reach", choices=reaches),
            parameter("Longitude (decimal degrees)", "longitude", "GPDouble"),
            parameter("Latitude (decimal degrees)", "latitude", "GPDouble"),
            parameter("Site name", "site_name"),
            parameter("County implementation status", "status", choices=STATUS),
            parameter("NRCS DSR reference", "dsr"),
            parameter("NRCS decision", "decision"),
            parameter("Estimated cost (USD)", "cost", "GPDouble"),
            parameter("Observed impairment", "impairment"),
            parameter("Asset at risk", "asset"),
            parameter("Threat description", "threat"),
            parameter("Source document link", "source_link"),
            parameter("Notes", "notes"),
        ]

    def execute(self, parameters, messages):
        text = [p.valueAsText for p in parameters]
        values = dict(zip(SURVEY_FIELDS, text[6:]))
        values["Est_Cost"] = float(text[10]) if text[10] is not None else None
        lon, lat = [float(v) if v is not None else None for v in text[4:6]]
        site = save_site(database(text[0]), text[1], text[2], text[3], lon, lat, values)
        messages.addMessage(f"Saved site {site}. Use this ID to link work, evidence and land rights.")


class ExportMap:
    label = "3. Export an EWP Map"
    description = "Create an editable ArcGIS Pro layout and export a PDF for the county, a waterway or one site."

    def getParameterInfo(self):
        area = waterway_parameter(include_county=True)
        area.value = COUNTY
        size = parameter("Page size (landscape)", "page_size", required=True, choices=LAYOUTS)
        size.value = "Tabloid"
        out = parameter("Output PDF", "pdf", "DEFile", required=True, output=True)
        out.filter.list = ["pdf"]
        references = arcpy.Parameter(
            displayName="Reference layers (optional, e.g. county boundary, roads or parcels)",
            name="reference_layers", datatype="GPFeatureLayer", parameterType="Optional",
            direction="Input", multiValue=True,
        )
        return [workspace_parameter(), area, parameter("Site ID for a single-site map", "site_id"),
                size, out, references]

    def execute(self, parameters, messages):
        path, area, site, size, output = [p.valueAsText for p in parameters[:5]]
        output = safe_output(output)
        aprx = arcpy.mp.ArcGISProject("CURRENT")
        references = []
        active_map = aprx.activeMap
        selected = parameters[5].valueAsText or ""
        for value in filter(None, selected.split(";")):
            name = value.strip().strip("'")
            candidates = [] if active_map is None else [
                l for l in active_map.listLayers() if l.isFeatureLayer
                and (name in (l.name, l.longName) or l.supports("DATASOURCE") and name == l.dataSource)
            ]
            if len(candidates) > 1:
                exact = [l for l in candidates if name == l.longName]
                if exact:
                    candidates = exact
            if len(candidates) != 1:
                raise ValueError(f"Choose one reference layer named {name} from the active map.")
            references.append(candidates[0])
        layout = make_product(aprx, database(path), area, site, size, output, references, messages)
        messages.addMessage(f"Exported {output}. Editable layout: {layout.name}.")
        layout.openView()
