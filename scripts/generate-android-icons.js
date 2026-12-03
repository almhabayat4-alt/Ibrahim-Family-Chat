const fs=require("node:fs");
const path=require("node:path");
const sharp=require("sharp");
const root=path.resolve(__dirname,"..");
const svg=fs.readFileSync(path.join(root,"public/icon.svg"));
const res=path.join(root,"android/app/src/main/res");
const sizes={mdpi:48,hdpi:72,xhdpi:96,xxhdpi:144,xxxhdpi:192};
function setAttr(tag,name,value){
 const escaped=name.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
 const re=new RegExp("\\s"+escaped+"\\s*=\\s*\"[^\"]*\"");
 return re.test(tag)?tag.replace(re," "+name+"=\""+value+"\""):tag.replace(/\\s*\\/>$/, " "+name+"=\""+value+"\"/>").replace(/\\s*>$/, " "+name+"=\""+value+"\">");
}
(async()=>{
 for(const [density,size] of Object.entries(sizes)){
  const dir=path.join(res,"mipmap-"+density);fs.mkdirSync(dir,{recursive:true});
  const png=await sharp(svg,{density:384}).resize(size,size,{fit:"contain"}).png().toBuffer();
  fs.writeFileSync(path.join(dir,"ic_launcher.png"),png);
  fs.writeFileSync(path.join(dir,"ic_launcher_round.png"),png);
 }
 const drawable=path.join(res,"drawable");fs.mkdirSync(drawable,{recursive:true});
 await sharp(svg,{density:384}).resize(432,432,{fit:"contain"}).png().toFile(path.join(drawable,"ic_launcher_foreground.png"));
 const values=path.join(res,"values");fs.mkdirSync(values,{recursive:true});
 fs.writeFileSync(path.join(values,"wasool_icon.xml"),'<resources><color name="wasool_icon_background">#061329</color></resources>');
 const strings=path.join(values,"strings.xml");
 let xml=fs.existsSync(strings)?fs.readFileSync(strings,"utf8"):'<resources>\\n</resources>\\n';
 if(/<string\\s+name=["']app_name["']/.test(xml)) xml=xml.replace(/<string\\s+name=["']app_name["'][^>]*>[\\s\\S]*?<\\/string>/,'<string name="app_name">وصل للاتصالات</string>');
 else xml=xml.replace('</resources>','  <string name="app_name">وصل للاتصالات</string>\\n</resources>');
 fs.writeFileSync(strings,xml);
 const manifest=path.join(root,"android/app/src/main/AndroidManifest.xml");
 let manifestXml=fs.readFileSync(manifest,"utf8");
 const appTag=manifestXml.match(/<application\\b[^>]*>/);
 if(!appTag) throw new Error("Android application tag not found");
 let next=setAttr(appTag[0],"android:label","@string/app_name");
 next=setAttr(next,"android:icon","@mipmap/ic_launcher");
 next=setAttr(next,"android:roundIcon","@mipmap/ic_launcher_round");
 manifestXml=manifestXml.replace(appTag[0],next);
 fs.writeFileSync(manifest,manifestXml);
 const adaptive=path.join(res,"mipmap-anydpi-v26");fs.mkdirSync(adaptive,{recursive:true});
 const adaptiveXml='<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android"><background android:drawable="@color/wasool_icon_background"/><foreground android:drawable="@drawable/ic_launcher_foreground"/></adaptive-icon>';
 fs.writeFileSync(path.join(adaptive,"ic_launcher.xml"),adaptiveXml);
 fs.writeFileSync(path.join(adaptive,"ic_launcher_round.xml"),adaptiveXml);
 console.log("Generated supplied Wasl launcher artwork and explicitly set app label/icon.");
})().catch(error=>{console.error(error);process.exit(1);});
