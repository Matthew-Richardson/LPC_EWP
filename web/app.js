import {groups,types,stages,boundsCounty,colors,compact,identify,configuration,geometry,fitBounds,demoFields,sample} from "./data.js";

const $=id=>document.getElementById(id);
const storage=key=>{try{return JSON.parse(localStorage.getItem(key))}catch{return null}};
const setStorage=(key,value)=>{try{if(value===null)localStorage.removeItem(key);else localStorage.setItem(key,JSON.stringify(value))}catch{/* Session remains usable. */}};
const ALL="All waterways", SHARED="Shared";
const demoCatalog=[
  ...Object.keys(groups).flatMap(group=>["Sites","WorkLines"].map(type=>({group,type,geometryType:type==="Sites"?"point":"polyline",fields:demoFields[type]}))),
  ...["DSRRegister","ImpactPoints"].map(type=>({type,group:SHARED,geometryType:type==="ImpactPoints"?"point":null,fields:demoFields[type]}))
];
for(const item of demoCatalog) item.key=keyOf(item);
let config=storage("lpc-ewp-connection");
let live=null, sdk=null, sdkPromise=null, view=null, graphics=null, ready=false;
let catalog=demoCatalog, demo=storage("lpc-ewp-demo")??sample;
let hydro=[], extent=[...boundsCounty], selected=null, editing=null, drawing=null, busy=false, loaded=0;
let records=[], sites=[], context=[], shown=[], serviceCache=new Map();
let group=ALL,type="Sites";

function keyOf(item){return [item.group,item.type].join("|")}
function same(a,b){return a&&b&&a.oid===b.oid&&keyOf(a)===keyOf(b)}
function option(text,value=text){const el=document.createElement("option");el.textContent=text;el.value=value;return el}
function node(tag,cls,text){const el=document.createElement(tag);if(cls)el.className=cls;if(text!==undefined)el.textContent=text;return el}
function status(text){$("notice").textContent=text}
function health(){ $("mode").textContent=live?"ArcGIS Online · Connected":"Demo workspace"; $("map-source").textContent=live?"ArcGIS Online · hosted records":"Hydrography reference · sample sites"; }
function writeSetup(){for(const field of ["service","portal","clientId"]){$("settings-form").elements[field].value=config?.[field]??(field==="portal"?"https://www.arcgis.com":"");}
 $("redirect").textContent=new URL(location.pathname,location.origin).href;}
function groupsFor(g){return g===ALL?Object.keys(groups):[g]}
function available(g,t){return catalog.filter(item=>item.type===t&&(item.group===SHARED||groupsFor(g).includes(item.group)))}
function datasets(){
 const allowed=new Set(catalog.filter(item=>item.group===SHARED||group===ALL||item.group===group).map(item=>item.type));
 $("dataset").replaceChildren(...Object.entries(types).filter(([t])=>allowed.has(t)).map(([value,text])=>option(text,value)));
 if (!allowed.has(type)) type=allowed.has("Sites")?"Sites":$("dataset").value;
 $("dataset").value=type;
}
function isPrivateField(name){return /^(objectid(_\d+)?|fid|globalid|shape.*|.*__area|.*__length|created_user|created_date|last_edited_user|last_edited_date|creator|creationdate|editor|editdate)$/i.test(name)}
function labelOf(a){for(const name of ["Site_Name","Measure_Name","Asset_Name","Road_Name","Project_Name","Report_Title","Location_Name","Route_Name","Area_Name","Reach_Name","Reference_Name","Work_Description","Evidence_Note","Site_ID","DSR_ID","Work_ID","Parcel_ID","Feature_ID","Reach_ID"])if(a[name])return String(a[name]);return "Untitled record"}
function secondary(a){return String(a.Site_Status??a.Scope_Status??a.Funding_Status??a.Right_Status??a.Verification??a.Review_Status??a.Record_Status??"")}
function siteName(rec){return labelOf(rec.attributes)}
function visibleRows(){
 const q=$("search").value.trim().toLowerCase();
 return q?records.filter(row=>[row.group,...Object.values(row.attributes)].join(" ").toLowerCase().includes(q)):records;
}
function renderList(){
 const rows=visibleRows(); const list=$("records");
 list.replaceChildren();
 if(!rows.length)list.append(node("p","empty",records.length?"No records match this search.":"No records have been added to this view."));
 for(const row of rows){
  const btn=node("button","record"+(same(selected,row)?" selected":""),undefined);btn.type="button";
  btn.setAttribute("aria-pressed",String(Boolean(same(selected,row))));
  btn.append(node("strong","",siteName(row)),node("small","",[row.group,secondary(row.attributes)].filter(Boolean).join(" · ")));
  btn.addEventListener("click",()=>pickRecord(row,true));list.append(btn);
 }
 $("site-count").textContent=String(sites.length);$("record-count").textContent=String(rows.length);
 $("map-title").textContent=group===ALL?"County overview":group;
 $("map-subtitle").textContent=selected?siteName(selected):"La Plata County, Colorado";
 $("edit").hidden=!selected||!catalog.find(item=>item.key===keyOf(selected));
 $("add").disabled=!available(group,type).length;
}
function pickRecord(row,zoom){
 selected=row;renderList();renderMap();
 if(zoom&&row.geometry)fit(fitBounds([row.geometry],.32,.023));
}
function changed(){
 const p=live?"Changes save to the hosted feature service through ArcGIS Online.":"Sample records are for exploring the tool. Connect a hosted feature service to work with county records.";
 status(p);
}
async function readLayer(item){
 if(!live)return demo.filter(row=>keyOf(row)===item.key);
 if(!serviceCache.has(item.key)){
  const fetch=(async()=>{
   const layer=await getLayer(item);
   const ids=await layer.queryObjectIds({where:"1=1"});
   const out=[];
   for(let i=0;i<(ids??[]).length;i+=175){
    const q=layer.createQuery();
    Object.assign(q,{objectIds:ids.slice(i,i+175),outFields:["*"],returnGeometry:!!item.geometryType,outSpatialReference:{wkid:4326}});
    const data=await layer.queryFeatures(q);
    for(const f of data.features)out.push({oid:f.attributes[layer.objectIdField],group:item.group,type:item.type,attributes:{...f.attributes},geometry:f.geometry?.toJSON()??null});
   }
   return out;
  })();
  serviceCache.set(item.key,fetch);
  fetch.catch(()=>{if(serviceCache.get(item.key)===fetch)serviceCache.delete(item.key)});
 }
 return serviceCache.get(item.key);
}
async function getRecords(g,t){return (await Promise.all(available(g,t).map(readLayer))).flat()}
async function reload(zoom=false){
 const ticket=++loaded;
 try{
  const items=await Promise.all([getRecords(group,type),getRecords(group,"Sites"),getRecords(group,"Reaches"),getRecords(group,"RoadFlags")]);
  if(ticket!==loaded)return;
  [records,sites]=items;context=[...items[2],...items[3]];
  if(selected)selected=records.find(row=>same(row,selected))??null;
  shown=[...context,...sites,...(type==="Sites"||type==="Reaches"||type==="RoadFlags"?[]:records)];
  renderList();renderMap();
  if(zoom)fit(group===ALL?boundsCounty:fitBounds(shown.map(row=>row.geometry),.12,.045)??waterwayBounds(group));
 }catch(error){if(ticket===loaded){status(error.message||"The service returned an error.");renderList();}}
}
function waterwayBounds(localGroup){
 return fitBounds(hydro.filter(row=>row.group===localGroup).map(row=>({paths:row.paths})),.15,.045)
  ??fitBounds(sample.filter(row=>row.group===localGroup).map(row=>row.geometry),.15,.075)??boundsCounty;
}

const ns="http://www.w3.org/2000/svg";
function vector(name,attrs={},text){
 const el=document.createElementNS(ns,name);for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);
 if(text!==undefined)el.textContent=text;return el;
}
function parseGeometry(g){return g?.rings?["polygon",g.rings]:g?.paths?["polyline",g.paths]:g&&Number.isFinite(g.x)&&Number.isFinite(g.y)?["point",[[[g.x,g.y]]]]:[null,[]];}
function renderOffline(rows=shown,area=extent,projectGroup=group,highlight=selected,w=1120,h=660){
 const [left,bottom,right,top]=area;
 const xy=([x,y])=>[(x-left)/(right-left)*w,(top-y)/(top-bottom)*h];
 const svg=vector("svg",{xmlns:ns,viewBox:`0 0 ${w} ${h}`,preserveAspectRatio:"none",role:"img","aria-label":"Watershed map"});
 svg.append(vector("rect",{width:w,height:h,fill:"#e9eeea"}));
 const grid=vector("g",{stroke:"#d1ddd9","stroke-width":"1"});
 for(let i=0;i<=8;i++) grid.append(vector("line",{x1:w*i/8,y1:0,x2:w*i/8,y2:h}));
 for(let i=0;i<=6;i++) grid.append(vector("line",{x1:0,x2:w,y1:h*i/6,y2:h*i/6}));
 svg.append(grid);
 const drawPath=(path,color,width,fill="none")=>vector("polyline",{points:path.map(p=>xy(p).join(",")).join(" "),fill,stroke:color,"stroke-width":width,"stroke-linecap":"round","stroke-linejoin":"round"});
 if(!live)for(const ref of hydro){
  for(const p of ref.paths)svg.append(drawPath(p,projectGroup===ALL||projectGroup===ref.group?"#6eafbd":"#b4ced0",1.6));
 }
 const place=(name,x,y,anchor="start")=>{const [xx,yy]=xy([x,y]);svg.append(vector("text",{x:xx+5,y:yy-5,fill:"#435e61","font-size":17,
  "font-family":"Arial,sans-serif","font-weight":"700","text-anchor":anchor,"paint-order":"stroke",stroke:"#e9eeea","stroke-width":4},name));};
 for(const [name,x,y] of [["Durango",-107.88,37.275],["Bayfield",-107.6,37.227],["Ignacio",-107.637,37.115],["Hesperus",-108.040,37.287],["Vallecito Reservoir",-107.54,37.401],["Colorado",-108.265,37.025]])place(name,x,y,(x-left)/(right-left)>.84?"end":"start");
 for(const row of rows){
  const [shape,parts]=parseGeometry(row.geometry);if(!shape)continue;
  const c=colors[row.type]??"#075949";const active=same(highlight,row); const layer=vector("g",{"data-id":row.oid});
  layer.append(vector("title",{},siteName(row)));
  if(shape==="point"){
   const [[pt]]=parts,[x,y]=xy(pt);
   if(active)layer.append(vector("circle",{cx:x,cy:y,r:12,fill:"#f1d28a",stroke:"#462f11","stroke-width":1.5}));
   layer.append(vector("circle",{cx:x,cy:y,r:active?7:6,fill:c,stroke:"#fff","stroke-width":2.4}));
  }else for(const p of parts)layer.append(drawPath(p,c,active?4:2,shape==="polygon"?c+"37":"none"));
  if(!drawing)layer.addEventListener("click",e=>{if(drawing)return;e.stopPropagation();pickRecord(row,false)});
  svg.append(layer);
 }
 if(drawing){
  if(drawing.vertices.length>1)svg.append(drawPath(drawing.vertices,"#163e39",3));
  for(const p of drawing.vertices){const [x,y]=xy(p);svg.append(vector("circle",{cx:x,cy:y,r:5,fill:"#fff",stroke:"#163e39","stroke-width":2}));}
 }
 svg.append(vector("text",{x:w-20,y:35,"text-anchor":"end","font-family":"Arial,sans-serif","font-size":22,fill:"#2e4c50"},"↑ N"));
 svg.addEventListener("click",event=>{
  if(!drawing)return;
  const r=svg.getBoundingClientRect(),fx=(event.clientX-r.left)/r.width,fy=(event.clientY-r.top)/r.height;
  addVertex([left+(right-left)*fx,top-(top-bottom)*fy]);
 });
 return svg;
}
function renderMap(rows=shown){
 if(!view||!ready){$("offline-map").replaceChildren(renderOffline(rows));return}
 graphics.removeAll();
 const renderRow=row=>{
  if(!row.geometry)return;
  const [shape]=parseGeometry(row.geometry),c=colors[row.type]??"#075949";
  const active=same(selected,row);
  const symbol=shape==="point"?{type:"simple-marker",color:c,size:active?13:8,outline:{color:active?"#efbd62":"white",width:active?3:1.3}}:
   shape==="polyline"?{type:"simple-line",color:c,width:active?4:2}:
   {type:"simple-fill",color:[parseInt(c.slice(1,3),16),parseInt(c.slice(3,5),16),parseInt(c.slice(5,7),16),.24],outline:{color:c,width:active?3:1.5}};
  const graphic=sdk.Graphic.fromJSON({geometry:row.geometry,symbol:null,attributes:{oid:row.oid,group:row.group,type:row.type}});
  graphic.symbol=symbol;graphics.add(graphic);
 };
 for(const row of rows)renderRow(row);
 if(drawing){
  if(drawing.vertices.length>1)renderRow({geometry:geometry("polyline",drawing.vertices)});
  for(const pt of drawing.vertices)renderRow({geometry:geometry("point",[pt])});
 }
}
async function fit(bounds){if(!bounds)return;extent=[...bounds];
 if(view&&ready){const [xmin,ymin,xmax,ymax]=extent;try{await view.goTo({target:new sdk.Extent({xmin,ymin,xmax,ymax,spatialReference:{wkid:4326}})},{animate:false});}catch{/* A newer navigation can supersede this request. */}}
 else renderMap();
}
function zoom(mult){
 if(view&&ready){view.zoom+=mult>1?-1:1;return}
 const [l,b,r,t]=extent,x=(l+r)/2,y=(b+t)/2;
 fit([x-(r-l)*mult/2,y-(t-b)*mult/2,x+(r-l)*mult/2,y+(t-b)*mult/2]);
}
function mapPanning(event){
 if(view&&ready)return;
 const [l,b,r,t]=extent;
 if(event.key==="+"||event.key==="="){event.preventDefault();zoom(.75);return}
 if(event.key==="-"){event.preventDefault();zoom(1.33);return}
 const delta={ArrowUp:[0,.15],ArrowDown:[0,-.15],ArrowRight:[.15,0],ArrowLeft:[-.15,0]}[event.key];
 if(!delta)return;
 event.preventDefault();const [dx,dy]=[delta[0]*(r-l),delta[1]*(t-b)];fit([l+dx,b+dy,r+dx,t+dy]);
}

async function sdkLoad(){
 if(sdk)return sdk;
 if(!sdkPromise)sdkPromise=new Promise((resolve,reject)=>{
  const css=node("link");css.rel="stylesheet";css.href="https://js.arcgis.com/4.32/esri/themes/light/main.css";document.head.append(css);
  const script=node("script");script.src="https://js.arcgis.com/4.32/";
  const timer=setTimeout(()=>{script.remove();reject(new Error("ArcGIS could not load. Check access to js.arcgis.com."));},18000);
  script.onerror=()=>{clearTimeout(timer);reject(new Error("ArcGIS could not load. Check access to js.arcgis.com."));};
  script.onload=()=>window.require([
   "esri/config","esri/identity/IdentityManager","esri/identity/OAuthInfo","esri/request","esri/layers/FeatureLayer",
   "esri/Map","esri/views/MapView","esri/layers/GraphicsLayer","esri/Graphic","esri/geometry/Extent","esri/Basemap","esri/layers/TileLayer"
  ],(settings,identity,OAuthInfo,request,FeatureLayer,Map,MapView,GraphicsLayer,Graphic,Extent,Basemap,TileLayer)=>{
   clearTimeout(timer);resolve({settings,identity,OAuthInfo,request,FeatureLayer,Map,MapView,GraphicsLayer,Graphic,Extent,Basemap,TileLayer});
  },error=>{clearTimeout(timer);reject(error)});
  document.head.append(script);
 }).catch(error=>{sdkPromise=null;throw error});
 sdk=await sdkPromise;return sdk;
}
async function startMap(){
 if(ready)return;
 graphics=new sdk.GraphicsLayer({title:"EWP records"});
 const topographic=new sdk.TileLayer({url:"https://services.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer"});
 const map=new sdk.Map({basemap:new sdk.Basemap({baseLayers:[topographic],title:"Esri World Topographic Map"}),layers:[graphics]});
 $("arcgis-map").hidden=false;
 view=new sdk.MapView({container:$("arcgis-map"),map,center:[-107.92,37.31],zoom:9,popupEnabled:false,ui:{components:["attribution"]}});
 try{
  await view.when();ready=true;$("offline-map").hidden=true;
  view.on("click",async event=>{
   if(drawing){const p=event.mapPoint;if(Number.isFinite(p?.longitude)&&Number.isFinite(p?.latitude))addVertex([p.longitude,p.latitude]);return}
   const result=await view.hitTest(event,{include:graphics});
   const a=result.results[0]?.graphic?.attributes;
   const record=a&&shown.find(row=>same(row,a));
   if(record)pickRecord(record,false);
  });
 }catch(error){view.destroy();view=null;$("arcgis-map").hidden=true;throw error;}
}
async function getLayer(item){
 if(!item.layer){
  item.layer=new sdk.FeatureLayer({url:item.url});
  await item.layer.load();
  item.fields=item.layer.fields;
  item.geometryType=item.layer.geometryType??null;
 }
 return item.layer;
}
function classify(info,service){
 const match=identify(info.name);
 if(!match)return null;
 const item={...match,key:keyOf(match),url:service+"/"+info.id,geometryType:{"esriGeometryPoint":"point","esriGeometryPolyline":"polyline","esriGeometryPolygon":"polygon"}[info.geometryType]??null};
 return item;
}
async function connect(interactive){
 if(!config||busy)return;
 busy=true;$("sign-in").disabled=true;
 const feedback=$("connection-feedback");
 feedback.textContent="Connecting to ArcGIS Online…";
 try{
  config=configuration(config);
  await sdkLoad();
  sdk.settings.portalUrl=config.portal;
  sdk.identity.registerOAuthInfos([new sdk.OAuthInfo({appId:config.clientId,portalUrl:config.portal,popup:false,flowType:"auto"})]);
  try{await sdk.identity.checkSignInStatus(config.portal+"/sharing");}
  catch(error){if(!interactive){feedback.textContent="Sign in to load the configured service.";return}await sdk.identity.getCredential(config.portal+"/sharing");}
  const {data}=await sdk.request(config.service,{query:{f:"json"},responseType:"json"});
  const detected=[...(data.layers??[]),...(data.tables??[])].map(item=>classify(item,config.service)).filter(Boolean);
  if(!detected.some(item=>item.type==="Sites"))throw new Error("No EWP site layers were detected. Check the published service and feature class names.");
  const keys=new Set();
  for(const item of detected){if(keys.has(item.key))throw new Error("Multiple service layers match "+item.group+" / "+types[item.type]+".");keys.add(item.key);}
  await startMap();
  catalog=detected;live=config;serviceCache=new Map();selected=null;type="Sites";group=ALL;
  $("waterway").value=ALL;datasets();health();changed();
  if($("settings").open)$("settings").close();
  await reload(true);
 }catch(error){feedback.textContent=error.message??"Connection failed.";if(!$("settings").open)status(feedback.textContent);}
 finally{busy=false;$("sign-in").disabled=false;}
}
function useDemo(){
 sdk?.identity.destroyCredentials();
 config=null;live=null;catalog=demoCatalog;serviceCache=new Map();selected=null;ready=false;
 if(view){view.destroy();view=null;graphics=null;}
 $("arcgis-map").hidden=true;$("offline-map").hidden=false;
 group=ALL;type="Sites";$("waterway").value=ALL;datasets();health();changed();
 setStorage("lpc-ewp-connection",null);writeSetup();
 if($("settings").open)$("settings").close();
 reload(true);
}
function idField(t){return ({Sites:"Site_ID",Projects:"Project_ID",DSRRegister:"DSR_ID",WorkItems:"Work_ID",Evidence:"Evidence_ID",ImpactPoints:"Impact_ID",ImpactAreas:"Impact_ID",ThreatenedAssets:"Asset_ID",RoadFlags:"Crossing_ID",Reaches:"Reach_ID",ReferencePoints:"Reference_ID"})[t]??"Feature_ID"}
function automaticId(t){return t==="Sites"?"SITE":t==="WorkItems"?"WORK":t==="Evidence"?"EVID":t.startsWith("Impact")?"IMPACT":"REC"}
function formFields(item,row,draft){
 const a={...(row?.attributes??{}),...draft};$("fields").replaceChildren();
 const id=idField(item.type),serverFields=item.fields??[];
 const useful=serverFields.filter(f=>(!isPrivateField(f.name)&&!["oid","global-id","geometry","blob","raster"].includes(f.type))
   &&(f.editable!==false||Object.hasOwn(a,f.name)));
 for(const f of useful){
  const label=node("label",null,f.alias||f.name);let entry;
  const value=a[f.name];
  const isNumber=["integer","small-integer","long","big-integer","double","single"].includes(f.type);
  const preferred=f.name==="Site_Status"?stages:f.name==="Reach_ID"&&item.type==="Sites"?groups[item.group]:null;
  const coded=f.domain?.codedValues??preferred?.map(s=>({name:s,code:s}));
  if(coded){
   entry=node("select");entry.append(option(f.nullable===false?"Select…":"", ""));
   for(const choice of coded)entry.append(option(choice.name,String(choice.code)));
   if(value!==null&&value!==undefined&&!coded.some(c=>String(c.code)===String(value)))entry.append(option(String(value)));
  }else if(f.type==="string"&&f.length>=300&&!/link|url/i.test(f.name)){
   entry=node("textarea");entry.rows=2;label.classList.add("wide");
  }else{
   entry=node("input");entry.type=isNumber?"number":f.type==="date"?"date":"text";
   if(isNumber)entry.step=["double","single"].includes(f.type)?"any":"1";
  }
  entry.name=f.name;
  if(f.length&&f.type==="string"&&entry.tagName!=="SELECT")entry.maxLength=f.length;
  if(f.nullable===false&&f.name!==id&&f.editable!==false)entry.required=true;
  if((row&&f.name===id)||f.editable===false){entry.disabled=true;}
  const defaultValue=value??(f.name==="Site_Status"?"Intake":f.name==="Reach_ID"&&groups[item.group]?.length===1?groups[item.group][0]:f.defaultValue??"");
  entry.value=f.type==="date"&&typeof defaultValue==="number"?new Date(defaultValue).toISOString().slice(0,10):String(defaultValue);
  label.append(entry);$("fields").append(label);
 }
}
function chooseItem(opts,chosen){
 const target=$("edit-group");target.replaceChildren(...opts.map(item=>option(item.group,item.key)));
 target.value=chosen.key;$("edit-target").hidden=opts.length<2||!!editing.row;
}
async function editRecord(row=null){
 if(drawing||editing&&$("editor").open)return;
 const opts=row?catalog.filter(item=>keyOf(row)===item.key):available(group,type);
 if(!opts.length)return;
 const item=opts[0];
 try{
  if(live)await getLayer(item);
  editing={row,item,geom:row?.geometry??null,dirty:false,opts};
  chooseItem(opts,item);formFields(item,row);
  $("editor-title").textContent=row?"Edit "+siteName(row):item.type==="Sites"?"Add EWP site":"Add record";
  $("save-feedback").textContent="";
  geometryState();$("editor").showModal();
 }catch(error){status(error.message);}
}
function geometryState(){
 const {item,geom}=editing;$("edit-kicker").textContent=item.group+" · "+types[item.type];
 $("draw").hidden=!item.geometryType;
 $("draw").textContent=geom?"Redraw geometry":"Place on map";
 $("geometry-state").textContent=item.geometryType?(geom?"Location is set.":"Place the "+item.geometryType+" on the map before saving."):"";
}
function startDrawing(){
 if(!editing?.item.geometryType)return;
 drawing={type:editing.item.geometryType,vertices:[]};
 $("editor").close();$("map-hints").hidden=false;$("map").scrollIntoView({block:"nearest"});
 sketchControls();renderMap();
}
function sketchControls(){
 const {type,vertices}=drawing;
 $("sketch-status").textContent=type==="point"?"Click the map to place the point.":`Click the map to add vertices · ${vertices.length} placed`;
 $("finish").disabled=vertices.length<({point:1,polyline:2,polygon:3}[type]);
 $("undo").disabled=!vertices.length;
}
function addVertex(point){
 if(!drawing)return;
 if(drawing.type==="point"){drawing.vertices=[point];endDrawing(true);return;}
 const previous=drawing.vertices.at(-1);
 if(previous&&Math.abs(previous[0]-point[0])+Math.abs(previous[1]-point[1])<1e-8)return;
 drawing.vertices.push(point);sketchControls();renderMap();
}
function endDrawing(commit){
 if(!drawing)return;
 if(commit){
  try{editing.geom=geometry(drawing.type,drawing.vertices);editing.dirty=true;}
  catch(error){$("sketch-status").textContent=error.message;return;}
 }
 drawing=null;$("map-hints").hidden=true;geometryState();renderMap();$("editor").showModal();
}
function attrValue(field,value){
 if(value==="")return null;
 if(field.type==="date")return Date.parse(value+"T00:00:00Z");
 if(["double","single","long","small-integer","integer","big-integer"].includes(field.type)){
  const n=Number(value);if(!Number.isFinite(n))throw new Error(field.alias+" must be a number.");return n;
 }
 return value.trim();
}
async function saveRecord(event){
 event.preventDefault();if(!editing)return;
 const {row,item,geom,dirty}=editing;const btn=$("save");btn.disabled=true;
 try{
  if(item.geometryType&&!geom)throw new Error("Place the feature on the map before saving.");
  const inputs=new FormData($("edit-form")),attributes={},fields=item.fields??[];
  for(const field of fields){
   if(!inputs.has(field.name))continue;
   const value=attrValue(field,String(inputs.get(field.name)));
   if(!row&&value===null)continue;
   const current=row?.attributes[field.name]??null;
   if(value!==current)attributes[field.name]=value;
  }
  const primary=idField(item.type);
  if(!row&&fields.some(f=>f.name===primary&&f.editable!==false)&&!attributes[primary]&&![ "DSRRegister","Projects","Reaches" ].includes(item.type)){
   attributes[primary]=automaticId(item.type)+"-"+crypto.randomUUID().slice(0,12).toUpperCase();
  }
  if(!row&&["DSRRegister","Projects","Reaches"].includes(item.type)&&!attributes[primary])throw new Error("Enter the record identifier.");
  if(item.type==="Sites"&&!(attributes.Site_Name??(Object.hasOwn(attributes,"Site_Name")?"":row?.attributes.Site_Name)))throw new Error("Enter a site name.");
  if(item.type==="Sites"&&groups[item.group]?.length>1&&!(attributes.Reach_ID??(Object.hasOwn(attributes,"Reach_ID")?"":row?.attributes.Reach_ID)))throw new Error("Choose the Los Pinos reach.");
  let oid=row?.oid;
  if(live){
   const layer=await getLayer(item);
   if(row)attributes[layer.objectIdField]=row.oid;
   const json={attributes};if(geom&&(!row||dirty))json.geometry=geom;
   const graphic=sdk.Graphic.fromJSON(json);
   if(!row||dirty||Object.keys(attributes).some(k=>k!==layer.objectIdField)){
    const key=row?"updateFeatures":"addFeatures";
    const result=await layer.applyEdits({[key]:[graphic]});
    const delta=(result[row?"updateFeatureResults":"addFeatureResults"]??[])[0];
    if(!delta||delta.error)throw new Error(delta?.error?.message??"ArcGIS did not confirm the edit.");
    oid=delta.objectId??oid;
   }
   serviceCache.delete(item.key);
  }else{
   if(!row)oid=Math.max(0,...demo.map(r=>r.oid))+1;
   const update={oid,group:item.group,type:item.type,attributes:{...row?.attributes,...attributes},geometry:geom};
   demo=row?demo.map(r=>same(r,row)?update:r):[...demo,update];setStorage("lpc-ewp-demo",demo);
  }
  selected={oid,group:item.group,type:item.type};
  $("editor").close();editing=null;
  await reload();
  status(live?"Record saved to ArcGIS Online.":"Sample record saved in this browser.");
 }catch(error){$("save-feedback").textContent=error.message??"The edit failed.";}
 finally{btn.disabled=false;}
}

function openProducts(){
 $("product-area").querySelector('[value="waterway"]').disabled=group===ALL;
 $("product-area").querySelector('[value="record"]').disabled=!selected?.geometry;
 $("product-area").value="current";
 $("product-title").value=group===ALL?"La Plata County EWP":group+" EWP";
 $("print-feedback").textContent="";
 $("products").showModal();
}
const paper={
 letter:["letter landscape","6.1in"],
 tabloid:["tabloid landscape","8.35in"],
 arch:["36in 24in","21in"]
};
function printShell(title,src,note,preset,description){
 const parent=$("print-page");parent.replaceChildren();
 parent.style.setProperty("--map-height",paper[preset][1]);
 let rule=document.getElementById("print-size");
 if(!rule){rule=node("style");rule.id="print-size";document.head.append(rule)}
 rule.textContent=`@page{size:${paper[preset][0]};margin:.4in}`;
 const header=node("header","print-header"),head=node("div");
 head.append(node("h1","",title),node("p","","November 2026 Flood Recovery · "+description));
 header.append(head,node("strong","","LA PLATA COUNTY OEM"));
 const image=node("img","print-map");image.src=src;image.alt=title;
 const footer=node("footer","print-footer"),left=node("div"),right=node("div");
 left.append(document.querySelector(".legend").cloneNode(true));
 if(note)left.append(node("p","",note));
 right.append(node("p","",live?"Hosted EWP data · Esri World Topographic Map":"Sample records · USGS hydrography reference"));
 right.append(node("p","","Prepared "+new Date().toLocaleDateString("en-US")));
 footer.append(left,right);parent.append(header,image,footer);parent.hidden=false;
 return image;
}
async function workFor(g){
 const results=await Promise.all(["WorkPoints","WorkLines","WorkAreas"].map(t=>getRecords(g,t)));
 return results.flat();
}
async function produce(event){
 event.preventDefault();const submit=event.submitter;if(submit)submit.disabled=true;
 const previous=extent.slice(), priorView=view?.viewpoint?.clone(), mode=$("product-area").value;
 let area=previous,mapGroup=group,rows=shown,description=group===ALL?"Countywide":group,moved=false;
 try{
  $("print-feedback").textContent="Preparing map…";
  if(mode==="county"){
   mapGroup=ALL;area=boundsCounty;description="Countywide";
   rows=(await Promise.all(["Reaches","RoadFlags","ImpactAreas","ImpactPoints","Sites"].map(t=>getRecords(ALL,t)))).flat();
  }
  if(mode==="waterway"){
   const all=(await Promise.all(["Reaches","RoadFlags","Sites","ThreatenedAssets"].map(t=>getRecords(group,t)))).flat();
   rows=[...all,...await workFor(group)];
   area=fitBounds(rows.map(row=>row.geometry),.14,.055)??waterwayBounds(group);
  }
  if(mode==="record"){
   if(!selected?.geometry)throw new Error("Select a mapped record first.");
   const workIds=new Set();
   if(selected.attributes.Site_ID){
    for(const row of await getRecords(ALL,"WorkItems")) if(row.attributes.Site_ID===selected.attributes.Site_ID)workIds.add(row.attributes.Work_ID);
   }
   if(selected.attributes.Work_ID)workIds.add(selected.attributes.Work_ID);
   const linked=(await workFor(selected.group===SHARED?group:selected.group)).filter(row=>workIds.has(row.attributes.Work_ID)&&!same(row,selected));
   rows=[...context,...linked,selected];description=siteName(selected);
   area=fitBounds([selected,...linked].map(r=>r.geometry),.32,.026);
  }
  let src;
  if(view&&ready){
   renderMap(rows);
   if(mode!=="current"){moved=true;await fit(area);}
   if(view.updating)await new Promise(resolve=>{const start=performance.now();function check(){if(!view.updating||performance.now()-start>4500)resolve();else requestAnimationFrame(check);}check();});
   const image=await view.takeScreenshot({format:"png",width:2400});src=image.dataUrl;
  }else{
   const svg=renderOffline(rows,area,mapGroup,null,1500,925);
   src="data:image/svg+xml;charset=utf-8,"+encodeURIComponent(new XMLSerializer().serializeToString(svg));
  }
  const output=printShell($("product-title").value.trim(),src,$("product-note").value.trim(),$("paper").value,description);
  await output.decode();
  $("products").close();
  window.print();
 }catch(error){$("print-feedback").textContent=error.message??"The map could not be exported.";}
 finally{
  if(view&&ready){
   if(moved&&priorView)await view.goTo(priorView,{animate:false}).catch(()=>{});
   extent=previous;renderMap();
  }
  if(submit)submit.disabled=false;
 }
}

$("waterway").replaceChildren(option(ALL),...Object.keys(groups).map(g=>option(g)));
$("waterway").addEventListener("change",()=>{group=$("waterway").value;selected=null;datasets();reload(true)});
$("dataset").addEventListener("change",()=>{type=$("dataset").value;selected=null;reload()});
$("search").addEventListener("input",renderList);
$("add").addEventListener("click",()=>editRecord());
$("edit").addEventListener("click",()=>editRecord(selected));
$("fit").addEventListener("click",()=>fit(group===ALL?boundsCounty:fitBounds(shown.map(r=>r.geometry),.12,.045)??waterwayBounds(group)));
$("zoom-in").addEventListener("click",()=>zoom(.75));$("zoom-out").addEventListener("click",()=>zoom(1.33));
$("offline-map").addEventListener("keydown",mapPanning);
$("export").addEventListener("click",openProducts);
$("product-form").addEventListener("submit",produce);
$("product-area").addEventListener("change",()=>{const mode=$("product-area").value;$("product-title").value=mode==="record"&&selected?siteName(selected)+" · EWP":mode==="county"||group===ALL?"La Plata County EWP":group+" EWP";});
$("connect").addEventListener("click",()=>{writeSetup();$("settings").showModal();});
$("demo").addEventListener("click",useDemo);
$("settings-form").addEventListener("submit",async event=>{
 event.preventDefault();
 const form=new FormData(event.currentTarget);
 try{config=configuration(Object.fromEntries(form));setStorage("lpc-ewp-connection",config);await connect(true);}
 catch(error){$("connection-feedback").textContent=error.message;}
});
for(const button of document.querySelectorAll("[data-close]"))button.addEventListener("click",()=>{
 if(button.dataset.close==="editor")editing=null;
 $(button.dataset.close).close();
});
$("editor").addEventListener("cancel",()=>{if($("save").disabled)return;editing=null;});
$("draw").addEventListener("click",startDrawing);$("cancel-sketch").addEventListener("click",()=>endDrawing(false));$("finish").addEventListener("click",()=>endDrawing(true));
$("undo").addEventListener("click",()=>{if(!drawing)return;drawing.vertices.pop();sketchControls();renderMap();});
$("edit-form").addEventListener("submit",saveRecord);
$("edit-group").addEventListener("change",async()=>{
 if(!editing)return;
 const item=editing.opts.find(i=>i.key===$("edit-group").value);
 if(!item)return;
 const retained=Object.fromEntries(new FormData($("edit-form")));
 // Reach choices belong to the waterway being selected.
 delete retained.Reach_ID;
 try{if(live)await getLayer(item);editing.item=item;editing.geom=null;editing.dirty=false;formFields(item,null,retained);geometryState();}
 catch(error){$("save-feedback").textContent=error.message;$("edit-group").value=editing.item.key;}
});
window.addEventListener("afterprint",()=>{$("print-page").hidden=true;});
writeSetup();health();datasets();
fetch("./hydrography.json").then(response=>response.ok?response.json():[]).then(data=>{hydro=data;renderMap();}).catch(()=>{});
reload();
if(config)connect(false);
