# La Plata County EWP tools

Edit the November 2026 EWP inventory and publish repeatable PDF map products from ArcGIS Pro. The tools work with the existing `EWP-NovFlood26.gdb` and keep the seven waterway feature datasets as the source of record.

## Setup

1. Download `LPC_EWP.pyt` and open an ArcGIS Pro 3.4 or newer project.
2. In the Catalog pane, right-click **Toolboxes**, choose **Add Toolbox**, and select `LPC_EWP.pyt`.
3. Run **Prepare an Editing Map** and select your extracted `EWP-NovFlood26.gdb`. Save the ArcGIS Pro project to retain the map.

Setup adds three site fields for DSR reference, NRCS decision and estimated cost, two countywide observed flood impact layers, and the parcel-level land rights table. It preserves existing records and can fill in missing schema if run again. Each run opens a new editing map. Run setup while no one is editing the geodatabase so ArcGIS can obtain schema locks.

## Record a site

- Use **Add or Update an EWP Site** to add a point from decimal-degree coordinates in the DSR or update a mapped point by site ID. A new site needs a name and the two coordinates. For Los Pinos, select its above- or below-dam reach. Existing site updates preserve blank inputs. To clear a value or edit geometry on screen, use the native ArcGIS Pro editing tools.
- Use **Edit → Create** or **Attributes** to draw or update footprints, access routes, threatened assets, and observed impacts. When sketching a new site with Create Features, enter a unique `Site_ID` and the appropriate `Reach_ID` in Attributes. Save edits before exporting.
- Record an unlocated DSR in **EWP_DSR_Register** as soon as you have the report identifier. When the location is known, create its site point and add the `DSR_ID` and `Site_ID` to **EWP_DSR_Site_Links**. The DSR reference shown in the site form is a quick lookup field. Use the link table to retain report page or site references and to link multiple reports.
- Add each treatment to **EWP_Work_Items** and use the same `Work_ID` on its mapped point, line or area. Use project IDs ending in 07 and 08 for Stevens Creek exigency and regular EWP work, respectively.
- Use **EWP_Land_Rights** to track parcel IDs, the type of permission needed, and agreement status. Keep discussion notes and signed documents on county-controlled storage.

The site form saves its edits directly to the selected geodatabase. Save or discard any pending ArcGIS Pro map edits before running it. For shared simultaneous editing, use an enterprise geodatabase or a hosted feature service in a later deployment.

## Export map products

Run **Export an EWP Map**, choose an output filename and one of the following:

| Product | Settings |
|---|---|
| County overview | Choose **Countywide**. The map shows available site status, screening reaches, observed impacts, and road review flags. |
| Waterway map | Choose a named waterway and leave Site ID blank. The map adds work, assets, and access layers where populated. |
| Site map | Choose the waterway and enter its Site ID. The map includes the site and its linked work geometry and zooms to that scope. |

Select optional reference layers from the active map, such as the authoritative county boundary, roads, bridges, or parcels. Style those layers in the editing map before supplying them to the exporter. An empty site inventory still produces a screening map. An editable map and layout are added to the open project and a 300 dpi landscape PDF is written. Letter, tabloid, and Arch D are supported. Save the Pro project to retain the editable layout. Each export reads the current database.

This repository contains tool code and setup instructions.
