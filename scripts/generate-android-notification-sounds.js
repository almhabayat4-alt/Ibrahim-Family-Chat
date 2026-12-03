"use strict";
const fs = require("node:fs");
const path = require("node:path");

const output = path.join("android", "app", "src", "main", "res", "raw");
fs.mkdirSync(output, { recursive: true });

function writeTone(filename, notes, totalSeconds, volume = 0.22) {
  const sampleRate = 22050;
  const sampleCount = Math.floor(sampleRate * totalSeconds);
  const data = Buffer.alloc(sampleCount * 2);
  const segments = notes.reduce((sum, note) => sum + note.duration, 0);
  for (let i = 0; i < sampleCount; i++) {
    const t = i / sampleRate;
    let cursor = 0;
    let frequency = 0;
    for (const note of notes) {
      if (t >= cursor && t < cursor + note.duration) {
        frequency = note.frequency;
        const local = t - cursor;
        const edge = Math.min(1, local / 0.018, (note.duration - local) / 0.035);
        const envelope = Math.max(0, edge);
        const wave = Math.sin(2 * Math.PI * frequency * local)
          + 0.22 * Math.sin(4 * Math.PI * frequency * local);
        data.writeInt16LE(Math.max(-1, Math.min(1, wave * volume * envelope)) * 32767, i * 2);
        break;
      }
      cursor += note.duration;
    }
  }
  const header = Buffer.alloc(44);
  header.write("RIFF", 0); header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8); header.write("fmt ", 12);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22); header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28); header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34); header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  fs.writeFileSync(path.join(output, filename), Buffer.concat([header, data]));
  console.log("Generated", filename, "duration", totalSeconds, "seconds");
}

writeTone("wasool_message.wav", [
  { frequency: 880, duration: 0.10 }, { frequency: 1175, duration: 0.13 },
  { frequency: 1568, duration: 0.20 }
], 0.48, 0.18);

writeTone("wasool_call.wav", [
  { frequency: 523, duration: 0.20 }, { frequency: 659, duration: 0.20 },
  { frequency: 784, duration: 0.28 }, { frequency: 659, duration: 0.20 },
  { frequency: 523, duration: 0.24 }, { frequency: 0, duration: 0.28 },
  { frequency: 523, duration: 0.20 }, { frequency: 659, duration: 0.20 },
  { frequency: 784, duration: 0.28 }
], 2.10, 0.24);
