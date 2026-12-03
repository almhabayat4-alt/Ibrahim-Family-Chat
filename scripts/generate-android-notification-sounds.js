"use strict";
const fs = require("node:fs");
const path = require("node:path");
const output = path.join("android", "app", "src", "main", "res", "raw");
fs.mkdirSync(output, { recursive: true });
function writeTone(filename, notes, totalSeconds, volume = 0.22) {
  const sampleRate = 22050, sampleCount = Math.floor(sampleRate * totalSeconds);
  const data = Buffer.alloc(sampleCount * 2);
  for (let i = 0; i < sampleCount; i++) {
    const t = i / sampleRate; let cursor = 0;
    for (const note of notes) {
      if (t >= cursor && t < cursor + note.duration) {
        const local = t - cursor, edge = Math.min(1, local / 0.018, (note.duration - local) / 0.035);
        const wave = Math.sin(2 * Math.PI * note.frequency * local) + 0.22 * Math.sin(4 * Math.PI * note.frequency * local);
        data.writeInt16LE(Math.max(-1, Math.min(1, wave * volume * Math.max(0,edge))) * 32767, i * 2);
        break;
      }
      cursor += note.duration;
    }
  }
  const header = Buffer.alloc(44);
  header.write("RIFF",0);header.writeUInt32LE(36+data.length,4);header.write("WAVE",8);header.write("fmt ",12);
  header.writeUInt32LE(16,16);header.writeUInt16LE(1,20);header.writeUInt16LE(1,22);header.writeUInt32LE(sampleRate,24);
  header.writeUInt32LE(sampleRate*2,28);header.writeUInt16LE(2,32);header.writeUInt16LE(16,34);header.write("data",36);header.writeUInt32LE(data.length,40);
  fs.writeFileSync(path.join(output,filename),Buffer.concat([header,data]));
  console.log("Generated",filename,"duration",totalSeconds,"seconds");
}
const callSets={
 classic:[523,659,784,659,587,698,880,698,587,784],
 royal:[392,523,659,784,659,523,440,587,698,880],
 digital:[880,660,990,740,880,660,990,740,1047,784],
 bell:[784,988,1175,988,880,1047,1319,1047,988,1175],
 pulse:[440,440,587,587,440,440,659,659,523,659],
 soft:[392,494,587,494,392,494,659,587,440,587],
 arcade:[659,784,988,784,659,523,659,784,988,1175],
 rise:[392,440,494,587,659,784,880,1047,1175,1319]
};
const messageSets={
 pop:[880,1175,1568],soft:[523,659],double:[784,0,784],bell:[988,784,0],
 spark:[1047,1319,1568],drop:[659,523],marimba:[587,784,988],digital:[1175,880,1175]
};
function makeNotes(frequencies,duration,gap=0.035){const notes=[];frequencies.forEach((frequency,index)=>{notes.push({frequency,duration});if(gap&&index<frequencies.length-1)notes.push({frequency:0,duration:gap});});return notes;}
for(const [name,frequencies] of Object.entries(callSets)){const notes=makeNotes(frequencies,0.25,0.045);notes.push({frequency:0,duration:0.35});const seconds=notes.reduce((sum,n)=>sum+n.duration,0);writeTone("wasool_call_"+name+".wav",notes,seconds,0.23);}
for(const [name,frequencies] of Object.entries(messageSets)){const notes=makeNotes(frequencies,0.12,0.035);const seconds=notes.reduce((sum,n)=>sum+n.duration,0);writeTone("wasool_message_"+name+".wav",notes,seconds,0.18);}
// Keep legacy channel assets available for already-installed app versions.
writeTone("wasool_call.wav",makeNotes(callSets.classic,0.25,0.045),3.0,0.23);
writeTone("wasool_message.wav",makeNotes(messageSets.pop,0.12,0.035),0.48,0.18);
