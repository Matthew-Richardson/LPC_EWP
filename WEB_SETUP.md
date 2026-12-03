# EWP Map Desk

Open the [private EWP Map Desk](https://lpc-ewp-map-desk.firmox4.chatgpt.site/). The app starts with sample records. Edits to those records stay in that browser.

## Connect ArcGIS Online

1. Zip the `EWP-NovFlood26.gdb` folder at the archive root. If you want the new flood-impact layers, land-rights table and site-tracking fields, run **Prepare an Editing Map** in the ArcGIS Pro toolbox on your working database before zipping it.
2. In ArcGIS Online, add the zip from your device and publish it as a hosted feature layer. Keep the existing feature class and table names. Give the county editor group access and enable add and update editing. The app detects the published sublayers from the service and uses ArcGIS permissions for edits.
3. Register a browser OAuth application in ArcGIS. In **ArcGIS connection**, copy the exact redirect URL displayed by the app, including the trailing slash if shown, and register it on the OAuth app. Browser sign-in uses a client ID. Keep client secrets out of the site and repository.
4. In **ArcGIS connection**, enter the hosted REST service URL ending in `/FeatureServer`, the OAuth client ID, and the ArcGIS organization URL. Choose **Save and sign in**. Test an edit against a practice site or test service before beginning data entry.
5. If the service is republished or renamed, verify the sublayer names and permissions before reconnecting. Once users start editing the hosted service, use it as the source of record for the web app.

## Use the map desk

Select a waterway and a dataset. Select an existing record and choose **Edit selected**, or choose **Add record**. For a spatial record, use **Place on map**. Click once for a point or place vertices and choose **Use geometry** for a line or polygon. Shared tables such as the DSR register are available when published. Enter `Site_ID` and `Work_ID` as appropriate to associate records.

Use **Map products** to print or save a PDF from the current extent, a county overview, the selected waterway, or a selected mapped record. Letter, tabloid, and Arch D landscape formats are available. For a detailed site map, include the relevant work item links in the hosted work tables. The online product is a browser print layout. Use the ArcGIS Pro toolbox when you need an editable Pro layout.

## Source

The web app is buildless HTML, CSS and JavaScript. The live map uses ArcGIS Maps SDK for JavaScript. The bundled simplified hydrography provides a reference for the demo. The demo site locations and descriptions are illustrative records.
