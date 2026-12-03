export const groups = {
  "Los Pinos River": ["LOS-PINOS-UP","LOS-PINOS-DN"],
  "La Plata River": ["LA-PLATA"],
  "Junction Creek": ["JUNCTION"],
  "Tripp Creek": ["TRIPP"],
  "Animas River": ["ANIMAS"],
  "Stevens Creek": ["STEVENS"],
  "Lightner Creek": ["LIGHTNER"]
};

export const types = {
  Sites: "EWP sites", WorkPoints: "Work points", WorkLines: "Work lines", WorkAreas: "Work areas",
  ThreatenedAssets: "Threatened assets", RoadFlags: "Road review flags", AccessLines: "Access routes",
  SupportAreas: "Access / staging areas", Reaches: "Screening reaches", ReferencePoints: "Reference points",
  DSRRegister: "NRCS DSR register", DSRSiteLinks: "DSR site links", WorkItems: "Work items", Evidence: "Evidence",
  LandRights: "Land rights", ImpactPoints: "Flood impact points", ImpactAreas: "Flood impact areas",
  Projects: "Projects"
};
export const shared = {
  EWP_DSR_Register: "DSRRegister", EWP_DSR_Site_Links: "DSRSiteLinks",
  EWP_Work_Items: "WorkItems", EWP_Evidence: "Evidence", EWP_Land_Rights: "LandRights",
  EWP_Flood_Impact_Points: "ImpactPoints", EWP_Flood_Impact_Areas: "ImpactAreas", EWP_Projects: "Projects"
};
export const stages = ["Intake","Located from DSR","Design","Ready for construction","In construction","Complete","On hold"];
export const boundsCounty = [-108.33,36.97,-107.44,37.66];
export const colors = {
  Sites:"#603c85", WorkPoints:"#23714b",WorkLines:"#23714b",WorkAreas:"#23714b",RoadFlags:"#b76a1c",
  Reaches:"#317f9b", ImpactPoints:"#875a4f",ImpactAreas:"#875a4f",ThreatenedAssets:"#a4424d",
  AccessLines:"#82723c",SupportAreas:"#82723c",ReferencePoints:"#526464"
};
export const compact = name => String(name).toLowerCase().replace(/[^a-z0-9]/g,"");
export const actualNames = {
  Sites:["dsrsites","sites","ewpsites"],ThreatenedAssets:["threatenedassets"], RoadFlags:["roadflags","roadandfhwareviewflags"],
  WorkPoints:["workpoints"],WorkLines:["worklines"],WorkAreas:["workareas"], AccessLines:["accesslines","accessroutes"],
  SupportAreas:["supportareas","accessstagingandpermitareas"], Reaches:["reaches","screeningreaches"],
  ReferencePoints:["referencepoints"]
};
export function identify(name) {
  const clean = compact(name);
  for (const [key,value] of Object.entries(shared)) if (compact(key) === clean) return {type:value,group:"Shared"};
  for (const group of Object.keys(groups)) {
    const prefix=compact(group);
    if (!clean.startsWith(prefix)) continue;
    const suffix=clean.slice(prefix.length);
    for (const [type,aliases] of Object.entries(actualNames)) if (aliases.includes(suffix)) return {type,group};
  }
  return null;
}
export function configuration(raw) {
  const service = new URL(raw.service.trim());
  const portal = new URL(raw.portal.trim());
  if (service.protocol!=="https:" || !/^services[\w-]*\.arcgis\.com$/i.test(service.hostname)
      || !/\/FeatureServer\/?$/i.test(service.pathname) || service.username || service.password || service.search || service.hash) {
    throw new Error("Use the HTTPS hosted ArcGIS Online service URL ending in /FeatureServer.");
  }
  if (portal.protocol!=="https:" || !/(^|\.)(arcgis\.com)$/i.test(portal.hostname)
      || portal.pathname!=="/" || portal.search || portal.hash || portal.username || portal.password) {
    throw new Error("Enter the HTTPS organization origin, such as https://your-org.maps.arcgis.com.");
  }
  const clientId=raw.clientId.trim();
  if (!/^[A-Za-z0-9_-]{6,80}$/.test(clientId)) throw new Error("Enter the app's OAuth client ID.");
  return {service:service.href.replace(/\/$/,""), portal:portal.origin, clientId};
}
export function geometry(type, vertices) {
  const sr={wkid:4326}, [first]=vertices;
  if (type==="point" && first) return {x:first[0],y:first[1],spatialReference:sr};
  if (type==="polyline" && vertices.length>=2) return {paths:[vertices],spatialReference:sr};
  if (type==="polygon" && vertices.length>=3) {
    const area=vertices.reduce((sum,[x,y],i)=>{const [xx,yy]=vertices[(i+1)%vertices.length];return sum+x*yy-xx*y},0);
    if (Math.abs(area)<1e-12) throw new Error("Draw a polygon with a nonzero area.");
    const ring=area>0?[...vertices].reverse():vertices;
    return {rings:[[...ring,ring[0]]],spatialReference:sr};
  }
  throw new Error("Place the required vertices on the map.");
}
export function positions(g) {
  if (!g) return [];
  if (Number.isFinite(g.x)&&Number.isFinite(g.y)) return [[g.longitude??g.x,g.latitude??g.y]];
  return (g.paths??g.rings??[]).flat();
}
export function fitBounds(geometries,padding=.12,min=.022) {
  const coordinates=geometries.flatMap(positions).filter(([x,y])=>Number.isFinite(x)&&Number.isFinite(y));
  if(!coordinates.length)return null;
  let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
  for(const [x,y] of coordinates){minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);}
  const x=(minX+maxX)/2,y=(minY+maxY)/2,w=Math.max(maxX-minX,min)*(1+padding),h=Math.max(maxY-minY,min)*(1+padding);
  return [x-w/2,y-h/2,x+w/2,y+h/2];
}
const field=(name, alias, type="string", length=120)=>({name,alias,type,length,editable:true,nullable:true});
export const demoFields={
  Sites:[field("Site_ID","Site ID"),field("Site_Name","Site name"),field("Reach_ID","Reach ID"),field("Site_Status","Implementation status"),
    field("Impairment","Observed impairment"),field("Asset_At_Risk","Asset at risk"),field("Threat_Description","Threat description","string",400),
    field("Source_Link","Source link","string",500),field("Notes","Notes","string",450)],
  WorkLines:[field("Feature_ID","Feature ID"),field("Work_ID","Work ID"),field("Measure_Name","Measure name"),field("Scope_Status","Scope status")],
  DSRRegister:[field("DSR_ID","DSR ID"),field("Report_Title","Report title"),field("Report_Date","Report date","date"),field("Report_Link","Report link","string",500)],
  ImpactPoints:[field("Impact_ID","Impact ID"),field("Impact_Type","Impact type"),field("Location_Name","Location"),field("Notes","Notes","string",450)]
};
export const sample = [
  ["Animas River","DEMO-01","Sample bank assessment","Located from DSR",-107.819,37.381],
  ["Stevens Creek","DEMO-02","Sample stabilization scope","Design",-107.802,37.408],
  ["Junction Creek","DEMO-03","Sample channel assessment","Intake",-107.918,37.323],
  ["Los Pinos River","DEMO-04","Sample lower river site","Intake",-107.606,37.233],
  ["Lightner Creek","DEMO-05","Sample road interface","On hold",-107.938,37.288],
  ["La Plata River","DEMO-06","Sample bank inspection","Complete",-108.052,37.26]
].map(([group,id,name,status,x,y],i)=>({oid:i+1,group,type:"Sites",attributes:{Site_ID:id,Site_Name:name,Site_Status:status,Reach_ID:groups[group].at(-1)},geometry:geometry("point",[[x,y]])}));
