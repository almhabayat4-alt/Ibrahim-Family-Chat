// Generate Wasool launcher resources under unique names so Android cannot resolve
// Capacitor's default launcher artwork by mistake.
const fs=require("node:fs");
const path=require("node:path");
const sharp=require("sharp");
const root=path.resolve(__dirname,"..");
const iconUrl="https://i.ibb.co/ycCzV7sx/image.png";
const res=path.join(root,"android/app/src/main/res");
const sizes={mdpi:48,hdpi:72,xhdpi:96,xxhdpi:144,xxxhdpi:192};
const iconName="wasool_launcher";
async function png(size,artwork){
  const fitted=await sharp(artwork).resize(Math.round(size*0.90),Math.round(size*0.90),{fit:"contain"}).png().toBuffer();
  return sharp({create:{width:size,height:size,channels:4,background:{r:6,g:19,b:41,alpha:1}}})
    .composite([{input:fitted,gravity:"center"}]).png().toBuffer();
}
async function adaptiveForeground(size,artwork){
  // Enlarge the complete logo while retaining a small margin inside the adaptive-icon safe area.
  const fitted=await sharp(artwork).resize(Math.round(size*0.68),Math.round(size*0.68),{fit:"contain"}).png().toBuffer();
  return sharp({create:{width:size,height:size,channels:4,background:{r:0,g:0,b:0,alpha:0}}})
    .composite([{input:fitted,gravity:"center"}]).png().toBuffer();
}
function setAttr(tag,name,value){
  const re=new RegExp("\\s"+name+"\\s*=\\s*"+'"'+'[^"]*'+'"');
  if(re.test(tag)) return tag.replace(re, " "+name+"="+String.fromCharCode(34)+value+String.fromCharCode(34));
  return tag.replace(/>$/, " "+name+"="+String.fromCharCode(34)+value+String.fromCharCode(34)+">");
}
(async()=>{
  const response=await fetch(iconUrl);
  if(!response.ok) throw new Error("Could not download replacement icon: HTTP "+response.status);
  const artwork=Buffer.from(await response.arrayBuffer());
  if(artwork.length<1000) throw new Error("Replacement icon download is unexpectedly small");
  console.log("Using replacement icon from "+iconUrl+" ("+artwork.length+" bytes)");
  for(const [density,size] of Object.entries(sizes)){
    const dir=path.join(res,"mipmap-"+density);
    fs.mkdirSync(dir,{recursive:true});
    const image=await png(size,artwork);
    fs.writeFileSync(path.join(dir,iconName+".png"),image);
    fs.writeFileSync(path.join(dir,iconName+"_round.png"),image);
  }
  const drawable=path.join(res,"drawable");
  fs.mkdirSync(drawable,{recursive:true});
  fs.writeFileSync(path.join(drawable,iconName+"_foreground.png"),await adaptiveForeground(432,artwork));
  const values=path.join(res,"values");
  fs.mkdirSync(values,{recursive:true});
  fs.writeFileSync(path.join(values,"wasool_launcher.xml"),'<resources><color name="wasool_launcher_background">#061329</color></resources>');
  const strings=path.join(values,"strings.xml");
  let stringsXml=fs.existsSync(strings)?fs.readFileSync(strings,"utf8"):"<resources>\\n</resources>\\n";
  if(/<string\\s+name=["']app_name["']/.test(stringsXml)){
    stringsXml=stringsXml.replace(/<string\\s+name=["']app_name["'][^>]*>[\\s\\S]*?<\\/string>/,'<string name="app_name">وصل للاتصالات</string>');
  } else {
    stringsXml=stringsXml.replace("</resources>",'  <string name="app_name">وصل للاتصالات</string>\\n</resources>');
  }
  fs.writeFileSync(strings,stringsXml);
  const manifest=path.join(root,"android/app/src/main/AndroidManifest.xml");
  let manifestXml=fs.readFileSync(manifest,"utf8");
  const appTag=manifestXml.match(/<application\\b[^>]*>/);
  if(!appTag) throw new Error("Android application tag not found");
  let next=setAttr(appTag[0],"android:label","@string/app_name");
  next=setAttr(next,"android:icon","@mipmap/"+iconName);
  next=setAttr(next,"android:roundIcon","@mipmap/"+iconName+"_round");
  manifestXml=manifestXml.replace(appTag[0],next);
  fs.writeFileSync(manifest,manifestXml);
  const adaptive=path.join(res,"mipmap-anydpi-v26");
  fs.mkdirSync(adaptive,{recursive:true});
  const adaptiveXml='<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android"><background android:drawable="@color/wasool_launcher_background"/><foreground android:drawable="@drawable/wasool_launcher_foreground"/></adaptive-icon>';
  fs.writeFileSync(path.join(adaptive,iconName+".xml"),adaptiveXml);
  fs.writeFileSync(path.join(adaptive,iconName+"_round.xml"),adaptiveXml);
  console.log("Generated enlarged custom Wasool launcher icons; AndroidManifest now references @mipmap/"+iconName+".");
})().catch(error=>{console.error(error);process.exit(1);});
