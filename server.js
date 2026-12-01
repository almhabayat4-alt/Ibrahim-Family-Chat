  "use strict";

// ============================================================
// Ibrahim Plus Family | Server
// Node.js 20+ | Express | PostgreSQL | Socket.IO
// Cloudinary | LiveKit
// ============================================================

const express = require("express");
const http = require("http");
const cors = require("cors");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const { Pool } = require("pg");
const { Server } = require("socket.io");
const multer = require("multer");
const cloudinary = require("cloudinary").v2;
const { AccessToken } = require("livekit-server-sdk");
const webpush = require("web-push");
const crypto = require("crypto");
const path = require("path");

const app = express();
const server = http.createServer(app);

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET;

if (!JWT_SECRET || JWT_SECRET.length < 32) {
  console.error("ERROR: JWT_SECRET must be configured and at least 32 characters.");
  process.exit(1);
}

if (!process.env.DATABASE_URL) {
  console.error("ERROR: DATABASE_URL is missing.");
  process.exit(1);
}

// ============================================================
// DATABASE
// ============================================================

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL.includes("localhost")
    ? false
    : { rejectUnauthorized: false },
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
});

pool.on("error", (err) => {
  console.error("PostgreSQL pool error:", err.message);
});

// ============================================================
// CORS
// ============================================================

const allowedOrigins = process.env.CLIENT_ORIGIN
  ? process.env.CLIENT_ORIGIN.split(",").map(v => v.trim()).filter(Boolean)
  : null;

app.use(cors({
  origin(origin, callback) {
    if (!origin || !allowedOrigins || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    return callback(new Error("Origin not allowed by CORS"));
  },
  credentials: true,
}));

app.use(express.json({ limit: "8mb" }));
app.use(express.urlencoded({ extended: true }));

// ============================================================
// SOCKET.IO
// ============================================================

const io = new Server(server, {
  maxHttpBufferSize: 6 * 1024 * 1024,
  cors: {
    origin: allowedOrigins || true,
    methods: ["GET", "POST", "PATCH", "DELETE"],
    credentials: true,
  },
});

// ============================================================
// CLOUDINARY
// ============================================================

const cloudinaryReady = Boolean(
  process.env.CLOUDINARY_CLOUD_NAME &&
  process.env.CLOUDINARY_API_KEY &&
  process.env.CLOUDINARY_API_SECRET
);

if (cloudinaryReady) {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
  });
}

// ============================================================
// UTILITIES
// ============================================================

const isUuid = (value) => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

function createToken(user) {
  return jwt.sign(
    { userId: user.id, username: user.username },
    JWT_SECRET,
    { expiresIn: "30d" }
  );
}

function safeUser(user) {
  if (!user) return null;

  return {
    id: user.id,
    username: user.username,
    userNumber: user.user_number || null,
    hasPassword: Boolean(user.password_hash || user.password),
    avatar: user.avatar || null,
    background: user.background || null,
    bio: user.bio || "",
    privateEnabled: user.private_enabled !== false,
    allowMessages: user.allow_messages !== false,
    messagePrivacy: user.message_privacy || "friends",
    online: Boolean(user.online),
    createdAt: user.created_at,
  };
}

function publicMessage(row) {
  return {
    id: row.id,
    senderId: row.sender_id,
    senderName: row.sender_name,
    senderAvatar: row.sender_avatar || null,
    message: row.message || "",
    mediaUrl: row.media_url || null,
    mediaPublicId: row.media_public_id || null,
    mediaType: row.media_type || null,
    createdAt: row.created_at,
  };
}

function privateMessage(row) {
  return {
    id: row.id,
    senderId: row.sender_id,
    senderName: row.sender_name,
    senderAvatar: row.sender_avatar || null,
    receiverId: row.receiver_id,
    message: row.message || "",
    mediaUrl: row.media_url || null,
    mediaPublicId: row.media_public_id || null,
    mediaType: row.media_type || null,
    createdAt: row.created_at,
  };
}

function validUsername(name) {
  return (
    typeof name === "string" &&
    name.trim().length >= 3 &&
    name.trim().length <= 24 &&
    /^[\p{L}\p{N}_ ]+$/u.test(name.trim())
  );
}

function validMessage(message) {
  return typeof message === "string" && message.length <= 5000;
}

function normalizeMessage(value) {
  return typeof value === "string" ? value.trim() : "";
}

function validMediaUrl(url) {
  if (!url) return true;
  if (typeof url !== "string" || url.length > 5 * 1024 * 1024) return false;
  if (/^data:image\/(?:jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(url)) return true;

  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

async function getUserById(id) {
  const result = await pool.query(
    "SELECT * FROM users WHERE id = $1",
    [id]
  );
  return result.rows[0] || null;
}

async function getUserByName(username) {
  const result = await pool.query(
    "SELECT * FROM users WHERE LOWER(username) = LOWER($1)",
    [username]
  );
  return result.rows[0] || null;
}

async function createUniqueUserNumber() {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const number = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
    const exists = await pool.query("SELECT 1 FROM users WHERE user_number = $1 LIMIT 1", [number]);
    if (!exists.rowCount) return number;
  }
  throw new Error("تعذر إنشاء رقم عضوية فريد");
}

async function areFriends(a, b) {
  const result = await pool.query(
    `SELECT 1 FROM friendships
     WHERE status = 'accepted'
       AND ((requester_id = $1 AND addressee_id = $2)
         OR (requester_id = $2 AND addressee_id = $1))
     LIMIT 1`,
    [a, b]
  );
  return result.rowCount > 0;
}

async function isBlocked(a, b) {
  const result = await pool.query(
    `SELECT 1 FROM blocks
     WHERE (blocker_id = $1 AND blocked_id = $2)
        OR (blocker_id = $2 AND blocked_id = $1)
     LIMIT 1`,
    [a, b]
  );
  return result.rowCount > 0;
}

async function canMessage(senderId, receiverId) {
  const receiver = await getUserById(receiverId);

  if (!receiver) return false;
  if (!receiver.private_enabled) return false;
  if (!receiver.allow_messages) return false;
  if (await isBlocked(senderId, receiverId)) return false;

  if (receiver.message_privacy === "everyone") {
    return true;
  }

  if (receiver.message_privacy === "friends") {
    return await areFriends(senderId, receiverId);
  }

  return false;
}

function callRoomName(userA, userB) {
  return `private-${[String(userA), String(userB)].sort().join("-")}`;
}

// ============================================================
// DATABASE INITIALIZATION & MIGRATIONS
// ============================================================

async function initDatabase() {
  // Add compatibility fields to the existing UUID-based database.
  // Existing users, friendships, blocks and messages are preserved.
  await pool.query(`
    ALTER TABLE users
      ALTER COLUMN id SET DEFAULT gen_random_uuid(),
      ADD COLUMN IF NOT EXISTS password_hash TEXT,
      ADD COLUMN IF NOT EXISTS user_number VARCHAR(8),
      ADD COLUMN IF NOT EXISTS background TEXT,
      ADD COLUMN IF NOT EXISTS bio TEXT,
      ADD COLUMN IF NOT EXISTS allow_messages BOOLEAN NOT NULL DEFAULT TRUE,
      ADD COLUMN IF NOT EXISTS message_privacy VARCHAR(20) NOT NULL DEFAULT 'everyone',
      ADD COLUMN IF NOT EXISTS online BOOLEAN NOT NULL DEFAULT FALSE;

    UPDATE users
      SET password_hash = COALESCE(password_hash, password)
      WHERE password_hash IS NULL AND password IS NOT NULL;

    UPDATE users
      SET background = profile_background
      WHERE background IS NULL AND profile_background IS NOT NULL;

    UPDATE users
      SET message_privacy = CASE
        WHEN private_mode = 'friends' THEN 'friends'
        ELSE 'everyone'
      END;

    ALTER TABLE friendships
      ADD COLUMN IF NOT EXISTS status VARCHAR(20) DEFAULT 'pending';
    UPDATE friendships SET status = 'pending' WHERE status IS NULL;

    ALTER TABLE messages
      ADD COLUMN IF NOT EXISTS room VARCHAR(100),
      ADD COLUMN IF NOT EXISTS media_public_id TEXT,
      ADD COLUMN IF NOT EXISTS media_type VARCHAR(20);

    DO $body$
    DECLARE
      member RECORD;
      candidate TEXT;
    BEGIN
      FOR member IN
        SELECT id FROM users
        WHERE user_number IS NULL OR user_number !~ '^[0-9]{6}$'
      LOOP
        LOOP
          candidate := LPAD((FLOOR(RANDOM() * 1000000))::BIGINT::TEXT, 6, '0');
          EXIT WHEN NOT EXISTS (SELECT 1 FROM users WHERE user_number = candidate);
        END LOOP;
        UPDATE users SET user_number = candidate WHERE id = member.id;
      END LOOP;
    END $body$;

    CREATE UNIQUE INDEX IF NOT EXISTS users_user_number_uidx ON users(user_number);

    CREATE TABLE IF NOT EXISTS push_config (
      id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id = TRUE),
      public_key TEXT NOT NULL,
      private_key TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      endpoint TEXT NOT NULL UNIQUE,
      subscription JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS pending_calls (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      caller_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      receiver_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      call_type VARCHAR(10) NOT NULL DEFAULT 'audio',
      status VARCHAR(20) NOT NULL DEFAULT 'pending',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '90 seconds')
    );
    CREATE INDEX IF NOT EXISTS pending_calls_receiver_idx ON pending_calls(receiver_id, status, expires_at);
    CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx ON push_subscriptions(user_id);

    CREATE INDEX IF NOT EXISTS messages_created_idx ON messages(created_at DESC);
    CREATE INDEX IF NOT EXISTS messages_sender_idx ON messages(sender_id);
    CREATE INDEX IF NOT EXISTS messages_receiver_idx ON messages(receiver_id);
    CREATE INDEX IF NOT EXISTS friendships_receiver_idx ON friendships(addressee_id, status);
    CREATE INDEX IF NOT EXISTS friendships_requester_idx ON friendships(requester_id, status);
    CREATE INDEX IF NOT EXISTS blocks_blocker_idx ON blocks(blocker_id);
  `);
  console.log("Database initialized/migrated with existing UUID schema.");
}

// ============================================================
// ONLINE USERS
// ============================================================

const onlineUsers = new Map();

function markOnline(userId, socketId) {
  if (!onlineUsers.has(userId)) {
    onlineUsers.set(userId, new Set());
  }
  onlineUsers.get(userId).add(socketId);
}

function markOffline(userId, socketId) {
  const sockets = onlineUsers.get(userId);
  if (!sockets) return;

  sockets.delete(socketId);

  if (sockets.size === 0) {
    onlineUsers.delete(userId);
  }
}

function isOnline(userId) {
  return onlineUsers.has(String(userId));
}

// ============================================================
// AUTHENTICATION
// ============================================================

async function authMiddleware(req, res, next) {
  try {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ")
      ? header.slice(7)
      : req.headers.token;

    if (!token) {
      return res.status(401).json({ error: "يلزم تسجيل الدخول" });
    }

    const decoded = jwt.verify(token, JWT_SECRET);
    const user = await getUserById(decoded.userId);

    if (!user) {
      return res.status(401).json({ error: "الحساب غير موجود" });
    }

    req.user = user;
    next();
  } catch {
    return res.status(401).json({ error: "جلسة الدخول غير صالحة" });
  }
}

// ============================================================
// SOCKET AUTH
// ============================================================

io.use(async (socket, next) => {
  try {
    const token = socket.handshake.auth?.token;

    if (!token) return next(new Error("Authentication required"));

    const decoded = jwt.verify(token, JWT_SECRET);
    const user = await getUserById(decoded.userId);

    if (!user) return next(new Error("User not found"));

    socket.user = user;
    next();
  } catch {
    next(new Error("Invalid token"));
  }
});

// ============================================================
// SOCKET EVENTS
// ============================================================

const generalPresence = new Map();
let councilGame = null;
const councilQuiz = [
 {question:"كم عدد أيام الأسبوع؟",options:["5","7","10"],answer:1},
 {question:"ما عاصمة المملكة العربية السعودية؟",options:["جدة","الرياض","مكة"],answer:1},
 {question:"كم عدد ألوان قوس قزح؟",options:["5","6","7"],answer:2},
 {question:"أي كوكب يُعرف بالكوكب الأحمر؟",options:["المريخ","الزهرة","زحل"],answer:0}
];
function publicCouncilGame(){if(!councilGame)return null;const {answer,target,...visible}=councilGame;return visible;}

io.on("connection", (socket) => {
  const user = socket.user;
  const userId = String(user.id);

  markOnline(userId, socket.id);

  socket.join(`user:${userId}`);
  socket.join("family:general");

  socket.on("general:presence:join", () => {
    generalPresence.set(userId, { userId, username: user.username, avatar: user.avatar || null });
    io.to("family:general").emit("general:presence:update", Array.from(generalPresence.values()));
  });

  socket.on("general:presence:leave", () => {
    generalPresence.delete(userId);
    io.to("family:general").emit("general:presence:update", Array.from(generalPresence.values()));
  });

  socket.on("council:game:get",()=>socket.emit("council:game:state",publicCouncilGame()));
  socket.on("council:game:start",(payload={},callback)=>{
    const type=payload.type==="quiz"?"quiz":"number";
    if(type==="quiz"){
      const q=councilQuiz[Math.floor(Math.random()*councilQuiz.length)];
      councilGame={type,question:q.question,options:q.options,answer:q.answer,startedBy:userId,startedByName:user.username,winner:null,status:"playing"};
    }else{
      councilGame={type,question:"خمن رقمًا من 1 إلى 20",target:Math.floor(Math.random()*20)+1,startedBy:userId,startedByName:user.username,winner:null,status:"playing",guesses:0};
    }
    io.to("family:general").emit("council:game:state",publicCouncilGame());callback?.({success:true});
  });
  socket.on("council:game:answer",(payload={},callback)=>{
    if(!councilGame||councilGame.status!=="playing")return callback?.({success:false,error:"ما فيه لعبة شغالة الآن"});
    let correct=false;
    if(councilGame.type==="quiz"){const choice=Number(payload.choice);correct=Number.isInteger(choice)&&choice===councilGame.answer;}
    else{
      const guess=Number(payload.guess);
      if(!Number.isInteger(guess)||guess<1||guess>20)return callback?.({success:false,error:"اختر رقمًا من 1 إلى 20"});
      councilGame.guesses+=1;correct=guess===councilGame.target;
    }
    if(correct){councilGame.status="finished";councilGame.winner={id:userId,name:user.username};}
    io.to("family:general").emit("council:game:state",publicCouncilGame());
    callback?.({success:true,correct,hint:councilGame.type==="number"&&!correct?(Number(payload.guess)<councilGame.target?"الرقم أكبر":"الرقم أصغر"):null});
  });

  socket.emit("socket:ready", {
    user: safeUser(user),
  });

  io.emit("members:online", {
    userId,
    online: true,
  });

  // ----------------------------------------------------------
  // PUBLIC MESSAGE
  // ----------------------------------------------------------

  socket.on("family:message", async (payload = {}, callback) => {
    try {
      const message = normalizeMessage(payload.message);
      const mediaUrl = payload.mediaUrl || null;
      const mediaPublicId = payload.mediaPublicId || null;
      const mediaType = payload.mediaType || null;

      if (!validMessage(message)) {
        return callback?.({ success: false, error: "الرسالة طويلة" });
      }

      if (!message && !mediaUrl) {
        return callback?.({ success: false, error: "الرسالة فارغة" });
      }

      if (!validMediaUrl(mediaUrl)) {
        return callback?.({ success: false, error: "رابط وسائط غير صالح" });
      }

      const result = await pool.query(
        `INSERT INTO messages
         (sender_id, receiver_id, room, message, media_url, media_public_id, media_type)
         VALUES ($1, NULL, 'family-general', $2, $3, $4, $5)
         RETURNING *`,
        [userId, message || null, mediaUrl, mediaPublicId, mediaType]
      );

      const row = result.rows[0];

      const outgoing = {
        id: row.id,
        senderId: userId,
        senderName: user.username,
        senderAvatar: user.avatar,
        message: row.message,
        mediaUrl: row.media_url,
        mediaPublicId: row.media_public_id,
        mediaType: row.media_type,
        createdAt: row.created_at,
      };

      io.to("family:general").emit("family:new-message", outgoing);
      callback?.({ success: true, message: outgoing });
    } catch (err) {
      console.error("Public message:", err.message);
      callback?.({ success: false, error: "تعذر إرسال الرسالة" });
    }
  });

  // ----------------------------------------------------------
  // PRIVATE MESSAGE
  // ----------------------------------------------------------

  socket.on("private:message", async (payload = {}, callback) => {
    try {
      const receiverId = String(payload.receiverId || "");
      const message = normalizeMessage(payload.message);
      const mediaUrl = payload.mediaUrl || null;
      const mediaPublicId = payload.mediaPublicId || null;
      const mediaType = payload.mediaType || null;

      if (!isUuid(receiverId) || receiverId === userId) {
        return callback?.({ success: false, error: "مستلم غير صالح" });
      }

      if (!validMessage(message)) {
        return callback?.({ success: false, error: "الرسالة طويلة" });
      }

      if (!message && !mediaUrl) {
        return callback?.({ success: false, error: "الرسالة فارغة" });
      }

      if (!validMediaUrl(mediaUrl)) {
        return callback?.({ success: false, error: "رابط الوسائط غير صالح" });
      }

      if (!(await canMessage(userId, receiverId))) {
        return callback?.({
          success: false,
          error: "المستخدم لا يستقبل الرسائل أو إعدادات الخصوصية تمنع ذلك",
        });
      }

      const result = await pool.query(
        `INSERT INTO messages
         (sender_id, receiver_id, message, media_url, media_public_id, media_type)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [userId, receiverId, message || null, mediaUrl, mediaPublicId, mediaType]
      );

      const row = result.rows[0];

      const outgoing = {
        id: row.id,
        senderId: userId,
        senderName: user.username,
        senderAvatar: user.avatar,
        receiverId,
        message: row.message,
        mediaUrl: row.media_url,
        mediaPublicId: row.media_public_id,
        mediaType: row.media_type,
        createdAt: row.created_at,
      };

      io.to(`user:${userId}`).emit("private:new-message", outgoing);
      io.to(`user:${receiverId}`).emit("private:new-message", outgoing);

      callback?.({ success: true, message: outgoing });
    } catch (err) {
      console.error("Private message:", err.message);
      callback?.({ success: false, error: "تعذر إرسال الرسالة" });
    }
  });

  // ----------------------------------------------------------
  // TYPING
  // ----------------------------------------------------------

  socket.on("typing", (payload = {}) => {
    const receiverId = String(payload.receiverId || "");
    if (!receiverId) return;

    io.to(`user:${receiverId}`).emit("typing", {
      userId,
      username: user.username,
    });
  });

  // ----------------------------------------------------------
  // CALL INVITE
  // ----------------------------------------------------------

  socket.on("call:invite", async (payload = {}, callback) => {
    try {
      const receiverId = String(payload.receiverId || "");
      const callType = payload.callType === "video" ? "video" : "audio";

      if (!isUuid(receiverId) || receiverId === userId) {
        return callback?.({ success: false, error: "مستخدم غير صالح" });
      }

      if (!(await areFriends(userId, receiverId))) {
        return callback?.({ success: false, error: "المكالمات للأصدقاء فقط" });
      }

      if (!livekitConfigured()) {
        return callback?.({ success: false, error: "خدمة المكالمات غير مهيأة على الخادم" });
      }

      if (await isBlocked(userId, receiverId)) {
        return callback?.({ success: false, error: "الاتصال غير متاح" });
      }

      const roomName = callRoomName(userId, receiverId);
      const subscriptions = await pool.query("SELECT id, subscription FROM push_subscriptions WHERE user_id = $1",[receiverId]);
      const online = isOnline(receiverId);
      if (!online && !subscriptions.rowCount) return callback?.({success:false,error:"العضو غير متصل ولم يفعّل إشعارات المكالمات على جهازه"});
      // Push is sent even while Socket.IO still considers the mobile app online.
      let callId=null,pushDelivered=false;
      if(subscriptions.rowCount){
        const pending=await pool.query(`INSERT INTO pending_calls(caller_id,receiver_id,call_type) VALUES ($1,$2,$3) RETURNING id`,[userId,receiverId,callType]);
        callId=pending.rows[0].id;
        const payload=JSON.stringify({title:"مكالمة واردة — اتصالات إبراهيم الدولية",body:user.username+(callType==="video"?" يتصل بك فيديو":" يتصل بك صوتياً"),callId,callerName:user.username,callType});
        const deliveries=await Promise.allSettled(subscriptions.rows.map(async row=>{try{await webpush.sendNotification(row.subscription,payload,{TTL:120,urgency:"high"});return true;}catch(error){if(error.statusCode===404||error.statusCode===410)await pool.query("DELETE FROM push_subscriptions WHERE id=$1",[row.id]);throw error;}}));
        pushDelivered=deliveries.some(result=>result.status==="fulfilled");
        if(!pushDelivered){await pool.query("DELETE FROM pending_calls WHERE id=$1",[callId]);callId=null;if(!online)return callback?.({success:false,error:"تعذر إرسال إشعار المكالمة إلى جهاز العضو"});}
      }
      if(online)io.to(`user:${receiverId}`).emit("call:incoming",{callerId:userId,callerName:user.username,callerAvatar:user.avatar||null,callType,roomName,callId});
      callback?.({success:true,roomName,pending:!online,pushDelivered});
    } catch (err) {
      console.error("Call invite:", err.message);
      callback?.({ success: false, error: "تعذر بدء المكالمة" });
    }
  });

  socket.on("call:accept", (payload = {}) => {
    const callerId = String(payload.callerId || "");
    if (!isUuid(callerId)) return;

    io.to(`user:${callerId}`).emit("call:accepted", { userId });
    io.to(`user:${userId}`).emit("call:accepted", { userId: callerId });
  });

  socket.on("call:reject", (payload = {}) => {
    const callerId = String(payload.callerId || "");
    if (!callerId) return;

    io.to(`user:${callerId}`).emit("call:rejected", { userId });
  });

  socket.on("call:end", (payload = {}) => {
    const peerId = String(payload.peerId || "");
    if (!isUuid(peerId)) return;

    io.to(`user:${peerId}`).emit("call:ended", { userId });
  });

  // ----------------------------------------------------------
  // DISCONNECT
  // ----------------------------------------------------------

  socket.on("disconnect", () => {
    generalPresence.delete(userId);
    io.to("family:general").emit("general:presence:update", Array.from(generalPresence.values()));
    markOffline(userId, socket.id);

    if (!isOnline(userId)) {
      io.emit("members:online", {
        userId,
        online: false,
      });
    }
  });
});

// ============================================================
// LOGIN / JOIN
// ============================================================

app.post("/api/register", async (req, res) => {
  try {
    const username = String(req.body.username || "").trim();
    const password = String(req.body.password || "");
    if (!validUsername(username)) return res.status(400).json({ error: "اسم المستخدم يجب أن يكون من 3 إلى 24 حرفًا" });
    if (password.length < 8 || password.length > 200) return res.status(400).json({ error: "كلمة المرور يجب ألا تقل عن 8 أحرف" });
    const passwordHash = await bcrypt.hash(password, 12);
    const userNumber = await createUniqueUserNumber();
    const result = await pool.query(
      `INSERT INTO users(username, password, password_hash, user_number)
       VALUES ($1, $2, $2, $3) RETURNING *`,
      [username, passwordHash, userNumber]
    );
    const user = result.rows[0];
    return res.status(201).json({ success: true, token: createToken(user), user: safeUser(user) });
  } catch (err) {
    if (err.code === "23505") return res.status(409).json({ error: "اسم المستخدم مستخدم مسبقًا" });
    console.error("Register:", err.message);
    return res.status(500).json({ error: "تعذر إنشاء الحساب" });
  }
});

app.post("/api/login", async (req, res) => {
  try {
    const username = String(req.body.username || "").trim();
    const password = String(req.body.password || "");
    const user = await getUserByName(username);
    const storedHash = user?.password_hash || user?.password;
    if (!user || !storedHash || !(await bcrypt.compare(password, storedHash))) {
      return res.status(401).json({ error: "اسم المستخدم أو كلمة المرور غير صحيحة" });
    }
    return res.json({ success: true, token: createToken(user), user: safeUser(user) });
  } catch (err) {
    console.error("Login:", err.message);
    return res.status(500).json({ error: "تعذر تسجيل الدخول" });
  }
});

app.post("/api/join", (req, res) => {
  return res.status(410).json({
    error: "تسجيل الدخول بالاسم فقط لم يعد متاحاً. استخدم اسم المستخدم وكلمة المرور."
  });
});

app.patch("/api/account/password", authMiddleware, async (req, res) => {
  try {
    const currentPassword = String(req.body.currentPassword || "");
    const newPassword = String(req.body.newPassword || "");
    const confirmPassword = String(req.body.confirmPassword || "");

    if (newPassword.length < 8 || newPassword.length > 200) {
      return res.status(400).json({ error: "كلمة المرور الجديدة يجب أن تكون 8 أحرف على الأقل" });
    }
    if (newPassword !== confirmPassword) {
      return res.status(400).json({ error: "تأكيد كلمة المرور غير مطابق" });
    }

    const storedHash = req.user.password_hash || req.user.password;
    if (storedHash && !(await bcrypt.compare(currentPassword, storedHash))) {
      return res.status(401).json({ error: "كلمة المرور الحالية غير صحيحة" });
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);
    const result = await pool.query(
      "UPDATE users SET password = $2, password_hash = $2 WHERE id = $1 RETURNING *",
      [req.user.id, passwordHash]
    );
    return res.json({ success: true, user: safeUser(result.rows[0]) });
  } catch (err) {
    console.error("Password update:", err.message);
    return res.status(500).json({ error: "تعذر تحديث كلمة المرور" });
  }
});

// ============================================================
// CURRENT USER
// ============================================================

app.get("/api/me", authMiddleware, (req, res) => {
  res.json(safeUser(req.user));
});

app.get("/api/members/by-number/:number", authMiddleware, async (req, res) => {
  try {
    const number = String(req.params.number || "").trim().toUpperCase().replace(/^LV-/, "");
    if (!/^\d{6}$/.test(number)) {
      return res.status(400).json({ error: "اكتب رمز العضوية بالشكل LV-123456" });
    }
    const result = await pool.query(
      "SELECT * FROM users WHERE user_number = $1 AND id <> $2 LIMIT 1",
      [number, req.user.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: "ما لقينا عضواً بهذا الرقم" });
    return res.json({ ...safeUser(result.rows[0]), online: isOnline(result.rows[0].id) });
  } catch (err) {
    console.error("Member number search:", err.message);
    return res.status(500).json({ error: "تعذر البحث عن رقم العضوية" });
  }
});

app.post("/api/friends/add-by-number", authMiddleware, async (req, res) => {
  try {
    const number = String(req.body.userNumber || "").trim().toUpperCase().replace(/^LV-/, "");
    if (!/^\d{6}$/.test(number)) {
      return res.status(400).json({ error: "رمز العضوية غير صحيح" });
    }
    const targetResult = await pool.query("SELECT * FROM users WHERE user_number = $1 LIMIT 1", [number]);
    const target = targetResult.rows[0];
    if (!target || String(target.id) === String(req.user.id)) {
      return res.status(404).json({ error: "ما لقينا عضواً بهذا الرقم" });
    }
    if (await isBlocked(req.user.id, target.id)) {
      return res.status(403).json({ error: "لا يمكن إضافة هذا العضو" });
    }
    const existing = await pool.query(
      `SELECT id, status FROM friendships
       WHERE (requester_id = $1 AND addressee_id = $2)
          OR (requester_id = $2 AND addressee_id = $1)
       LIMIT 1`,
      [req.user.id, target.id]
    );
    if (existing.rowCount) {
      await pool.query("UPDATE friendships SET status = 'accepted' WHERE id = $1", [existing.rows[0].id]);
    } else {
      await pool.query(
        "INSERT INTO friendships(requester_id, addressee_id, status) VALUES ($1, $2, 'accepted')",
        [req.user.id, target.id]
      );
    }
    io.to(`user:${target.id}`).emit("friend:request:response", { userId: req.user.id, accepted: true });
    return res.json({ success: true, friend: { ...safeUser(target), online: isOnline(target.id) } });
  } catch (err) {
    console.error("Add friend by number:", err.message);
    return res.status(500).json({ error: "تعذرت إضافة العضو" });
  }
});

// ============================================================
// MEMBERS
// ============================================================

app.get("/api/members", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT * FROM users
       WHERE id <> $1
       ORDER BY username ASC`,
      [req.user.id]
    );

    res.json(
      result.rows.map(user => ({
        ...safeUser(user),
        online: isOnline(user.id),
      }))
    );
  } catch (err) {
    console.error("Members:", err.message);
    res.status(500).json({ error: "تعذر تحميل الأعضاء" });
  }
});

// ============================================================
// PROFILE
// ============================================================

app.patch("/api/profile", authMiddleware, async (req, res) => {
  try {
    const avatar = req.body.avatar;
    const background = req.body.background;
    const bio = req.body.bio;
    if (bio !== undefined && (typeof bio !== "string" || bio.length > 280)) {
      return res.status(400).json({ error: "الوصف يجب ألا يتجاوز 280 حرفًا" });
    }

    const result = await pool.query(
      `UPDATE users
       SET avatar = CASE
             WHEN $2::boolean THEN $3
             ELSE avatar
           END,
           background = CASE
             WHEN $4::boolean THEN $5
             ELSE background
           END,
           bio = CASE
             WHEN $6::boolean THEN $7
             ELSE bio
           END
       WHERE id = $1
       RETURNING *`,
      [
        req.user.id,
        avatar !== undefined,
        avatar ?? null,
        background !== undefined,
        background ?? null,
        bio !== undefined,
        bio ?? null,
      ]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    console.error("Profile:", err.message);
    res.status(500).json({ error: "تعذر تحديث الملف الشخصي" });
  }
});

app.delete("/api/profile/avatar", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `UPDATE users SET avatar = NULL
       WHERE id = $1 RETURNING *`,
      [req.user.id]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    res.status(500).json({ error: "تعذر حذف الصورة الشخصية" });
  }
});

app.delete("/api/profile/background", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `UPDATE users SET background = NULL
       WHERE id = $1 RETURNING *`,
      [req.user.id]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    res.status(500).json({ error: "تعذر حذف الخلفية" });
  }
});

// ============================================================
// PRIVACY
// ============================================================

app.patch("/api/privacy", authMiddleware, async (req, res) => {
  try {
    const enabled = Boolean(req.body.privateEnabled);

    const result = await pool.query(
      `UPDATE users
       SET private_enabled = $2
       WHERE id = $1 RETURNING *`,
      [req.user.id, enabled]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    res.status(500).json({ error: "تعذر تحديث الخصوصية" });
  }
});

app.patch("/api/privacy/messages", authMiddleware, async (req, res) => {
  try {
    const allowMessages = Boolean(req.body.allowMessages);
    const messagePrivacy = req.body.messagePrivacy || "friends";

    if (!["everyone", "friends"].includes(messagePrivacy)) {
      return res.status(400).json({ error: "إعداد غير صالح" });
    }

    const result = await pool.query(
      `UPDATE users
       SET allow_messages = $2,
           message_privacy = $3
       WHERE id = $1 RETURNING *`,
      [req.user.id, allowMessages, messagePrivacy]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    res.status(500).json({ error: "تعذر تحديث إعداد الرسائل" });
  }
});

// ============================================================
// FRIEND REQUESTS
// ============================================================

app.post("/api/friends/request", authMiddleware, async (req, res) => {
  try {
    const targetId = String(req.body.userId || "");
    if (!isUuid(targetId) || targetId === String(req.user.id)) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }
    const target = await getUserById(targetId);
    if (!target) return res.status(404).json({ error: "المستخدم غير موجود" });
    if (await isBlocked(req.user.id, targetId)) {
      return res.status(403).json({ error: "لا يمكن إرسال طلب لهذا المستخدم" });
    }
    if (await areFriends(req.user.id, targetId)) {
      return res.status(400).json({ error: "أنتم أصدقاء بالفعل" });
    }
    const reverse = await pool.query(
      `SELECT id FROM friendships
       WHERE requester_id = $1 AND addressee_id = $2 AND status = 'pending'`,
      [targetId, req.user.id]
    );
    if (reverse.rowCount) {
      await pool.query(`UPDATE friendships SET status = 'accepted' WHERE id = $1`, [reverse.rows[0].id]);
      io.to(`user:${targetId}`).emit("friend:request:response", { userId: req.user.id, accepted: true });
      return res.json({ success: true, accepted: true });
    }
    const existing = await pool.query(
      `SELECT id FROM friendships
       WHERE requester_id = $1 AND addressee_id = $2 AND status = 'pending'`,
      [req.user.id, targetId]
    );
    if (existing.rowCount) return res.status(409).json({ error: "الطلب مرسل مسبقًا" });
    const result = await pool.query(
      `INSERT INTO friendships(requester_id, addressee_id, status)
       VALUES ($1, $2, 'pending') RETURNING *`,
      [req.user.id, targetId]
    );
    io.to(`user:${targetId}`).emit("friend:request:new", {
      requestId: result.rows[0].id, userId: req.user.id, username: req.user.username
    });
    res.json({ success: true, request: result.rows[0] });
  } catch (err) {
    console.error("Friend request:", err.message);
    res.status(500).json({ error: "تعذر إرسال طلب الصداقة" });
  }
});

// ============================================================
// REQUEST LIST
// ============================================================

app.get("/api/friends/requests", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT f.id, f.requester_id, u.username, u.avatar, f.created_at
       FROM friendships f
       JOIN users u ON u.id = f.requester_id
       WHERE f.addressee_id = $1 AND f.status = 'pending'
       ORDER BY f.created_at DESC`,
      [req.user.id]
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: "تعذر تحميل الطلبات" });
  }
});

// ============================================================
// RESPOND TO REQUEST
// ============================================================

app.post("/api/friends/respond", authMiddleware, async (req, res) => {
  try {
    const requestId = String(req.body.requestId || "");
    const accept = Boolean(req.body.accept);
    if (!isUuid(requestId)) return res.status(400).json({ error: "طلب غير صالح" });
    const result = await pool.query(
      `SELECT * FROM friendships
       WHERE id = $1 AND addressee_id = $2 AND status = 'pending'`,
      [requestId, req.user.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: "الطلب غير موجود" });
    const request = result.rows[0];
    if (await isBlocked(req.user.id, request.requester_id)) {
      return res.status(403).json({ error: "لا يمكن قبول هذا الطلب" });
    }
    await pool.query(
      `UPDATE friendships SET status = $2 WHERE id = $1`,
      [requestId, accept ? "accepted" : "rejected"]
    );
    io.to(`user:${request.requester_id}`).emit("friend:request:response", {
      userId: req.user.id, accepted: accept
    });
    res.json({ success: true, accepted: accept });
  } catch (err) {
    console.error("Respond request:", err.message);
    res.status(500).json({ error: "تعذر الرد على الطلب" });
  }
});

// ============================================================
// FRIENDS
// ============================================================

app.get("/api/friends", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT DISTINCT u.*
       FROM friendships f
       JOIN users u ON u.id = CASE
         WHEN f.requester_id = $1 THEN f.addressee_id
         ELSE f.requester_id
       END
       WHERE f.status = 'accepted'
         AND (f.requester_id = $1 OR f.addressee_id = $1)
       ORDER BY u.username`,
      [req.user.id]
    );
    res.json(result.rows.map(u => ({ ...safeUser(u), online: isOnline(u.id) })));
  } catch (err) {
    console.error("Friends:", err.message);
    res.status(500).json({ error: "تعذر تحميل الأصدقاء" });
  }
});

app.delete("/api/friends/:userId", authMiddleware, async (req, res) => {
  try {
    const friendId = String(req.params.userId || "");

    await pool.query(
      `DELETE FROM friendships
       WHERE (requester_id = $1 AND addressee_id = $2)
          OR (requester_id = $2 AND addressee_id = $1)`,
      [req.user.id, friendId]
    );

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "تعذر إزالة الصديق" });
  }
});

// ============================================================
// BLOCK / UNBLOCK
// ============================================================

app.post("/api/block", authMiddleware, async (req, res) => {
  try {
    const targetId = String(req.body.userId || "");

    if (!targetId || targetId === req.user.id) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }

    const target = await getUserById(targetId);
    if (!target) return res.status(404).json({ error: "المستخدم غير موجود" });

    await pool.query(
      `INSERT INTO blocks(blocker_id, blocked_id)
       VALUES($1,$2)
       ON CONFLICT DO NOTHING`,
      [req.user.id, targetId]
    );

    await pool.query(
      `DELETE FROM friendships
       WHERE (requester_id = $1 AND addressee_id = $2)
          OR (requester_id = $2 AND addressee_id = $1)`,
      [req.user.id, targetId]
    );

    await pool.query(
      `UPDATE friendships
       SET status = 'rejected'
       WHERE ((requester_id = $1 AND addressee_id = $2)
          OR (requester_id = $2 AND addressee_id = $1))
       AND status = 'pending'`,
      [req.user.id, targetId]
    );

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "تعذر الحظر" });
  }
});

app.delete("/api/block/:userId", authMiddleware, async (req, res) => {
  try {
    await pool.query(
      `DELETE FROM blocks
       WHERE blocker_id = $1 AND blocked_id = $2`,
      [req.user.id, String(req.params.userId || "")]
    );

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "تعذر إلغاء الحظر" });
  }
});

app.get("/api/blocked", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT u.id, u.username, u.avatar
       FROM blocks b
       JOIN users u ON u.id = b.blocked_id
       WHERE b.blocker_id = $1
       ORDER BY u.username`,
      [req.user.id]
    );

    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: "تعذر تحميل المحظورين" });
  }
});

// ============================================================
// PUBLIC CHAT HISTORY
// ============================================================

app.get("/api/room-messages", authMiddleware, async (req, res) => {
  try {
    const limit = Math.max(
      1,
      Math.min(Number(req.query.limit) || 100, 200)
    );

    const result = await pool.query(
      `SELECT
         m.id,
         m.sender_id,
         u.username AS sender_name,
         u.avatar AS sender_avatar,
         m.message,
         m.media_url,
         m.media_public_id,
         m.media_type,
         m.created_at
       FROM messages m
       JOIN users u ON u.id = m.sender_id
       WHERE m.receiver_id IS NULL
         AND (m.room = 'family-general' OR m.room IS NULL)
       ORDER BY m.created_at DESC
       LIMIT $1`,
      [limit]
    );

    res.json(result.rows.reverse().map(publicMessage));
  } catch (err) {
    console.error("Public history:", err.message);
    res.status(500).json({ error: "تعذر تحميل الدردشة العامة" });
  }
});

// ============================================================
// PRIVATE CHAT HISTORY
// ============================================================

app.get("/api/messages/:userId", authMiddleware, async (req, res) => {
  try {
    const otherId = String(req.params.userId || "");

    if (!isUuid(otherId) || otherId === String(req.user.id)) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }

    if (await isBlocked(req.user.id, otherId)) {
      return res.status(403).json({ error: "المحادثة محظورة" });
    }

    // History is limited to friends
    if (!(await areFriends(req.user.id, otherId))) {
      return res.status(403).json({ error: "المحادثات للأصدقاء فقط" });
    }

    const result = await pool.query(
      `SELECT
         m.id,
         m.sender_id,
         su.username AS sender_name,
         su.avatar AS sender_avatar,
         m.receiver_id,
         m.message,
         m.media_url,
         m.media_public_id,
         m.media_type,
         m.created_at
       FROM messages m
       JOIN users su ON su.id = m.sender_id
       WHERE
         (m.sender_id = $1 AND m.receiver_id = $2)
         OR
         (m.sender_id = $2 AND m.receiver_id = $1)
       ORDER BY m.created_at ASC
       LIMIT 200`,
      [req.user.id, otherId]
    );

    res.json(result.rows.map(privateMessage));
  } catch (err) {
    console.error("Private history:", err.message);
    res.status(500).json({ error: "تعذر تحميل المحادثة" });
  }
});

app.get("/api/messages/:userId/media", authMiddleware, async (req, res) => {
  try {
    const otherId = String(req.params.userId || "");
    if (!isUuid(otherId) || otherId === String(req.user.id)) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }
    if (await isBlocked(req.user.id, otherId)) {
      return res.status(403).json({ error: "المحادثة محظورة" });
    }
    if (!(await areFriends(req.user.id, otherId))) {
      return res.status(403).json({ error: "الوسائط متاحة للأصدقاء فقط" });
    }
    const result = await pool.query(
      `SELECT m.id, m.sender_id, u.username AS sender_name, m.media_url,
              m.media_type, m.created_at
       FROM messages m
       JOIN users u ON u.id = m.sender_id
       WHERE ((m.sender_id = $1 AND m.receiver_id = $2)
           OR (m.sender_id = $2 AND m.receiver_id = $1))
         AND m.media_url IS NOT NULL
       ORDER BY m.created_at DESC
       LIMIT 300`,
      [req.user.id, otherId]
    );
    res.json(result.rows.map(row => ({
      id: row.id,
      senderId: row.sender_id,
      senderName: row.sender_name,
      mediaUrl: row.media_url,
      mediaType: row.media_type,
      createdAt: row.created_at,
    })));
  } catch (err) {
    console.error("Private media:", err.message);
    res.status(500).json({ error: "تعذر تحميل الصور والوسائط المحفوظة" });
  }
});

// ============================================================
// UPLOAD
// ============================================================

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 100 * 1024 * 1024 },
  fileFilter(req, file, callback) {
    const allowedTypes = [
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/gif",
      "video/mp4",
      "video/webm",
      "video/quicktime",
    ];

    if (allowedTypes.includes(file.mimetype)) {
      return callback(null, true);
    }

    callback(new Error("نوع الملف غير مسموح"));
  },
});

function uploadBuffer(buffer) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: "ibrahim-plus-family",
        resource_type: "auto",
      },
      (error, result) => {
        if (error) return reject(error);
        resolve(result);
      }
    );

    stream.end(buffer);
  });
}

app.post(
  "/api/upload",
  authMiddleware,
  upload.single("file"),
  async (req, res) => {
    try {
      if (!cloudinaryReady) {
        return res.status(503).json({
          error: "خدمة رفع الملفات غير مهيأة",
        });
      }

      if (!req.file) {
        return res.status(400).json({ error: "اختر ملفًا أولًا" });
      }

      const result = await uploadBuffer(req.file.buffer);

      res.json({
        success: true,
        url: result.secure_url,
        publicId: result.public_id,
        type: result.resource_type,
        format: result.format,
      });
    } catch (err) {
      console.error("Upload:", err.message);
      res.status(500).json({ error: "تعذر رفع الملف" });
    }
  }
);

// ============================================================
// WEB PUSH & OFFLINE INCOMING CALLS
// ============================================================

app.get("/api/push/public-key", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query("SELECT public_key FROM push_config WHERE id = TRUE");
    if (!result.rowCount) return res.status(503).json({ error: "إعداد إشعارات المكالمات غير جاهز" });
    res.json({ publicKey: result.rows[0].public_key });
  } catch (err) {
    res.status(500).json({ error: "تعذر تجهيز إشعارات المكالمات" });
  }
});

app.post("/api/push/subscribe", authMiddleware, async (req, res) => {
  try {
    const subscription = req.body.subscription;
    if (!subscription || typeof subscription.endpoint !== "string" || !subscription.keys?.p256dh || !subscription.keys?.auth) {
      return res.status(400).json({ error: "بيانات الإشعارات غير مكتملة" });
    }
    await pool.query(
      `INSERT INTO push_subscriptions(user_id, endpoint, subscription)
       VALUES ($1, $2, $3::jsonb)
       ON CONFLICT(endpoint) DO UPDATE
       SET user_id = EXCLUDED.user_id,
           subscription = EXCLUDED.subscription,
           updated_at = NOW()`,
      [req.user.id, subscription.endpoint, JSON.stringify(subscription)]
    );
    res.json({ success: true });
  } catch (err) {
    console.error("Push subscribe:", err.message);
    res.status(500).json({ error: "تعذر تفعيل إشعارات المكالمات" });
  }
});

app.post("/api/push/unsubscribe", authMiddleware, async (req, res) => {
  try {
    const endpoint = String(req.body.endpoint || "");
    await pool.query("DELETE FROM push_subscriptions WHERE user_id = $1 AND endpoint = $2", [req.user.id, endpoint]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "تعذر إيقاف إشعارات المكالمات" });
  }
});

app.get("/api/calls/pending", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT pc.id AS "callId", pc.call_type AS "callType",
              pc.caller_id AS "callerId", u.username AS "callerName",
              u.avatar AS "callerAvatar"
       FROM pending_calls pc
       JOIN users u ON u.id = pc.caller_id
       WHERE pc.receiver_id = $1 AND pc.status = 'pending'
         AND pc.expires_at > NOW()
       ORDER BY pc.created_at DESC
       LIMIT 5`,
      [req.user.id]
    );
    res.json(result.rows);
  } catch (err) {
    console.error("Pending calls:", err.message);
    res.status(500).json({ error: "تعذر تحميل المكالمات الواردة" });
  }
});

app.post("/api/calls/respond", authMiddleware, async (req, res) => {
  try {
    const callId = String(req.body.callId || "");
    const accept = Boolean(req.body.accept);
    if (!isUuid(callId)) return res.status(400).json({ error: "مكالمة غير صالحة" });
    const result = await pool.query(
      `SELECT * FROM pending_calls
       WHERE id = $1 AND receiver_id = $2 AND status = 'pending'
         AND expires_at > NOW()
       LIMIT 1`,
      [callId, req.user.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: "انتهت صلاحية المكالمة" });
    const call = result.rows[0];
    await pool.query("UPDATE pending_calls SET status = $2 WHERE id = $1", [callId, accept ? "accepted" : "rejected"]);
    io.to(`user:${call.caller_id}`).emit(accept ? "call:accepted" : "call:rejected", { userId: req.user.id });
    res.json({ success: true, callerId: call.caller_id });
  } catch (err) {
    console.error("Respond pending call:", err.message);
    res.status(500).json({ error: "تعذر الرد على المكالمة" });
  }
});

// ============================================================
// LIVEKIT TOKENS
// ============================================================

function livekitConfigured() {
  return Boolean(
    process.env.LIVEKIT_API_KEY &&
    process.env.LIVEKIT_API_SECRET &&
    process.env.LIVEKIT_URL
  );
}

async function createLiveKitToken(user, roomName) {
  const token = new AccessToken(
    process.env.LIVEKIT_API_KEY,
    process.env.LIVEKIT_API_SECRET,
    {
      identity: String(user.id),
      name: user.username,
      ttl: "1h",
    }
  );

  token.addGrant({
    roomJoin: true,
    room: roomName,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true,
  });

  return await token.toJwt();
}

// Private calls
app.post("/api/calls/token", authMiddleware, async (req, res) => {
  try {
    const peerId = String(req.body.peerId || "");

    if (!isUuid(peerId) || peerId === String(req.user.id)) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }

    if (!(await areFriends(req.user.id, peerId))) {
      return res.status(403).json({ error: "المكالمات للأصدقاء فقط" });
    }

    if (await isBlocked(req.user.id, peerId)) {
      return res.status(403).json({ error: "الاتصال غير متاح" });
    }

    if (!livekitConfigured()) {
      return res.status(503).json({ error: "LiveKit غير مهيأ" });
    }

    const roomName = callRoomName(req.user.id, peerId);
    const token = await createLiveKitToken(req.user, roomName);

    res.json({
      serverUrl: process.env.LIVEKIT_URL.trim().replace(/^https:/i, "wss:").replace(/^http:/i, "ws:").replace(/\/$/, ""),
      token,
      roomName,
    });
  } catch (err) {
    console.error("Call token:", err.message);
    res.status(500).json({ error: "تعذر تجهيز المكالمة" });
  }
});

// Family voice room
app.post("/api/voice/room-token", authMiddleware, async (req, res) => {
  try {
    if (!livekitConfigured()) {
      return res.status(503).json({ error: "LiveKit غير مهيأ" });
    }

    const roomName = "family-general";
    const token = await createLiveKitToken(req.user, roomName);

    res.json({
      success: true,
      serverUrl: process.env.LIVEKIT_URL.trim().replace(/^https:/i, "wss:").replace(/^http:/i, "ws:").replace(/\/$/, ""),
      token,
      roomName,
    });
  } catch (err) {
    console.error("Voice room token:", err.message);
    res.status(500).json({ error: "تعذر تجهيز الغرفة الصوتية" });
  }
});

// ============================================================
// HEALTH CHECK
// ============================================================

app.get("/api/health", async (req, res) => {
  try {
    await pool.query("SELECT 1");

    res.json({
      success: true,
      service: "Ibrahim Plus Family",
      database: "connected",
      socket: "running",
      cloudinary: cloudinaryReady ? "configured" : "not configured",
      livekit: livekitConfigured() ? "configured" : "not configured",
      uptime: Math.round(process.uptime()),
    });
  } catch (err) {
    res.status(503).json({
      success: false,
      database: "disconnected",
    });
  }
});

// STATIC FRONTEND
// ============================================================

app.use(express.static(path.join(__dirname, "public")));

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

// ============================================================
// ERROR HANDLING
// ============================================================

app.use((err, req, res, next) => {
  console.error("Error:", err.message);

  if (err instanceof multer.MulterError) {
    return res.status(400).json({
      error: "الملف كبير أو تعذر رفعه",
    });
  }

  if (err.message === "Origin not allowed by CORS") {
    return res.status(403).json({
      error: "Origin not allowed",
    });
  }

  res.status(500).json({
    error: "حدث خطأ في الخادم",
  });
});

// ============================================================
// START
// ============================================================

async function ensureWebPushConfig() {
  let result = await pool.query("SELECT public_key, private_key FROM push_config WHERE id = TRUE");
  if (!result.rowCount) {
    const generated = webpush.generateVAPIDKeys();
    await pool.query(
      `INSERT INTO push_config(id, public_key, private_key)
       VALUES (TRUE, $1, $2) ON CONFLICT(id) DO NOTHING`,
      [generated.publicKey, generated.privateKey]
    );
    result = await pool.query("SELECT public_key, private_key FROM push_config WHERE id = TRUE");
  }
  const keys = result.rows[0];
  webpush.setVapidDetails("https://ibrahim-family-chat.onrender.com", keys.public_key, keys.private_key);
}

async function start() {
  try {
    await initDatabase();
    await ensureWebPushConfig();

    server.listen(PORT, () => {
      console.log("");
      console.log("======================================");
      console.log(" Ibrahim Plus Family");
      console.log(" Server is running");
      console.log(` Port: ${PORT}`);
      console.log(" PostgreSQL: Connected");
      console.log(" Socket.IO: Ready");
      console.log(` Cloudinary: ${cloudinaryReady ? "Ready" : "Not configured"}`);
      console.log(` LiveKit: ${livekitConfigured() ? "Ready" : "Not configured"}`);
      console.log(" Web Push: Ready");
      console.log("======================================");
      console.log("");
    });
  } catch (err) {
    console.error("Startup error:", err);
    process.exit(1);
  }
}

start();
 LOOP
        LOOP
          candidate := LPAD((FLOOR(RANDOM() * 100000000))::BIGINT::TEXT, 8, '0');
          EXIT WHEN NOT EXISTS (SELECT 1 FROM users WHERE user_number = candidate);
        END LOOP;
        UPDATE users SET user_number = candidate WHERE id = member.id;
      END LOOP;
    END $body$;

    CREATE UNIQUE INDEX IF NOT EXISTS users_user_number_uidx ON users(user_number);

    CREATE TABLE IF NOT EXISTS push_config (
      id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id = TRUE),
      public_key TEXT NOT NULL,
      private_key TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      endpoint TEXT NOT NULL UNIQUE,
      subscription JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS pending_calls (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      caller_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      receiver_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      call_type VARCHAR(10) NOT NULL DEFAULT 'audio',
      status VARCHAR(20) NOT NULL DEFAULT 'pending',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '90 seconds')
    );
    CREATE INDEX IF NOT EXISTS pending_calls_receiver_idx ON pending_calls(receiver_id, status, expires_at);
    CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx ON push_subscriptions(user_id);

    CREATE INDEX IF NOT EXISTS messages_created_idx ON messages(created_at DESC);
    CREATE INDEX IF NOT EXISTS messages_sender_idx ON messages(sender_id);
    CREATE INDEX IF NOT EXISTS messages_receiver_idx ON messages(receiver_id);
    CREATE INDEX IF NOT EXISTS friendships_receiver_idx ON friendships(addressee_id, status);
    CREATE INDEX IF NOT EXISTS friendships_requester_idx ON friendships(requester_id, status);
    CREATE INDEX IF NOT EXISTS blocks_blocker_idx ON blocks(blocker_id);
  `);
  console.log("Database initialized/migrated with existing UUID schema.");
}

// ============================================================
// ONLINE USERS
// ============================================================

const onlineUsers = new Map();

function markOnline(userId, socketId) {
  if (!onlineUsers.has(userId)) {
    onlineUsers.set(userId, new Set());
  }
  onlineUsers.get(userId).add(socketId);
}

function markOffline(userId, socketId) {
  const sockets = onlineUsers.get(userId);
  if (!sockets) return;

  sockets.delete(socketId);

  if (sockets.size === 0) {
    onlineUsers.delete(userId);
  }
}

function isOnline(userId) {
  return onlineUsers.has(String(userId));
}

// ============================================================
// AUTHENTICATION
// ============================================================

async function authMiddleware(req, res, next) {
  try {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ")
      ? header.slice(7)
      : req.headers.token;

    if (!token) {
      return res.status(401).json({ error: "يلزم تسجيل الدخول" });
    }

    const decoded = jwt.verify(token, JWT_SECRET);
    const user = await getUserById(decoded.userId);

    if (!user) {
      return res.status(401).json({ error: "الحساب غير موجود" });
    }

    req.user = user;
    next();
  } catch {
    return res.status(401).json({ error: "جلسة الدخول غير صالحة" });
  }
}

// ============================================================
// SOCKET AUTH
// ============================================================

io.use(async (socket, next) => {
  try {
    const token = socket.handshake.auth?.token;

    if (!token) return next(new Error("Authentication required"));

    const decoded = jwt.verify(token, JWT_SECRET);
    const user = await getUserById(decoded.userId);

    if (!user) return next(new Error("User not found"));

    socket.user = user;
    next();
  } catch {
    next(new Error("Invalid token"));
  }
});

// ============================================================
// SOCKET EVENTS
// ============================================================

const generalPresence = new Map();
let councilGame = null;
const councilQuiz = [
 {question:"كم عدد أيام الأسبوع؟",options:["5","7","10"],answer:1},
 {question:"ما عاصمة المملكة العربية السعودية؟",options:["جدة","الرياض","مكة"],answer:1},
 {question:"كم عدد ألوان قوس قزح؟",options:["5","6","7"],answer:2},
 {question:"أي كوكب يُعرف بالكوكب الأحمر؟",options:["المريخ","الزهرة","زحل"],answer:0}
];
function publicCouncilGame(){if(!councilGame)return null;const {answer,target,...visible}=councilGame;return visible;}

io.on("connection", (socket) => {
  const user = socket.user;
  const userId = String(user.id);

  markOnline(userId, socket.id);

  socket.join(`user:${userId}`);
  socket.join("family:general");

  socket.on("general:presence:join", () => {
    generalPresence.set(userId, { userId, username: user.username, avatar: user.avatar || null });
    io.to("family:general").emit("general:presence:update", Array.from(generalPresence.values()));
  });

  socket.on("general:presence:leave", () => {
    generalPresence.delete(userId);
    io.to("family:general").emit("general:presence:update", Array.from(generalPresence.values()));
  });

  socket.on("council:game:get",()=>socket.emit("council:game:state",publicCouncilGame()));
  socket.on("council:game:start",(payload={},callback)=>{
    const type=payload.type==="quiz"?"quiz":"number";
    if(type==="quiz"){
      const q=councilQuiz[Math.floor(Math.random()*councilQuiz.length)];
      councilGame={type,question:q.question,options:q.options,answer:q.answer,startedBy:userId,startedByName:user.username,winner:null,status:"playing"};
    }else{
      councilGame={type,question:"خمن رقمًا من 1 إلى 20",target:Math.floor(Math.random()*20)+1,startedBy:userId,startedByName:user.username,winner:null,status:"playing",guesses:0};
    }
    io.to("family:general").emit("council:game:state",publicCouncilGame());callback?.({success:true});
  });
  socket.on("council:game:answer",(payload={},callback)=>{
    if(!councilGame||councilGame.status!=="playing")return callback?.({success:false,error:"ما فيه لعبة شغالة الآن"});
    let correct=false;
    if(councilGame.type==="quiz"){const choice=Number(payload.choice);correct=Number.isInteger(choice)&&choice===councilGame.answer;}
    else{
      const guess=Number(payload.guess);
      if(!Number.isInteger(guess)||guess<1||guess>20)return callback?.({success:false,error:"اختر رقمًا من 1 إلى 20"});
      councilGame.guesses+=1;correct=guess===councilGame.target;
    }
    if(correct){councilGame.status="finished";councilGame.winner={id:userId,name:user.username};}
    io.to("family:general").emit("council:game:state",publicCouncilGame());
    callback?.({success:true,correct,hint:councilGame.type==="number"&&!correct?(Number(payload.guess)<councilGame.target?"الرقم أكبر":"الرقم أصغر"):null});
  });

  socket.emit("socket:ready", {
    user: safeUser(user),
  });

  io.emit("members:online", {
    userId,
    online: true,
  });

  // ----------------------------------------------------------
  // PUBLIC MESSAGE
  // ----------------------------------------------------------

  socket.on("family:message", async (payload = {}, callback) => {
    try {
      const message = normalizeMessage(payload.message);
      const mediaUrl = payload.mediaUrl || null;
      const mediaPublicId = payload.mediaPublicId || null;
      const mediaType = payload.mediaType || null;

      if (!validMessage(message)) {
        return callback?.({ success: false, error: "الرسالة طويلة" });
      }

      if (!message && !mediaUrl) {
        return callback?.({ success: false, error: "الرسالة فارغة" });
      }

      if (!validMediaUrl(mediaUrl)) {
        return callback?.({ success: false, error: "رابط وسائط غير صالح" });
      }

      const result = await pool.query(
        `INSERT INTO messages
         (sender_id, receiver_id, room, message, media_url, media_public_id, media_type)
         VALUES ($1, NULL, 'family-general', $2, $3, $4, $5)
         RETURNING *`,
        [userId, message || null, mediaUrl, mediaPublicId, mediaType]
      );

      const row = result.rows[0];

      const outgoing = {
        id: row.id,
        senderId: userId,
        senderName: user.username,
        senderAvatar: user.avatar,
        message: row.message,
        mediaUrl: row.media_url,
        mediaPublicId: row.media_public_id,
        mediaType: row.media_type,
        createdAt: row.created_at,
      };

      io.to("family:general").emit("family:new-message", outgoing);
      callback?.({ success: true, message: outgoing });
    } catch (err) {
      console.error("Public message:", err.message);
      callback?.({ success: false, error: "تعذر إرسال الرسالة" });
    }
  });

  // ----------------------------------------------------------
  // PRIVATE MESSAGE
  // ----------------------------------------------------------

  socket.on("private:message", async (payload = {}, callback) => {
    try {
      const receiverId = String(payload.receiverId || "");
      const message = normalizeMessage(payload.message);
      const mediaUrl = payload.mediaUrl || null;
      const mediaPublicId = payload.mediaPublicId || null;
      const mediaType = payload.mediaType || null;

      if (!isUuid(receiverId) || receiverId === userId) {
        return callback?.({ success: false, error: "مستلم غير صالح" });
      }

      if (!validMessage(message)) {
        return callback?.({ success: false, error: "الرسالة طويلة" });
      }

      if (!message && !mediaUrl) {
        return callback?.({ success: false, error: "الرسالة فارغة" });
      }

      if (!validMediaUrl(mediaUrl)) {
        return callback?.({ success: false, error: "رابط الوسائط غير صالح" });
      }

      if (!(await canMessage(userId, receiverId))) {
        return callback?.({
          success: false,
          error: "المستخدم لا يستقبل الرسائل أو إعدادات الخصوصية تمنع ذلك",
        });
      }

      const result = await pool.query(
        `INSERT INTO messages
         (sender_id, receiver_id, message, media_url, media_public_id, media_type)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [userId, receiverId, message || null, mediaUrl, mediaPublicId, mediaType]
      );

      const row = result.rows[0];

      const outgoing = {
        id: row.id,
        senderId: userId,
        senderName: user.username,
        senderAvatar: user.avatar,
        receiverId,
        message: row.message,
        mediaUrl: row.media_url,
        mediaPublicId: row.media_public_id,
        mediaType: row.media_type,
        createdAt: row.created_at,
      };

      io.to(`user:${userId}`).emit("private:new-message", outgoing);
      io.to(`user:${receiverId}`).emit("private:new-message", outgoing);

      callback?.({ success: true, message: outgoing });
    } catch (err) {
      console.error("Private message:", err.message);
      callback?.({ success: false, error: "تعذر إرسال الرسالة" });
    }
  });

  // ----------------------------------------------------------
  // TYPING
  // ----------------------------------------------------------

  socket.on("typing", (payload = {}) => {
    const receiverId = String(payload.receiverId || "");
    if (!receiverId) return;

    io.to(`user:${receiverId}`).emit("typing", {
      userId,
      username: user.username,
    });
  });

  // ----------------------------------------------------------
  // CALL INVITE
  // ----------------------------------------------------------

  socket.on("call:invite", async (payload = {}, callback) => {
    try {
      const receiverId = String(payload.receiverId || "");
      const callType = payload.callType === "video" ? "video" : "audio";

      if (!isUuid(receiverId) || receiverId === userId) {
        return callback?.({ success: false, error: "مستخدم غير صالح" });
      }

      if (!(await areFriends(userId, receiverId))) {
        return callback?.({ success: false, error: "المكالمات للأصدقاء فقط" });
      }

      if (!livekitConfigured()) {
        return callback?.({ success: false, error: "خدمة المكالمات غير مهيأة على الخادم" });
      }

      if (await isBlocked(userId, receiverId)) {
        return callback?.({ success: false, error: "الاتصال غير متاح" });
      }

      const roomName = callRoomName(userId, receiverId);
      const subscriptions = await pool.query("SELECT id, subscription FROM push_subscriptions WHERE user_id = $1",[receiverId]);
      const online = isOnline(receiverId);
      if (!online && !subscriptions.rowCount) return callback?.({success:false,error:"العضو غير متصل ولم يفعّل إشعارات المكالمات على جهازه"});
      // Push is sent even while Socket.IO still considers the mobile app online.
      let callId=null,pushDelivered=false;
      if(subscriptions.rowCount){
        const pending=await pool.query(`INSERT INTO pending_calls(caller_id,receiver_id,call_type) VALUES ($1,$2,$3) RETURNING id`,[userId,receiverId,callType]);
        callId=pending.rows[0].id;
        const payload=JSON.stringify({title:"مكالمة واردة — اتصالات إبراهيم الدولية",body:user.username+(callType==="video"?" يتصل بك فيديو":" يتصل بك صوتياً"),callId,callerName:user.username,callType});
        const deliveries=await Promise.allSettled(subscriptions.rows.map(async row=>{try{await webpush.sendNotification(row.subscription,payload,{TTL:120,urgency:"high"});return true;}catch(error){if(error.statusCode===404||error.statusCode===410)await pool.query("DELETE FROM push_subscriptions WHERE id=$1",[row.id]);throw error;}}));
        pushDelivered=deliveries.some(result=>result.status==="fulfilled");
        if(!pushDelivered){await pool.query("DELETE FROM pending_calls WHERE id=$1",[callId]);callId=null;if(!online)return callback?.({success:false,error:"تعذر إرسال إشعار المكالمة إلى جهاز العضو"});}
      }
      if(online)io.to(`user:${receiverId}`).emit("call:incoming",{callerId:userId,callerName:user.username,callerAvatar:user.avatar||null,callType,roomName,callId});
      callback?.({success:true,roomName,pending:!online,pushDelivered});
    } catch (err) {
      console.error("Call invite:", err.message);
      callback?.({ success: false, error: "تعذر بدء المكالمة" });
    }
  });

  socket.on("call:accept", (payload = {}) => {
    const callerId = String(payload.callerId || "");
    if (!isUuid(callerId)) return;

    io.to(`user:${callerId}`).emit("call:accepted", { userId });
    io.to(`user:${userId}`).emit("call:accepted", { userId: callerId });
  });

  socket.on("call:reject", (payload = {}) => {
    const callerId = String(payload.callerId || "");
    if (!callerId) return;

    io.to(`user:${callerId}`).emit("call:rejected", { userId });
  });

  socket.on("call:end", (payload = {}) => {
    const peerId = String(payload.peerId || "");
    if (!isUuid(peerId)) return;

    io.to(`user:${peerId}`).emit("call:ended", { userId });
  });

  // ----------------------------------------------------------
  // DISCONNECT
  // ----------------------------------------------------------

  socket.on("disconnect", () => {
    generalPresence.delete(userId);
    io.to("family:general").emit("general:presence:update", Array.from(generalPresence.values()));
    markOffline(userId, socket.id);

    if (!isOnline(userId)) {
      io.emit("members:online", {
        userId,
        online: false,
      });
    }
  });
});

// ============================================================
// LOGIN / JOIN
// ============================================================

app.post("/api/register", async (req, res) => {
  try {
    const username = String(req.body.username || "").trim();
    const password = String(req.body.password || "");
    if (!validUsername(username)) return res.status(400).json({ error: "اسم المستخدم يجب أن يكون من 3 إلى 24 حرفًا" });
    if (password.length < 8 || password.length > 200) return res.status(400).json({ error: "كلمة المرور يجب ألا تقل عن 8 أحرف" });
    const passwordHash = await bcrypt.hash(password, 12);
    const userNumber = await createUniqueUserNumber();
    const result = await pool.query(
      `INSERT INTO users(username, password, password_hash, user_number)
       VALUES ($1, $2, $2, $3) RETURNING *`,
      [username, passwordHash, userNumber]
    );
    const user = result.rows[0];
    return res.status(201).json({ success: true, token: createToken(user), user: safeUser(user) });
  } catch (err) {
    if (err.code === "23505") return res.status(409).json({ error: "اسم المستخدم مستخدم مسبقًا" });
    console.error("Register:", err.message);
    return res.status(500).json({ error: "تعذر إنشاء الحساب" });
  }
});

app.post("/api/login", async (req, res) => {
  try {
    const username = String(req.body.username || "").trim();
    const password = String(req.body.password || "");
    const user = await getUserByName(username);
    const storedHash = user?.password_hash || user?.password;
    if (!user || !storedHash || !(await bcrypt.compare(password, storedHash))) {
      return res.status(401).json({ error: "اسم المستخدم أو كلمة المرور غير صحيحة" });
    }
    return res.json({ success: true, token: createToken(user), user: safeUser(user) });
  } catch (err) {
    console.error("Login:", err.message);
    return res.status(500).json({ error: "تعذر تسجيل الدخول" });
  }
});

app.post("/api/join", (req, res) => {
  return res.status(410).json({
    error: "تسجيل الدخول بالاسم فقط لم يعد متاحاً. استخدم اسم المستخدم وكلمة المرور."
  });
});

app.patch("/api/account/password", authMiddleware, async (req, res) => {
  try {
    const currentPassword = String(req.body.currentPassword || "");
    const newPassword = String(req.body.newPassword || "");
    const confirmPassword = String(req.body.confirmPassword || "");

    if (newPassword.length < 8 || newPassword.length > 200) {
      return res.status(400).json({ error: "كلمة المرور الجديدة يجب أن تكون 8 أحرف على الأقل" });
    }
    if (newPassword !== confirmPassword) {
      return res.status(400).json({ error: "تأكيد كلمة المرور غير مطابق" });
    }

    const storedHash = req.user.password_hash || req.user.password;
    if (storedHash && !(await bcrypt.compare(currentPassword, storedHash))) {
      return res.status(401).json({ error: "كلمة المرور الحالية غير صحيحة" });
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);
    const result = await pool.query(
      "UPDATE users SET password = $2, password_hash = $2 WHERE id = $1 RETURNING *",
      [req.user.id, passwordHash]
    );
    return res.json({ success: true, user: safeUser(result.rows[0]) });
  } catch (err) {
    console.error("Password update:", err.message);
    return res.status(500).json({ error: "تعذر تحديث كلمة المرور" });
  }
});

// ============================================================
// CURRENT USER
// ============================================================

app.get("/api/me", authMiddleware, (req, res) => {
  res.json(safeUser(req.user));
});

app.get("/api/members/by-number/:number", authMiddleware, async (req, res) => {
  try {
    const number = String(req.params.number || "").trim().toUpperCase().replace(/^LV-/, "");
    if (!/^\d{6}$/.test(number)) {
      return res.status(400).json({ error: "اكتب رمز العضوية بالشكل LV-123456" });
    }
    const result = await pool.query(
      "SELECT * FROM users WHERE user_number = $1 AND id <> $2 LIMIT 1",
      [number, req.user.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: "ما لقينا عضواً بهذا الرقم" });
    return res.json({ ...safeUser(result.rows[0]), online: isOnline(result.rows[0].id) });
  } catch (err) {
    console.error("Member number search:", err.message);
    return res.status(500).json({ error: "تعذر البحث عن رقم العضوية" });
  }
});

app.post("/api/friends/add-by-number", authMiddleware, async (req, res) => {
  try {
    const number = String(req.body.userNumber || "").trim().toUpperCase().replace(/^LV-/, "");
    if (!/^\d{6}$/.test(number)) {
      return res.status(400).json({ error: "رمز العضوية غير صحيح" });
    }
    const targetResult = await pool.query("SELECT * FROM users WHERE user_number = $1 LIMIT 1", [number]);
    const target = targetResult.rows[0];
    if (!target || String(target.id) === String(req.user.id)) {
      return res.status(404).json({ error: "ما لقينا عضواً بهذا الرقم" });
    }
    if (await isBlocked(req.user.id, target.id)) {
      return res.status(403).json({ error: "لا يمكن إضافة هذا العضو" });
    }
    const existing = await pool.query(
      `SELECT id, status FROM friendships
       WHERE (requester_id = $1 AND addressee_id = $2)
          OR (requester_id = $2 AND addressee_id = $1)
       LIMIT 1`,
      [req.user.id, target.id]
    );
    if (existing.rowCount) {
      await pool.query("UPDATE friendships SET status = 'accepted' WHERE id = $1", [existing.rows[0].id]);
    } else {
      await pool.query(
        "INSERT INTO friendships(requester_id, addressee_id, status) VALUES ($1, $2, 'accepted')",
        [req.user.id, target.id]
      );
    }
    io.to(`user:${target.id}`).emit("friend:request:response", { userId: req.user.id, accepted: true });
    return res.json({ success: true, friend: { ...safeUser(target), online: isOnline(target.id) } });
  } catch (err) {
    console.error("Add friend by number:", err.message);
    return res.status(500).json({ error: "تعذرت إضافة العضو" });
  }
});

// ============================================================
// MEMBERS
// ============================================================

app.get("/api/members", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT * FROM users
       WHERE id <> $1
       ORDER BY username ASC`,
      [req.user.id]
    );

    res.json(
      result.rows.map(user => ({
        ...safeUser(user),
        online: isOnline(user.id),
      }))
    );
  } catch (err) {
    console.error("Members:", err.message);
    res.status(500).json({ error: "تعذر تحميل الأعضاء" });
  }
});

// ============================================================
// PROFILE
// ============================================================

app.patch("/api/profile", authMiddleware, async (req, res) => {
  try {
    const avatar = req.body.avatar;
    const background = req.body.background;
    const bio = req.body.bio;
    if (bio !== undefined && (typeof bio !== "string" || bio.length > 280)) {
      return res.status(400).json({ error: "الوصف يجب ألا يتجاوز 280 حرفًا" });
    }

    const result = await pool.query(
      `UPDATE users
       SET avatar = CASE
             WHEN $2::boolean THEN $3
             ELSE avatar
           END,
           background = CASE
             WHEN $4::boolean THEN $5
             ELSE background
           END,
           bio = CASE
             WHEN $6::boolean THEN $7
             ELSE bio
           END
       WHERE id = $1
       RETURNING *`,
      [
        req.user.id,
        avatar !== undefined,
        avatar ?? null,
        background !== undefined,
        background ?? null,
        bio !== undefined,
        bio ?? null,
      ]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    console.error("Profile:", err.message);
    res.status(500).json({ error: "تعذر تحديث الملف الشخصي" });
  }
});

app.delete("/api/profile/avatar", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `UPDATE users SET avatar = NULL
       WHERE id = $1 RETURNING *`,
      [req.user.id]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    res.status(500).json({ error: "تعذر حذف الصورة الشخصية" });
  }
});

app.delete("/api/profile/background", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `UPDATE users SET background = NULL
       WHERE id = $1 RETURNING *`,
      [req.user.id]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    res.status(500).json({ error: "تعذر حذف الخلفية" });
  }
});

// ============================================================
// PRIVACY
// ============================================================

app.patch("/api/privacy", authMiddleware, async (req, res) => {
  try {
    const enabled = Boolean(req.body.privateEnabled);

    const result = await pool.query(
      `UPDATE users
       SET private_enabled = $2
       WHERE id = $1 RETURNING *`,
      [req.user.id, enabled]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    res.status(500).json({ error: "تعذر تحديث الخصوصية" });
  }
});

app.patch("/api/privacy/messages", authMiddleware, async (req, res) => {
  try {
    const allowMessages = Boolean(req.body.allowMessages);
    const messagePrivacy = req.body.messagePrivacy || "friends";

    if (!["everyone", "friends"].includes(messagePrivacy)) {
      return res.status(400).json({ error: "إعداد غير صالح" });
    }

    const result = await pool.query(
      `UPDATE users
       SET allow_messages = $2,
           message_privacy = $3
       WHERE id = $1 RETURNING *`,
      [req.user.id, allowMessages, messagePrivacy]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    res.status(500).json({ error: "تعذر تحديث إعداد الرسائل" });
  }
});

// ============================================================
// FRIEND REQUESTS
// ============================================================

app.post("/api/friends/request", authMiddleware, async (req, res) => {
  try {
    const targetId = String(req.body.userId || "");
    if (!isUuid(targetId) || targetId === String(req.user.id)) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }
    const target = await getUserById(targetId);
    if (!target) return res.status(404).json({ error: "المستخدم غير موجود" });
    if (await isBlocked(req.user.id, targetId)) {
      return res.status(403).json({ error: "لا يمكن إرسال طلب لهذا المستخدم" });
    }
    if (await areFriends(req.user.id, targetId)) {
      return res.status(400).json({ error: "أنتم أصدقاء بالفعل" });
    }
    const reverse = await pool.query(
      `SELECT id FROM friendships
       WHERE requester_id = $1 AND addressee_id = $2 AND status = 'pending'`,
      [targetId, req.user.id]
    );
    if (reverse.rowCount) {
      await pool.query(`UPDATE friendships SET status = 'accepted' WHERE id = $1`, [reverse.rows[0].id]);
      io.to(`user:${targetId}`).emit("friend:request:response", { userId: req.user.id, accepted: true });
      return res.json({ success: true, accepted: true });
    }
    const existing = await pool.query(
      `SELECT id FROM friendships
       WHERE requester_id = $1 AND addressee_id = $2 AND status = 'pending'`,
      [req.user.id, targetId]
    );
    if (existing.rowCount) return res.status(409).json({ error: "الطلب مرسل مسبقًا" });
    const result = await pool.query(
      `INSERT INTO friendships(requester_id, addressee_id, status)
       VALUES ($1, $2, 'pending') RETURNING *`,
      [req.user.id, targetId]
    );
    io.to(`user:${targetId}`).emit("friend:request:new", {
      requestId: result.rows[0].id, userId: req.user.id, username: req.user.username
    });
    res.json({ success: true, request: result.rows[0] });
  } catch (err) {
    console.error("Friend request:", err.message);
    res.status(500).json({ error: "تعذر إرسال طلب الصداقة" });
  }
});

// ============================================================
// REQUEST LIST
// ============================================================

app.get("/api/friends/requests", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT f.id, f.requester_id, u.username, u.avatar, f.created_at
       FROM friendships f
       JOIN users u ON u.id = f.requester_id
       WHERE f.addressee_id = $1 AND f.status = 'pending'
       ORDER BY f.created_at DESC`,
      [req.user.id]
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: "تعذر تحميل الطلبات" });
  }
});

// ============================================================
// RESPOND TO REQUEST
// ============================================================

app.post("/api/friends/respond", authMiddleware, async (req, res) => {
  try {
    const requestId = String(req.body.requestId || "");
    const accept = Boolean(req.body.accept);
    if (!isUuid(requestId)) return res.status(400).json({ error: "طلب غير صالح" });
    const result = await pool.query(
      `SELECT * FROM friendships
       WHERE id = $1 AND addressee_id = $2 AND status = 'pending'`,
      [requestId, req.user.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: "الطلب غير موجود" });
    const request = result.rows[0];
    if (await isBlocked(req.user.id, request.requester_id)) {
      return res.status(403).json({ error: "لا يمكن قبول هذا الطلب" });
    }
    await pool.query(
      `UPDATE friendships SET status = $2 WHERE id = $1`,
      [requestId, accept ? "accepted" : "rejected"]
    );
    io.to(`user:${request.requester_id}`).emit("friend:request:response", {
      userId: req.user.id, accepted: accept
    });
    res.json({ success: true, accepted: accept });
  } catch (err) {
    console.error("Respond request:", err.message);
    res.status(500).json({ error: "تعذر الرد على الطلب" });
  }
});

// ============================================================
// FRIENDS
// ============================================================

app.get("/api/friends", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT DISTINCT u.*
       FROM friendships f
       JOIN users u ON u.id = CASE
         WHEN f.requester_id = $1 THEN f.addressee_id
         ELSE f.requester_id
       END
       WHERE f.status = 'accepted'
         AND (f.requester_id = $1 OR f.addressee_id = $1)
       ORDER BY u.username`,
      [req.user.id]
    );
    res.json(result.rows.map(u => ({ ...safeUser(u), online: isOnline(u.id) })));
  } catch (err) {
    console.error("Friends:", err.message);
    res.status(500).json({ error: "تعذر تحميل الأصدقاء" });
  }
});

app.delete("/api/friends/:userId", authMiddleware, async (req, res) => {
  try {
    const friendId = String(req.params.userId || "");

    await pool.query(
      `DELETE FROM friendships
       WHERE (requester_id = $1 AND addressee_id = $2)
          OR (requester_id = $2 AND addressee_id = $1)`,
      [req.user.id, friendId]
    );

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "تعذر إزالة الصديق" });
  }
});

// ============================================================
// BLOCK / UNBLOCK
// ============================================================

app.post("/api/block", authMiddleware, async (req, res) => {
  try {
    const targetId = String(req.body.userId || "");

    if (!targetId || targetId === req.user.id) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }

    const target = await getUserById(targetId);
    if (!target) return res.status(404).json({ error: "المستخدم غير موجود" });

    await pool.query(
      `INSERT INTO blocks(blocker_id, blocked_id)
       VALUES($1,$2)
       ON CONFLICT DO NOTHING`,
      [req.user.id, targetId]
    );

    await pool.query(
      `DELETE FROM friendships
       WHERE (requester_id = $1 AND addressee_id = $2)
          OR (requester_id = $2 AND addressee_id = $1)`,
      [req.user.id, targetId]
    );

    await pool.query(
      `UPDATE friendships
       SET status = 'rejected'
       WHERE ((requester_id = $1 AND addressee_id = $2)
          OR (requester_id = $2 AND addressee_id = $1))
       AND status = 'pending'`,
      [req.user.id, targetId]
    );

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "تعذر الحظر" });
  }
});

app.delete("/api/block/:userId", authMiddleware, async (req, res) => {
  try {
    await pool.query(
      `DELETE FROM blocks
       WHERE blocker_id = $1 AND blocked_id = $2`,
      [req.user.id, String(req.params.userId || "")]
    );

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "تعذر إلغاء الحظر" });
  }
});

app.get("/api/blocked", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT u.id, u.username, u.avatar
       FROM blocks b
       JOIN users u ON u.id = b.blocked_id
       WHERE b.blocker_id = $1
       ORDER BY u.username`,
      [req.user.id]
    );

    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: "تعذر تحميل المحظورين" });
  }
});

// ============================================================
// PUBLIC CHAT HISTORY
// ============================================================

app.get("/api/room-messages", authMiddleware, async (req, res) => {
  try {
    const limit = Math.max(
      1,
      Math.min(Number(req.query.limit) || 100, 200)
    );

    const result = await pool.query(
      `SELECT
         m.id,
         m.sender_id,
         u.username AS sender_name,
         u.avatar AS sender_avatar,
         m.message,
         m.media_url,
         m.media_public_id,
         m.media_type,
         m.created_at
       FROM messages m
       JOIN users u ON u.id = m.sender_id
       WHERE m.receiver_id IS NULL
         AND (m.room = 'family-general' OR m.room IS NULL)
       ORDER BY m.created_at DESC
       LIMIT $1`,
      [limit]
    );

    res.json(result.rows.reverse().map(publicMessage));
  } catch (err) {
    console.error("Public history:", err.message);
    res.status(500).json({ error: "تعذر تحميل الدردشة العامة" });
  }
});

// ============================================================
// PRIVATE CHAT HISTORY
// ============================================================

app.get("/api/messages/:userId", authMiddleware, async (req, res) => {
  try {
    const otherId = String(req.params.userId || "");

    if (!isUuid(otherId) || otherId === String(req.user.id)) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }

    if (await isBlocked(req.user.id, otherId)) {
      return res.status(403).json({ error: "المحادثة محظورة" });
    }

    // History is limited to friends
    if (!(await areFriends(req.user.id, otherId))) {
      return res.status(403).json({ error: "المحادثات للأصدقاء فقط" });
    }

    const result = await pool.query(
      `SELECT
         m.id,
         m.sender_id,
         su.username AS sender_name,
         su.avatar AS sender_avatar,
         m.receiver_id,
         m.message,
         m.media_url,
         m.media_public_id,
         m.media_type,
         m.created_at
       FROM messages m
       JOIN users su ON su.id = m.sender_id
       WHERE
         (m.sender_id = $1 AND m.receiver_id = $2)
         OR
         (m.sender_id = $2 AND m.receiver_id = $1)
       ORDER BY m.created_at ASC
       LIMIT 200`,
      [req.user.id, otherId]
    );

    res.json(result.rows.map(privateMessage));
  } catch (err) {
    console.error("Private history:", err.message);
    res.status(500).json({ error: "تعذر تحميل المحادثة" });
  }
});

app.get("/api/messages/:userId/media", authMiddleware, async (req, res) => {
  try {
    const otherId = String(req.params.userId || "");
    if (!isUuid(otherId) || otherId === String(req.user.id)) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }
    if (await isBlocked(req.user.id, otherId)) {
      return res.status(403).json({ error: "المحادثة محظورة" });
    }
    if (!(await areFriends(req.user.id, otherId))) {
      return res.status(403).json({ error: "الوسائط متاحة للأصدقاء فقط" });
    }
    const result = await pool.query(
      `SELECT m.id, m.sender_id, u.username AS sender_name, m.media_url,
              m.media_type, m.created_at
       FROM messages m
       JOIN users u ON u.id = m.sender_id
       WHERE ((m.sender_id = $1 AND m.receiver_id = $2)
           OR (m.sender_id = $2 AND m.receiver_id = $1))
         AND m.media_url IS NOT NULL
       ORDER BY m.created_at DESC
       LIMIT 300`,
      [req.user.id, otherId]
    );
    res.json(result.rows.map(row => ({
      id: row.id,
      senderId: row.sender_id,
      senderName: row.sender_name,
      mediaUrl: row.media_url,
      mediaType: row.media_type,
      createdAt: row.created_at,
    })));
  } catch (err) {
    console.error("Private media:", err.message);
    res.status(500).json({ error: "تعذر تحميل الصور والوسائط المحفوظة" });
  }
});

// ============================================================
// UPLOAD
// ============================================================

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 100 * 1024 * 1024 },
  fileFilter(req, file, callback) {
    const allowedTypes = [
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/gif",
      "video/mp4",
      "video/webm",
      "video/quicktime",
    ];

    if (allowedTypes.includes(file.mimetype)) {
      return callback(null, true);
    }

    callback(new Error("نوع الملف غير مسموح"));
  },
});

function uploadBuffer(buffer) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: "ibrahim-plus-family",
        resource_type: "auto",
      },
      (error, result) => {
        if (error) return reject(error);
        resolve(result);
      }
    );

    stream.end(buffer);
  });
}

app.post(
  "/api/upload",
  authMiddleware,
  upload.single("file"),
  async (req, res) => {
    try {
      if (!cloudinaryReady) {
        return res.status(503).json({
          error: "خدمة رفع الملفات غير مهيأة",
        });
      }

      if (!req.file) {
        return res.status(400).json({ error: "اختر ملفًا أولًا" });
      }

      const result = await uploadBuffer(req.file.buffer);

      res.json({
        success: true,
        url: result.secure_url,
        publicId: result.public_id,
        type: result.resource_type,
        format: result.format,
      });
    } catch (err) {
      console.error("Upload:", err.message);
      res.status(500).json({ error: "تعذر رفع الملف" });
    }
  }
);

// ============================================================
// WEB PUSH & OFFLINE INCOMING CALLS
// ============================================================

app.get("/api/push/public-key", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query("SELECT public_key FROM push_config WHERE id = TRUE");
    if (!result.rowCount) return res.status(503).json({ error: "إعداد إشعارات المكالمات غير جاهز" });
    res.json({ publicKey: result.rows[0].public_key });
  } catch (err) {
    res.status(500).json({ error: "تعذر تجهيز إشعارات المكالمات" });
  }
});

app.post("/api/push/subscribe", authMiddleware, async (req, res) => {
  try {
    const subscription = req.body.subscription;
    if (!subscription || typeof subscription.endpoint !== "string" || !subscription.keys?.p256dh || !subscription.keys?.auth) {
      return res.status(400).json({ error: "بيانات الإشعارات غير مكتملة" });
    }
    await pool.query(
      `INSERT INTO push_subscriptions(user_id, endpoint, subscription)
       VALUES ($1, $2, $3::jsonb)
       ON CONFLICT(endpoint) DO UPDATE
       SET user_id = EXCLUDED.user_id,
           subscription = EXCLUDED.subscription,
           updated_at = NOW()`,
      [req.user.id, subscription.endpoint, JSON.stringify(subscription)]
    );
    res.json({ success: true });
  } catch (err) {
    console.error("Push subscribe:", err.message);
    res.status(500).json({ error: "تعذر تفعيل إشعارات المكالمات" });
  }
});

app.post("/api/push/unsubscribe", authMiddleware, async (req, res) => {
  try {
    const endpoint = String(req.body.endpoint || "");
    await pool.query("DELETE FROM push_subscriptions WHERE user_id = $1 AND endpoint = $2", [req.user.id, endpoint]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "تعذر إيقاف إشعارات المكالمات" });
  }
});

app.get("/api/calls/pending", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT pc.id AS "callId", pc.call_type AS "callType",
              pc.caller_id AS "callerId", u.username AS "callerName",
              u.avatar AS "callerAvatar"
       FROM pending_calls pc
       JOIN users u ON u.id = pc.caller_id
       WHERE pc.receiver_id = $1 AND pc.status = 'pending'
         AND pc.expires_at > NOW()
       ORDER BY pc.created_at DESC
       LIMIT 5`,
      [req.user.id]
    );
    res.json(result.rows);
  } catch (err) {
    console.error("Pending calls:", err.message);
    res.status(500).json({ error: "تعذر تحميل المكالمات الواردة" });
  }
});

app.post("/api/calls/respond", authMiddleware, async (req, res) => {
  try {
    const callId = String(req.body.callId || "");
    const accept = Boolean(req.body.accept);
    if (!isUuid(callId)) return res.status(400).json({ error: "مكالمة غير صالحة" });
    const result = await pool.query(
      `SELECT * FROM pending_calls
       WHERE id = $1 AND receiver_id = $2 AND status = 'pending'
         AND expires_at > NOW()
       LIMIT 1`,
      [callId, req.user.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: "انتهت صلاحية المكالمة" });
    const call = result.rows[0];
    await pool.query("UPDATE pending_calls SET status = $2 WHERE id = $1", [callId, accept ? "accepted" : "rejected"]);
    io.to(`user:${call.caller_id}`).emit(accept ? "call:accepted" : "call:rejected", { userId: req.user.id });
    res.json({ success: true, callerId: call.caller_id });
  } catch (err) {
    console.error("Respond pending call:", err.message);
    res.status(500).json({ error: "تعذر الرد على المكالمة" });
  }
});

// ============================================================
// LIVEKIT TOKENS
// ============================================================

function livekitConfigured() {
  return Boolean(
    process.env.LIVEKIT_API_KEY &&
    process.env.LIVEKIT_API_SECRET &&
    process.env.LIVEKIT_URL
  );
}

async function createLiveKitToken(user, roomName) {
  const token = new AccessToken(
    process.env.LIVEKIT_API_KEY,
    process.env.LIVEKIT_API_SECRET,
    {
      identity: String(user.id),
      name: user.username,
      ttl: "1h",
    }
  );

  token.addGrant({
    roomJoin: true,
    room: roomName,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true,
  });

  return await token.toJwt();
}

// Private calls
app.post("/api/calls/token", authMiddleware, async (req, res) => {
  try {
    const peerId = String(req.body.peerId || "");

    if (!isUuid(peerId) || peerId === String(req.user.id)) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }

    if (!(await areFriends(req.user.id, peerId))) {
      return res.status(403).json({ error: "المكالمات للأصدقاء فقط" });
    }

    if (await isBlocked(req.user.id, peerId)) {
      return res.status(403).json({ error: "الاتصال غير متاح" });
    }

    if (!livekitConfigured()) {
      return res.status(503).json({ error: "LiveKit غير مهيأ" });
    }

    const roomName = callRoomName(req.user.id, peerId);
    const token = await createLiveKitToken(req.user, roomName);

    res.json({
      serverUrl: process.env.LIVEKIT_URL.trim().replace(/^https:/i, "wss:").replace(/^http:/i, "ws:").replace(/\/$/, ""),
      token,
      roomName,
    });
  } catch (err) {
    console.error("Call token:", err.message);
    res.status(500).json({ error: "تعذر تجهيز المكالمة" });
  }
});

// Family voice room
app.post("/api/voice/room-token", authMiddleware, async (req, res) => {
  try {
    if (!livekitConfigured()) {
      return res.status(503).json({ error: "LiveKit غير مهيأ" });
    }

    const roomName = "family-general";
    const token = await createLiveKitToken(req.user, roomName);

    res.json({
      success: true,
      serverUrl: process.env.LIVEKIT_URL.trim().replace(/^https:/i, "wss:").replace(/^http:/i, "ws:").replace(/\/$/, ""),
      token,
      roomName,
    });
  } catch (err) {
    console.error("Voice room token:", err.message);
    res.status(500).json({ error: "تعذر تجهيز الغرفة الصوتية" });
  }
});

// ============================================================
// HEALTH CHECK
// ============================================================

app.get("/api/health", async (req, res) => {
  try {
    await pool.query("SELECT 1");

    res.json({
      success: true,
      service: "Ibrahim Plus Family",
      database: "connected",
      socket: "running",
      cloudinary: cloudinaryReady ? "configured" : "not configured",
      livekit: livekitConfigured() ? "configured" : "not configured",
      uptime: Math.round(process.uptime()),
    });
  } catch (err) {
    res.status(503).json({
      success: false,
      database: "disconnected",
    });
  }
});

// STATIC FRONTEND
// ============================================================

app.use(express.static(path.join(__dirname, "public")));

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

// ============================================================
// ERROR HANDLING
// ============================================================

app.use((err, req, res, next) => {
  console.error("Error:", err.message);

  if (err instanceof multer.MulterError) {
    return res.status(400).json({
      error: "الملف كبير أو تعذر رفعه",
    });
  }

  if (err.message === "Origin not allowed by CORS") {
    return res.status(403).json({
      error: "Origin not allowed",
    });
  }

  res.status(500).json({
    error: "حدث خطأ في الخادم",
  });
});

// ============================================================
// START
// ============================================================

async function ensureWebPushConfig() {
  let result = await pool.query("SELECT public_key, private_key FROM push_config WHERE id = TRUE");
  if (!result.rowCount) {
    const generated = webpush.generateVAPIDKeys();
    await pool.query(
      `INSERT INTO push_config(id, public_key, private_key)
       VALUES (TRUE, $1, $2) ON CONFLICT(id) DO NOTHING`,
      [generated.publicKey, generated.privateKey]
    );
    result = await pool.query("SELECT public_key, private_key FROM push_config WHERE id = TRUE");
  }
  const keys = result.rows[0];
  webpush.setVapidDetails("https://ibrahim-family-chat.onrender.com", keys.public_key, keys.private_key);
}

async function start() {
  try {
    await initDatabase();
    await ensureWebPushConfig();

    server.listen(PORT, () => {
      console.log("");
      console.log("======================================");
      console.log(" Ibrahim Plus Family");
      console.log(" Server is running");
      console.log(` Port: ${PORT}`);
      console.log(" PostgreSQL: Connected");
      console.log(" Socket.IO: Ready");
      console.log(` Cloudinary: ${cloudinaryReady ? "Ready" : "Not configured"}`);
      console.log(` LiveKit: ${livekitConfigured() ? "Ready" : "Not configured"}`);
      console.log(" Web Push: Ready");
      console.log("======================================");
      console.log("");
    });
  } catch (err) {
    console.error("Startup error:", err);
    process.exit(1);
  }
}

start();
 LOOP
        LOOP
          candidate := LPAD((FLOOR(RANDOM() * 1000000))::BIGINT::TEXT, 6, '0');
          EXIT WHEN NOT EXISTS (SELECT 1 FROM users WHERE user_number = candidate);
        END LOOP;
        UPDATE users SET user_number = candidate WHERE id = member.id;
      END LOOP;
    END $body$;

    CREATE UNIQUE INDEX IF NOT EXISTS users_user_number_uidx ON users(user_number);

    CREATE TABLE IF NOT EXISTS push_config (
      id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id = TRUE),
      public_key TEXT NOT NULL,
      private_key TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      endpoint TEXT NOT NULL UNIQUE,
      subscription JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS pending_calls (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      caller_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      receiver_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      call_type VARCHAR(10) NOT NULL DEFAULT 'audio',
      status VARCHAR(20) NOT NULL DEFAULT 'pending',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '90 seconds')
    );
    CREATE INDEX IF NOT EXISTS pending_calls_receiver_idx ON pending_calls(receiver_id, status, expires_at);
    CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx ON push_subscriptions(user_id);

    CREATE INDEX IF NOT EXISTS messages_created_idx ON messages(created_at DESC);
    CREATE INDEX IF NOT EXISTS messages_sender_idx ON messages(sender_id);
    CREATE INDEX IF NOT EXISTS messages_receiver_idx ON messages(receiver_id);
    CREATE INDEX IF NOT EXISTS friendships_receiver_idx ON friendships(addressee_id, status);
    CREATE INDEX IF NOT EXISTS friendships_requester_idx ON friendships(requester_id, status);
    CREATE INDEX IF NOT EXISTS blocks_blocker_idx ON blocks(blocker_id);
  `);
  console.log("Database initialized/migrated with existing UUID schema.");
}

// ============================================================
// ONLINE USERS
// ============================================================

const onlineUsers = new Map();

function markOnline(userId, socketId) {
  if (!onlineUsers.has(userId)) {
    onlineUsers.set(userId, new Set());
  }
  onlineUsers.get(userId).add(socketId);
}

function markOffline(userId, socketId) {
  const sockets = onlineUsers.get(userId);
  if (!sockets) return;

  sockets.delete(socketId);

  if (sockets.size === 0) {
    onlineUsers.delete(userId);
  }
}

function isOnline(userId) {
  return onlineUsers.has(String(userId));
}

// ============================================================
// AUTHENTICATION
// ============================================================

async function authMiddleware(req, res, next) {
  try {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ")
      ? header.slice(7)
      : req.headers.token;

    if (!token) {
      return res.status(401).json({ error: "يلزم تسجيل الدخول" });
    }

    const decoded = jwt.verify(token, JWT_SECRET);
    const user = await getUserById(decoded.userId);

    if (!user) {
      return res.status(401).json({ error: "الحساب غير موجود" });
    }

    req.user = user;
    next();
  } catch {
    return res.status(401).json({ error: "جلسة الدخول غير صالحة" });
  }
}

// ============================================================
// SOCKET AUTH
// ============================================================

io.use(async (socket, next) => {
  try {
    const token = socket.handshake.auth?.token;

    if (!token) return next(new Error("Authentication required"));

    const decoded = jwt.verify(token, JWT_SECRET);
    const user = await getUserById(decoded.userId);

    if (!user) return next(new Error("User not found"));

    socket.user = user;
    next();
  } catch {
    next(new Error("Invalid token"));
  }
});

// ============================================================
// SOCKET EVENTS
// ============================================================

const generalPresence = new Map();
let councilGame = null;
const councilQuiz = [
 {question:"كم عدد أيام الأسبوع؟",options:["5","7","10"],answer:1},
 {question:"ما عاصمة المملكة العربية السعودية؟",options:["جدة","الرياض","مكة"],answer:1},
 {question:"كم عدد ألوان قوس قزح؟",options:["5","6","7"],answer:2},
 {question:"أي كوكب يُعرف بالكوكب الأحمر؟",options:["المريخ","الزهرة","زحل"],answer:0}
];
function publicCouncilGame(){if(!councilGame)return null;const {answer,target,...visible}=councilGame;return visible;}

io.on("connection", (socket) => {
  const user = socket.user;
  const userId = String(user.id);

  markOnline(userId, socket.id);

  socket.join(`user:${userId}`);
  socket.join("family:general");

  socket.on("general:presence:join", () => {
    generalPresence.set(userId, { userId, username: user.username, avatar: user.avatar || null });
    io.to("family:general").emit("general:presence:update", Array.from(generalPresence.values()));
  });

  socket.on("general:presence:leave", () => {
    generalPresence.delete(userId);
    io.to("family:general").emit("general:presence:update", Array.from(generalPresence.values()));
  });

  socket.on("council:game:get",()=>socket.emit("council:game:state",publicCouncilGame()));
  socket.on("council:game:start",(payload={},callback)=>{
    const type=payload.type==="quiz"?"quiz":"number";
    if(type==="quiz"){
      const q=councilQuiz[Math.floor(Math.random()*councilQuiz.length)];
      councilGame={type,question:q.question,options:q.options,answer:q.answer,startedBy:userId,startedByName:user.username,winner:null,status:"playing"};
    }else{
      councilGame={type,question:"خمن رقمًا من 1 إلى 20",target:Math.floor(Math.random()*20)+1,startedBy:userId,startedByName:user.username,winner:null,status:"playing",guesses:0};
    }
    io.to("family:general").emit("council:game:state",publicCouncilGame());callback?.({success:true});
  });
  socket.on("council:game:answer",(payload={},callback)=>{
    if(!councilGame||councilGame.status!=="playing")return callback?.({success:false,error:"ما فيه لعبة شغالة الآن"});
    let correct=false;
    if(councilGame.type==="quiz"){const choice=Number(payload.choice);correct=Number.isInteger(choice)&&choice===councilGame.answer;}
    else{
      const guess=Number(payload.guess);
      if(!Number.isInteger(guess)||guess<1||guess>20)return callback?.({success:false,error:"اختر رقمًا من 1 إلى 20"});
      councilGame.guesses+=1;correct=guess===councilGame.target;
    }
    if(correct){councilGame.status="finished";councilGame.winner={id:userId,name:user.username};}
    io.to("family:general").emit("council:game:state",publicCouncilGame());
    callback?.({success:true,correct,hint:councilGame.type==="number"&&!correct?(Number(payload.guess)<councilGame.target?"الرقم أكبر":"الرقم أصغر"):null});
  });

  socket.emit("socket:ready", {
    user: safeUser(user),
  });

  io.emit("members:online", {
    userId,
    online: true,
  });

  // ----------------------------------------------------------
  // PUBLIC MESSAGE
  // ----------------------------------------------------------

  socket.on("family:message", async (payload = {}, callback) => {
    try {
      const message = normalizeMessage(payload.message);
      const mediaUrl = payload.mediaUrl || null;
      const mediaPublicId = payload.mediaPublicId || null;
      const mediaType = payload.mediaType || null;

      if (!validMessage(message)) {
        return callback?.({ success: false, error: "الرسالة طويلة" });
      }

      if (!message && !mediaUrl) {
        return callback?.({ success: false, error: "الرسالة فارغة" });
      }

      if (!validMediaUrl(mediaUrl)) {
        return callback?.({ success: false, error: "رابط وسائط غير صالح" });
      }

      const result = await pool.query(
        `INSERT INTO messages
         (sender_id, receiver_id, room, message, media_url, media_public_id, media_type)
         VALUES ($1, NULL, 'family-general', $2, $3, $4, $5)
         RETURNING *`,
        [userId, message || null, mediaUrl, mediaPublicId, mediaType]
      );

      const row = result.rows[0];

      const outgoing = {
        id: row.id,
        senderId: userId,
        senderName: user.username,
        senderAvatar: user.avatar,
        message: row.message,
        mediaUrl: row.media_url,
        mediaPublicId: row.media_public_id,
        mediaType: row.media_type,
        createdAt: row.created_at,
      };

      io.to("family:general").emit("family:new-message", outgoing);
      callback?.({ success: true, message: outgoing });
    } catch (err) {
      console.error("Public message:", err.message);
      callback?.({ success: false, error: "تعذر إرسال الرسالة" });
    }
  });

  // ----------------------------------------------------------
  // PRIVATE MESSAGE
  // ----------------------------------------------------------

  socket.on("private:message", async (payload = {}, callback) => {
    try {
      const receiverId = String(payload.receiverId || "");
      const message = normalizeMessage(payload.message);
      const mediaUrl = payload.mediaUrl || null;
      const mediaPublicId = payload.mediaPublicId || null;
      const mediaType = payload.mediaType || null;

      if (!isUuid(receiverId) || receiverId === userId) {
        return callback?.({ success: false, error: "مستلم غير صالح" });
      }

      if (!validMessage(message)) {
        return callback?.({ success: false, error: "الرسالة طويلة" });
      }

      if (!message && !mediaUrl) {
        return callback?.({ success: false, error: "الرسالة فارغة" });
      }

      if (!validMediaUrl(mediaUrl)) {
        return callback?.({ success: false, error: "رابط الوسائط غير صالح" });
      }

      if (!(await canMessage(userId, receiverId))) {
        return callback?.({
          success: false,
          error: "المستخدم لا يستقبل الرسائل أو إعدادات الخصوصية تمنع ذلك",
        });
      }

      const result = await pool.query(
        `INSERT INTO messages
         (sender_id, receiver_id, message, media_url, media_public_id, media_type)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [userId, receiverId, message || null, mediaUrl, mediaPublicId, mediaType]
      );

      const row = result.rows[0];

      const outgoing = {
        id: row.id,
        senderId: userId,
        senderName: user.username,
        senderAvatar: user.avatar,
        receiverId,
        message: row.message,
        mediaUrl: row.media_url,
        mediaPublicId: row.media_public_id,
        mediaType: row.media_type,
        createdAt: row.created_at,
      };

      io.to(`user:${userId}`).emit("private:new-message", outgoing);
      io.to(`user:${receiverId}`).emit("private:new-message", outgoing);

      callback?.({ success: true, message: outgoing });
    } catch (err) {
      console.error("Private message:", err.message);
      callback?.({ success: false, error: "تعذر إرسال الرسالة" });
    }
  });

  // ----------------------------------------------------------
  // TYPING
  // ----------------------------------------------------------

  socket.on("typing", (payload = {}) => {
    const receiverId = String(payload.receiverId || "");
    if (!receiverId) return;

    io.to(`user:${receiverId}`).emit("typing", {
      userId,
      username: user.username,
    });
  });

  // ----------------------------------------------------------
  // CALL INVITE
  // ----------------------------------------------------------

  socket.on("call:invite", async (payload = {}, callback) => {
    try {
      const receiverId = String(payload.receiverId || "");
      const callType = payload.callType === "video" ? "video" : "audio";

      if (!isUuid(receiverId) || receiverId === userId) {
        return callback?.({ success: false, error: "مستخدم غير صالح" });
      }

      if (!(await areFriends(userId, receiverId))) {
        return callback?.({ success: false, error: "المكالمات للأصدقاء فقط" });
      }

      if (!livekitConfigured()) {
        return callback?.({ success: false, error: "خدمة المكالمات غير مهيأة على الخادم" });
      }

      if (await isBlocked(userId, receiverId)) {
        return callback?.({ success: false, error: "الاتصال غير متاح" });
      }

      const roomName = callRoomName(userId, receiverId);
      const subscriptions = await pool.query("SELECT id, subscription FROM push_subscriptions WHERE user_id = $1",[receiverId]);
      const online = isOnline(receiverId);
      if (!online && !subscriptions.rowCount) return callback?.({success:false,error:"العضو غير متصل ولم يفعّل إشعارات المكالمات على جهازه"});
      // Push is sent even while Socket.IO still considers the mobile app online.
      let callId=null,pushDelivered=false;
      if(subscriptions.rowCount){
        const pending=await pool.query(`INSERT INTO pending_calls(caller_id,receiver_id,call_type) VALUES ($1,$2,$3) RETURNING id`,[userId,receiverId,callType]);
        callId=pending.rows[0].id;
        const payload=JSON.stringify({title:"مكالمة واردة — اتصالات إبراهيم الدولية",body:user.username+(callType==="video"?" يتصل بك فيديو":" يتصل بك صوتياً"),callId,callerName:user.username,callType});
        const deliveries=await Promise.allSettled(subscriptions.rows.map(async row=>{try{await webpush.sendNotification(row.subscription,payload,{TTL:120,urgency:"high"});return true;}catch(error){if(error.statusCode===404||error.statusCode===410)await pool.query("DELETE FROM push_subscriptions WHERE id=$1",[row.id]);throw error;}}));
        pushDelivered=deliveries.some(result=>result.status==="fulfilled");
        if(!pushDelivered){await pool.query("DELETE FROM pending_calls WHERE id=$1",[callId]);callId=null;if(!online)return callback?.({success:false,error:"تعذر إرسال إشعار المكالمة إلى جهاز العضو"});}
      }
      if(online)io.to(`user:${receiverId}`).emit("call:incoming",{callerId:userId,callerName:user.username,callerAvatar:user.avatar||null,callType,roomName,callId});
      callback?.({success:true,roomName,pending:!online,pushDelivered});
    } catch (err) {
      console.error("Call invite:", err.message);
      callback?.({ success: false, error: "تعذر بدء المكالمة" });
    }
  });

  socket.on("call:accept", (payload = {}) => {
    const callerId = String(payload.callerId || "");
    if (!isUuid(callerId)) return;

    io.to(`user:${callerId}`).emit("call:accepted", { userId });
    io.to(`user:${userId}`).emit("call:accepted", { userId: callerId });
  });

  socket.on("call:reject", (payload = {}) => {
    const callerId = String(payload.callerId || "");
    if (!callerId) return;

    io.to(`user:${callerId}`).emit("call:rejected", { userId });
  });

  socket.on("call:end", (payload = {}) => {
    const peerId = String(payload.peerId || "");
    if (!isUuid(peerId)) return;

    io.to(`user:${peerId}`).emit("call:ended", { userId });
  });

  // ----------------------------------------------------------
  // DISCONNECT
  // ----------------------------------------------------------

  socket.on("disconnect", () => {
    generalPresence.delete(userId);
    io.to("family:general").emit("general:presence:update", Array.from(generalPresence.values()));
    markOffline(userId, socket.id);

    if (!isOnline(userId)) {
      io.emit("members:online", {
        userId,
        online: false,
      });
    }
  });
});

// ============================================================
// LOGIN / JOIN
// ============================================================

app.post("/api/register", async (req, res) => {
  try {
    const username = String(req.body.username || "").trim();
    const password = String(req.body.password || "");
    if (!validUsername(username)) return res.status(400).json({ error: "اسم المستخدم يجب أن يكون من 3 إلى 24 حرفًا" });
    if (password.length < 8 || password.length > 200) return res.status(400).json({ error: "كلمة المرور يجب ألا تقل عن 8 أحرف" });
    const passwordHash = await bcrypt.hash(password, 12);
    const userNumber = await createUniqueUserNumber();
    const result = await pool.query(
      `INSERT INTO users(username, password, password_hash, user_number)
       VALUES ($1, $2, $2, $3) RETURNING *`,
      [username, passwordHash, userNumber]
    );
    const user = result.rows[0];
    return res.status(201).json({ success: true, token: createToken(user), user: safeUser(user) });
  } catch (err) {
    if (err.code === "23505") return res.status(409).json({ error: "اسم المستخدم مستخدم مسبقًا" });
    console.error("Register:", err.message);
    return res.status(500).json({ error: "تعذر إنشاء الحساب" });
  }
});

app.post("/api/login", async (req, res) => {
  try {
    const username = String(req.body.username || "").trim();
    const password = String(req.body.password || "");
    const user = await getUserByName(username);
    const storedHash = user?.password_hash || user?.password;
    if (!user || !storedHash || !(await bcrypt.compare(password, storedHash))) {
      return res.status(401).json({ error: "اسم المستخدم أو كلمة المرور غير صحيحة" });
    }
    return res.json({ success: true, token: createToken(user), user: safeUser(user) });
  } catch (err) {
    console.error("Login:", err.message);
    return res.status(500).json({ error: "تعذر تسجيل الدخول" });
  }
});

app.post("/api/join", (req, res) => {
  return res.status(410).json({
    error: "تسجيل الدخول بالاسم فقط لم يعد متاحاً. استخدم اسم المستخدم وكلمة المرور."
  });
});

app.patch("/api/account/password", authMiddleware, async (req, res) => {
  try {
    const currentPassword = String(req.body.currentPassword || "");
    const newPassword = String(req.body.newPassword || "");
    const confirmPassword = String(req.body.confirmPassword || "");

    if (newPassword.length < 8 || newPassword.length > 200) {
      return res.status(400).json({ error: "كلمة المرور الجديدة يجب أن تكون 8 أحرف على الأقل" });
    }
    if (newPassword !== confirmPassword) {
      return res.status(400).json({ error: "تأكيد كلمة المرور غير مطابق" });
    }

    const storedHash = req.user.password_hash || req.user.password;
    if (storedHash && !(await bcrypt.compare(currentPassword, storedHash))) {
      return res.status(401).json({ error: "كلمة المرور الحالية غير صحيحة" });
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);
    const result = await pool.query(
      "UPDATE users SET password = $2, password_hash = $2 WHERE id = $1 RETURNING *",
      [req.user.id, passwordHash]
    );
    return res.json({ success: true, user: safeUser(result.rows[0]) });
  } catch (err) {
    console.error("Password update:", err.message);
    return res.status(500).json({ error: "تعذر تحديث كلمة المرور" });
  }
});

// ============================================================
// CURRENT USER
// ============================================================

app.get("/api/me", authMiddleware, (req, res) => {
  res.json(safeUser(req.user));
});

app.get("/api/members/by-number/:number", authMiddleware, async (req, res) => {
  try {
    const number = String(req.params.number || "").trim().toUpperCase().replace(/^LV-/, "");
    if (!/^\d{6}$/.test(number)) {
      return res.status(400).json({ error: "اكتب رمز العضوية بالشكل LV-123456" });
    }
    const result = await pool.query(
      "SELECT * FROM users WHERE user_number = $1 AND id <> $2 LIMIT 1",
      [number, req.user.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: "ما لقينا عضواً بهذا الرقم" });
    return res.json({ ...safeUser(result.rows[0]), online: isOnline(result.rows[0].id) });
  } catch (err) {
    console.error("Member number search:", err.message);
    return res.status(500).json({ error: "تعذر البحث عن رقم العضوية" });
  }
});

app.post("/api/friends/add-by-number", authMiddleware, async (req, res) => {
  try {
    const number = String(req.body.userNumber || "").trim().toUpperCase().replace(/^LV-/, "");
    if (!/^\d{6}$/.test(number)) {
      return res.status(400).json({ error: "رمز العضوية غير صحيح" });
    }
    const targetResult = await pool.query("SELECT * FROM users WHERE user_number = $1 LIMIT 1", [number]);
    const target = targetResult.rows[0];
    if (!target || String(target.id) === String(req.user.id)) {
      return res.status(404).json({ error: "ما لقينا عضواً بهذا الرقم" });
    }
    if (await isBlocked(req.user.id, target.id)) {
      return res.status(403).json({ error: "لا يمكن إضافة هذا العضو" });
    }
    const existing = await pool.query(
      `SELECT id, status FROM friendships
       WHERE (requester_id = $1 AND addressee_id = $2)
          OR (requester_id = $2 AND addressee_id = $1)
       LIMIT 1`,
      [req.user.id, target.id]
    );
    if (existing.rowCount) {
      await pool.query("UPDATE friendships SET status = 'accepted' WHERE id = $1", [existing.rows[0].id]);
    } else {
      await pool.query(
        "INSERT INTO friendships(requester_id, addressee_id, status) VALUES ($1, $2, 'accepted')",
        [req.user.id, target.id]
      );
    }
    io.to(`user:${target.id}`).emit("friend:request:response", { userId: req.user.id, accepted: true });
    return res.json({ success: true, friend: { ...safeUser(target), online: isOnline(target.id) } });
  } catch (err) {
    console.error("Add friend by number:", err.message);
    return res.status(500).json({ error: "تعذرت إضافة العضو" });
  }
});

// ============================================================
// MEMBERS
// ============================================================

app.get("/api/members", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT * FROM users
       WHERE id <> $1
       ORDER BY username ASC`,
      [req.user.id]
    );

    res.json(
      result.rows.map(user => ({
        ...safeUser(user),
        online: isOnline(user.id),
      }))
    );
  } catch (err) {
    console.error("Members:", err.message);
    res.status(500).json({ error: "تعذر تحميل الأعضاء" });
  }
});

// ============================================================
// PROFILE
// ============================================================

app.patch("/api/profile", authMiddleware, async (req, res) => {
  try {
    const avatar = req.body.avatar;
    const background = req.body.background;
    const bio = req.body.bio;
    if (bio !== undefined && (typeof bio !== "string" || bio.length > 280)) {
      return res.status(400).json({ error: "الوصف يجب ألا يتجاوز 280 حرفًا" });
    }

    const result = await pool.query(
      `UPDATE users
       SET avatar = CASE
             WHEN $2::boolean THEN $3
             ELSE avatar
           END,
           background = CASE
             WHEN $4::boolean THEN $5
             ELSE background
           END,
           bio = CASE
             WHEN $6::boolean THEN $7
             ELSE bio
           END
       WHERE id = $1
       RETURNING *`,
      [
        req.user.id,
        avatar !== undefined,
        avatar ?? null,
        background !== undefined,
        background ?? null,
        bio !== undefined,
        bio ?? null,
      ]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    console.error("Profile:", err.message);
    res.status(500).json({ error: "تعذر تحديث الملف الشخصي" });
  }
});

app.delete("/api/profile/avatar", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `UPDATE users SET avatar = NULL
       WHERE id = $1 RETURNING *`,
      [req.user.id]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    res.status(500).json({ error: "تعذر حذف الصورة الشخصية" });
  }
});

app.delete("/api/profile/background", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `UPDATE users SET background = NULL
       WHERE id = $1 RETURNING *`,
      [req.user.id]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    res.status(500).json({ error: "تعذر حذف الخلفية" });
  }
});

// ============================================================
// PRIVACY
// ============================================================

app.patch("/api/privacy", authMiddleware, async (req, res) => {
  try {
    const enabled = Boolean(req.body.privateEnabled);

    const result = await pool.query(
      `UPDATE users
       SET private_enabled = $2
       WHERE id = $1 RETURNING *`,
      [req.user.id, enabled]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    res.status(500).json({ error: "تعذر تحديث الخصوصية" });
  }
});

app.patch("/api/privacy/messages", authMiddleware, async (req, res) => {
  try {
    const allowMessages = Boolean(req.body.allowMessages);
    const messagePrivacy = req.body.messagePrivacy || "friends";

    if (!["everyone", "friends"].includes(messagePrivacy)) {
      return res.status(400).json({ error: "إعداد غير صالح" });
    }

    const result = await pool.query(
      `UPDATE users
       SET allow_messages = $2,
           message_privacy = $3
       WHERE id = $1 RETURNING *`,
      [req.user.id, allowMessages, messagePrivacy]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    res.status(500).json({ error: "تعذر تحديث إعداد الرسائل" });
  }
});

// ============================================================
// FRIEND REQUESTS
// ============================================================

app.post("/api/friends/request", authMiddleware, async (req, res) => {
  try {
    const targetId = String(req.body.userId || "");
    if (!isUuid(targetId) || targetId === String(req.user.id)) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }
    const target = await getUserById(targetId);
    if (!target) return res.status(404).json({ error: "المستخدم غير موجود" });
    if (await isBlocked(req.user.id, targetId)) {
      return res.status(403).json({ error: "لا يمكن إرسال طلب لهذا المستخدم" });
    }
    if (await areFriends(req.user.id, targetId)) {
      return res.status(400).json({ error: "أنتم أصدقاء بالفعل" });
    }
    const reverse = await pool.query(
      `SELECT id FROM friendships
       WHERE requester_id = $1 AND addressee_id = $2 AND status = 'pending'`,
      [targetId, req.user.id]
    );
    if (reverse.rowCount) {
      await pool.query(`UPDATE friendships SET status = 'accepted' WHERE id = $1`, [reverse.rows[0].id]);
      io.to(`user:${targetId}`).emit("friend:request:response", { userId: req.user.id, accepted: true });
      return res.json({ success: true, accepted: true });
    }
    const existing = await pool.query(
      `SELECT id FROM friendships
       WHERE requester_id = $1 AND addressee_id = $2 AND status = 'pending'`,
      [req.user.id, targetId]
    );
    if (existing.rowCount) return res.status(409).json({ error: "الطلب مرسل مسبقًا" });
    const result = await pool.query(
      `INSERT INTO friendships(requester_id, addressee_id, status)
       VALUES ($1, $2, 'pending') RETURNING *`,
      [req.user.id, targetId]
    );
    io.to(`user:${targetId}`).emit("friend:request:new", {
      requestId: result.rows[0].id, userId: req.user.id, username: req.user.username
    });
    res.json({ success: true, request: result.rows[0] });
  } catch (err) {
    console.error("Friend request:", err.message);
    res.status(500).json({ error: "تعذر إرسال طلب الصداقة" });
  }
});

// ============================================================
// REQUEST LIST
// ============================================================

app.get("/api/friends/requests", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT f.id, f.requester_id, u.username, u.avatar, f.created_at
       FROM friendships f
       JOIN users u ON u.id = f.requester_id
       WHERE f.addressee_id = $1 AND f.status = 'pending'
       ORDER BY f.created_at DESC`,
      [req.user.id]
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: "تعذر تحميل الطلبات" });
  }
});

// ============================================================
// RESPOND TO REQUEST
// ============================================================

app.post("/api/friends/respond", authMiddleware, async (req, res) => {
  try {
    const requestId = String(req.body.requestId || "");
    const accept = Boolean(req.body.accept);
    if (!isUuid(requestId)) return res.status(400).json({ error: "طلب غير صالح" });
    const result = await pool.query(
      `SELECT * FROM friendships
       WHERE id = $1 AND addressee_id = $2 AND status = 'pending'`,
      [requestId, req.user.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: "الطلب غير موجود" });
    const request = result.rows[0];
    if (await isBlocked(req.user.id, request.requester_id)) {
      return res.status(403).json({ error: "لا يمكن قبول هذا الطلب" });
    }
    await pool.query(
      `UPDATE friendships SET status = $2 WHERE id = $1`,
      [requestId, accept ? "accepted" : "rejected"]
    );
    io.to(`user:${request.requester_id}`).emit("friend:request:response", {
      userId: req.user.id, accepted: accept
    });
    res.json({ success: true, accepted: accept });
  } catch (err) {
    console.error("Respond request:", err.message);
    res.status(500).json({ error: "تعذر الرد على الطلب" });
  }
});

// ============================================================
// FRIENDS
// ============================================================

app.get("/api/friends", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT DISTINCT u.*
       FROM friendships f
       JOIN users u ON u.id = CASE
         WHEN f.requester_id = $1 THEN f.addressee_id
         ELSE f.requester_id
       END
       WHERE f.status = 'accepted'
         AND (f.requester_id = $1 OR f.addressee_id = $1)
       ORDER BY u.username`,
      [req.user.id]
    );
    res.json(result.rows.map(u => ({ ...safeUser(u), online: isOnline(u.id) })));
  } catch (err) {
    console.error("Friends:", err.message);
    res.status(500).json({ error: "تعذر تحميل الأصدقاء" });
  }
});

app.delete("/api/friends/:userId", authMiddleware, async (req, res) => {
  try {
    const friendId = String(req.params.userId || "");

    await pool.query(
      `DELETE FROM friendships
       WHERE (requester_id = $1 AND addressee_id = $2)
          OR (requester_id = $2 AND addressee_id = $1)`,
      [req.user.id, friendId]
    );

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "تعذر إزالة الصديق" });
  }
});

// ============================================================
// BLOCK / UNBLOCK
// ============================================================

app.post("/api/block", authMiddleware, async (req, res) => {
  try {
    const targetId = String(req.body.userId || "");

    if (!targetId || targetId === req.user.id) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }

    const target = await getUserById(targetId);
    if (!target) return res.status(404).json({ error: "المستخدم غير موجود" });

    await pool.query(
      `INSERT INTO blocks(blocker_id, blocked_id)
       VALUES($1,$2)
       ON CONFLICT DO NOTHING`,
      [req.user.id, targetId]
    );

    await pool.query(
      `DELETE FROM friendships
       WHERE (requester_id = $1 AND addressee_id = $2)
          OR (requester_id = $2 AND addressee_id = $1)`,
      [req.user.id, targetId]
    );

    await pool.query(
      `UPDATE friendships
       SET status = 'rejected'
       WHERE ((requester_id = $1 AND addressee_id = $2)
          OR (requester_id = $2 AND addressee_id = $1))
       AND status = 'pending'`,
      [req.user.id, targetId]
    );

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "تعذر الحظر" });
  }
});

app.delete("/api/block/:userId", authMiddleware, async (req, res) => {
  try {
    await pool.query(
      `DELETE FROM blocks
       WHERE blocker_id = $1 AND blocked_id = $2`,
      [req.user.id, String(req.params.userId || "")]
    );

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "تعذر إلغاء الحظر" });
  }
});

app.get("/api/blocked", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT u.id, u.username, u.avatar
       FROM blocks b
       JOIN users u ON u.id = b.blocked_id
       WHERE b.blocker_id = $1
       ORDER BY u.username`,
      [req.user.id]
    );

    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: "تعذر تحميل المحظورين" });
  }
});

// ============================================================
// PUBLIC CHAT HISTORY
// ============================================================

app.get("/api/room-messages", authMiddleware, async (req, res) => {
  try {
    const limit = Math.max(
      1,
      Math.min(Number(req.query.limit) || 100, 200)
    );

    const result = await pool.query(
      `SELECT
         m.id,
         m.sender_id,
         u.username AS sender_name,
         u.avatar AS sender_avatar,
         m.message,
         m.media_url,
         m.media_public_id,
         m.media_type,
         m.created_at
       FROM messages m
       JOIN users u ON u.id = m.sender_id
       WHERE m.receiver_id IS NULL
         AND (m.room = 'family-general' OR m.room IS NULL)
       ORDER BY m.created_at DESC
       LIMIT $1`,
      [limit]
    );

    res.json(result.rows.reverse().map(publicMessage));
  } catch (err) {
    console.error("Public history:", err.message);
    res.status(500).json({ error: "تعذر تحميل الدردشة العامة" });
  }
});

// ============================================================
// PRIVATE CHAT HISTORY
// ============================================================

app.get("/api/messages/:userId", authMiddleware, async (req, res) => {
  try {
    const otherId = String(req.params.userId || "");

    if (!isUuid(otherId) || otherId === String(req.user.id)) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }

    if (await isBlocked(req.user.id, otherId)) {
      return res.status(403).json({ error: "المحادثة محظورة" });
    }

    // History is limited to friends
    if (!(await areFriends(req.user.id, otherId))) {
      return res.status(403).json({ error: "المحادثات للأصدقاء فقط" });
    }

    const result = await pool.query(
      `SELECT
         m.id,
         m.sender_id,
         su.username AS sender_name,
         su.avatar AS sender_avatar,
         m.receiver_id,
         m.message,
         m.media_url,
         m.media_public_id,
         m.media_type,
         m.created_at
       FROM messages m
       JOIN users su ON su.id = m.sender_id
       WHERE
         (m.sender_id = $1 AND m.receiver_id = $2)
         OR
         (m.sender_id = $2 AND m.receiver_id = $1)
       ORDER BY m.created_at ASC
       LIMIT 200`,
      [req.user.id, otherId]
    );

    res.json(result.rows.map(privateMessage));
  } catch (err) {
    console.error("Private history:", err.message);
    res.status(500).json({ error: "تعذر تحميل المحادثة" });
  }
});

app.get("/api/messages/:userId/media", authMiddleware, async (req, res) => {
  try {
    const otherId = String(req.params.userId || "");
    if (!isUuid(otherId) || otherId === String(req.user.id)) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }
    if (await isBlocked(req.user.id, otherId)) {
      return res.status(403).json({ error: "المحادثة محظورة" });
    }
    if (!(await areFriends(req.user.id, otherId))) {
      return res.status(403).json({ error: "الوسائط متاحة للأصدقاء فقط" });
    }
    const result = await pool.query(
      `SELECT m.id, m.sender_id, u.username AS sender_name, m.media_url,
              m.media_type, m.created_at
       FROM messages m
       JOIN users u ON u.id = m.sender_id
       WHERE ((m.sender_id = $1 AND m.receiver_id = $2)
           OR (m.sender_id = $2 AND m.receiver_id = $1))
         AND m.media_url IS NOT NULL
       ORDER BY m.created_at DESC
       LIMIT 300`,
      [req.user.id, otherId]
    );
    res.json(result.rows.map(row => ({
      id: row.id,
      senderId: row.sender_id,
      senderName: row.sender_name,
      mediaUrl: row.media_url,
      mediaType: row.media_type,
      createdAt: row.created_at,
    })));
  } catch (err) {
    console.error("Private media:", err.message);
    res.status(500).json({ error: "تعذر تحميل الصور والوسائط المحفوظة" });
  }
});

// ============================================================
// UPLOAD
// ============================================================

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 100 * 1024 * 1024 },
  fileFilter(req, file, callback) {
    const allowedTypes = [
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/gif",
      "video/mp4",
      "video/webm",
      "video/quicktime",
    ];

    if (allowedTypes.includes(file.mimetype)) {
      return callback(null, true);
    }

    callback(new Error("نوع الملف غير مسموح"));
  },
});

function uploadBuffer(buffer) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: "ibrahim-plus-family",
        resource_type: "auto",
      },
      (error, result) => {
        if (error) return reject(error);
        resolve(result);
      }
    );

    stream.end(buffer);
  });
}

app.post(
  "/api/upload",
  authMiddleware,
  upload.single("file"),
  async (req, res) => {
    try {
      if (!cloudinaryReady) {
        return res.status(503).json({
          error: "خدمة رفع الملفات غير مهيأة",
        });
      }

      if (!req.file) {
        return res.status(400).json({ error: "اختر ملفًا أولًا" });
      }

      const result = await uploadBuffer(req.file.buffer);

      res.json({
        success: true,
        url: result.secure_url,
        publicId: result.public_id,
        type: result.resource_type,
        format: result.format,
      });
    } catch (err) {
      console.error("Upload:", err.message);
      res.status(500).json({ error: "تعذر رفع الملف" });
    }
  }
);

// ============================================================
// WEB PUSH & OFFLINE INCOMING CALLS
// ============================================================

app.get("/api/push/public-key", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query("SELECT public_key FROM push_config WHERE id = TRUE");
    if (!result.rowCount) return res.status(503).json({ error: "إعداد إشعارات المكالمات غير جاهز" });
    res.json({ publicKey: result.rows[0].public_key });
  } catch (err) {
    res.status(500).json({ error: "تعذر تجهيز إشعارات المكالمات" });
  }
});

app.post("/api/push/subscribe", authMiddleware, async (req, res) => {
  try {
    const subscription = req.body.subscription;
    if (!subscription || typeof subscription.endpoint !== "string" || !subscription.keys?.p256dh || !subscription.keys?.auth) {
      return res.status(400).json({ error: "بيانات الإشعارات غير مكتملة" });
    }
    await pool.query(
      `INSERT INTO push_subscriptions(user_id, endpoint, subscription)
       VALUES ($1, $2, $3::jsonb)
       ON CONFLICT(endpoint) DO UPDATE
       SET user_id = EXCLUDED.user_id,
           subscription = EXCLUDED.subscription,
           updated_at = NOW()`,
      [req.user.id, subscription.endpoint, JSON.stringify(subscription)]
    );
    res.json({ success: true });
  } catch (err) {
    console.error("Push subscribe:", err.message);
    res.status(500).json({ error: "تعذر تفعيل إشعارات المكالمات" });
  }
});

app.post("/api/push/unsubscribe", authMiddleware, async (req, res) => {
  try {
    const endpoint = String(req.body.endpoint || "");
    await pool.query("DELETE FROM push_subscriptions WHERE user_id = $1 AND endpoint = $2", [req.user.id, endpoint]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "تعذر إيقاف إشعارات المكالمات" });
  }
});

app.get("/api/calls/pending", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT pc.id AS "callId", pc.call_type AS "callType",
              pc.caller_id AS "callerId", u.username AS "callerName",
              u.avatar AS "callerAvatar"
       FROM pending_calls pc
       JOIN users u ON u.id = pc.caller_id
       WHERE pc.receiver_id = $1 AND pc.status = 'pending'
         AND pc.expires_at > NOW()
       ORDER BY pc.created_at DESC
       LIMIT 5`,
      [req.user.id]
    );
    res.json(result.rows);
  } catch (err) {
    console.error("Pending calls:", err.message);
    res.status(500).json({ error: "تعذر تحميل المكالمات الواردة" });
  }
});

app.post("/api/calls/respond", authMiddleware, async (req, res) => {
  try {
    const callId = String(req.body.callId || "");
    const accept = Boolean(req.body.accept);
    if (!isUuid(callId)) return res.status(400).json({ error: "مكالمة غير صالحة" });
    const result = await pool.query(
      `SELECT * FROM pending_calls
       WHERE id = $1 AND receiver_id = $2 AND status = 'pending'
         AND expires_at > NOW()
       LIMIT 1`,
      [callId, req.user.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: "انتهت صلاحية المكالمة" });
    const call = result.rows[0];
    await pool.query("UPDATE pending_calls SET status = $2 WHERE id = $1", [callId, accept ? "accepted" : "rejected"]);
    io.to(`user:${call.caller_id}`).emit(accept ? "call:accepted" : "call:rejected", { userId: req.user.id });
    res.json({ success: true, callerId: call.caller_id });
  } catch (err) {
    console.error("Respond pending call:", err.message);
    res.status(500).json({ error: "تعذر الرد على المكالمة" });
  }
});

// ============================================================
// LIVEKIT TOKENS
// ============================================================

function livekitConfigured() {
  return Boolean(
    process.env.LIVEKIT_API_KEY &&
    process.env.LIVEKIT_API_SECRET &&
    process.env.LIVEKIT_URL
  );
}

async function createLiveKitToken(user, roomName) {
  const token = new AccessToken(
    process.env.LIVEKIT_API_KEY,
    process.env.LIVEKIT_API_SECRET,
    {
      identity: String(user.id),
      name: user.username,
      ttl: "1h",
    }
  );

  token.addGrant({
    roomJoin: true,
    room: roomName,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true,
  });

  return await token.toJwt();
}

// Private calls
app.post("/api/calls/token", authMiddleware, async (req, res) => {
  try {
    const peerId = String(req.body.peerId || "");

    if (!isUuid(peerId) || peerId === String(req.user.id)) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }

    if (!(await areFriends(req.user.id, peerId))) {
      return res.status(403).json({ error: "المكالمات للأصدقاء فقط" });
    }

    if (await isBlocked(req.user.id, peerId)) {
      return res.status(403).json({ error: "الاتصال غير متاح" });
    }

    if (!livekitConfigured()) {
      return res.status(503).json({ error: "LiveKit غير مهيأ" });
    }

    const roomName = callRoomName(req.user.id, peerId);
    const token = await createLiveKitToken(req.user, roomName);

    res.json({
      serverUrl: process.env.LIVEKIT_URL.trim().replace(/^https:/i, "wss:").replace(/^http:/i, "ws:").replace(/\/$/, ""),
      token,
      roomName,
    });
  } catch (err) {
    console.error("Call token:", err.message);
    res.status(500).json({ error: "تعذر تجهيز المكالمة" });
  }
});

// Family voice room
app.post("/api/voice/room-token", authMiddleware, async (req, res) => {
  try {
    if (!livekitConfigured()) {
      return res.status(503).json({ error: "LiveKit غير مهيأ" });
    }

    const roomName = "family-general";
    const token = await createLiveKitToken(req.user, roomName);

    res.json({
      success: true,
      serverUrl: process.env.LIVEKIT_URL.trim().replace(/^https:/i, "wss:").replace(/^http:/i, "ws:").replace(/\/$/, ""),
      token,
      roomName,
    });
  } catch (err) {
    console.error("Voice room token:", err.message);
    res.status(500).json({ error: "تعذر تجهيز الغرفة الصوتية" });
  }
});

// ============================================================
// HEALTH CHECK
// ============================================================

app.get("/api/health", async (req, res) => {
  try {
    await pool.query("SELECT 1");

    res.json({
      success: true,
      service: "Ibrahim Plus Family",
      database: "connected",
      socket: "running",
      cloudinary: cloudinaryReady ? "configured" : "not configured",
      livekit: livekitConfigured() ? "configured" : "not configured",
      uptime: Math.round(process.uptime()),
    });
  } catch (err) {
    res.status(503).json({
      success: false,
      database: "disconnected",
    });
  }
});

// STATIC FRONTEND
// ============================================================

app.use(express.static(path.join(__dirname, "public")));

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

// ============================================================
// ERROR HANDLING
// ============================================================

app.use((err, req, res, next) => {
  console.error("Error:", err.message);

  if (err instanceof multer.MulterError) {
    return res.status(400).json({
      error: "الملف كبير أو تعذر رفعه",
    });
  }

  if (err.message === "Origin not allowed by CORS") {
    return res.status(403).json({
      error: "Origin not allowed",
    });
  }

  res.status(500).json({
    error: "حدث خطأ في الخادم",
  });
});

// ============================================================
// START
// ============================================================

async function ensureWebPushConfig() {
  let result = await pool.query("SELECT public_key, private_key FROM push_config WHERE id = TRUE");
  if (!result.rowCount) {
    const generated = webpush.generateVAPIDKeys();
    await pool.query(
      `INSERT INTO push_config(id, public_key, private_key)
       VALUES (TRUE, $1, $2) ON CONFLICT(id) DO NOTHING`,
      [generated.publicKey, generated.privateKey]
    );
    result = await pool.query("SELECT public_key, private_key FROM push_config WHERE id = TRUE");
  }
  const keys = result.rows[0];
  webpush.setVapidDetails("https://ibrahim-family-chat.onrender.com", keys.public_key, keys.private_key);
}

async function start() {
  try {
    await initDatabase();
    await ensureWebPushConfig();

    server.listen(PORT, () => {
      console.log("");
      console.log("======================================");
      console.log(" Ibrahim Plus Family");
      console.log(" Server is running");
      console.log(` Port: ${PORT}`);
      console.log(" PostgreSQL: Connected");
      console.log(" Socket.IO: Ready");
      console.log(` Cloudinary: ${cloudinaryReady ? "Ready" : "Not configured"}`);
      console.log(` LiveKit: ${livekitConfigured() ? "Ready" : "Not configured"}`);
      console.log(" Web Push: Ready");
      console.log("======================================");
      console.log("");
    });
  } catch (err) {
    console.error("Startup error:", err);
    process.exit(1);
  }
}

start();
 LOOP
        LOOP
          candidate := LPAD((FLOOR(RANDOM() * 100000000))::BIGINT::TEXT, 8, '0');
          EXIT WHEN NOT EXISTS (SELECT 1 FROM users WHERE user_number = candidate);
        END LOOP;
        UPDATE users SET user_number = candidate WHERE id = member.id;
      END LOOP;
    END $body$;

    CREATE UNIQUE INDEX IF NOT EXISTS users_user_number_uidx ON users(user_number);

    CREATE TABLE IF NOT EXISTS push_config (
      id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id = TRUE),
      public_key TEXT NOT NULL,
      private_key TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      endpoint TEXT NOT NULL UNIQUE,
      subscription JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS pending_calls (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      caller_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      receiver_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      call_type VARCHAR(10) NOT NULL DEFAULT 'audio',
      status VARCHAR(20) NOT NULL DEFAULT 'pending',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '90 seconds')
    );
    CREATE INDEX IF NOT EXISTS pending_calls_receiver_idx ON pending_calls(receiver_id, status, expires_at);
    CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx ON push_subscriptions(user_id);

    CREATE INDEX IF NOT EXISTS messages_created_idx ON messages(created_at DESC);
    CREATE INDEX IF NOT EXISTS messages_sender_idx ON messages(sender_id);
    CREATE INDEX IF NOT EXISTS messages_receiver_idx ON messages(receiver_id);
    CREATE INDEX IF NOT EXISTS friendships_receiver_idx ON friendships(addressee_id, status);
    CREATE INDEX IF NOT EXISTS friendships_requester_idx ON friendships(requester_id, status);
    CREATE INDEX IF NOT EXISTS blocks_blocker_idx ON blocks(blocker_id);
  `);
  console.log("Database initialized/migrated with existing UUID schema.");
}

// ============================================================
// ONLINE USERS
// ============================================================

const onlineUsers = new Map();

function markOnline(userId, socketId) {
  if (!onlineUsers.has(userId)) {
    onlineUsers.set(userId, new Set());
  }
  onlineUsers.get(userId).add(socketId);
}

function markOffline(userId, socketId) {
  const sockets = onlineUsers.get(userId);
  if (!sockets) return;

  sockets.delete(socketId);

  if (sockets.size === 0) {
    onlineUsers.delete(userId);
  }
}

function isOnline(userId) {
  return onlineUsers.has(String(userId));
}

// ============================================================
// AUTHENTICATION
// ============================================================

async function authMiddleware(req, res, next) {
  try {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ")
      ? header.slice(7)
      : req.headers.token;

    if (!token) {
      return res.status(401).json({ error: "يلزم تسجيل الدخول" });
    }

    const decoded = jwt.verify(token, JWT_SECRET);
    const user = await getUserById(decoded.userId);

    if (!user) {
      return res.status(401).json({ error: "الحساب غير موجود" });
    }

    req.user = user;
    next();
  } catch {
    return res.status(401).json({ error: "جلسة الدخول غير صالحة" });
  }
}

// ============================================================
// SOCKET AUTH
// ============================================================

io.use(async (socket, next) => {
  try {
    const token = socket.handshake.auth?.token;

    if (!token) return next(new Error("Authentication required"));

    const decoded = jwt.verify(token, JWT_SECRET);
    const user = await getUserById(decoded.userId);

    if (!user) return next(new Error("User not found"));

    socket.user = user;
    next();
  } catch {
    next(new Error("Invalid token"));
  }
});

// ============================================================
// SOCKET EVENTS
// ============================================================

const generalPresence = new Map();
let councilGame = null;
const councilQuiz = [
 {question:"كم عدد أيام الأسبوع؟",options:["5","7","10"],answer:1},
 {question:"ما عاصمة المملكة العربية السعودية؟",options:["جدة","الرياض","مكة"],answer:1},
 {question:"كم عدد ألوان قوس قزح؟",options:["5","6","7"],answer:2},
 {question:"أي كوكب يُعرف بالكوكب الأحمر؟",options:["المريخ","الزهرة","زحل"],answer:0}
];
function publicCouncilGame(){if(!councilGame)return null;const {answer,target,...visible}=councilGame;return visible;}

io.on("connection", (socket) => {
  const user = socket.user;
  const userId = String(user.id);

  markOnline(userId, socket.id);

  socket.join(`user:${userId}`);
  socket.join("family:general");

  socket.on("general:presence:join", () => {
    generalPresence.set(userId, { userId, username: user.username, avatar: user.avatar || null });
    io.to("family:general").emit("general:presence:update", Array.from(generalPresence.values()));
  });

  socket.on("general:presence:leave", () => {
    generalPresence.delete(userId);
    io.to("family:general").emit("general:presence:update", Array.from(generalPresence.values()));
  });

  socket.on("council:game:get",()=>socket.emit("council:game:state",publicCouncilGame()));
  socket.on("council:game:start",(payload={},callback)=>{
    const type=payload.type==="quiz"?"quiz":"number";
    if(type==="quiz"){
      const q=councilQuiz[Math.floor(Math.random()*councilQuiz.length)];
      councilGame={type,question:q.question,options:q.options,answer:q.answer,startedBy:userId,startedByName:user.username,winner:null,status:"playing"};
    }else{
      councilGame={type,question:"خمن رقمًا من 1 إلى 20",target:Math.floor(Math.random()*20)+1,startedBy:userId,startedByName:user.username,winner:null,status:"playing",guesses:0};
    }
    io.to("family:general").emit("council:game:state",publicCouncilGame());callback?.({success:true});
  });
  socket.on("council:game:answer",(payload={},callback)=>{
    if(!councilGame||councilGame.status!=="playing")return callback?.({success:false,error:"ما فيه لعبة شغالة الآن"});
    let correct=false;
    if(councilGame.type==="quiz"){const choice=Number(payload.choice);correct=Number.isInteger(choice)&&choice===councilGame.answer;}
    else{
      const guess=Number(payload.guess);
      if(!Number.isInteger(guess)||guess<1||guess>20)return callback?.({success:false,error:"اختر رقمًا من 1 إلى 20"});
      councilGame.guesses+=1;correct=guess===councilGame.target;
    }
    if(correct){councilGame.status="finished";councilGame.winner={id:userId,name:user.username};}
    io.to("family:general").emit("council:game:state",publicCouncilGame());
    callback?.({success:true,correct,hint:councilGame.type==="number"&&!correct?(Number(payload.guess)<councilGame.target?"الرقم أكبر":"الرقم أصغر"):null});
  });

  socket.emit("socket:ready", {
    user: safeUser(user),
  });

  io.emit("members:online", {
    userId,
    online: true,
  });

  // ----------------------------------------------------------
  // PUBLIC MESSAGE
  // ----------------------------------------------------------

  socket.on("family:message", async (payload = {}, callback) => {
    try {
      const message = normalizeMessage(payload.message);
      const mediaUrl = payload.mediaUrl || null;
      const mediaPublicId = payload.mediaPublicId || null;
      const mediaType = payload.mediaType || null;

      if (!validMessage(message)) {
        return callback?.({ success: false, error: "الرسالة طويلة" });
      }

      if (!message && !mediaUrl) {
        return callback?.({ success: false, error: "الرسالة فارغة" });
      }

      if (!validMediaUrl(mediaUrl)) {
        return callback?.({ success: false, error: "رابط وسائط غير صالح" });
      }

      const result = await pool.query(
        `INSERT INTO messages
         (sender_id, receiver_id, room, message, media_url, media_public_id, media_type)
         VALUES ($1, NULL, 'family-general', $2, $3, $4, $5)
         RETURNING *`,
        [userId, message || null, mediaUrl, mediaPublicId, mediaType]
      );

      const row = result.rows[0];

      const outgoing = {
        id: row.id,
        senderId: userId,
        senderName: user.username,
        senderAvatar: user.avatar,
        message: row.message,
        mediaUrl: row.media_url,
        mediaPublicId: row.media_public_id,
        mediaType: row.media_type,
        createdAt: row.created_at,
      };

      io.to("family:general").emit("family:new-message", outgoing);
      callback?.({ success: true, message: outgoing });
    } catch (err) {
      console.error("Public message:", err.message);
      callback?.({ success: false, error: "تعذر إرسال الرسالة" });
    }
  });

  // ----------------------------------------------------------
  // PRIVATE MESSAGE
  // ----------------------------------------------------------

  socket.on("private:message", async (payload = {}, callback) => {
    try {
      const receiverId = String(payload.receiverId || "");
      const message = normalizeMessage(payload.message);
      const mediaUrl = payload.mediaUrl || null;
      const mediaPublicId = payload.mediaPublicId || null;
      const mediaType = payload.mediaType || null;

      if (!isUuid(receiverId) || receiverId === userId) {
        return callback?.({ success: false, error: "مستلم غير صالح" });
      }

      if (!validMessage(message)) {
        return callback?.({ success: false, error: "الرسالة طويلة" });
      }

      if (!message && !mediaUrl) {
        return callback?.({ success: false, error: "الرسالة فارغة" });
      }

      if (!validMediaUrl(mediaUrl)) {
        return callback?.({ success: false, error: "رابط الوسائط غير صالح" });
      }

      if (!(await canMessage(userId, receiverId))) {
        return callback?.({
          success: false,
          error: "المستخدم لا يستقبل الرسائل أو إعدادات الخصوصية تمنع ذلك",
        });
      }

      const result = await pool.query(
        `INSERT INTO messages
         (sender_id, receiver_id, message, media_url, media_public_id, media_type)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [userId, receiverId, message || null, mediaUrl, mediaPublicId, mediaType]
      );

      const row = result.rows[0];

      const outgoing = {
        id: row.id,
        senderId: userId,
        senderName: user.username,
        senderAvatar: user.avatar,
        receiverId,
        message: row.message,
        mediaUrl: row.media_url,
        mediaPublicId: row.media_public_id,
        mediaType: row.media_type,
        createdAt: row.created_at,
      };

      io.to(`user:${userId}`).emit("private:new-message", outgoing);
      io.to(`user:${receiverId}`).emit("private:new-message", outgoing);

      callback?.({ success: true, message: outgoing });
    } catch (err) {
      console.error("Private message:", err.message);
      callback?.({ success: false, error: "تعذر إرسال الرسالة" });
    }
  });

  // ----------------------------------------------------------
  // TYPING
  // ----------------------------------------------------------

  socket.on("typing", (payload = {}) => {
    const receiverId = String(payload.receiverId || "");
    if (!receiverId) return;

    io.to(`user:${receiverId}`).emit("typing", {
      userId,
      username: user.username,
    });
  });

  // ----------------------------------------------------------
  // CALL INVITE
  // ----------------------------------------------------------

  socket.on("call:invite", async (payload = {}, callback) => {
    try {
      const receiverId = String(payload.receiverId || "");
      const callType = payload.callType === "video" ? "video" : "audio";

      if (!isUuid(receiverId) || receiverId === userId) {
        return callback?.({ success: false, error: "مستخدم غير صالح" });
      }

      if (!(await areFriends(userId, receiverId))) {
        return callback?.({ success: false, error: "المكالمات للأصدقاء فقط" });
      }

      if (!livekitConfigured()) {
        return callback?.({ success: false, error: "خدمة المكالمات غير مهيأة على الخادم" });
      }

      if (await isBlocked(userId, receiverId)) {
        return callback?.({ success: false, error: "الاتصال غير متاح" });
      }

      const roomName = callRoomName(userId, receiverId);
      const subscriptions = await pool.query("SELECT id, subscription FROM push_subscriptions WHERE user_id = $1",[receiverId]);
      const online = isOnline(receiverId);
      if (!online && !subscriptions.rowCount) return callback?.({success:false,error:"العضو غير متصل ولم يفعّل إشعارات المكالمات على جهازه"});
      // Push is sent even while Socket.IO still considers the mobile app online.
      let callId=null,pushDelivered=false;
      if(subscriptions.rowCount){
        const pending=await pool.query(`INSERT INTO pending_calls(caller_id,receiver_id,call_type) VALUES ($1,$2,$3) RETURNING id`,[userId,receiverId,callType]);
        callId=pending.rows[0].id;
        const payload=JSON.stringify({title:"مكالمة واردة — اتصالات إبراهيم الدولية",body:user.username+(callType==="video"?" يتصل بك فيديو":" يتصل بك صوتياً"),callId,callerName:user.username,callType});
        const deliveries=await Promise.allSettled(subscriptions.rows.map(async row=>{try{await webpush.sendNotification(row.subscription,payload,{TTL:120,urgency:"high"});return true;}catch(error){if(error.statusCode===404||error.statusCode===410)await pool.query("DELETE FROM push_subscriptions WHERE id=$1",[row.id]);throw error;}}));
        pushDelivered=deliveries.some(result=>result.status==="fulfilled");
        if(!pushDelivered){await pool.query("DELETE FROM pending_calls WHERE id=$1",[callId]);callId=null;if(!online)return callback?.({success:false,error:"تعذر إرسال إشعار المكالمة إلى جهاز العضو"});}
      }
      if(online)io.to(`user:${receiverId}`).emit("call:incoming",{callerId:userId,callerName:user.username,callerAvatar:user.avatar||null,callType,roomName,callId});
      callback?.({success:true,roomName,pending:!online,pushDelivered});
    } catch (err) {
      console.error("Call invite:", err.message);
      callback?.({ success: false, error: "تعذر بدء المكالمة" });
    }
  });

  socket.on("call:accept", (payload = {}) => {
    const callerId = String(payload.callerId || "");
    if (!isUuid(callerId)) return;

    io.to(`user:${callerId}`).emit("call:accepted", { userId });
    io.to(`user:${userId}`).emit("call:accepted", { userId: callerId });
  });

  socket.on("call:reject", (payload = {}) => {
    const callerId = String(payload.callerId || "");
    if (!callerId) return;

    io.to(`user:${callerId}`).emit("call:rejected", { userId });
  });

  socket.on("call:end", (payload = {}) => {
    const peerId = String(payload.peerId || "");
    if (!isUuid(peerId)) return;

    io.to(`user:${peerId}`).emit("call:ended", { userId });
  });

  // ----------------------------------------------------------
  // DISCONNECT
  // ----------------------------------------------------------

  socket.on("disconnect", () => {
    generalPresence.delete(userId);
    io.to("family:general").emit("general:presence:update", Array.from(generalPresence.values()));
    markOffline(userId, socket.id);

    if (!isOnline(userId)) {
      io.emit("members:online", {
        userId,
        online: false,
      });
    }
  });
});

// ============================================================
// LOGIN / JOIN
// ============================================================

app.post("/api/register", async (req, res) => {
  try {
    const username = String(req.body.username || "").trim();
    const password = String(req.body.password || "");
    if (!validUsername(username)) return res.status(400).json({ error: "اسم المستخدم يجب أن يكون من 3 إلى 24 حرفًا" });
    if (password.length < 8 || password.length > 200) return res.status(400).json({ error: "كلمة المرور يجب ألا تقل عن 8 أحرف" });
    const passwordHash = await bcrypt.hash(password, 12);
    const userNumber = await createUniqueUserNumber();
    const result = await pool.query(
      `INSERT INTO users(username, password, password_hash, user_number)
       VALUES ($1, $2, $2, $3) RETURNING *`,
      [username, passwordHash, userNumber]
    );
    const user = result.rows[0];
    return res.status(201).json({ success: true, token: createToken(user), user: safeUser(user) });
  } catch (err) {
    if (err.code === "23505") return res.status(409).json({ error: "اسم المستخدم مستخدم مسبقًا" });
    console.error("Register:", err.message);
    return res.status(500).json({ error: "تعذر إنشاء الحساب" });
  }
});

app.post("/api/login", async (req, res) => {
  try {
    const username = String(req.body.username || "").trim();
    const password = String(req.body.password || "");
    const user = await getUserByName(username);
    const storedHash = user?.password_hash || user?.password;
    if (!user || !storedHash || !(await bcrypt.compare(password, storedHash))) {
      return res.status(401).json({ error: "اسم المستخدم أو كلمة المرور غير صحيحة" });
    }
    return res.json({ success: true, token: createToken(user), user: safeUser(user) });
  } catch (err) {
    console.error("Login:", err.message);
    return res.status(500).json({ error: "تعذر تسجيل الدخول" });
  }
});

app.post("/api/join", (req, res) => {
  return res.status(410).json({
    error: "تسجيل الدخول بالاسم فقط لم يعد متاحاً. استخدم اسم المستخدم وكلمة المرور."
  });
});

app.patch("/api/account/password", authMiddleware, async (req, res) => {
  try {
    const currentPassword = String(req.body.currentPassword || "");
    const newPassword = String(req.body.newPassword || "");
    const confirmPassword = String(req.body.confirmPassword || "");

    if (newPassword.length < 8 || newPassword.length > 200) {
      return res.status(400).json({ error: "كلمة المرور الجديدة يجب أن تكون 8 أحرف على الأقل" });
    }
    if (newPassword !== confirmPassword) {
      return res.status(400).json({ error: "تأكيد كلمة المرور غير مطابق" });
    }

    const storedHash = req.user.password_hash || req.user.password;
    if (storedHash && !(await bcrypt.compare(currentPassword, storedHash))) {
      return res.status(401).json({ error: "كلمة المرور الحالية غير صحيحة" });
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);
    const result = await pool.query(
      "UPDATE users SET password = $2, password_hash = $2 WHERE id = $1 RETURNING *",
      [req.user.id, passwordHash]
    );
    return res.json({ success: true, user: safeUser(result.rows[0]) });
  } catch (err) {
    console.error("Password update:", err.message);
    return res.status(500).json({ error: "تعذر تحديث كلمة المرور" });
  }
});

// ============================================================
// CURRENT USER
// ============================================================

app.get("/api/me", authMiddleware, (req, res) => {
  res.json(safeUser(req.user));
});

app.get("/api/members/by-number/:number", authMiddleware, async (req, res) => {
  try {
    const number = String(req.params.number || "").trim().toUpperCase().replace(/^LV-/, "");
    if (!/^\d{6}$/.test(number)) {
      return res.status(400).json({ error: "اكتب رمز العضوية بالشكل LV-123456" });
    }
    const result = await pool.query(
      "SELECT * FROM users WHERE user_number = $1 AND id <> $2 LIMIT 1",
      [number, req.user.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: "ما لقينا عضواً بهذا الرقم" });
    return res.json({ ...safeUser(result.rows[0]), online: isOnline(result.rows[0].id) });
  } catch (err) {
    console.error("Member number search:", err.message);
    return res.status(500).json({ error: "تعذر البحث عن رقم العضوية" });
  }
});

app.post("/api/friends/add-by-number", authMiddleware, async (req, res) => {
  try {
    const number = String(req.body.userNumber || "").trim().toUpperCase().replace(/^LV-/, "");
    if (!/^\d{6}$/.test(number)) {
      return res.status(400).json({ error: "رمز العضوية غير صحيح" });
    }
    const targetResult = await pool.query("SELECT * FROM users WHERE user_number = $1 LIMIT 1", [number]);
    const target = targetResult.rows[0];
    if (!target || String(target.id) === String(req.user.id)) {
      return res.status(404).json({ error: "ما لقينا عضواً بهذا الرقم" });
    }
    if (await isBlocked(req.user.id, target.id)) {
      return res.status(403).json({ error: "لا يمكن إضافة هذا العضو" });
    }
    const existing = await pool.query(
      `SELECT id, status FROM friendships
       WHERE (requester_id = $1 AND addressee_id = $2)
          OR (requester_id = $2 AND addressee_id = $1)
       LIMIT 1`,
      [req.user.id, target.id]
    );
    if (existing.rowCount) {
      await pool.query("UPDATE friendships SET status = 'accepted' WHERE id = $1", [existing.rows[0].id]);
    } else {
      await pool.query(
        "INSERT INTO friendships(requester_id, addressee_id, status) VALUES ($1, $2, 'accepted')",
        [req.user.id, target.id]
      );
    }
    io.to(`user:${target.id}`).emit("friend:request:response", { userId: req.user.id, accepted: true });
    return res.json({ success: true, friend: { ...safeUser(target), online: isOnline(target.id) } });
  } catch (err) {
    console.error("Add friend by number:", err.message);
    return res.status(500).json({ error: "تعذرت إضافة العضو" });
  }
});

// ============================================================
// MEMBERS
// ============================================================

app.get("/api/members", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT * FROM users
       WHERE id <> $1
       ORDER BY username ASC`,
      [req.user.id]
    );

    res.json(
      result.rows.map(user => ({
        ...safeUser(user),
        online: isOnline(user.id),
      }))
    );
  } catch (err) {
    console.error("Members:", err.message);
    res.status(500).json({ error: "تعذر تحميل الأعضاء" });
  }
});

// ============================================================
// PROFILE
// ============================================================

app.patch("/api/profile", authMiddleware, async (req, res) => {
  try {
    const avatar = req.body.avatar;
    const background = req.body.background;
    const bio = req.body.bio;
    if (bio !== undefined && (typeof bio !== "string" || bio.length > 280)) {
      return res.status(400).json({ error: "الوصف يجب ألا يتجاوز 280 حرفًا" });
    }

    const result = await pool.query(
      `UPDATE users
       SET avatar = CASE
             WHEN $2::boolean THEN $3
             ELSE avatar
           END,
           background = CASE
             WHEN $4::boolean THEN $5
             ELSE background
           END,
           bio = CASE
             WHEN $6::boolean THEN $7
             ELSE bio
           END
       WHERE id = $1
       RETURNING *`,
      [
        req.user.id,
        avatar !== undefined,
        avatar ?? null,
        background !== undefined,
        background ?? null,
        bio !== undefined,
        bio ?? null,
      ]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    console.error("Profile:", err.message);
    res.status(500).json({ error: "تعذر تحديث الملف الشخصي" });
  }
});

app.delete("/api/profile/avatar", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `UPDATE users SET avatar = NULL
       WHERE id = $1 RETURNING *`,
      [req.user.id]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    res.status(500).json({ error: "تعذر حذف الصورة الشخصية" });
  }
});

app.delete("/api/profile/background", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `UPDATE users SET background = NULL
       WHERE id = $1 RETURNING *`,
      [req.user.id]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    res.status(500).json({ error: "تعذر حذف الخلفية" });
  }
});

// ============================================================
// PRIVACY
// ============================================================

app.patch("/api/privacy", authMiddleware, async (req, res) => {
  try {
    const enabled = Boolean(req.body.privateEnabled);

    const result = await pool.query(
      `UPDATE users
       SET private_enabled = $2
       WHERE id = $1 RETURNING *`,
      [req.user.id, enabled]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    res.status(500).json({ error: "تعذر تحديث الخصوصية" });
  }
});

app.patch("/api/privacy/messages", authMiddleware, async (req, res) => {
  try {
    const allowMessages = Boolean(req.body.allowMessages);
    const messagePrivacy = req.body.messagePrivacy || "friends";

    if (!["everyone", "friends"].includes(messagePrivacy)) {
      return res.status(400).json({ error: "إعداد غير صالح" });
    }

    const result = await pool.query(
      `UPDATE users
       SET allow_messages = $2,
           message_privacy = $3
       WHERE id = $1 RETURNING *`,
      [req.user.id, allowMessages, messagePrivacy]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    res.status(500).json({ error: "تعذر تحديث إعداد الرسائل" });
  }
});

// ============================================================
// FRIEND REQUESTS
// ============================================================

app.post("/api/friends/request", authMiddleware, async (req, res) => {
  try {
    const targetId = String(req.body.userId || "");
    if (!isUuid(targetId) || targetId === String(req.user.id)) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }
    const target = await getUserById(targetId);
    if (!target) return res.status(404).json({ error: "المستخدم غير موجود" });
    if (await isBlocked(req.user.id, targetId)) {
      return res.status(403).json({ error: "لا يمكن إرسال طلب لهذا المستخدم" });
    }
    if (await areFriends(req.user.id, targetId)) {
      return res.status(400).json({ error: "أنتم أصدقاء بالفعل" });
    }
    const reverse = await pool.query(
      `SELECT id FROM friendships
       WHERE requester_id = $1 AND addressee_id = $2 AND status = 'pending'`,
      [targetId, req.user.id]
    );
    if (reverse.rowCount) {
      await pool.query(`UPDATE friendships SET status = 'accepted' WHERE id = $1`, [reverse.rows[0].id]);
      io.to(`user:${targetId}`).emit("friend:request:response", { userId: req.user.id, accepted: true });
      return res.json({ success: true, accepted: true });
    }
    const existing = await pool.query(
      `SELECT id FROM friendships
       WHERE requester_id = $1 AND addressee_id = $2 AND status = 'pending'`,
      [req.user.id, targetId]
    );
    if (existing.rowCount) return res.status(409).json({ error: "الطلب مرسل مسبقًا" });
    const result = await pool.query(
      `INSERT INTO friendships(requester_id, addressee_id, status)
       VALUES ($1, $2, 'pending') RETURNING *`,
      [req.user.id, targetId]
    );
    io.to(`user:${targetId}`).emit("friend:request:new", {
      requestId: result.rows[0].id, userId: req.user.id, username: req.user.username
    });
    res.json({ success: true, request: result.rows[0] });
  } catch (err) {
    console.error("Friend request:", err.message);
    res.status(500).json({ error: "تعذر إرسال طلب الصداقة" });
  }
});

// ============================================================
// REQUEST LIST
// ============================================================

app.get("/api/friends/requests", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT f.id, f.requester_id, u.username, u.avatar, f.created_at
       FROM friendships f
       JOIN users u ON u.id = f.requester_id
       WHERE f.addressee_id = $1 AND f.status = 'pending'
       ORDER BY f.created_at DESC`,
      [req.user.id]
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: "تعذر تحميل الطلبات" });
  }
});

// ============================================================
// RESPOND TO REQUEST
// ============================================================

app.post("/api/friends/respond", authMiddleware, async (req, res) => {
  try {
    const requestId = String(req.body.requestId || "");
    const accept = Boolean(req.body.accept);
    if (!isUuid(requestId)) return res.status(400).json({ error: "طلب غير صالح" });
    const result = await pool.query(
      `SELECT * FROM friendships
       WHERE id = $1 AND addressee_id = $2 AND status = 'pending'`,
      [requestId, req.user.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: "الطلب غير موجود" });
    const request = result.rows[0];
    if (await isBlocked(req.user.id, request.requester_id)) {
      return res.status(403).json({ error: "لا يمكن قبول هذا الطلب" });
    }
    await pool.query(
      `UPDATE friendships SET status = $2 WHERE id = $1`,
      [requestId, accept ? "accepted" : "rejected"]
    );
    io.to(`user:${request.requester_id}`).emit("friend:request:response", {
      userId: req.user.id, accepted: accept
    });
    res.json({ success: true, accepted: accept });
  } catch (err) {
    console.error("Respond request:", err.message);
    res.status(500).json({ error: "تعذر الرد على الطلب" });
  }
});

// ============================================================
// FRIENDS
// ============================================================

app.get("/api/friends", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT DISTINCT u.*
       FROM friendships f
       JOIN users u ON u.id = CASE
         WHEN f.requester_id = $1 THEN f.addressee_id
         ELSE f.requester_id
       END
       WHERE f.status = 'accepted'
         AND (f.requester_id = $1 OR f.addressee_id = $1)
       ORDER BY u.username`,
      [req.user.id]
    );
    res.json(result.rows.map(u => ({ ...safeUser(u), online: isOnline(u.id) })));
  } catch (err) {
    console.error("Friends:", err.message);
    res.status(500).json({ error: "تعذر تحميل الأصدقاء" });
  }
});

app.delete("/api/friends/:userId", authMiddleware, async (req, res) => {
  try {
    const friendId = String(req.params.userId || "");

    await pool.query(
      `DELETE FROM friendships
       WHERE (requester_id = $1 AND addressee_id = $2)
          OR (requester_id = $2 AND addressee_id = $1)`,
      [req.user.id, friendId]
    );

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "تعذر إزالة الصديق" });
  }
});

// ============================================================
// BLOCK / UNBLOCK
// ============================================================

app.post("/api/block", authMiddleware, async (req, res) => {
  try {
    const targetId = String(req.body.userId || "");

    if (!targetId || targetId === req.user.id) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }

    const target = await getUserById(targetId);
    if (!target) return res.status(404).json({ error: "المستخدم غير موجود" });

    await pool.query(
      `INSERT INTO blocks(blocker_id, blocked_id)
       VALUES($1,$2)
       ON CONFLICT DO NOTHING`,
      [req.user.id, targetId]
    );

    await pool.query(
      `DELETE FROM friendships
       WHERE (requester_id = $1 AND addressee_id = $2)
          OR (requester_id = $2 AND addressee_id = $1)`,
      [req.user.id, targetId]
    );

    await pool.query(
      `UPDATE friendships
       SET status = 'rejected'
       WHERE ((requester_id = $1 AND addressee_id = $2)
          OR (requester_id = $2 AND addressee_id = $1))
       AND status = 'pending'`,
      [req.user.id, targetId]
    );

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "تعذر الحظر" });
  }
});

app.delete("/api/block/:userId", authMiddleware, async (req, res) => {
  try {
    await pool.query(
      `DELETE FROM blocks
       WHERE blocker_id = $1 AND blocked_id = $2`,
      [req.user.id, String(req.params.userId || "")]
    );

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "تعذر إلغاء الحظر" });
  }
});

app.get("/api/blocked", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT u.id, u.username, u.avatar
       FROM blocks b
       JOIN users u ON u.id = b.blocked_id
       WHERE b.blocker_id = $1
       ORDER BY u.username`,
      [req.user.id]
    );

    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: "تعذر تحميل المحظورين" });
  }
});

// ============================================================
// PUBLIC CHAT HISTORY
// ============================================================

app.get("/api/room-messages", authMiddleware, async (req, res) => {
  try {
    const limit = Math.max(
      1,
      Math.min(Number(req.query.limit) || 100, 200)
    );

    const result = await pool.query(
      `SELECT
         m.id,
         m.sender_id,
         u.username AS sender_name,
         u.avatar AS sender_avatar,
         m.message,
         m.media_url,
         m.media_public_id,
         m.media_type,
         m.created_at
       FROM messages m
       JOIN users u ON u.id = m.sender_id
       WHERE m.receiver_id IS NULL
         AND (m.room = 'family-general' OR m.room IS NULL)
       ORDER BY m.created_at DESC
       LIMIT $1`,
      [limit]
    );

    res.json(result.rows.reverse().map(publicMessage));
  } catch (err) {
    console.error("Public history:", err.message);
    res.status(500).json({ error: "تعذر تحميل الدردشة العامة" });
  }
});

// ============================================================
// PRIVATE CHAT HISTORY
// ============================================================

app.get("/api/messages/:userId", authMiddleware, async (req, res) => {
  try {
    const otherId = String(req.params.userId || "");

    if (!isUuid(otherId) || otherId === String(req.user.id)) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }

    if (await isBlocked(req.user.id, otherId)) {
      return res.status(403).json({ error: "المحادثة محظورة" });
    }

    // History is limited to friends
    if (!(await areFriends(req.user.id, otherId))) {
      return res.status(403).json({ error: "المحادثات للأصدقاء فقط" });
    }

    const result = await pool.query(
      `SELECT
         m.id,
         m.sender_id,
         su.username AS sender_name,
         su.avatar AS sender_avatar,
         m.receiver_id,
         m.message,
         m.media_url,
         m.media_public_id,
         m.media_type,
         m.created_at
       FROM messages m
       JOIN users su ON su.id = m.sender_id
       WHERE
         (m.sender_id = $1 AND m.receiver_id = $2)
         OR
         (m.sender_id = $2 AND m.receiver_id = $1)
       ORDER BY m.created_at ASC
       LIMIT 200`,
      [req.user.id, otherId]
    );

    res.json(result.rows.map(privateMessage));
  } catch (err) {
    console.error("Private history:", err.message);
    res.status(500).json({ error: "تعذر تحميل المحادثة" });
  }
});

app.get("/api/messages/:userId/media", authMiddleware, async (req, res) => {
  try {
    const otherId = String(req.params.userId || "");
    if (!isUuid(otherId) || otherId === String(req.user.id)) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }
    if (await isBlocked(req.user.id, otherId)) {
      return res.status(403).json({ error: "المحادثة محظورة" });
    }
    if (!(await areFriends(req.user.id, otherId))) {
      return res.status(403).json({ error: "الوسائط متاحة للأصدقاء فقط" });
    }
    const result = await pool.query(
      `SELECT m.id, m.sender_id, u.username AS sender_name, m.media_url,
              m.media_type, m.created_at
       FROM messages m
       JOIN users u ON u.id = m.sender_id
       WHERE ((m.sender_id = $1 AND m.receiver_id = $2)
           OR (m.sender_id = $2 AND m.receiver_id = $1))
         AND m.media_url IS NOT NULL
       ORDER BY m.created_at DESC
       LIMIT 300`,
      [req.user.id, otherId]
    );
    res.json(result.rows.map(row => ({
      id: row.id,
      senderId: row.sender_id,
      senderName: row.sender_name,
      mediaUrl: row.media_url,
      mediaType: row.media_type,
      createdAt: row.created_at,
    })));
  } catch (err) {
    console.error("Private media:", err.message);
    res.status(500).json({ error: "تعذر تحميل الصور والوسائط المحفوظة" });
  }
});

// ============================================================
// UPLOAD
// ============================================================

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 100 * 1024 * 1024 },
  fileFilter(req, file, callback) {
    const allowedTypes = [
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/gif",
      "video/mp4",
      "video/webm",
      "video/quicktime",
    ];

    if (allowedTypes.includes(file.mimetype)) {
      return callback(null, true);
    }

    callback(new Error("نوع الملف غير مسموح"));
  },
});

function uploadBuffer(buffer) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: "ibrahim-plus-family",
        resource_type: "auto",
      },
      (error, result) => {
        if (error) return reject(error);
        resolve(result);
      }
    );

    stream.end(buffer);
  });
}

app.post(
  "/api/upload",
  authMiddleware,
  upload.single("file"),
  async (req, res) => {
    try {
      if (!cloudinaryReady) {
        return res.status(503).json({
          error: "خدمة رفع الملفات غير مهيأة",
        });
      }

      if (!req.file) {
        return res.status(400).json({ error: "اختر ملفًا أولًا" });
      }

      const result = await uploadBuffer(req.file.buffer);

      res.json({
        success: true,
        url: result.secure_url,
        publicId: result.public_id,
        type: result.resource_type,
        format: result.format,
      });
    } catch (err) {
      console.error("Upload:", err.message);
      res.status(500).json({ error: "تعذر رفع الملف" });
    }
  }
);

// ============================================================
// WEB PUSH & OFFLINE INCOMING CALLS
// ============================================================

app.get("/api/push/public-key", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query("SELECT public_key FROM push_config WHERE id = TRUE");
    if (!result.rowCount) return res.status(503).json({ error: "إعداد إشعارات المكالمات غير جاهز" });
    res.json({ publicKey: result.rows[0].public_key });
  } catch (err) {
    res.status(500).json({ error: "تعذر تجهيز إشعارات المكالمات" });
  }
});

app.post("/api/push/subscribe", authMiddleware, async (req, res) => {
  try {
    const subscription = req.body.subscription;
    if (!subscription || typeof subscription.endpoint !== "string" || !subscription.keys?.p256dh || !subscription.keys?.auth) {
      return res.status(400).json({ error: "بيانات الإشعارات غير مكتملة" });
    }
    await pool.query(
      `INSERT INTO push_subscriptions(user_id, endpoint, subscription)
       VALUES ($1, $2, $3::jsonb)
       ON CONFLICT(endpoint) DO UPDATE
       SET user_id = EXCLUDED.user_id,
           subscription = EXCLUDED.subscription,
           updated_at = NOW()`,
      [req.user.id, subscription.endpoint, JSON.stringify(subscription)]
    );
    res.json({ success: true });
  } catch (err) {
    console.error("Push subscribe:", err.message);
    res.status(500).json({ error: "تعذر تفعيل إشعارات المكالمات" });
  }
});

app.post("/api/push/unsubscribe", authMiddleware, async (req, res) => {
  try {
    const endpoint = String(req.body.endpoint || "");
    await pool.query("DELETE FROM push_subscriptions WHERE user_id = $1 AND endpoint = $2", [req.user.id, endpoint]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "تعذر إيقاف إشعارات المكالمات" });
  }
});

app.get("/api/calls/pending", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT pc.id AS "callId", pc.call_type AS "callType",
              pc.caller_id AS "callerId", u.username AS "callerName",
              u.avatar AS "callerAvatar"
       FROM pending_calls pc
       JOIN users u ON u.id = pc.caller_id
       WHERE pc.receiver_id = $1 AND pc.status = 'pending'
         AND pc.expires_at > NOW()
       ORDER BY pc.created_at DESC
       LIMIT 5`,
      [req.user.id]
    );
    res.json(result.rows);
  } catch (err) {
    console.error("Pending calls:", err.message);
    res.status(500).json({ error: "تعذر تحميل المكالمات الواردة" });
  }
});

app.post("/api/calls/respond", authMiddleware, async (req, res) => {
  try {
    const callId = String(req.body.callId || "");
    const accept = Boolean(req.body.accept);
    if (!isUuid(callId)) return res.status(400).json({ error: "مكالمة غير صالحة" });
    const result = await pool.query(
      `SELECT * FROM pending_calls
       WHERE id = $1 AND receiver_id = $2 AND status = 'pending'
         AND expires_at > NOW()
       LIMIT 1`,
      [callId, req.user.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: "انتهت صلاحية المكالمة" });
    const call = result.rows[0];
    await pool.query("UPDATE pending_calls SET status = $2 WHERE id = $1", [callId, accept ? "accepted" : "rejected"]);
    io.to(`user:${call.caller_id}`).emit(accept ? "call:accepted" : "call:rejected", { userId: req.user.id });
    res.json({ success: true, callerId: call.caller_id });
  } catch (err) {
    console.error("Respond pending call:", err.message);
    res.status(500).json({ error: "تعذر الرد على المكالمة" });
  }
});

// ============================================================
// LIVEKIT TOKENS
// ============================================================

function livekitConfigured() {
  return Boolean(
    process.env.LIVEKIT_API_KEY &&
    process.env.LIVEKIT_API_SECRET &&
    process.env.LIVEKIT_URL
  );
}

async function createLiveKitToken(user, roomName) {
  const token = new AccessToken(
    process.env.LIVEKIT_API_KEY,
    process.env.LIVEKIT_API_SECRET,
    {
      identity: String(user.id),
      name: user.username,
      ttl: "1h",
    }
  );

  token.addGrant({
    roomJoin: true,
    room: roomName,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true,
  });

  return await token.toJwt();
}

// Private calls
app.post("/api/calls/token", authMiddleware, async (req, res) => {
  try {
    const peerId = String(req.body.peerId || "");

    if (!isUuid(peerId) || peerId === String(req.user.id)) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }

    if (!(await areFriends(req.user.id, peerId))) {
      return res.status(403).json({ error: "المكالمات للأصدقاء فقط" });
    }

    if (await isBlocked(req.user.id, peerId)) {
      return res.status(403).json({ error: "الاتصال غير متاح" });
    }

    if (!livekitConfigured()) {
      return res.status(503).json({ error: "LiveKit غير مهيأ" });
    }

    const roomName = callRoomName(req.user.id, peerId);
    const token = await createLiveKitToken(req.user, roomName);

    res.json({
      serverUrl: process.env.LIVEKIT_URL.trim().replace(/^https:/i, "wss:").replace(/^http:/i, "ws:").replace(/\/$/, ""),
      token,
      roomName,
    });
  } catch (err) {
    console.error("Call token:", err.message);
    res.status(500).json({ error: "تعذر تجهيز المكالمة" });
  }
});

// Family voice room
app.post("/api/voice/room-token", authMiddleware, async (req, res) => {
  try {
    if (!livekitConfigured()) {
      return res.status(503).json({ error: "LiveKit غير مهيأ" });
    }

    const roomName = "family-general";
    const token = await createLiveKitToken(req.user, roomName);

    res.json({
      success: true,
      serverUrl: process.env.LIVEKIT_URL.trim().replace(/^https:/i, "wss:").replace(/^http:/i, "ws:").replace(/\/$/, ""),
      token,
      roomName,
    });
  } catch (err) {
    console.error("Voice room token:", err.message);
    res.status(500).json({ error: "تعذر تجهيز الغرفة الصوتية" });
  }
});

// ============================================================
// HEALTH CHECK
// ============================================================

app.get("/api/health", async (req, res) => {
  try {
    await pool.query("SELECT 1");

    res.json({
      success: true,
      service: "Ibrahim Plus Family",
      database: "connected",
      socket: "running",
      cloudinary: cloudinaryReady ? "configured" : "not configured",
      livekit: livekitConfigured() ? "configured" : "not configured",
      uptime: Math.round(process.uptime()),
    });
  } catch (err) {
    res.status(503).json({
      success: false,
      database: "disconnected",
    });
  }
});

// STATIC FRONTEND
// ============================================================

app.use(express.static(path.join(__dirname, "public")));

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

// ============================================================
// ERROR HANDLING
// ============================================================

app.use((err, req, res, next) => {
  console.error("Error:", err.message);

  if (err instanceof multer.MulterError) {
    return res.status(400).json({
      error: "الملف كبير أو تعذر رفعه",
    });
  }

  if (err.message === "Origin not allowed by CORS") {
    return res.status(403).json({
      error: "Origin not allowed",
    });
  }

  res.status(500).json({
    error: "حدث خطأ في الخادم",
  });
});

// ============================================================
// START
// ============================================================

async function ensureWebPushConfig() {
  let result = await pool.query("SELECT public_key, private_key FROM push_config WHERE id = TRUE");
  if (!result.rowCount) {
    const generated = webpush.generateVAPIDKeys();
    await pool.query(
      `INSERT INTO push_config(id, public_key, private_key)
       VALUES (TRUE, $1, $2) ON CONFLICT(id) DO NOTHING`,
      [generated.publicKey, generated.privateKey]
    );
    result = await pool.query("SELECT public_key, private_key FROM push_config WHERE id = TRUE");
  }
  const keys = result.rows[0];
  webpush.setVapidDetails("https://ibrahim-family-chat.onrender.com", keys.public_key, keys.private_key);
}

async function start() {
  try {
    await initDatabase();
    await ensureWebPushConfig();

    server.listen(PORT, () => {
      console.log("");
      console.log("======================================");
      console.log(" Ibrahim Plus Family");
      console.log(" Server is running");
      console.log(` Port: ${PORT}`);
      console.log(" PostgreSQL: Connected");
      console.log(" Socket.IO: Ready");
      console.log(` Cloudinary: ${cloudinaryReady ? "Ready" : "Not configured"}`);
      console.log(` LiveKit: ${livekitConfigured() ? "Ready" : "Not configured"}`);
      console.log(" Web Push: Ready");
      console.log("======================================");
      console.log("");
    });
  } catch (err) {
    console.error("Startup error:", err);
    process.exit(1);
  }
}

start();
 LOOP
          candidate := LPAD((FLOOR(RANDOM() * 1000000))::BIGINT::TEXT, 6, '0');
          EXIT WHEN NOT EXISTS (SELECT 1 FROM users WHERE user_number = candidate);
        END LOOP;
        UPDATE users SET user_number = candidate WHERE id = member.id;
      END LOOP;
    END $body$;

    CREATE UNIQUE INDEX IF NOT EXISTS users_user_number_uidx ON users(user_number);

    CREATE TABLE IF NOT EXISTS push_config (
      id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id = TRUE),
      public_key TEXT NOT NULL,
      private_key TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      endpoint TEXT NOT NULL UNIQUE,
      subscription JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS pending_calls (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      caller_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      receiver_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      call_type VARCHAR(10) NOT NULL DEFAULT 'audio',
      status VARCHAR(20) NOT NULL DEFAULT 'pending',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '90 seconds')
    );
    CREATE INDEX IF NOT EXISTS pending_calls_receiver_idx ON pending_calls(receiver_id, status, expires_at);
    CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx ON push_subscriptions(user_id);

    CREATE INDEX IF NOT EXISTS messages_created_idx ON messages(created_at DESC);
    CREATE INDEX IF NOT EXISTS messages_sender_idx ON messages(sender_id);
    CREATE INDEX IF NOT EXISTS messages_receiver_idx ON messages(receiver_id);
    CREATE INDEX IF NOT EXISTS friendships_receiver_idx ON friendships(addressee_id, status);
    CREATE INDEX IF NOT EXISTS friendships_requester_idx ON friendships(requester_id, status);
    CREATE INDEX IF NOT EXISTS blocks_blocker_idx ON blocks(blocker_id);
  `);
  console.log("Database initialized/migrated with existing UUID schema.");
}

// ============================================================
// ONLINE USERS
// ============================================================

const onlineUsers = new Map();

function markOnline(userId, socketId) {
  if (!onlineUsers.has(userId)) {
    onlineUsers.set(userId, new Set());
  }
  onlineUsers.get(userId).add(socketId);
}

function markOffline(userId, socketId) {
  const sockets = onlineUsers.get(userId);
  if (!sockets) return;

  sockets.delete(socketId);

  if (sockets.size === 0) {
    onlineUsers.delete(userId);
  }
}

function isOnline(userId) {
  return onlineUsers.has(String(userId));
}

// ============================================================
// AUTHENTICATION
// ============================================================

async function authMiddleware(req, res, next) {
  try {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ")
      ? header.slice(7)
      : req.headers.token;

    if (!token) {
      return res.status(401).json({ error: "يلزم تسجيل الدخول" });
    }

    const decoded = jwt.verify(token, JWT_SECRET);
    const user = await getUserById(decoded.userId);

    if (!user) {
      return res.status(401).json({ error: "الحساب غير موجود" });
    }

    req.user = user;
    next();
  } catch {
    return res.status(401).json({ error: "جلسة الدخول غير صالحة" });
  }
}

// ============================================================
// SOCKET AUTH
// ============================================================

io.use(async (socket, next) => {
  try {
    const token = socket.handshake.auth?.token;

    if (!token) return next(new Error("Authentication required"));

    const decoded = jwt.verify(token, JWT_SECRET);
    const user = await getUserById(decoded.userId);

    if (!user) return next(new Error("User not found"));

    socket.user = user;
    next();
  } catch {
    next(new Error("Invalid token"));
  }
});

// ============================================================
// SOCKET EVENTS
// ============================================================

const generalPresence = new Map();
let councilGame = null;
const councilQuiz = [
 {question:"كم عدد أيام الأسبوع؟",options:["5","7","10"],answer:1},
 {question:"ما عاصمة المملكة العربية السعودية؟",options:["جدة","الرياض","مكة"],answer:1},
 {question:"كم عدد ألوان قوس قزح؟",options:["5","6","7"],answer:2},
 {question:"أي كوكب يُعرف بالكوكب الأحمر؟",options:["المريخ","الزهرة","زحل"],answer:0}
];
function publicCouncilGame(){if(!councilGame)return null;const {answer,target,...visible}=councilGame;return visible;}

io.on("connection", (socket) => {
  const user = socket.user;
  const userId = String(user.id);

  markOnline(userId, socket.id);

  socket.join(`user:${userId}`);
  socket.join("family:general");

  socket.on("general:presence:join", () => {
    generalPresence.set(userId, { userId, username: user.username, avatar: user.avatar || null });
    io.to("family:general").emit("general:presence:update", Array.from(generalPresence.values()));
  });

  socket.on("general:presence:leave", () => {
    generalPresence.delete(userId);
    io.to("family:general").emit("general:presence:update", Array.from(generalPresence.values()));
  });

  socket.on("council:game:get",()=>socket.emit("council:game:state",publicCouncilGame()));
  socket.on("council:game:start",(payload={},callback)=>{
    const type=payload.type==="quiz"?"quiz":"number";
    if(type==="quiz"){
      const q=councilQuiz[Math.floor(Math.random()*councilQuiz.length)];
      councilGame={type,question:q.question,options:q.options,answer:q.answer,startedBy:userId,startedByName:user.username,winner:null,status:"playing"};
    }else{
      councilGame={type,question:"خمن رقمًا من 1 إلى 20",target:Math.floor(Math.random()*20)+1,startedBy:userId,startedByName:user.username,winner:null,status:"playing",guesses:0};
    }
    io.to("family:general").emit("council:game:state",publicCouncilGame());callback?.({success:true});
  });
  socket.on("council:game:answer",(payload={},callback)=>{
    if(!councilGame||councilGame.status!=="playing")return callback?.({success:false,error:"ما فيه لعبة شغالة الآن"});
    let correct=false;
    if(councilGame.type==="quiz"){const choice=Number(payload.choice);correct=Number.isInteger(choice)&&choice===councilGame.answer;}
    else{
      const guess=Number(payload.guess);
      if(!Number.isInteger(guess)||guess<1||guess>20)return callback?.({success:false,error:"اختر رقمًا من 1 إلى 20"});
      councilGame.guesses+=1;correct=guess===councilGame.target;
    }
    if(correct){councilGame.status="finished";councilGame.winner={id:userId,name:user.username};}
    io.to("family:general").emit("council:game:state",publicCouncilGame());
    callback?.({success:true,correct,hint:councilGame.type==="number"&&!correct?(Number(payload.guess)<councilGame.target?"الرقم أكبر":"الرقم أصغر"):null});
  });

  socket.emit("socket:ready", {
    user: safeUser(user),
  });

  io.emit("members:online", {
    userId,
    online: true,
  });

  // ----------------------------------------------------------
  // PUBLIC MESSAGE
  // ----------------------------------------------------------

  socket.on("family:message", async (payload = {}, callback) => {
    try {
      const message = normalizeMessage(payload.message);
      const mediaUrl = payload.mediaUrl || null;
      const mediaPublicId = payload.mediaPublicId || null;
      const mediaType = payload.mediaType || null;

      if (!validMessage(message)) {
        return callback?.({ success: false, error: "الرسالة طويلة" });
      }

      if (!message && !mediaUrl) {
        return callback?.({ success: false, error: "الرسالة فارغة" });
      }

      if (!validMediaUrl(mediaUrl)) {
        return callback?.({ success: false, error: "رابط وسائط غير صالح" });
      }

      const result = await pool.query(
        `INSERT INTO messages
         (sender_id, receiver_id, room, message, media_url, media_public_id, media_type)
         VALUES ($1, NULL, 'family-general', $2, $3, $4, $5)
         RETURNING *`,
        [userId, message || null, mediaUrl, mediaPublicId, mediaType]
      );

      const row = result.rows[0];

      const outgoing = {
        id: row.id,
        senderId: userId,
        senderName: user.username,
        senderAvatar: user.avatar,
        message: row.message,
        mediaUrl: row.media_url,
        mediaPublicId: row.media_public_id,
        mediaType: row.media_type,
        createdAt: row.created_at,
      };

      io.to("family:general").emit("family:new-message", outgoing);
      callback?.({ success: true, message: outgoing });
    } catch (err) {
      console.error("Public message:", err.message);
      callback?.({ success: false, error: "تعذر إرسال الرسالة" });
    }
  });

  // ----------------------------------------------------------
  // PRIVATE MESSAGE
  // ----------------------------------------------------------

  socket.on("private:message", async (payload = {}, callback) => {
    try {
      const receiverId = String(payload.receiverId || "");
      const message = normalizeMessage(payload.message);
      const mediaUrl = payload.mediaUrl || null;
      const mediaPublicId = payload.mediaPublicId || null;
      const mediaType = payload.mediaType || null;

      if (!isUuid(receiverId) || receiverId === userId) {
        return callback?.({ success: false, error: "مستلم غير صالح" });
      }

      if (!validMessage(message)) {
        return callback?.({ success: false, error: "الرسالة طويلة" });
      }

      if (!message && !mediaUrl) {
        return callback?.({ success: false, error: "الرسالة فارغة" });
      }

      if (!validMediaUrl(mediaUrl)) {
        return callback?.({ success: false, error: "رابط الوسائط غير صالح" });
      }

      if (!(await canMessage(userId, receiverId))) {
        return callback?.({
          success: false,
          error: "المستخدم لا يستقبل الرسائل أو إعدادات الخصوصية تمنع ذلك",
        });
      }

      const result = await pool.query(
        `INSERT INTO messages
         (sender_id, receiver_id, message, media_url, media_public_id, media_type)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [userId, receiverId, message || null, mediaUrl, mediaPublicId, mediaType]
      );

      const row = result.rows[0];

      const outgoing = {
        id: row.id,
        senderId: userId,
        senderName: user.username,
        senderAvatar: user.avatar,
        receiverId,
        message: row.message,
        mediaUrl: row.media_url,
        mediaPublicId: row.media_public_id,
        mediaType: row.media_type,
        createdAt: row.created_at,
      };

      io.to(`user:${userId}`).emit("private:new-message", outgoing);
      io.to(`user:${receiverId}`).emit("private:new-message", outgoing);

      callback?.({ success: true, message: outgoing });
    } catch (err) {
      console.error("Private message:", err.message);
      callback?.({ success: false, error: "تعذر إرسال الرسالة" });
    }
  });

  // ----------------------------------------------------------
  // TYPING
  // ----------------------------------------------------------

  socket.on("typing", (payload = {}) => {
    const receiverId = String(payload.receiverId || "");
    if (!receiverId) return;

    io.to(`user:${receiverId}`).emit("typing", {
      userId,
      username: user.username,
    });
  });

  // ----------------------------------------------------------
  // CALL INVITE
  // ----------------------------------------------------------

  socket.on("call:invite", async (payload = {}, callback) => {
    try {
      const receiverId = String(payload.receiverId || "");
      const callType = payload.callType === "video" ? "video" : "audio";

      if (!isUuid(receiverId) || receiverId === userId) {
        return callback?.({ success: false, error: "مستخدم غير صالح" });
      }

      if (!(await areFriends(userId, receiverId))) {
        return callback?.({ success: false, error: "المكالمات للأصدقاء فقط" });
      }

      if (!livekitConfigured()) {
        return callback?.({ success: false, error: "خدمة المكالمات غير مهيأة على الخادم" });
      }

      if (await isBlocked(userId, receiverId)) {
        return callback?.({ success: false, error: "الاتصال غير متاح" });
      }

      const roomName = callRoomName(userId, receiverId);
      const subscriptions = await pool.query("SELECT id, subscription FROM push_subscriptions WHERE user_id = $1",[receiverId]);
      const online = isOnline(receiverId);
      if (!online && !subscriptions.rowCount) return callback?.({success:false,error:"العضو غير متصل ولم يفعّل إشعارات المكالمات على جهازه"});
      // Push is sent even while Socket.IO still considers the mobile app online.
      let callId=null,pushDelivered=false;
      if(subscriptions.rowCount){
        const pending=await pool.query(`INSERT INTO pending_calls(caller_id,receiver_id,call_type) VALUES ($1,$2,$3) RETURNING id`,[userId,receiverId,callType]);
        callId=pending.rows[0].id;
        const payload=JSON.stringify({title:"مكالمة واردة — اتصالات إبراهيم الدولية",body:user.username+(callType==="video"?" يتصل بك فيديو":" يتصل بك صوتياً"),callId,callerName:user.username,callType});
        const deliveries=await Promise.allSettled(subscriptions.rows.map(async row=>{try{await webpush.sendNotification(row.subscription,payload,{TTL:120,urgency:"high"});return true;}catch(error){if(error.statusCode===404||error.statusCode===410)await pool.query("DELETE FROM push_subscriptions WHERE id=$1",[row.id]);throw error;}}));
        pushDelivered=deliveries.some(result=>result.status==="fulfilled");
        if(!pushDelivered){await pool.query("DELETE FROM pending_calls WHERE id=$1",[callId]);callId=null;if(!online)return callback?.({success:false,error:"تعذر إرسال إشعار المكالمة إلى جهاز العضو"});}
      }
      if(online)io.to(`user:${receiverId}`).emit("call:incoming",{callerId:userId,callerName:user.username,callerAvatar:user.avatar||null,callType,roomName,callId});
      callback?.({success:true,roomName,pending:!online,pushDelivered});
    } catch (err) {
      console.error("Call invite:", err.message);
      callback?.({ success: false, error: "تعذر بدء المكالمة" });
    }
  });

  socket.on("call:accept", (payload = {}) => {
    const callerId = String(payload.callerId || "");
    if (!isUuid(callerId)) return;

    io.to(`user:${callerId}`).emit("call:accepted", { userId });
    io.to(`user:${userId}`).emit("call:accepted", { userId: callerId });
  });

  socket.on("call:reject", (payload = {}) => {
    const callerId = String(payload.callerId || "");
    if (!callerId) return;

    io.to(`user:${callerId}`).emit("call:rejected", { userId });
  });

  socket.on("call:end", (payload = {}) => {
    const peerId = String(payload.peerId || "");
    if (!isUuid(peerId)) return;

    io.to(`user:${peerId}`).emit("call:ended", { userId });
  });

  // ----------------------------------------------------------
  // DISCONNECT
  // ----------------------------------------------------------

  socket.on("disconnect", () => {
    generalPresence.delete(userId);
    io.to("family:general").emit("general:presence:update", Array.from(generalPresence.values()));
    markOffline(userId, socket.id);

    if (!isOnline(userId)) {
      io.emit("members:online", {
        userId,
        online: false,
      });
    }
  });
});

// ============================================================
// LOGIN / JOIN
// ============================================================

app.post("/api/register", async (req, res) => {
  try {
    const username = String(req.body.username || "").trim();
    const password = String(req.body.password || "");
    if (!validUsername(username)) return res.status(400).json({ error: "اسم المستخدم يجب أن يكون من 3 إلى 24 حرفًا" });
    if (password.length < 8 || password.length > 200) return res.status(400).json({ error: "كلمة المرور يجب ألا تقل عن 8 أحرف" });
    const passwordHash = await bcrypt.hash(password, 12);
    const userNumber = await createUniqueUserNumber();
    const result = await pool.query(
      `INSERT INTO users(username, password, password_hash, user_number)
       VALUES ($1, $2, $2, $3) RETURNING *`,
      [username, passwordHash, userNumber]
    );
    const user = result.rows[0];
    return res.status(201).json({ success: true, token: createToken(user), user: safeUser(user) });
  } catch (err) {
    if (err.code === "23505") return res.status(409).json({ error: "اسم المستخدم مستخدم مسبقًا" });
    console.error("Register:", err.message);
    return res.status(500).json({ error: "تعذر إنشاء الحساب" });
  }
});

app.post("/api/login", async (req, res) => {
  try {
    const username = String(req.body.username || "").trim();
    const password = String(req.body.password || "");
    const user = await getUserByName(username);
    const storedHash = user?.password_hash || user?.password;
    if (!user || !storedHash || !(await bcrypt.compare(password, storedHash))) {
      return res.status(401).json({ error: "اسم المستخدم أو كلمة المرور غير صحيحة" });
    }
    return res.json({ success: true, token: createToken(user), user: safeUser(user) });
  } catch (err) {
    console.error("Login:", err.message);
    return res.status(500).json({ error: "تعذر تسجيل الدخول" });
  }
});

app.post("/api/join", (req, res) => {
  return res.status(410).json({
    error: "تسجيل الدخول بالاسم فقط لم يعد متاحاً. استخدم اسم المستخدم وكلمة المرور."
  });
});

app.patch("/api/account/password", authMiddleware, async (req, res) => {
  try {
    const currentPassword = String(req.body.currentPassword || "");
    const newPassword = String(req.body.newPassword || "");
    const confirmPassword = String(req.body.confirmPassword || "");

    if (newPassword.length < 8 || newPassword.length > 200) {
      return res.status(400).json({ error: "كلمة المرور الجديدة يجب أن تكون 8 أحرف على الأقل" });
    }
    if (newPassword !== confirmPassword) {
      return res.status(400).json({ error: "تأكيد كلمة المرور غير مطابق" });
    }

    const storedHash = req.user.password_hash || req.user.password;
    if (storedHash && !(await bcrypt.compare(currentPassword, storedHash))) {
      return res.status(401).json({ error: "كلمة المرور الحالية غير صحيحة" });
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);
    const result = await pool.query(
      "UPDATE users SET password = $2, password_hash = $2 WHERE id = $1 RETURNING *",
      [req.user.id, passwordHash]
    );
    return res.json({ success: true, user: safeUser(result.rows[0]) });
  } catch (err) {
    console.error("Password update:", err.message);
    return res.status(500).json({ error: "تعذر تحديث كلمة المرور" });
  }
});

// ============================================================
// CURRENT USER
// ============================================================

app.get("/api/me", authMiddleware, (req, res) => {
  res.json(safeUser(req.user));
});

app.get("/api/members/by-number/:number", authMiddleware, async (req, res) => {
  try {
    const number = String(req.params.number || "").trim().toUpperCase().replace(/^LV-/, "");
    if (!/^\d{6}$/.test(number)) {
      return res.status(400).json({ error: "اكتب رمز العضوية بالشكل LV-123456" });
    }
    const result = await pool.query(
      "SELECT * FROM users WHERE user_number = $1 AND id <> $2 LIMIT 1",
      [number, req.user.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: "ما لقينا عضواً بهذا الرقم" });
    return res.json({ ...safeUser(result.rows[0]), online: isOnline(result.rows[0].id) });
  } catch (err) {
    console.error("Member number search:", err.message);
    return res.status(500).json({ error: "تعذر البحث عن رقم العضوية" });
  }
});

app.post("/api/friends/add-by-number", authMiddleware, async (req, res) => {
  try {
    const number = String(req.body.userNumber || "").trim().toUpperCase().replace(/^LV-/, "");
    if (!/^\d{6}$/.test(number)) {
      return res.status(400).json({ error: "رمز العضوية غير صحيح" });
    }
    const targetResult = await pool.query("SELECT * FROM users WHERE user_number = $1 LIMIT 1", [number]);
    const target = targetResult.rows[0];
    if (!target || String(target.id) === String(req.user.id)) {
      return res.status(404).json({ error: "ما لقينا عضواً بهذا الرقم" });
    }
    if (await isBlocked(req.user.id, target.id)) {
      return res.status(403).json({ error: "لا يمكن إضافة هذا العضو" });
    }
    const existing = await pool.query(
      `SELECT id, status FROM friendships
       WHERE (requester_id = $1 AND addressee_id = $2)
          OR (requester_id = $2 AND addressee_id = $1)
       LIMIT 1`,
      [req.user.id, target.id]
    );
    if (existing.rowCount) {
      await pool.query("UPDATE friendships SET status = 'accepted' WHERE id = $1", [existing.rows[0].id]);
    } else {
      await pool.query(
        "INSERT INTO friendships(requester_id, addressee_id, status) VALUES ($1, $2, 'accepted')",
        [req.user.id, target.id]
      );
    }
    io.to(`user:${target.id}`).emit("friend:request:response", { userId: req.user.id, accepted: true });
    return res.json({ success: true, friend: { ...safeUser(target), online: isOnline(target.id) } });
  } catch (err) {
    console.error("Add friend by number:", err.message);
    return res.status(500).json({ error: "تعذرت إضافة العضو" });
  }
});

// ============================================================
// MEMBERS
// ============================================================

app.get("/api/members", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT * FROM users
       WHERE id <> $1
       ORDER BY username ASC`,
      [req.user.id]
    );

    res.json(
      result.rows.map(user => ({
        ...safeUser(user),
        online: isOnline(user.id),
      }))
    );
  } catch (err) {
    console.error("Members:", err.message);
    res.status(500).json({ error: "تعذر تحميل الأعضاء" });
  }
});

// ============================================================
// PROFILE
// ============================================================

app.patch("/api/profile", authMiddleware, async (req, res) => {
  try {
    const avatar = req.body.avatar;
    const background = req.body.background;
    const bio = req.body.bio;
    if (bio !== undefined && (typeof bio !== "string" || bio.length > 280)) {
      return res.status(400).json({ error: "الوصف يجب ألا يتجاوز 280 حرفًا" });
    }

    const result = await pool.query(
      `UPDATE users
       SET avatar = CASE
             WHEN $2::boolean THEN $3
             ELSE avatar
           END,
           background = CASE
             WHEN $4::boolean THEN $5
             ELSE background
           END,
           bio = CASE
             WHEN $6::boolean THEN $7
             ELSE bio
           END
       WHERE id = $1
       RETURNING *`,
      [
        req.user.id,
        avatar !== undefined,
        avatar ?? null,
        background !== undefined,
        background ?? null,
        bio !== undefined,
        bio ?? null,
      ]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    console.error("Profile:", err.message);
    res.status(500).json({ error: "تعذر تحديث الملف الشخصي" });
  }
});

app.delete("/api/profile/avatar", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `UPDATE users SET avatar = NULL
       WHERE id = $1 RETURNING *`,
      [req.user.id]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    res.status(500).json({ error: "تعذر حذف الصورة الشخصية" });
  }
});

app.delete("/api/profile/background", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `UPDATE users SET background = NULL
       WHERE id = $1 RETURNING *`,
      [req.user.id]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    res.status(500).json({ error: "تعذر حذف الخلفية" });
  }
});

// ============================================================
// PRIVACY
// ============================================================

app.patch("/api/privacy", authMiddleware, async (req, res) => {
  try {
    const enabled = Boolean(req.body.privateEnabled);

    const result = await pool.query(
      `UPDATE users
       SET private_enabled = $2
       WHERE id = $1 RETURNING *`,
      [req.user.id, enabled]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    res.status(500).json({ error: "تعذر تحديث الخصوصية" });
  }
});

app.patch("/api/privacy/messages", authMiddleware, async (req, res) => {
  try {
    const allowMessages = Boolean(req.body.allowMessages);
    const messagePrivacy = req.body.messagePrivacy || "friends";

    if (!["everyone", "friends"].includes(messagePrivacy)) {
      return res.status(400).json({ error: "إعداد غير صالح" });
    }

    const result = await pool.query(
      `UPDATE users
       SET allow_messages = $2,
           message_privacy = $3
       WHERE id = $1 RETURNING *`,
      [req.user.id, allowMessages, messagePrivacy]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    res.status(500).json({ error: "تعذر تحديث إعداد الرسائل" });
  }
});

// ============================================================
// FRIEND REQUESTS
// ============================================================

app.post("/api/friends/request", authMiddleware, async (req, res) => {
  try {
    const targetId = String(req.body.userId || "");
    if (!isUuid(targetId) || targetId === String(req.user.id)) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }
    const target = await getUserById(targetId);
    if (!target) return res.status(404).json({ error: "المستخدم غير موجود" });
    if (await isBlocked(req.user.id, targetId)) {
      return res.status(403).json({ error: "لا يمكن إرسال طلب لهذا المستخدم" });
    }
    if (await areFriends(req.user.id, targetId)) {
      return res.status(400).json({ error: "أنتم أصدقاء بالفعل" });
    }
    const reverse = await pool.query(
      `SELECT id FROM friendships
       WHERE requester_id = $1 AND addressee_id = $2 AND status = 'pending'`,
      [targetId, req.user.id]
    );
    if (reverse.rowCount) {
      await pool.query(`UPDATE friendships SET status = 'accepted' WHERE id = $1`, [reverse.rows[0].id]);
      io.to(`user:${targetId}`).emit("friend:request:response", { userId: req.user.id, accepted: true });
      return res.json({ success: true, accepted: true });
    }
    const existing = await pool.query(
      `SELECT id FROM friendships
       WHERE requester_id = $1 AND addressee_id = $2 AND status = 'pending'`,
      [req.user.id, targetId]
    );
    if (existing.rowCount) return res.status(409).json({ error: "الطلب مرسل مسبقًا" });
    const result = await pool.query(
      `INSERT INTO friendships(requester_id, addressee_id, status)
       VALUES ($1, $2, 'pending') RETURNING *`,
      [req.user.id, targetId]
    );
    io.to(`user:${targetId}`).emit("friend:request:new", {
      requestId: result.rows[0].id, userId: req.user.id, username: req.user.username
    });
    res.json({ success: true, request: result.rows[0] });
  } catch (err) {
    console.error("Friend request:", err.message);
    res.status(500).json({ error: "تعذر إرسال طلب الصداقة" });
  }
});

// ============================================================
// REQUEST LIST
// ============================================================

app.get("/api/friends/requests", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT f.id, f.requester_id, u.username, u.avatar, f.created_at
       FROM friendships f
       JOIN users u ON u.id = f.requester_id
       WHERE f.addressee_id = $1 AND f.status = 'pending'
       ORDER BY f.created_at DESC`,
      [req.user.id]
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: "تعذر تحميل الطلبات" });
  }
});

// ============================================================
// RESPOND TO REQUEST
// ============================================================

app.post("/api/friends/respond", authMiddleware, async (req, res) => {
  try {
    const requestId = String(req.body.requestId || "");
    const accept = Boolean(req.body.accept);
    if (!isUuid(requestId)) return res.status(400).json({ error: "طلب غير صالح" });
    const result = await pool.query(
      `SELECT * FROM friendships
       WHERE id = $1 AND addressee_id = $2 AND status = 'pending'`,
      [requestId, req.user.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: "الطلب غير موجود" });
    const request = result.rows[0];
    if (await isBlocked(req.user.id, request.requester_id)) {
      return res.status(403).json({ error: "لا يمكن قبول هذا الطلب" });
    }
    await pool.query(
      `UPDATE friendships SET status = $2 WHERE id = $1`,
      [requestId, accept ? "accepted" : "rejected"]
    );
    io.to(`user:${request.requester_id}`).emit("friend:request:response", {
      userId: req.user.id, accepted: accept
    });
    res.json({ success: true, accepted: accept });
  } catch (err) {
    console.error("Respond request:", err.message);
    res.status(500).json({ error: "تعذر الرد على الطلب" });
  }
});

// ============================================================
// FRIENDS
// ============================================================

app.get("/api/friends", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT DISTINCT u.*
       FROM friendships f
       JOIN users u ON u.id = CASE
         WHEN f.requester_id = $1 THEN f.addressee_id
         ELSE f.requester_id
       END
       WHERE f.status = 'accepted'
         AND (f.requester_id = $1 OR f.addressee_id = $1)
       ORDER BY u.username`,
      [req.user.id]
    );
    res.json(result.rows.map(u => ({ ...safeUser(u), online: isOnline(u.id) })));
  } catch (err) {
    console.error("Friends:", err.message);
    res.status(500).json({ error: "تعذر تحميل الأصدقاء" });
  }
});

app.delete("/api/friends/:userId", authMiddleware, async (req, res) => {
  try {
    const friendId = String(req.params.userId || "");

    await pool.query(
      `DELETE FROM friendships
       WHERE (requester_id = $1 AND addressee_id = $2)
          OR (requester_id = $2 AND addressee_id = $1)`,
      [req.user.id, friendId]
    );

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "تعذر إزالة الصديق" });
  }
});

// ============================================================
// BLOCK / UNBLOCK
// ============================================================

app.post("/api/block", authMiddleware, async (req, res) => {
  try {
    const targetId = String(req.body.userId || "");

    if (!targetId || targetId === req.user.id) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }

    const target = await getUserById(targetId);
    if (!target) return res.status(404).json({ error: "المستخدم غير موجود" });

    await pool.query(
      `INSERT INTO blocks(blocker_id, blocked_id)
       VALUES($1,$2)
       ON CONFLICT DO NOTHING`,
      [req.user.id, targetId]
    );

    await pool.query(
      `DELETE FROM friendships
       WHERE (requester_id = $1 AND addressee_id = $2)
          OR (requester_id = $2 AND addressee_id = $1)`,
      [req.user.id, targetId]
    );

    await pool.query(
      `UPDATE friendships
       SET status = 'rejected'
       WHERE ((requester_id = $1 AND addressee_id = $2)
          OR (requester_id = $2 AND addressee_id = $1))
       AND status = 'pending'`,
      [req.user.id, targetId]
    );

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "تعذر الحظر" });
  }
});

app.delete("/api/block/:userId", authMiddleware, async (req, res) => {
  try {
    await pool.query(
      `DELETE FROM blocks
       WHERE blocker_id = $1 AND blocked_id = $2`,
      [req.user.id, String(req.params.userId || "")]
    );

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "تعذر إلغاء الحظر" });
  }
});

app.get("/api/blocked", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT u.id, u.username, u.avatar
       FROM blocks b
       JOIN users u ON u.id = b.blocked_id
       WHERE b.blocker_id = $1
       ORDER BY u.username`,
      [req.user.id]
    );

    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: "تعذر تحميل المحظورين" });
  }
});

// ============================================================
// PUBLIC CHAT HISTORY
// ============================================================

app.get("/api/room-messages", authMiddleware, async (req, res) => {
  try {
    const limit = Math.max(
      1,
      Math.min(Number(req.query.limit) || 100, 200)
    );

    const result = await pool.query(
      `SELECT
         m.id,
         m.sender_id,
         u.username AS sender_name,
         u.avatar AS sender_avatar,
         m.message,
         m.media_url,
         m.media_public_id,
         m.media_type,
         m.created_at
       FROM messages m
       JOIN users u ON u.id = m.sender_id
       WHERE m.receiver_id IS NULL
         AND (m.room = 'family-general' OR m.room IS NULL)
       ORDER BY m.created_at DESC
       LIMIT $1`,
      [limit]
    );

    res.json(result.rows.reverse().map(publicMessage));
  } catch (err) {
    console.error("Public history:", err.message);
    res.status(500).json({ error: "تعذر تحميل الدردشة العامة" });
  }
});

// ============================================================
// PRIVATE CHAT HISTORY
// ============================================================

app.get("/api/messages/:userId", authMiddleware, async (req, res) => {
  try {
    const otherId = String(req.params.userId || "");

    if (!isUuid(otherId) || otherId === String(req.user.id)) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }

    if (await isBlocked(req.user.id, otherId)) {
      return res.status(403).json({ error: "المحادثة محظورة" });
    }

    // History is limited to friends
    if (!(await areFriends(req.user.id, otherId))) {
      return res.status(403).json({ error: "المحادثات للأصدقاء فقط" });
    }

    const result = await pool.query(
      `SELECT
         m.id,
         m.sender_id,
         su.username AS sender_name,
         su.avatar AS sender_avatar,
         m.receiver_id,
         m.message,
         m.media_url,
         m.media_public_id,
         m.media_type,
         m.created_at
       FROM messages m
       JOIN users su ON su.id = m.sender_id
       WHERE
         (m.sender_id = $1 AND m.receiver_id = $2)
         OR
         (m.sender_id = $2 AND m.receiver_id = $1)
       ORDER BY m.created_at ASC
       LIMIT 200`,
      [req.user.id, otherId]
    );

    res.json(result.rows.map(privateMessage));
  } catch (err) {
    console.error("Private history:", err.message);
    res.status(500).json({ error: "تعذر تحميل المحادثة" });
  }
});

app.get("/api/messages/:userId/media", authMiddleware, async (req, res) => {
  try {
    const otherId = String(req.params.userId || "");
    if (!isUuid(otherId) || otherId === String(req.user.id)) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }
    if (await isBlocked(req.user.id, otherId)) {
      return res.status(403).json({ error: "المحادثة محظورة" });
    }
    if (!(await areFriends(req.user.id, otherId))) {
      return res.status(403).json({ error: "الوسائط متاحة للأصدقاء فقط" });
    }
    const result = await pool.query(
      `SELECT m.id, m.sender_id, u.username AS sender_name, m.media_url,
              m.media_type, m.created_at
       FROM messages m
       JOIN users u ON u.id = m.sender_id
       WHERE ((m.sender_id = $1 AND m.receiver_id = $2)
           OR (m.sender_id = $2 AND m.receiver_id = $1))
         AND m.media_url IS NOT NULL
       ORDER BY m.created_at DESC
       LIMIT 300`,
      [req.user.id, otherId]
    );
    res.json(result.rows.map(row => ({
      id: row.id,
      senderId: row.sender_id,
      senderName: row.sender_name,
      mediaUrl: row.media_url,
      mediaType: row.media_type,
      createdAt: row.created_at,
    })));
  } catch (err) {
    console.error("Private media:", err.message);
    res.status(500).json({ error: "تعذر تحميل الصور والوسائط المحفوظة" });
  }
});

// ============================================================
// UPLOAD
// ============================================================

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 100 * 1024 * 1024 },
  fileFilter(req, file, callback) {
    const allowedTypes = [
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/gif",
      "video/mp4",
      "video/webm",
      "video/quicktime",
    ];

    if (allowedTypes.includes(file.mimetype)) {
      return callback(null, true);
    }

    callback(new Error("نوع الملف غير مسموح"));
  },
});

function uploadBuffer(buffer) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: "ibrahim-plus-family",
        resource_type: "auto",
      },
      (error, result) => {
        if (error) return reject(error);
        resolve(result);
      }
    );

    stream.end(buffer);
  });
}

app.post(
  "/api/upload",
  authMiddleware,
  upload.single("file"),
  async (req, res) => {
    try {
      if (!cloudinaryReady) {
        return res.status(503).json({
          error: "خدمة رفع الملفات غير مهيأة",
        });
      }

      if (!req.file) {
        return res.status(400).json({ error: "اختر ملفًا أولًا" });
      }

      const result = await uploadBuffer(req.file.buffer);

      res.json({
        success: true,
        url: result.secure_url,
        publicId: result.public_id,
        type: result.resource_type,
        format: result.format,
      });
    } catch (err) {
      console.error("Upload:", err.message);
      res.status(500).json({ error: "تعذر رفع الملف" });
    }
  }
);

// ============================================================
// WEB PUSH & OFFLINE INCOMING CALLS
// ============================================================

app.get("/api/push/public-key", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query("SELECT public_key FROM push_config WHERE id = TRUE");
    if (!result.rowCount) return res.status(503).json({ error: "إعداد إشعارات المكالمات غير جاهز" });
    res.json({ publicKey: result.rows[0].public_key });
  } catch (err) {
    res.status(500).json({ error: "تعذر تجهيز إشعارات المكالمات" });
  }
});

app.post("/api/push/subscribe", authMiddleware, async (req, res) => {
  try {
    const subscription = req.body.subscription;
    if (!subscription || typeof subscription.endpoint !== "string" || !subscription.keys?.p256dh || !subscription.keys?.auth) {
      return res.status(400).json({ error: "بيانات الإشعارات غير مكتملة" });
    }
    await pool.query(
      `INSERT INTO push_subscriptions(user_id, endpoint, subscription)
       VALUES ($1, $2, $3::jsonb)
       ON CONFLICT(endpoint) DO UPDATE
       SET user_id = EXCLUDED.user_id,
           subscription = EXCLUDED.subscription,
           updated_at = NOW()`,
      [req.user.id, subscription.endpoint, JSON.stringify(subscription)]
    );
    res.json({ success: true });
  } catch (err) {
    console.error("Push subscribe:", err.message);
    res.status(500).json({ error: "تعذر تفعيل إشعارات المكالمات" });
  }
});

app.post("/api/push/unsubscribe", authMiddleware, async (req, res) => {
  try {
    const endpoint = String(req.body.endpoint || "");
    await pool.query("DELETE FROM push_subscriptions WHERE user_id = $1 AND endpoint = $2", [req.user.id, endpoint]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "تعذر إيقاف إشعارات المكالمات" });
  }
});

app.get("/api/calls/pending", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT pc.id AS "callId", pc.call_type AS "callType",
              pc.caller_id AS "callerId", u.username AS "callerName",
              u.avatar AS "callerAvatar"
       FROM pending_calls pc
       JOIN users u ON u.id = pc.caller_id
       WHERE pc.receiver_id = $1 AND pc.status = 'pending'
         AND pc.expires_at > NOW()
       ORDER BY pc.created_at DESC
       LIMIT 5`,
      [req.user.id]
    );
    res.json(result.rows);
  } catch (err) {
    console.error("Pending calls:", err.message);
    res.status(500).json({ error: "تعذر تحميل المكالمات الواردة" });
  }
});

app.post("/api/calls/respond", authMiddleware, async (req, res) => {
  try {
    const callId = String(req.body.callId || "");
    const accept = Boolean(req.body.accept);
    if (!isUuid(callId)) return res.status(400).json({ error: "مكالمة غير صالحة" });
    const result = await pool.query(
      `SELECT * FROM pending_calls
       WHERE id = $1 AND receiver_id = $2 AND status = 'pending'
         AND expires_at > NOW()
       LIMIT 1`,
      [callId, req.user.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: "انتهت صلاحية المكالمة" });
    const call = result.rows[0];
    await pool.query("UPDATE pending_calls SET status = $2 WHERE id = $1", [callId, accept ? "accepted" : "rejected"]);
    io.to(`user:${call.caller_id}`).emit(accept ? "call:accepted" : "call:rejected", { userId: req.user.id });
    res.json({ success: true, callerId: call.caller_id });
  } catch (err) {
    console.error("Respond pending call:", err.message);
    res.status(500).json({ error: "تعذر الرد على المكالمة" });
  }
});

// ============================================================
// LIVEKIT TOKENS
// ============================================================

function livekitConfigured() {
  return Boolean(
    process.env.LIVEKIT_API_KEY &&
    process.env.LIVEKIT_API_SECRET &&
    process.env.LIVEKIT_URL
  );
}

async function createLiveKitToken(user, roomName) {
  const token = new AccessToken(
    process.env.LIVEKIT_API_KEY,
    process.env.LIVEKIT_API_SECRET,
    {
      identity: String(user.id),
      name: user.username,
      ttl: "1h",
    }
  );

  token.addGrant({
    roomJoin: true,
    room: roomName,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true,
  });

  return await token.toJwt();
}

// Private calls
app.post("/api/calls/token", authMiddleware, async (req, res) => {
  try {
    const peerId = String(req.body.peerId || "");

    if (!isUuid(peerId) || peerId === String(req.user.id)) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }

    if (!(await areFriends(req.user.id, peerId))) {
      return res.status(403).json({ error: "المكالمات للأصدقاء فقط" });
    }

    if (await isBlocked(req.user.id, peerId)) {
      return res.status(403).json({ error: "الاتصال غير متاح" });
    }

    if (!livekitConfigured()) {
      return res.status(503).json({ error: "LiveKit غير مهيأ" });
    }

    const roomName = callRoomName(req.user.id, peerId);
    const token = await createLiveKitToken(req.user, roomName);

    res.json({
      serverUrl: process.env.LIVEKIT_URL.trim().replace(/^https:/i, "wss:").replace(/^http:/i, "ws:").replace(/\/$/, ""),
      token,
      roomName,
    });
  } catch (err) {
    console.error("Call token:", err.message);
    res.status(500).json({ error: "تعذر تجهيز المكالمة" });
  }
});

// Family voice room
app.post("/api/voice/room-token", authMiddleware, async (req, res) => {
  try {
    if (!livekitConfigured()) {
      return res.status(503).json({ error: "LiveKit غير مهيأ" });
    }

    const roomName = "family-general";
    const token = await createLiveKitToken(req.user, roomName);

    res.json({
      success: true,
      serverUrl: process.env.LIVEKIT_URL.trim().replace(/^https:/i, "wss:").replace(/^http:/i, "ws:").replace(/\/$/, ""),
      token,
      roomName,
    });
  } catch (err) {
    console.error("Voice room token:", err.message);
    res.status(500).json({ error: "تعذر تجهيز الغرفة الصوتية" });
  }
});

// ============================================================
// HEALTH CHECK
// ============================================================

app.get("/api/health", async (req, res) => {
  try {
    await pool.query("SELECT 1");

    res.json({
      success: true,
      service: "Ibrahim Plus Family",
      database: "connected",
      socket: "running",
      cloudinary: cloudinaryReady ? "configured" : "not configured",
      livekit: livekitConfigured() ? "configured" : "not configured",
      uptime: Math.round(process.uptime()),
    });
  } catch (err) {
    res.status(503).json({
      success: false,
      database: "disconnected",
    });
  }
});

// STATIC FRONTEND
// ============================================================

app.use(express.static(path.join(__dirname, "public")));

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

// ============================================================
// ERROR HANDLING
// ============================================================

app.use((err, req, res, next) => {
  console.error("Error:", err.message);

  if (err instanceof multer.MulterError) {
    return res.status(400).json({
      error: "الملف كبير أو تعذر رفعه",
    });
  }

  if (err.message === "Origin not allowed by CORS") {
    return res.status(403).json({
      error: "Origin not allowed",
    });
  }

  res.status(500).json({
    error: "حدث خطأ في الخادم",
  });
});

// ============================================================
// START
// ============================================================

async function ensureWebPushConfig() {
  let result = await pool.query("SELECT public_key, private_key FROM push_config WHERE id = TRUE");
  if (!result.rowCount) {
    const generated = webpush.generateVAPIDKeys();
    await pool.query(
      `INSERT INTO push_config(id, public_key, private_key)
       VALUES (TRUE, $1, $2) ON CONFLICT(id) DO NOTHING`,
      [generated.publicKey, generated.privateKey]
    );
    result = await pool.query("SELECT public_key, private_key FROM push_config WHERE id = TRUE");
  }
  const keys = result.rows[0];
  webpush.setVapidDetails("https://ibrahim-family-chat.onrender.com", keys.public_key, keys.private_key);
}

async function start() {
  try {
    await initDatabase();
    await ensureWebPushConfig();

    server.listen(PORT, () => {
      console.log("");
      console.log("======================================");
      console.log(" Ibrahim Plus Family");
      console.log(" Server is running");
      console.log(` Port: ${PORT}`);
      console.log(" PostgreSQL: Connected");
      console.log(" Socket.IO: Ready");
      console.log(` Cloudinary: ${cloudinaryReady ? "Ready" : "Not configured"}`);
      console.log(` LiveKit: ${livekitConfigured() ? "Ready" : "Not configured"}`);
      console.log(" Web Push: Ready");
      console.log("======================================");
      console.log("");
    });
  } catch (err) {
    console.error("Startup error:", err);
    process.exit(1);
  }
}

start();
 LOOP
        LOOP
          candidate := LPAD((FLOOR(RANDOM() * 100000000))::BIGINT::TEXT, 8, '0');
          EXIT WHEN NOT EXISTS (SELECT 1 FROM users WHERE user_number = candidate);
        END LOOP;
        UPDATE users SET user_number = candidate WHERE id = member.id;
      END LOOP;
    END $body$;

    CREATE UNIQUE INDEX IF NOT EXISTS users_user_number_uidx ON users(user_number);

    CREATE TABLE IF NOT EXISTS push_config (
      id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id = TRUE),
      public_key TEXT NOT NULL,
      private_key TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      endpoint TEXT NOT NULL UNIQUE,
      subscription JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS pending_calls (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      caller_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      receiver_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      call_type VARCHAR(10) NOT NULL DEFAULT 'audio',
      status VARCHAR(20) NOT NULL DEFAULT 'pending',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '90 seconds')
    );
    CREATE INDEX IF NOT EXISTS pending_calls_receiver_idx ON pending_calls(receiver_id, status, expires_at);
    CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx ON push_subscriptions(user_id);

    CREATE INDEX IF NOT EXISTS messages_created_idx ON messages(created_at DESC);
    CREATE INDEX IF NOT EXISTS messages_sender_idx ON messages(sender_id);
    CREATE INDEX IF NOT EXISTS messages_receiver_idx ON messages(receiver_id);
    CREATE INDEX IF NOT EXISTS friendships_receiver_idx ON friendships(addressee_id, status);
    CREATE INDEX IF NOT EXISTS friendships_requester_idx ON friendships(requester_id, status);
    CREATE INDEX IF NOT EXISTS blocks_blocker_idx ON blocks(blocker_id);
  `);
  console.log("Database initialized/migrated with existing UUID schema.");
}

// ============================================================
// ONLINE USERS
// ============================================================

const onlineUsers = new Map();

function markOnline(userId, socketId) {
  if (!onlineUsers.has(userId)) {
    onlineUsers.set(userId, new Set());
  }
  onlineUsers.get(userId).add(socketId);
}

function markOffline(userId, socketId) {
  const sockets = onlineUsers.get(userId);
  if (!sockets) return;

  sockets.delete(socketId);

  if (sockets.size === 0) {
    onlineUsers.delete(userId);
  }
}

function isOnline(userId) {
  return onlineUsers.has(String(userId));
}

// ============================================================
// AUTHENTICATION
// ============================================================

async function authMiddleware(req, res, next) {
  try {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ")
      ? header.slice(7)
      : req.headers.token;

    if (!token) {
      return res.status(401).json({ error: "يلزم تسجيل الدخول" });
    }

    const decoded = jwt.verify(token, JWT_SECRET);
    const user = await getUserById(decoded.userId);

    if (!user) {
      return res.status(401).json({ error: "الحساب غير موجود" });
    }

    req.user = user;
    next();
  } catch {
    return res.status(401).json({ error: "جلسة الدخول غير صالحة" });
  }
}

// ============================================================
// SOCKET AUTH
// ============================================================

io.use(async (socket, next) => {
  try {
    const token = socket.handshake.auth?.token;

    if (!token) return next(new Error("Authentication required"));

    const decoded = jwt.verify(token, JWT_SECRET);
    const user = await getUserById(decoded.userId);

    if (!user) return next(new Error("User not found"));

    socket.user = user;
    next();
  } catch {
    next(new Error("Invalid token"));
  }
});

// ============================================================
// SOCKET EVENTS
// ============================================================

const generalPresence = new Map();
let councilGame = null;
const councilQuiz = [
 {question:"كم عدد أيام الأسبوع؟",options:["5","7","10"],answer:1},
 {question:"ما عاصمة المملكة العربية السعودية؟",options:["جدة","الرياض","مكة"],answer:1},
 {question:"كم عدد ألوان قوس قزح؟",options:["5","6","7"],answer:2},
 {question:"أي كوكب يُعرف بالكوكب الأحمر؟",options:["المريخ","الزهرة","زحل"],answer:0}
];
function publicCouncilGame(){if(!councilGame)return null;const {answer,target,...visible}=councilGame;return visible;}

io.on("connection", (socket) => {
  const user = socket.user;
  const userId = String(user.id);

  markOnline(userId, socket.id);

  socket.join(`user:${userId}`);
  socket.join("family:general");

  socket.on("general:presence:join", () => {
    generalPresence.set(userId, { userId, username: user.username, avatar: user.avatar || null });
    io.to("family:general").emit("general:presence:update", Array.from(generalPresence.values()));
  });

  socket.on("general:presence:leave", () => {
    generalPresence.delete(userId);
    io.to("family:general").emit("general:presence:update", Array.from(generalPresence.values()));
  });

  socket.on("council:game:get",()=>socket.emit("council:game:state",publicCouncilGame()));
  socket.on("council:game:start",(payload={},callback)=>{
    const type=payload.type==="quiz"?"quiz":"number";
    if(type==="quiz"){
      const q=councilQuiz[Math.floor(Math.random()*councilQuiz.length)];
      councilGame={type,question:q.question,options:q.options,answer:q.answer,startedBy:userId,startedByName:user.username,winner:null,status:"playing"};
    }else{
      councilGame={type,question:"خمن رقمًا من 1 إلى 20",target:Math.floor(Math.random()*20)+1,startedBy:userId,startedByName:user.username,winner:null,status:"playing",guesses:0};
    }
    io.to("family:general").emit("council:game:state",publicCouncilGame());callback?.({success:true});
  });
  socket.on("council:game:answer",(payload={},callback)=>{
    if(!councilGame||councilGame.status!=="playing")return callback?.({success:false,error:"ما فيه لعبة شغالة الآن"});
    let correct=false;
    if(councilGame.type==="quiz"){const choice=Number(payload.choice);correct=Number.isInteger(choice)&&choice===councilGame.answer;}
    else{
      const guess=Number(payload.guess);
      if(!Number.isInteger(guess)||guess<1||guess>20)return callback?.({success:false,error:"اختر رقمًا من 1 إلى 20"});
      councilGame.guesses+=1;correct=guess===councilGame.target;
    }
    if(correct){councilGame.status="finished";councilGame.winner={id:userId,name:user.username};}
    io.to("family:general").emit("council:game:state",publicCouncilGame());
    callback?.({success:true,correct,hint:councilGame.type==="number"&&!correct?(Number(payload.guess)<councilGame.target?"الرقم أكبر":"الرقم أصغر"):null});
  });

  socket.emit("socket:ready", {
    user: safeUser(user),
  });

  io.emit("members:online", {
    userId,
    online: true,
  });

  // ----------------------------------------------------------
  // PUBLIC MESSAGE
  // ----------------------------------------------------------

  socket.on("family:message", async (payload = {}, callback) => {
    try {
      const message = normalizeMessage(payload.message);
      const mediaUrl = payload.mediaUrl || null;
      const mediaPublicId = payload.mediaPublicId || null;
      const mediaType = payload.mediaType || null;

      if (!validMessage(message)) {
        return callback?.({ success: false, error: "الرسالة طويلة" });
      }

      if (!message && !mediaUrl) {
        return callback?.({ success: false, error: "الرسالة فارغة" });
      }

      if (!validMediaUrl(mediaUrl)) {
        return callback?.({ success: false, error: "رابط وسائط غير صالح" });
      }

      const result = await pool.query(
        `INSERT INTO messages
         (sender_id, receiver_id, room, message, media_url, media_public_id, media_type)
         VALUES ($1, NULL, 'family-general', $2, $3, $4, $5)
         RETURNING *`,
        [userId, message || null, mediaUrl, mediaPublicId, mediaType]
      );

      const row = result.rows[0];

      const outgoing = {
        id: row.id,
        senderId: userId,
        senderName: user.username,
        senderAvatar: user.avatar,
        message: row.message,
        mediaUrl: row.media_url,
        mediaPublicId: row.media_public_id,
        mediaType: row.media_type,
        createdAt: row.created_at,
      };

      io.to("family:general").emit("family:new-message", outgoing);
      callback?.({ success: true, message: outgoing });
    } catch (err) {
      console.error("Public message:", err.message);
      callback?.({ success: false, error: "تعذر إرسال الرسالة" });
    }
  });

  // ----------------------------------------------------------
  // PRIVATE MESSAGE
  // ----------------------------------------------------------

  socket.on("private:message", async (payload = {}, callback) => {
    try {
      const receiverId = String(payload.receiverId || "");
      const message = normalizeMessage(payload.message);
      const mediaUrl = payload.mediaUrl || null;
      const mediaPublicId = payload.mediaPublicId || null;
      const mediaType = payload.mediaType || null;

      if (!isUuid(receiverId) || receiverId === userId) {
        return callback?.({ success: false, error: "مستلم غير صالح" });
      }

      if (!validMessage(message)) {
        return callback?.({ success: false, error: "الرسالة طويلة" });
      }

      if (!message && !mediaUrl) {
        return callback?.({ success: false, error: "الرسالة فارغة" });
      }

      if (!validMediaUrl(mediaUrl)) {
        return callback?.({ success: false, error: "رابط الوسائط غير صالح" });
      }

      if (!(await canMessage(userId, receiverId))) {
        return callback?.({
          success: false,
          error: "المستخدم لا يستقبل الرسائل أو إعدادات الخصوصية تمنع ذلك",
        });
      }

      const result = await pool.query(
        `INSERT INTO messages
         (sender_id, receiver_id, message, media_url, media_public_id, media_type)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [userId, receiverId, message || null, mediaUrl, mediaPublicId, mediaType]
      );

      const row = result.rows[0];

      const outgoing = {
        id: row.id,
        senderId: userId,
        senderName: user.username,
        senderAvatar: user.avatar,
        receiverId,
        message: row.message,
        mediaUrl: row.media_url,
        mediaPublicId: row.media_public_id,
        mediaType: row.media_type,
        createdAt: row.created_at,
      };

      io.to(`user:${userId}`).emit("private:new-message", outgoing);
      io.to(`user:${receiverId}`).emit("private:new-message", outgoing);

      callback?.({ success: true, message: outgoing });
    } catch (err) {
      console.error("Private message:", err.message);
      callback?.({ success: false, error: "تعذر إرسال الرسالة" });
    }
  });

  // ----------------------------------------------------------
  // TYPING
  // ----------------------------------------------------------

  socket.on("typing", (payload = {}) => {
    const receiverId = String(payload.receiverId || "");
    if (!receiverId) return;

    io.to(`user:${receiverId}`).emit("typing", {
      userId,
      username: user.username,
    });
  });

  // ----------------------------------------------------------
  // CALL INVITE
  // ----------------------------------------------------------

  socket.on("call:invite", async (payload = {}, callback) => {
    try {
      const receiverId = String(payload.receiverId || "");
      const callType = payload.callType === "video" ? "video" : "audio";

      if (!isUuid(receiverId) || receiverId === userId) {
        return callback?.({ success: false, error: "مستخدم غير صالح" });
      }

      if (!(await areFriends(userId, receiverId))) {
        return callback?.({ success: false, error: "المكالمات للأصدقاء فقط" });
      }

      if (!livekitConfigured()) {
        return callback?.({ success: false, error: "خدمة المكالمات غير مهيأة على الخادم" });
      }

      if (await isBlocked(userId, receiverId)) {
        return callback?.({ success: false, error: "الاتصال غير متاح" });
      }

      const roomName = callRoomName(userId, receiverId);
      const subscriptions = await pool.query("SELECT id, subscription FROM push_subscriptions WHERE user_id = $1",[receiverId]);
      const online = isOnline(receiverId);
      if (!online && !subscriptions.rowCount) return callback?.({success:false,error:"العضو غير متصل ولم يفعّل إشعارات المكالمات على جهازه"});
      // Push is sent even while Socket.IO still considers the mobile app online.
      let callId=null,pushDelivered=false;
      if(subscriptions.rowCount){
        const pending=await pool.query(`INSERT INTO pending_calls(caller_id,receiver_id,call_type) VALUES ($1,$2,$3) RETURNING id`,[userId,receiverId,callType]);
        callId=pending.rows[0].id;
        const payload=JSON.stringify({title:"مكالمة واردة — اتصالات إبراهيم الدولية",body:user.username+(callType==="video"?" يتصل بك فيديو":" يتصل بك صوتياً"),callId,callerName:user.username,callType});
        const deliveries=await Promise.allSettled(subscriptions.rows.map(async row=>{try{await webpush.sendNotification(row.subscription,payload,{TTL:120,urgency:"high"});return true;}catch(error){if(error.statusCode===404||error.statusCode===410)await pool.query("DELETE FROM push_subscriptions WHERE id=$1",[row.id]);throw error;}}));
        pushDelivered=deliveries.some(result=>result.status==="fulfilled");
        if(!pushDelivered){await pool.query("DELETE FROM pending_calls WHERE id=$1",[callId]);callId=null;if(!online)return callback?.({success:false,error:"تعذر إرسال إشعار المكالمة إلى جهاز العضو"});}
      }
      if(online)io.to(`user:${receiverId}`).emit("call:incoming",{callerId:userId,callerName:user.username,callerAvatar:user.avatar||null,callType,roomName,callId});
      callback?.({success:true,roomName,pending:!online,pushDelivered});
    } catch (err) {
      console.error("Call invite:", err.message);
      callback?.({ success: false, error: "تعذر بدء المكالمة" });
    }
  });

  socket.on("call:accept", (payload = {}) => {
    const callerId = String(payload.callerId || "");
    if (!isUuid(callerId)) return;

    io.to(`user:${callerId}`).emit("call:accepted", { userId });
    io.to(`user:${userId}`).emit("call:accepted", { userId: callerId });
  });

  socket.on("call:reject", (payload = {}) => {
    const callerId = String(payload.callerId || "");
    if (!callerId) return;

    io.to(`user:${callerId}`).emit("call:rejected", { userId });
  });

  socket.on("call:end", (payload = {}) => {
    const peerId = String(payload.peerId || "");
    if (!isUuid(peerId)) return;

    io.to(`user:${peerId}`).emit("call:ended", { userId });
  });

  // ----------------------------------------------------------
  // DISCONNECT
  // ----------------------------------------------------------

  socket.on("disconnect", () => {
    generalPresence.delete(userId);
    io.to("family:general").emit("general:presence:update", Array.from(generalPresence.values()));
    markOffline(userId, socket.id);

    if (!isOnline(userId)) {
      io.emit("members:online", {
        userId,
        online: false,
      });
    }
  });
});

// ============================================================
// LOGIN / JOIN
// ============================================================

app.post("/api/register", async (req, res) => {
  try {
    const username = String(req.body.username || "").trim();
    const password = String(req.body.password || "");
    if (!validUsername(username)) return res.status(400).json({ error: "اسم المستخدم يجب أن يكون من 3 إلى 24 حرفًا" });
    if (password.length < 8 || password.length > 200) return res.status(400).json({ error: "كلمة المرور يجب ألا تقل عن 8 أحرف" });
    const passwordHash = await bcrypt.hash(password, 12);
    const userNumber = await createUniqueUserNumber();
    const result = await pool.query(
      `INSERT INTO users(username, password, password_hash, user_number)
       VALUES ($1, $2, $2, $3) RETURNING *`,
      [username, passwordHash, userNumber]
    );
    const user = result.rows[0];
    return res.status(201).json({ success: true, token: createToken(user), user: safeUser(user) });
  } catch (err) {
    if (err.code === "23505") return res.status(409).json({ error: "اسم المستخدم مستخدم مسبقًا" });
    console.error("Register:", err.message);
    return res.status(500).json({ error: "تعذر إنشاء الحساب" });
  }
});

app.post("/api/login", async (req, res) => {
  try {
    const username = String(req.body.username || "").trim();
    const password = String(req.body.password || "");
    const user = await getUserByName(username);
    const storedHash = user?.password_hash || user?.password;
    if (!user || !storedHash || !(await bcrypt.compare(password, storedHash))) {
      return res.status(401).json({ error: "اسم المستخدم أو كلمة المرور غير صحيحة" });
    }
    return res.json({ success: true, token: createToken(user), user: safeUser(user) });
  } catch (err) {
    console.error("Login:", err.message);
    return res.status(500).json({ error: "تعذر تسجيل الدخول" });
  }
});

app.post("/api/join", (req, res) => {
  return res.status(410).json({
    error: "تسجيل الدخول بالاسم فقط لم يعد متاحاً. استخدم اسم المستخدم وكلمة المرور."
  });
});

app.patch("/api/account/password", authMiddleware, async (req, res) => {
  try {
    const currentPassword = String(req.body.currentPassword || "");
    const newPassword = String(req.body.newPassword || "");
    const confirmPassword = String(req.body.confirmPassword || "");

    if (newPassword.length < 8 || newPassword.length > 200) {
      return res.status(400).json({ error: "كلمة المرور الجديدة يجب أن تكون 8 أحرف على الأقل" });
    }
    if (newPassword !== confirmPassword) {
      return res.status(400).json({ error: "تأكيد كلمة المرور غير مطابق" });
    }

    const storedHash = req.user.password_hash || req.user.password;
    if (storedHash && !(await bcrypt.compare(currentPassword, storedHash))) {
      return res.status(401).json({ error: "كلمة المرور الحالية غير صحيحة" });
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);
    const result = await pool.query(
      "UPDATE users SET password = $2, password_hash = $2 WHERE id = $1 RETURNING *",
      [req.user.id, passwordHash]
    );
    return res.json({ success: true, user: safeUser(result.rows[0]) });
  } catch (err) {
    console.error("Password update:", err.message);
    return res.status(500).json({ error: "تعذر تحديث كلمة المرور" });
  }
});

// ============================================================
// CURRENT USER
// ============================================================

app.get("/api/me", authMiddleware, (req, res) => {
  res.json(safeUser(req.user));
});

app.get("/api/members/by-number/:number", authMiddleware, async (req, res) => {
  try {
    const number = String(req.params.number || "").trim().toUpperCase().replace(/^LV-/, "");
    if (!/^\d{6}$/.test(number)) {
      return res.status(400).json({ error: "اكتب رمز العضوية بالشكل LV-123456" });
    }
    const result = await pool.query(
      "SELECT * FROM users WHERE user_number = $1 AND id <> $2 LIMIT 1",
      [number, req.user.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: "ما لقينا عضواً بهذا الرقم" });
    return res.json({ ...safeUser(result.rows[0]), online: isOnline(result.rows[0].id) });
  } catch (err) {
    console.error("Member number search:", err.message);
    return res.status(500).json({ error: "تعذر البحث عن رقم العضوية" });
  }
});

app.post("/api/friends/add-by-number", authMiddleware, async (req, res) => {
  try {
    const number = String(req.body.userNumber || "").trim().toUpperCase().replace(/^LV-/, "");
    if (!/^\d{6}$/.test(number)) {
      return res.status(400).json({ error: "رمز العضوية غير صحيح" });
    }
    const targetResult = await pool.query("SELECT * FROM users WHERE user_number = $1 LIMIT 1", [number]);
    const target = targetResult.rows[0];
    if (!target || String(target.id) === String(req.user.id)) {
      return res.status(404).json({ error: "ما لقينا عضواً بهذا الرقم" });
    }
    if (await isBlocked(req.user.id, target.id)) {
      return res.status(403).json({ error: "لا يمكن إضافة هذا العضو" });
    }
    const existing = await pool.query(
      `SELECT id, status FROM friendships
       WHERE (requester_id = $1 AND addressee_id = $2)
          OR (requester_id = $2 AND addressee_id = $1)
       LIMIT 1`,
      [req.user.id, target.id]
    );
    if (existing.rowCount) {
      await pool.query("UPDATE friendships SET status = 'accepted' WHERE id = $1", [existing.rows[0].id]);
    } else {
      await pool.query(
        "INSERT INTO friendships(requester_id, addressee_id, status) VALUES ($1, $2, 'accepted')",
        [req.user.id, target.id]
      );
    }
    io.to(`user:${target.id}`).emit("friend:request:response", { userId: req.user.id, accepted: true });
    return res.json({ success: true, friend: { ...safeUser(target), online: isOnline(target.id) } });
  } catch (err) {
    console.error("Add friend by number:", err.message);
    return res.status(500).json({ error: "تعذرت إضافة العضو" });
  }
});

// ============================================================
// MEMBERS
// ============================================================

app.get("/api/members", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT * FROM users
       WHERE id <> $1
       ORDER BY username ASC`,
      [req.user.id]
    );

    res.json(
      result.rows.map(user => ({
        ...safeUser(user),
        online: isOnline(user.id),
      }))
    );
  } catch (err) {
    console.error("Members:", err.message);
    res.status(500).json({ error: "تعذر تحميل الأعضاء" });
  }
});

// ============================================================
// PROFILE
// ============================================================

app.patch("/api/profile", authMiddleware, async (req, res) => {
  try {
    const avatar = req.body.avatar;
    const background = req.body.background;
    const bio = req.body.bio;
    if (bio !== undefined && (typeof bio !== "string" || bio.length > 280)) {
      return res.status(400).json({ error: "الوصف يجب ألا يتجاوز 280 حرفًا" });
    }

    const result = await pool.query(
      `UPDATE users
       SET avatar = CASE
             WHEN $2::boolean THEN $3
             ELSE avatar
           END,
           background = CASE
             WHEN $4::boolean THEN $5
             ELSE background
           END,
           bio = CASE
             WHEN $6::boolean THEN $7
             ELSE bio
           END
       WHERE id = $1
       RETURNING *`,
      [
        req.user.id,
        avatar !== undefined,
        avatar ?? null,
        background !== undefined,
        background ?? null,
        bio !== undefined,
        bio ?? null,
      ]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    console.error("Profile:", err.message);
    res.status(500).json({ error: "تعذر تحديث الملف الشخصي" });
  }
});

app.delete("/api/profile/avatar", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `UPDATE users SET avatar = NULL
       WHERE id = $1 RETURNING *`,
      [req.user.id]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    res.status(500).json({ error: "تعذر حذف الصورة الشخصية" });
  }
});

app.delete("/api/profile/background", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `UPDATE users SET background = NULL
       WHERE id = $1 RETURNING *`,
      [req.user.id]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    res.status(500).json({ error: "تعذر حذف الخلفية" });
  }
});

// ============================================================
// PRIVACY
// ============================================================

app.patch("/api/privacy", authMiddleware, async (req, res) => {
  try {
    const enabled = Boolean(req.body.privateEnabled);

    const result = await pool.query(
      `UPDATE users
       SET private_enabled = $2
       WHERE id = $1 RETURNING *`,
      [req.user.id, enabled]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    res.status(500).json({ error: "تعذر تحديث الخصوصية" });
  }
});

app.patch("/api/privacy/messages", authMiddleware, async (req, res) => {
  try {
    const allowMessages = Boolean(req.body.allowMessages);
    const messagePrivacy = req.body.messagePrivacy || "friends";

    if (!["everyone", "friends"].includes(messagePrivacy)) {
      return res.status(400).json({ error: "إعداد غير صالح" });
    }

    const result = await pool.query(
      `UPDATE users
       SET allow_messages = $2,
           message_privacy = $3
       WHERE id = $1 RETURNING *`,
      [req.user.id, allowMessages, messagePrivacy]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    res.status(500).json({ error: "تعذر تحديث إعداد الرسائل" });
  }
});

// ============================================================
// FRIEND REQUESTS
// ============================================================

app.post("/api/friends/request", authMiddleware, async (req, res) => {
  try {
    const targetId = String(req.body.userId || "");
    if (!isUuid(targetId) || targetId === String(req.user.id)) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }
    const target = await getUserById(targetId);
    if (!target) return res.status(404).json({ error: "المستخدم غير موجود" });
    if (await isBlocked(req.user.id, targetId)) {
      return res.status(403).json({ error: "لا يمكن إرسال طلب لهذا المستخدم" });
    }
    if (await areFriends(req.user.id, targetId)) {
      return res.status(400).json({ error: "أنتم أصدقاء بالفعل" });
    }
    const reverse = await pool.query(
      `SELECT id FROM friendships
       WHERE requester_id = $1 AND addressee_id = $2 AND status = 'pending'`,
      [targetId, req.user.id]
    );
    if (reverse.rowCount) {
      await pool.query(`UPDATE friendships SET status = 'accepted' WHERE id = $1`, [reverse.rows[0].id]);
      io.to(`user:${targetId}`).emit("friend:request:response", { userId: req.user.id, accepted: true });
      return res.json({ success: true, accepted: true });
    }
    const existing = await pool.query(
      `SELECT id FROM friendships
       WHERE requester_id = $1 AND addressee_id = $2 AND status = 'pending'`,
      [req.user.id, targetId]
    );
    if (existing.rowCount) return res.status(409).json({ error: "الطلب مرسل مسبقًا" });
    const result = await pool.query(
      `INSERT INTO friendships(requester_id, addressee_id, status)
       VALUES ($1, $2, 'pending') RETURNING *`,
      [req.user.id, targetId]
    );
    io.to(`user:${targetId}`).emit("friend:request:new", {
      requestId: result.rows[0].id, userId: req.user.id, username: req.user.username
    });
    res.json({ success: true, request: result.rows[0] });
  } catch (err) {
    console.error("Friend request:", err.message);
    res.status(500).json({ error: "تعذر إرسال طلب الصداقة" });
  }
});

// ============================================================
// REQUEST LIST
// ============================================================

app.get("/api/friends/requests", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT f.id, f.requester_id, u.username, u.avatar, f.created_at
       FROM friendships f
       JOIN users u ON u.id = f.requester_id
       WHERE f.addressee_id = $1 AND f.status = 'pending'
       ORDER BY f.created_at DESC`,
      [req.user.id]
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: "تعذر تحميل الطلبات" });
  }
});

// ============================================================
// RESPOND TO REQUEST
// ============================================================

app.post("/api/friends/respond", authMiddleware, async (req, res) => {
  try {
    const requestId = String(req.body.requestId || "");
    const accept = Boolean(req.body.accept);
    if (!isUuid(requestId)) return res.status(400).json({ error: "طلب غير صالح" });
    const result = await pool.query(
      `SELECT * FROM friendships
       WHERE id = $1 AND addressee_id = $2 AND status = 'pending'`,
      [requestId, req.user.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: "الطلب غير موجود" });
    const request = result.rows[0];
    if (await isBlocked(req.user.id, request.requester_id)) {
      return res.status(403).json({ error: "لا يمكن قبول هذا الطلب" });
    }
    await pool.query(
      `UPDATE friendships SET status = $2 WHERE id = $1`,
      [requestId, accept ? "accepted" : "rejected"]
    );
    io.to(`user:${request.requester_id}`).emit("friend:request:response", {
      userId: req.user.id, accepted: accept
    });
    res.json({ success: true, accepted: accept });
  } catch (err) {
    console.error("Respond request:", err.message);
    res.status(500).json({ error: "تعذر الرد على الطلب" });
  }
});

// ============================================================
// FRIENDS
// ============================================================

app.get("/api/friends", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT DISTINCT u.*
       FROM friendships f
       JOIN users u ON u.id = CASE
         WHEN f.requester_id = $1 THEN f.addressee_id
         ELSE f.requester_id
       END
       WHERE f.status = 'accepted'
         AND (f.requester_id = $1 OR f.addressee_id = $1)
       ORDER BY u.username`,
      [req.user.id]
    );
    res.json(result.rows.map(u => ({ ...safeUser(u), online: isOnline(u.id) })));
  } catch (err) {
    console.error("Friends:", err.message);
    res.status(500).json({ error: "تعذر تحميل الأصدقاء" });
  }
});

app.delete("/api/friends/:userId", authMiddleware, async (req, res) => {
  try {
    const friendId = String(req.params.userId || "");

    await pool.query(
      `DELETE FROM friendships
       WHERE (requester_id = $1 AND addressee_id = $2)
          OR (requester_id = $2 AND addressee_id = $1)`,
      [req.user.id, friendId]
    );

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "تعذر إزالة الصديق" });
  }
});

// ============================================================
// BLOCK / UNBLOCK
// ============================================================

app.post("/api/block", authMiddleware, async (req, res) => {
  try {
    const targetId = String(req.body.userId || "");

    if (!targetId || targetId === req.user.id) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }

    const target = await getUserById(targetId);
    if (!target) return res.status(404).json({ error: "المستخدم غير موجود" });

    await pool.query(
      `INSERT INTO blocks(blocker_id, blocked_id)
       VALUES($1,$2)
       ON CONFLICT DO NOTHING`,
      [req.user.id, targetId]
    );

    await pool.query(
      `DELETE FROM friendships
       WHERE (requester_id = $1 AND addressee_id = $2)
          OR (requester_id = $2 AND addressee_id = $1)`,
      [req.user.id, targetId]
    );

    await pool.query(
      `UPDATE friendships
       SET status = 'rejected'
       WHERE ((requester_id = $1 AND addressee_id = $2)
          OR (requester_id = $2 AND addressee_id = $1))
       AND status = 'pending'`,
      [req.user.id, targetId]
    );

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "تعذر الحظر" });
  }
});

app.delete("/api/block/:userId", authMiddleware, async (req, res) => {
  try {
    await pool.query(
      `DELETE FROM blocks
       WHERE blocker_id = $1 AND blocked_id = $2`,
      [req.user.id, String(req.params.userId || "")]
    );

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "تعذر إلغاء الحظر" });
  }
});

app.get("/api/blocked", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT u.id, u.username, u.avatar
       FROM blocks b
       JOIN users u ON u.id = b.blocked_id
       WHERE b.blocker_id = $1
       ORDER BY u.username`,
      [req.user.id]
    );

    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: "تعذر تحميل المحظورين" });
  }
});

// ============================================================
// PUBLIC CHAT HISTORY
// ============================================================

app.get("/api/room-messages", authMiddleware, async (req, res) => {
  try {
    const limit = Math.max(
      1,
      Math.min(Number(req.query.limit) || 100, 200)
    );

    const result = await pool.query(
      `SELECT
         m.id,
         m.sender_id,
         u.username AS sender_name,
         u.avatar AS sender_avatar,
         m.message,
         m.media_url,
         m.media_public_id,
         m.media_type,
         m.created_at
       FROM messages m
       JOIN users u ON u.id = m.sender_id
       WHERE m.receiver_id IS NULL
         AND (m.room = 'family-general' OR m.room IS NULL)
       ORDER BY m.created_at DESC
       LIMIT $1`,
      [limit]
    );

    res.json(result.rows.reverse().map(publicMessage));
  } catch (err) {
    console.error("Public history:", err.message);
    res.status(500).json({ error: "تعذر تحميل الدردشة العامة" });
  }
});

// ============================================================
// PRIVATE CHAT HISTORY
// ============================================================

app.get("/api/messages/:userId", authMiddleware, async (req, res) => {
  try {
    const otherId = String(req.params.userId || "");

    if (!isUuid(otherId) || otherId === String(req.user.id)) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }

    if (await isBlocked(req.user.id, otherId)) {
      return res.status(403).json({ error: "المحادثة محظورة" });
    }

    // History is limited to friends
    if (!(await areFriends(req.user.id, otherId))) {
      return res.status(403).json({ error: "المحادثات للأصدقاء فقط" });
    }

    const result = await pool.query(
      `SELECT
         m.id,
         m.sender_id,
         su.username AS sender_name,
         su.avatar AS sender_avatar,
         m.receiver_id,
         m.message,
         m.media_url,
         m.media_public_id,
         m.media_type,
         m.created_at
       FROM messages m
       JOIN users su ON su.id = m.sender_id
       WHERE
         (m.sender_id = $1 AND m.receiver_id = $2)
         OR
         (m.sender_id = $2 AND m.receiver_id = $1)
       ORDER BY m.created_at ASC
       LIMIT 200`,
      [req.user.id, otherId]
    );

    res.json(result.rows.map(privateMessage));
  } catch (err) {
    console.error("Private history:", err.message);
    res.status(500).json({ error: "تعذر تحميل المحادثة" });
  }
});

app.get("/api/messages/:userId/media", authMiddleware, async (req, res) => {
  try {
    const otherId = String(req.params.userId || "");
    if (!isUuid(otherId) || otherId === String(req.user.id)) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }
    if (await isBlocked(req.user.id, otherId)) {
      return res.status(403).json({ error: "المحادثة محظورة" });
    }
    if (!(await areFriends(req.user.id, otherId))) {
      return res.status(403).json({ error: "الوسائط متاحة للأصدقاء فقط" });
    }
    const result = await pool.query(
      `SELECT m.id, m.sender_id, u.username AS sender_name, m.media_url,
              m.media_type, m.created_at
       FROM messages m
       JOIN users u ON u.id = m.sender_id
       WHERE ((m.sender_id = $1 AND m.receiver_id = $2)
           OR (m.sender_id = $2 AND m.receiver_id = $1))
         AND m.media_url IS NOT NULL
       ORDER BY m.created_at DESC
       LIMIT 300`,
      [req.user.id, otherId]
    );
    res.json(result.rows.map(row => ({
      id: row.id,
      senderId: row.sender_id,
      senderName: row.sender_name,
      mediaUrl: row.media_url,
      mediaType: row.media_type,
      createdAt: row.created_at,
    })));
  } catch (err) {
    console.error("Private media:", err.message);
    res.status(500).json({ error: "تعذر تحميل الصور والوسائط المحفوظة" });
  }
});

// ============================================================
// UPLOAD
// ============================================================

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 100 * 1024 * 1024 },
  fileFilter(req, file, callback) {
    const allowedTypes = [
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/gif",
      "video/mp4",
      "video/webm",
      "video/quicktime",
    ];

    if (allowedTypes.includes(file.mimetype)) {
      return callback(null, true);
    }

    callback(new Error("نوع الملف غير مسموح"));
  },
});

function uploadBuffer(buffer) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: "ibrahim-plus-family",
        resource_type: "auto",
      },
      (error, result) => {
        if (error) return reject(error);
        resolve(result);
      }
    );

    stream.end(buffer);
  });
}

app.post(
  "/api/upload",
  authMiddleware,
  upload.single("file"),
  async (req, res) => {
    try {
      if (!cloudinaryReady) {
        return res.status(503).json({
          error: "خدمة رفع الملفات غير مهيأة",
        });
      }

      if (!req.file) {
        return res.status(400).json({ error: "اختر ملفًا أولًا" });
      }

      const result = await uploadBuffer(req.file.buffer);

      res.json({
        success: true,
        url: result.secure_url,
        publicId: result.public_id,
        type: result.resource_type,
        format: result.format,
      });
    } catch (err) {
      console.error("Upload:", err.message);
      res.status(500).json({ error: "تعذر رفع الملف" });
    }
  }
);

// ============================================================
// WEB PUSH & OFFLINE INCOMING CALLS
// ============================================================

app.get("/api/push/public-key", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query("SELECT public_key FROM push_config WHERE id = TRUE");
    if (!result.rowCount) return res.status(503).json({ error: "إعداد إشعارات المكالمات غير جاهز" });
    res.json({ publicKey: result.rows[0].public_key });
  } catch (err) {
    res.status(500).json({ error: "تعذر تجهيز إشعارات المكالمات" });
  }
});

app.post("/api/push/subscribe", authMiddleware, async (req, res) => {
  try {
    const subscription = req.body.subscription;
    if (!subscription || typeof subscription.endpoint !== "string" || !subscription.keys?.p256dh || !subscription.keys?.auth) {
      return res.status(400).json({ error: "بيانات الإشعارات غير مكتملة" });
    }
    await pool.query(
      `INSERT INTO push_subscriptions(user_id, endpoint, subscription)
       VALUES ($1, $2, $3::jsonb)
       ON CONFLICT(endpoint) DO UPDATE
       SET user_id = EXCLUDED.user_id,
           subscription = EXCLUDED.subscription,
           updated_at = NOW()`,
      [req.user.id, subscription.endpoint, JSON.stringify(subscription)]
    );
    res.json({ success: true });
  } catch (err) {
    console.error("Push subscribe:", err.message);
    res.status(500).json({ error: "تعذر تفعيل إشعارات المكالمات" });
  }
});

app.post("/api/push/unsubscribe", authMiddleware, async (req, res) => {
  try {
    const endpoint = String(req.body.endpoint || "");
    await pool.query("DELETE FROM push_subscriptions WHERE user_id = $1 AND endpoint = $2", [req.user.id, endpoint]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "تعذر إيقاف إشعارات المكالمات" });
  }
});

app.get("/api/calls/pending", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT pc.id AS "callId", pc.call_type AS "callType",
              pc.caller_id AS "callerId", u.username AS "callerName",
              u.avatar AS "callerAvatar"
       FROM pending_calls pc
       JOIN users u ON u.id = pc.caller_id
       WHERE pc.receiver_id = $1 AND pc.status = 'pending'
         AND pc.expires_at > NOW()
       ORDER BY pc.created_at DESC
       LIMIT 5`,
      [req.user.id]
    );
    res.json(result.rows);
  } catch (err) {
    console.error("Pending calls:", err.message);
    res.status(500).json({ error: "تعذر تحميل المكالمات الواردة" });
  }
});

app.post("/api/calls/respond", authMiddleware, async (req, res) => {
  try {
    const callId = String(req.body.callId || "");
    const accept = Boolean(req.body.accept);
    if (!isUuid(callId)) return res.status(400).json({ error: "مكالمة غير صالحة" });
    const result = await pool.query(
      `SELECT * FROM pending_calls
       WHERE id = $1 AND receiver_id = $2 AND status = 'pending'
         AND expires_at > NOW()
       LIMIT 1`,
      [callId, req.user.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: "انتهت صلاحية المكالمة" });
    const call = result.rows[0];
    await pool.query("UPDATE pending_calls SET status = $2 WHERE id = $1", [callId, accept ? "accepted" : "rejected"]);
    io.to(`user:${call.caller_id}`).emit(accept ? "call:accepted" : "call:rejected", { userId: req.user.id });
    res.json({ success: true, callerId: call.caller_id });
  } catch (err) {
    console.error("Respond pending call:", err.message);
    res.status(500).json({ error: "تعذر الرد على المكالمة" });
  }
});

// ============================================================
// LIVEKIT TOKENS
// ============================================================

function livekitConfigured() {
  return Boolean(
    process.env.LIVEKIT_API_KEY &&
    process.env.LIVEKIT_API_SECRET &&
    process.env.LIVEKIT_URL
  );
}

async function createLiveKitToken(user, roomName) {
  const token = new AccessToken(
    process.env.LIVEKIT_API_KEY,
    process.env.LIVEKIT_API_SECRET,
    {
      identity: String(user.id),
      name: user.username,
      ttl: "1h",
    }
  );

  token.addGrant({
    roomJoin: true,
    room: roomName,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true,
  });

  return await token.toJwt();
}

// Private calls
app.post("/api/calls/token", authMiddleware, async (req, res) => {
  try {
    const peerId = String(req.body.peerId || "");

    if (!isUuid(peerId) || peerId === String(req.user.id)) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }

    if (!(await areFriends(req.user.id, peerId))) {
      return res.status(403).json({ error: "المكالمات للأصدقاء فقط" });
    }

    if (await isBlocked(req.user.id, peerId)) {
      return res.status(403).json({ error: "الاتصال غير متاح" });
    }

    if (!livekitConfigured()) {
      return res.status(503).json({ error: "LiveKit غير مهيأ" });
    }

    const roomName = callRoomName(req.user.id, peerId);
    const token = await createLiveKitToken(req.user, roomName);

    res.json({
      serverUrl: process.env.LIVEKIT_URL.trim().replace(/^https:/i, "wss:").replace(/^http:/i, "ws:").replace(/\/$/, ""),
      token,
      roomName,
    });
  } catch (err) {
    console.error("Call token:", err.message);
    res.status(500).json({ error: "تعذر تجهيز المكالمة" });
  }
});

// Family voice room
app.post("/api/voice/room-token", authMiddleware, async (req, res) => {
  try {
    if (!livekitConfigured()) {
      return res.status(503).json({ error: "LiveKit غير مهيأ" });
    }

    const roomName = "family-general";
    const token = await createLiveKitToken(req.user, roomName);

    res.json({
      success: true,
      serverUrl: process.env.LIVEKIT_URL.trim().replace(/^https:/i, "wss:").replace(/^http:/i, "ws:").replace(/\/$/, ""),
      token,
      roomName,
    });
  } catch (err) {
    console.error("Voice room token:", err.message);
    res.status(500).json({ error: "تعذر تجهيز الغرفة الصوتية" });
  }
});

// ============================================================
// HEALTH CHECK
// ============================================================

app.get("/api/health", async (req, res) => {
  try {
    await pool.query("SELECT 1");

    res.json({
      success: true,
      service: "Ibrahim Plus Family",
      database: "connected",
      socket: "running",
      cloudinary: cloudinaryReady ? "configured" : "not configured",
      livekit: livekitConfigured() ? "configured" : "not configured",
      uptime: Math.round(process.uptime()),
    });
  } catch (err) {
    res.status(503).json({
      success: false,
      database: "disconnected",
    });
  }
});

// STATIC FRONTEND
// ============================================================

app.use(express.static(path.join(__dirname, "public")));

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

// ============================================================
// ERROR HANDLING
// ============================================================

app.use((err, req, res, next) => {
  console.error("Error:", err.message);

  if (err instanceof multer.MulterError) {
    return res.status(400).json({
      error: "الملف كبير أو تعذر رفعه",
    });
  }

  if (err.message === "Origin not allowed by CORS") {
    return res.status(403).json({
      error: "Origin not allowed",
    });
  }

  res.status(500).json({
    error: "حدث خطأ في الخادم",
  });
});

// ============================================================
// START
// ============================================================

async function ensureWebPushConfig() {
  let result = await pool.query("SELECT public_key, private_key FROM push_config WHERE id = TRUE");
  if (!result.rowCount) {
    const generated = webpush.generateVAPIDKeys();
    await pool.query(
      `INSERT INTO push_config(id, public_key, private_key)
       VALUES (TRUE, $1, $2) ON CONFLICT(id) DO NOTHING`,
      [generated.publicKey, generated.privateKey]
    );
    result = await pool.query("SELECT public_key, private_key FROM push_config WHERE id = TRUE");
  }
  const keys = result.rows[0];
  webpush.setVapidDetails("https://ibrahim-family-chat.onrender.com", keys.public_key, keys.private_key);
}

async function start() {
  try {
    await initDatabase();
    await ensureWebPushConfig();

    server.listen(PORT, () => {
      console.log("");
      console.log("======================================");
      console.log(" Ibrahim Plus Family");
      console.log(" Server is running");
      console.log(` Port: ${PORT}`);
      console.log(" PostgreSQL: Connected");
      console.log(" Socket.IO: Ready");
      console.log(` Cloudinary: ${cloudinaryReady ? "Ready" : "Not configured"}`);
      console.log(` LiveKit: ${livekitConfigured() ? "Ready" : "Not configured"}`);
      console.log(" Web Push: Ready");
      console.log("======================================");
      console.log("");
    });
  } catch (err) {
    console.error("Startup error:", err);
    process.exit(1);
  }
}

start();
 LOOP
        LOOP
          candidate := LPAD((FLOOR(RANDOM() * 1000000))::BIGINT::TEXT, 6, '0');
          EXIT WHEN NOT EXISTS (SELECT 1 FROM users WHERE user_number = candidate);
        END LOOP;
        UPDATE users SET user_number = candidate WHERE id = member.id;
      END LOOP;
    END $body$;

    CREATE UNIQUE INDEX IF NOT EXISTS users_user_number_uidx ON users(user_number);

    CREATE TABLE IF NOT EXISTS push_config (
      id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id = TRUE),
      public_key TEXT NOT NULL,
      private_key TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      endpoint TEXT NOT NULL UNIQUE,
      subscription JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS pending_calls (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      caller_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      receiver_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      call_type VARCHAR(10) NOT NULL DEFAULT 'audio',
      status VARCHAR(20) NOT NULL DEFAULT 'pending',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '90 seconds')
    );
    CREATE INDEX IF NOT EXISTS pending_calls_receiver_idx ON pending_calls(receiver_id, status, expires_at);
    CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx ON push_subscriptions(user_id);

    CREATE INDEX IF NOT EXISTS messages_created_idx ON messages(created_at DESC);
    CREATE INDEX IF NOT EXISTS messages_sender_idx ON messages(sender_id);
    CREATE INDEX IF NOT EXISTS messages_receiver_idx ON messages(receiver_id);
    CREATE INDEX IF NOT EXISTS friendships_receiver_idx ON friendships(addressee_id, status);
    CREATE INDEX IF NOT EXISTS friendships_requester_idx ON friendships(requester_id, status);
    CREATE INDEX IF NOT EXISTS blocks_blocker_idx ON blocks(blocker_id);
  `);
  console.log("Database initialized/migrated with existing UUID schema.");
}

// ============================================================
// ONLINE USERS
// ============================================================

const onlineUsers = new Map();

function markOnline(userId, socketId) {
  if (!onlineUsers.has(userId)) {
    onlineUsers.set(userId, new Set());
  }
  onlineUsers.get(userId).add(socketId);
}

function markOffline(userId, socketId) {
  const sockets = onlineUsers.get(userId);
  if (!sockets) return;

  sockets.delete(socketId);

  if (sockets.size === 0) {
    onlineUsers.delete(userId);
  }
}

function isOnline(userId) {
  return onlineUsers.has(String(userId));
}

// ============================================================
// AUTHENTICATION
// ============================================================

async function authMiddleware(req, res, next) {
  try {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ")
      ? header.slice(7)
      : req.headers.token;

    if (!token) {
      return res.status(401).json({ error: "يلزم تسجيل الدخول" });
    }

    const decoded = jwt.verify(token, JWT_SECRET);
    const user = await getUserById(decoded.userId);

    if (!user) {
      return res.status(401).json({ error: "الحساب غير موجود" });
    }

    req.user = user;
    next();
  } catch {
    return res.status(401).json({ error: "جلسة الدخول غير صالحة" });
  }
}

// ============================================================
// SOCKET AUTH
// ============================================================

io.use(async (socket, next) => {
  try {
    const token = socket.handshake.auth?.token;

    if (!token) return next(new Error("Authentication required"));

    const decoded = jwt.verify(token, JWT_SECRET);
    const user = await getUserById(decoded.userId);

    if (!user) return next(new Error("User not found"));

    socket.user = user;
    next();
  } catch {
    next(new Error("Invalid token"));
  }
});

// ============================================================
// SOCKET EVENTS
// ============================================================

const generalPresence = new Map();
let councilGame = null;
const councilQuiz = [
 {question:"كم عدد أيام الأسبوع؟",options:["5","7","10"],answer:1},
 {question:"ما عاصمة المملكة العربية السعودية؟",options:["جدة","الرياض","مكة"],answer:1},
 {question:"كم عدد ألوان قوس قزح؟",options:["5","6","7"],answer:2},
 {question:"أي كوكب يُعرف بالكوكب الأحمر؟",options:["المريخ","الزهرة","زحل"],answer:0}
];
function publicCouncilGame(){if(!councilGame)return null;const {answer,target,...visible}=councilGame;return visible;}

io.on("connection", (socket) => {
  const user = socket.user;
  const userId = String(user.id);

  markOnline(userId, socket.id);

  socket.join(`user:${userId}`);
  socket.join("family:general");

  socket.on("general:presence:join", () => {
    generalPresence.set(userId, { userId, username: user.username, avatar: user.avatar || null });
    io.to("family:general").emit("general:presence:update", Array.from(generalPresence.values()));
  });

  socket.on("general:presence:leave", () => {
    generalPresence.delete(userId);
    io.to("family:general").emit("general:presence:update", Array.from(generalPresence.values()));
  });

  socket.on("council:game:get",()=>socket.emit("council:game:state",publicCouncilGame()));
  socket.on("council:game:start",(payload={},callback)=>{
    const type=payload.type==="quiz"?"quiz":"number";
    if(type==="quiz"){
      const q=councilQuiz[Math.floor(Math.random()*councilQuiz.length)];
      councilGame={type,question:q.question,options:q.options,answer:q.answer,startedBy:userId,startedByName:user.username,winner:null,status:"playing"};
    }else{
      councilGame={type,question:"خمن رقمًا من 1 إلى 20",target:Math.floor(Math.random()*20)+1,startedBy:userId,startedByName:user.username,winner:null,status:"playing",guesses:0};
    }
    io.to("family:general").emit("council:game:state",publicCouncilGame());callback?.({success:true});
  });
  socket.on("council:game:answer",(payload={},callback)=>{
    if(!councilGame||councilGame.status!=="playing")return callback?.({success:false,error:"ما فيه لعبة شغالة الآن"});
    let correct=false;
    if(councilGame.type==="quiz"){const choice=Number(payload.choice);correct=Number.isInteger(choice)&&choice===councilGame.answer;}
    else{
      const guess=Number(payload.guess);
      if(!Number.isInteger(guess)||guess<1||guess>20)return callback?.({success:false,error:"اختر رقمًا من 1 إلى 20"});
      councilGame.guesses+=1;correct=guess===councilGame.target;
    }
    if(correct){councilGame.status="finished";councilGame.winner={id:userId,name:user.username};}
    io.to("family:general").emit("council:game:state",publicCouncilGame());
    callback?.({success:true,correct,hint:councilGame.type==="number"&&!correct?(Number(payload.guess)<councilGame.target?"الرقم أكبر":"الرقم أصغر"):null});
  });

  socket.emit("socket:ready", {
    user: safeUser(user),
  });

  io.emit("members:online", {
    userId,
    online: true,
  });

  // ----------------------------------------------------------
  // PUBLIC MESSAGE
  // ----------------------------------------------------------

  socket.on("family:message", async (payload = {}, callback) => {
    try {
      const message = normalizeMessage(payload.message);
      const mediaUrl = payload.mediaUrl || null;
      const mediaPublicId = payload.mediaPublicId || null;
      const mediaType = payload.mediaType || null;

      if (!validMessage(message)) {
        return callback?.({ success: false, error: "الرسالة طويلة" });
      }

      if (!message && !mediaUrl) {
        return callback?.({ success: false, error: "الرسالة فارغة" });
      }

      if (!validMediaUrl(mediaUrl)) {
        return callback?.({ success: false, error: "رابط وسائط غير صالح" });
      }

      const result = await pool.query(
        `INSERT INTO messages
         (sender_id, receiver_id, room, message, media_url, media_public_id, media_type)
         VALUES ($1, NULL, 'family-general', $2, $3, $4, $5)
         RETURNING *`,
        [userId, message || null, mediaUrl, mediaPublicId, mediaType]
      );

      const row = result.rows[0];

      const outgoing = {
        id: row.id,
        senderId: userId,
        senderName: user.username,
        senderAvatar: user.avatar,
        message: row.message,
        mediaUrl: row.media_url,
        mediaPublicId: row.media_public_id,
        mediaType: row.media_type,
        createdAt: row.created_at,
      };

      io.to("family:general").emit("family:new-message", outgoing);
      callback?.({ success: true, message: outgoing });
    } catch (err) {
      console.error("Public message:", err.message);
      callback?.({ success: false, error: "تعذر إرسال الرسالة" });
    }
  });

  // ----------------------------------------------------------
  // PRIVATE MESSAGE
  // ----------------------------------------------------------

  socket.on("private:message", async (payload = {}, callback) => {
    try {
      const receiverId = String(payload.receiverId || "");
      const message = normalizeMessage(payload.message);
      const mediaUrl = payload.mediaUrl || null;
      const mediaPublicId = payload.mediaPublicId || null;
      const mediaType = payload.mediaType || null;

      if (!isUuid(receiverId) || receiverId === userId) {
        return callback?.({ success: false, error: "مستلم غير صالح" });
      }

      if (!validMessage(message)) {
        return callback?.({ success: false, error: "الرسالة طويلة" });
      }

      if (!message && !mediaUrl) {
        return callback?.({ success: false, error: "الرسالة فارغة" });
      }

      if (!validMediaUrl(mediaUrl)) {
        return callback?.({ success: false, error: "رابط الوسائط غير صالح" });
      }

      if (!(await canMessage(userId, receiverId))) {
        return callback?.({
          success: false,
          error: "المستخدم لا يستقبل الرسائل أو إعدادات الخصوصية تمنع ذلك",
        });
      }

      const result = await pool.query(
        `INSERT INTO messages
         (sender_id, receiver_id, message, media_url, media_public_id, media_type)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [userId, receiverId, message || null, mediaUrl, mediaPublicId, mediaType]
      );

      const row = result.rows[0];

      const outgoing = {
        id: row.id,
        senderId: userId,
        senderName: user.username,
        senderAvatar: user.avatar,
        receiverId,
        message: row.message,
        mediaUrl: row.media_url,
        mediaPublicId: row.media_public_id,
        mediaType: row.media_type,
        createdAt: row.created_at,
      };

      io.to(`user:${userId}`).emit("private:new-message", outgoing);
      io.to(`user:${receiverId}`).emit("private:new-message", outgoing);

      callback?.({ success: true, message: outgoing });
    } catch (err) {
      console.error("Private message:", err.message);
      callback?.({ success: false, error: "تعذر إرسال الرسالة" });
    }
  });

  // ----------------------------------------------------------
  // TYPING
  // ----------------------------------------------------------

  socket.on("typing", (payload = {}) => {
    const receiverId = String(payload.receiverId || "");
    if (!receiverId) return;

    io.to(`user:${receiverId}`).emit("typing", {
      userId,
      username: user.username,
    });
  });

  // ----------------------------------------------------------
  // CALL INVITE
  // ----------------------------------------------------------

  socket.on("call:invite", async (payload = {}, callback) => {
    try {
      const receiverId = String(payload.receiverId || "");
      const callType = payload.callType === "video" ? "video" : "audio";

      if (!isUuid(receiverId) || receiverId === userId) {
        return callback?.({ success: false, error: "مستخدم غير صالح" });
      }

      if (!(await areFriends(userId, receiverId))) {
        return callback?.({ success: false, error: "المكالمات للأصدقاء فقط" });
      }

      if (!livekitConfigured()) {
        return callback?.({ success: false, error: "خدمة المكالمات غير مهيأة على الخادم" });
      }

      if (await isBlocked(userId, receiverId)) {
        return callback?.({ success: false, error: "الاتصال غير متاح" });
      }

      const roomName = callRoomName(userId, receiverId);
      const subscriptions = await pool.query("SELECT id, subscription FROM push_subscriptions WHERE user_id = $1",[receiverId]);
      const online = isOnline(receiverId);
      if (!online && !subscriptions.rowCount) return callback?.({success:false,error:"العضو غير متصل ولم يفعّل إشعارات المكالمات على جهازه"});
      // Push is sent even while Socket.IO still considers the mobile app online.
      let callId=null,pushDelivered=false;
      if(subscriptions.rowCount){
        const pending=await pool.query(`INSERT INTO pending_calls(caller_id,receiver_id,call_type) VALUES ($1,$2,$3) RETURNING id`,[userId,receiverId,callType]);
        callId=pending.rows[0].id;
        const payload=JSON.stringify({title:"مكالمة واردة — اتصالات إبراهيم الدولية",body:user.username+(callType==="video"?" يتصل بك فيديو":" يتصل بك صوتياً"),callId,callerName:user.username,callType});
        const deliveries=await Promise.allSettled(subscriptions.rows.map(async row=>{try{await webpush.sendNotification(row.subscription,payload,{TTL:120,urgency:"high"});return true;}catch(error){if(error.statusCode===404||error.statusCode===410)await pool.query("DELETE FROM push_subscriptions WHERE id=$1",[row.id]);throw error;}}));
        pushDelivered=deliveries.some(result=>result.status==="fulfilled");
        if(!pushDelivered){await pool.query("DELETE FROM pending_calls WHERE id=$1",[callId]);callId=null;if(!online)return callback?.({success:false,error:"تعذر إرسال إشعار المكالمة إلى جهاز العضو"});}
      }
      if(online)io.to(`user:${receiverId}`).emit("call:incoming",{callerId:userId,callerName:user.username,callerAvatar:user.avatar||null,callType,roomName,callId});
      callback?.({success:true,roomName,pending:!online,pushDelivered});
    } catch (err) {
      console.error("Call invite:", err.message);
      callback?.({ success: false, error: "تعذر بدء المكالمة" });
    }
  });

  socket.on("call:accept", (payload = {}) => {
    const callerId = String(payload.callerId || "");
    if (!isUuid(callerId)) return;

    io.to(`user:${callerId}`).emit("call:accepted", { userId });
    io.to(`user:${userId}`).emit("call:accepted", { userId: callerId });
  });

  socket.on("call:reject", (payload = {}) => {
    const callerId = String(payload.callerId || "");
    if (!callerId) return;

    io.to(`user:${callerId}`).emit("call:rejected", { userId });
  });

  socket.on("call:end", (payload = {}) => {
    const peerId = String(payload.peerId || "");
    if (!isUuid(peerId)) return;

    io.to(`user:${peerId}`).emit("call:ended", { userId });
  });

  // ----------------------------------------------------------
  // DISCONNECT
  // ----------------------------------------------------------

  socket.on("disconnect", () => {
    generalPresence.delete(userId);
    io.to("family:general").emit("general:presence:update", Array.from(generalPresence.values()));
    markOffline(userId, socket.id);

    if (!isOnline(userId)) {
      io.emit("members:online", {
        userId,
        online: false,
      });
    }
  });
});

// ============================================================
// LOGIN / JOIN
// ============================================================

app.post("/api/register", async (req, res) => {
  try {
    const username = String(req.body.username || "").trim();
    const password = String(req.body.password || "");
    if (!validUsername(username)) return res.status(400).json({ error: "اسم المستخدم يجب أن يكون من 3 إلى 24 حرفًا" });
    if (password.length < 8 || password.length > 200) return res.status(400).json({ error: "كلمة المرور يجب ألا تقل عن 8 أحرف" });
    const passwordHash = await bcrypt.hash(password, 12);
    const userNumber = await createUniqueUserNumber();
    const result = await pool.query(
      `INSERT INTO users(username, password, password_hash, user_number)
       VALUES ($1, $2, $2, $3) RETURNING *`,
      [username, passwordHash, userNumber]
    );
    const user = result.rows[0];
    return res.status(201).json({ success: true, token: createToken(user), user: safeUser(user) });
  } catch (err) {
    if (err.code === "23505") return res.status(409).json({ error: "اسم المستخدم مستخدم مسبقًا" });
    console.error("Register:", err.message);
    return res.status(500).json({ error: "تعذر إنشاء الحساب" });
  }
});

app.post("/api/login", async (req, res) => {
  try {
    const username = String(req.body.username || "").trim();
    const password = String(req.body.password || "");
    const user = await getUserByName(username);
    const storedHash = user?.password_hash || user?.password;
    if (!user || !storedHash || !(await bcrypt.compare(password, storedHash))) {
      return res.status(401).json({ error: "اسم المستخدم أو كلمة المرور غير صحيحة" });
    }
    return res.json({ success: true, token: createToken(user), user: safeUser(user) });
  } catch (err) {
    console.error("Login:", err.message);
    return res.status(500).json({ error: "تعذر تسجيل الدخول" });
  }
});

app.post("/api/join", (req, res) => {
  return res.status(410).json({
    error: "تسجيل الدخول بالاسم فقط لم يعد متاحاً. استخدم اسم المستخدم وكلمة المرور."
  });
});

app.patch("/api/account/password", authMiddleware, async (req, res) => {
  try {
    const currentPassword = String(req.body.currentPassword || "");
    const newPassword = String(req.body.newPassword || "");
    const confirmPassword = String(req.body.confirmPassword || "");

    if (newPassword.length < 8 || newPassword.length > 200) {
      return res.status(400).json({ error: "كلمة المرور الجديدة يجب أن تكون 8 أحرف على الأقل" });
    }
    if (newPassword !== confirmPassword) {
      return res.status(400).json({ error: "تأكيد كلمة المرور غير مطابق" });
    }

    const storedHash = req.user.password_hash || req.user.password;
    if (storedHash && !(await bcrypt.compare(currentPassword, storedHash))) {
      return res.status(401).json({ error: "كلمة المرور الحالية غير صحيحة" });
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);
    const result = await pool.query(
      "UPDATE users SET password = $2, password_hash = $2 WHERE id = $1 RETURNING *",
      [req.user.id, passwordHash]
    );
    return res.json({ success: true, user: safeUser(result.rows[0]) });
  } catch (err) {
    console.error("Password update:", err.message);
    return res.status(500).json({ error: "تعذر تحديث كلمة المرور" });
  }
});

// ============================================================
// CURRENT USER
// ============================================================

app.get("/api/me", authMiddleware, (req, res) => {
  res.json(safeUser(req.user));
});

app.get("/api/members/by-number/:number", authMiddleware, async (req, res) => {
  try {
    const number = String(req.params.number || "").trim().toUpperCase().replace(/^LV-/, "");
    if (!/^\d{6}$/.test(number)) {
      return res.status(400).json({ error: "اكتب رمز العضوية بالشكل LV-123456" });
    }
    const result = await pool.query(
      "SELECT * FROM users WHERE user_number = $1 AND id <> $2 LIMIT 1",
      [number, req.user.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: "ما لقينا عضواً بهذا الرقم" });
    return res.json({ ...safeUser(result.rows[0]), online: isOnline(result.rows[0].id) });
  } catch (err) {
    console.error("Member number search:", err.message);
    return res.status(500).json({ error: "تعذر البحث عن رقم العضوية" });
  }
});

app.post("/api/friends/add-by-number", authMiddleware, async (req, res) => {
  try {
    const number = String(req.body.userNumber || "").trim().toUpperCase().replace(/^LV-/, "");
    if (!/^\d{6}$/.test(number)) {
      return res.status(400).json({ error: "رمز العضوية غير صحيح" });
    }
    const targetResult = await pool.query("SELECT * FROM users WHERE user_number = $1 LIMIT 1", [number]);
    const target = targetResult.rows[0];
    if (!target || String(target.id) === String(req.user.id)) {
      return res.status(404).json({ error: "ما لقينا عضواً بهذا الرقم" });
    }
    if (await isBlocked(req.user.id, target.id)) {
      return res.status(403).json({ error: "لا يمكن إضافة هذا العضو" });
    }
    const existing = await pool.query(
      `SELECT id, status FROM friendships
       WHERE (requester_id = $1 AND addressee_id = $2)
          OR (requester_id = $2 AND addressee_id = $1)
       LIMIT 1`,
      [req.user.id, target.id]
    );
    if (existing.rowCount) {
      await pool.query("UPDATE friendships SET status = 'accepted' WHERE id = $1", [existing.rows[0].id]);
    } else {
      await pool.query(
        "INSERT INTO friendships(requester_id, addressee_id, status) VALUES ($1, $2, 'accepted')",
        [req.user.id, target.id]
      );
    }
    io.to(`user:${target.id}`).emit("friend:request:response", { userId: req.user.id, accepted: true });
    return res.json({ success: true, friend: { ...safeUser(target), online: isOnline(target.id) } });
  } catch (err) {
    console.error("Add friend by number:", err.message);
    return res.status(500).json({ error: "تعذرت إضافة العضو" });
  }
});

// ============================================================
// MEMBERS
// ============================================================

app.get("/api/members", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT * FROM users
       WHERE id <> $1
       ORDER BY username ASC`,
      [req.user.id]
    );

    res.json(
      result.rows.map(user => ({
        ...safeUser(user),
        online: isOnline(user.id),
      }))
    );
  } catch (err) {
    console.error("Members:", err.message);
    res.status(500).json({ error: "تعذر تحميل الأعضاء" });
  }
});

// ============================================================
// PROFILE
// ============================================================

app.patch("/api/profile", authMiddleware, async (req, res) => {
  try {
    const avatar = req.body.avatar;
    const background = req.body.background;
    const bio = req.body.bio;
    if (bio !== undefined && (typeof bio !== "string" || bio.length > 280)) {
      return res.status(400).json({ error: "الوصف يجب ألا يتجاوز 280 حرفًا" });
    }

    const result = await pool.query(
      `UPDATE users
       SET avatar = CASE
             WHEN $2::boolean THEN $3
             ELSE avatar
           END,
           background = CASE
             WHEN $4::boolean THEN $5
             ELSE background
           END,
           bio = CASE
             WHEN $6::boolean THEN $7
             ELSE bio
           END
       WHERE id = $1
       RETURNING *`,
      [
        req.user.id,
        avatar !== undefined,
        avatar ?? null,
        background !== undefined,
        background ?? null,
        bio !== undefined,
        bio ?? null,
      ]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    console.error("Profile:", err.message);
    res.status(500).json({ error: "تعذر تحديث الملف الشخصي" });
  }
});

app.delete("/api/profile/avatar", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `UPDATE users SET avatar = NULL
       WHERE id = $1 RETURNING *`,
      [req.user.id]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    res.status(500).json({ error: "تعذر حذف الصورة الشخصية" });
  }
});

app.delete("/api/profile/background", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `UPDATE users SET background = NULL
       WHERE id = $1 RETURNING *`,
      [req.user.id]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    res.status(500).json({ error: "تعذر حذف الخلفية" });
  }
});

// ============================================================
// PRIVACY
// ============================================================

app.patch("/api/privacy", authMiddleware, async (req, res) => {
  try {
    const enabled = Boolean(req.body.privateEnabled);

    const result = await pool.query(
      `UPDATE users
       SET private_enabled = $2
       WHERE id = $1 RETURNING *`,
      [req.user.id, enabled]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    res.status(500).json({ error: "تعذر تحديث الخصوصية" });
  }
});

app.patch("/api/privacy/messages", authMiddleware, async (req, res) => {
  try {
    const allowMessages = Boolean(req.body.allowMessages);
    const messagePrivacy = req.body.messagePrivacy || "friends";

    if (!["everyone", "friends"].includes(messagePrivacy)) {
      return res.status(400).json({ error: "إعداد غير صالح" });
    }

    const result = await pool.query(
      `UPDATE users
       SET allow_messages = $2,
           message_privacy = $3
       WHERE id = $1 RETURNING *`,
      [req.user.id, allowMessages, messagePrivacy]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    res.status(500).json({ error: "تعذر تحديث إعداد الرسائل" });
  }
});

// ============================================================
// FRIEND REQUESTS
// ============================================================

app.post("/api/friends/request", authMiddleware, async (req, res) => {
  try {
    const targetId = String(req.body.userId || "");
    if (!isUuid(targetId) || targetId === String(req.user.id)) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }
    const target = await getUserById(targetId);
    if (!target) return res.status(404).json({ error: "المستخدم غير موجود" });
    if (await isBlocked(req.user.id, targetId)) {
      return res.status(403).json({ error: "لا يمكن إرسال طلب لهذا المستخدم" });
    }
    if (await areFriends(req.user.id, targetId)) {
      return res.status(400).json({ error: "أنتم أصدقاء بالفعل" });
    }
    const reverse = await pool.query(
      `SELECT id FROM friendships
       WHERE requester_id = $1 AND addressee_id = $2 AND status = 'pending'`,
      [targetId, req.user.id]
    );
    if (reverse.rowCount) {
      await pool.query(`UPDATE friendships SET status = 'accepted' WHERE id = $1`, [reverse.rows[0].id]);
      io.to(`user:${targetId}`).emit("friend:request:response", { userId: req.user.id, accepted: true });
      return res.json({ success: true, accepted: true });
    }
    const existing = await pool.query(
      `SELECT id FROM friendships
       WHERE requester_id = $1 AND addressee_id = $2 AND status = 'pending'`,
      [req.user.id, targetId]
    );
    if (existing.rowCount) return res.status(409).json({ error: "الطلب مرسل مسبقًا" });
    const result = await pool.query(
      `INSERT INTO friendships(requester_id, addressee_id, status)
       VALUES ($1, $2, 'pending') RETURNING *`,
      [req.user.id, targetId]
    );
    io.to(`user:${targetId}`).emit("friend:request:new", {
      requestId: result.rows[0].id, userId: req.user.id, username: req.user.username
    });
    res.json({ success: true, request: result.rows[0] });
  } catch (err) {
    console.error("Friend request:", err.message);
    res.status(500).json({ error: "تعذر إرسال طلب الصداقة" });
  }
});

// ============================================================
// REQUEST LIST
// ============================================================

app.get("/api/friends/requests", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT f.id, f.requester_id, u.username, u.avatar, f.created_at
       FROM friendships f
       JOIN users u ON u.id = f.requester_id
       WHERE f.addressee_id = $1 AND f.status = 'pending'
       ORDER BY f.created_at DESC`,
      [req.user.id]
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: "تعذر تحميل الطلبات" });
  }
});

// ============================================================
// RESPOND TO REQUEST
// ============================================================

app.post("/api/friends/respond", authMiddleware, async (req, res) => {
  try {
    const requestId = String(req.body.requestId || "");
    const accept = Boolean(req.body.accept);
    if (!isUuid(requestId)) return res.status(400).json({ error: "طلب غير صالح" });
    const result = await pool.query(
      `SELECT * FROM friendships
       WHERE id = $1 AND addressee_id = $2 AND status = 'pending'`,
      [requestId, req.user.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: "الطلب غير موجود" });
    const request = result.rows[0];
    if (await isBlocked(req.user.id, request.requester_id)) {
      return res.status(403).json({ error: "لا يمكن قبول هذا الطلب" });
    }
    await pool.query(
      `UPDATE friendships SET status = $2 WHERE id = $1`,
      [requestId, accept ? "accepted" : "rejected"]
    );
    io.to(`user:${request.requester_id}`).emit("friend:request:response", {
      userId: req.user.id, accepted: accept
    });
    res.json({ success: true, accepted: accept });
  } catch (err) {
    console.error("Respond request:", err.message);
    res.status(500).json({ error: "تعذر الرد على الطلب" });
  }
});

// ============================================================
// FRIENDS
// ============================================================

app.get("/api/friends", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT DISTINCT u.*
       FROM friendships f
       JOIN users u ON u.id = CASE
         WHEN f.requester_id = $1 THEN f.addressee_id
         ELSE f.requester_id
       END
       WHERE f.status = 'accepted'
         AND (f.requester_id = $1 OR f.addressee_id = $1)
       ORDER BY u.username`,
      [req.user.id]
    );
    res.json(result.rows.map(u => ({ ...safeUser(u), online: isOnline(u.id) })));
  } catch (err) {
    console.error("Friends:", err.message);
    res.status(500).json({ error: "تعذر تحميل الأصدقاء" });
  }
});

app.delete("/api/friends/:userId", authMiddleware, async (req, res) => {
  try {
    const friendId = String(req.params.userId || "");

    await pool.query(
      `DELETE FROM friendships
       WHERE (requester_id = $1 AND addressee_id = $2)
          OR (requester_id = $2 AND addressee_id = $1)`,
      [req.user.id, friendId]
    );

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "تعذر إزالة الصديق" });
  }
});

// ============================================================
// BLOCK / UNBLOCK
// ============================================================

app.post("/api/block", authMiddleware, async (req, res) => {
  try {
    const targetId = String(req.body.userId || "");

    if (!targetId || targetId === req.user.id) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }

    const target = await getUserById(targetId);
    if (!target) return res.status(404).json({ error: "المستخدم غير موجود" });

    await pool.query(
      `INSERT INTO blocks(blocker_id, blocked_id)
       VALUES($1,$2)
       ON CONFLICT DO NOTHING`,
      [req.user.id, targetId]
    );

    await pool.query(
      `DELETE FROM friendships
       WHERE (requester_id = $1 AND addressee_id = $2)
          OR (requester_id = $2 AND addressee_id = $1)`,
      [req.user.id, targetId]
    );

    await pool.query(
      `UPDATE friendships
       SET status = 'rejected'
       WHERE ((requester_id = $1 AND addressee_id = $2)
          OR (requester_id = $2 AND addressee_id = $1))
       AND status = 'pending'`,
      [req.user.id, targetId]
    );

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "تعذر الحظر" });
  }
});

app.delete("/api/block/:userId", authMiddleware, async (req, res) => {
  try {
    await pool.query(
      `DELETE FROM blocks
       WHERE blocker_id = $1 AND blocked_id = $2`,
      [req.user.id, String(req.params.userId || "")]
    );

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "تعذر إلغاء الحظر" });
  }
});

app.get("/api/blocked", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT u.id, u.username, u.avatar
       FROM blocks b
       JOIN users u ON u.id = b.blocked_id
       WHERE b.blocker_id = $1
       ORDER BY u.username`,
      [req.user.id]
    );

    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: "تعذر تحميل المحظورين" });
  }
});

// ============================================================
// PUBLIC CHAT HISTORY
// ============================================================

app.get("/api/room-messages", authMiddleware, async (req, res) => {
  try {
    const limit = Math.max(
      1,
      Math.min(Number(req.query.limit) || 100, 200)
    );

    const result = await pool.query(
      `SELECT
         m.id,
         m.sender_id,
         u.username AS sender_name,
         u.avatar AS sender_avatar,
         m.message,
         m.media_url,
         m.media_public_id,
         m.media_type,
         m.created_at
       FROM messages m
       JOIN users u ON u.id = m.sender_id
       WHERE m.receiver_id IS NULL
         AND (m.room = 'family-general' OR m.room IS NULL)
       ORDER BY m.created_at DESC
       LIMIT $1`,
      [limit]
    );

    res.json(result.rows.reverse().map(publicMessage));
  } catch (err) {
    console.error("Public history:", err.message);
    res.status(500).json({ error: "تعذر تحميل الدردشة العامة" });
  }
});

// ============================================================
// PRIVATE CHAT HISTORY
// ============================================================

app.get("/api/messages/:userId", authMiddleware, async (req, res) => {
  try {
    const otherId = String(req.params.userId || "");

    if (!isUuid(otherId) || otherId === String(req.user.id)) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }

    if (await isBlocked(req.user.id, otherId)) {
      return res.status(403).json({ error: "المحادثة محظورة" });
    }

    // History is limited to friends
    if (!(await areFriends(req.user.id, otherId))) {
      return res.status(403).json({ error: "المحادثات للأصدقاء فقط" });
    }

    const result = await pool.query(
      `SELECT
         m.id,
         m.sender_id,
         su.username AS sender_name,
         su.avatar AS sender_avatar,
         m.receiver_id,
         m.message,
         m.media_url,
         m.media_public_id,
         m.media_type,
         m.created_at
       FROM messages m
       JOIN users su ON su.id = m.sender_id
       WHERE
         (m.sender_id = $1 AND m.receiver_id = $2)
         OR
         (m.sender_id = $2 AND m.receiver_id = $1)
       ORDER BY m.created_at ASC
       LIMIT 200`,
      [req.user.id, otherId]
    );

    res.json(result.rows.map(privateMessage));
  } catch (err) {
    console.error("Private history:", err.message);
    res.status(500).json({ error: "تعذر تحميل المحادثة" });
  }
});

app.get("/api/messages/:userId/media", authMiddleware, async (req, res) => {
  try {
    const otherId = String(req.params.userId || "");
    if (!isUuid(otherId) || otherId === String(req.user.id)) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }
    if (await isBlocked(req.user.id, otherId)) {
      return res.status(403).json({ error: "المحادثة محظورة" });
    }
    if (!(await areFriends(req.user.id, otherId))) {
      return res.status(403).json({ error: "الوسائط متاحة للأصدقاء فقط" });
    }
    const result = await pool.query(
      `SELECT m.id, m.sender_id, u.username AS sender_name, m.media_url,
              m.media_type, m.created_at
       FROM messages m
       JOIN users u ON u.id = m.sender_id
       WHERE ((m.sender_id = $1 AND m.receiver_id = $2)
           OR (m.sender_id = $2 AND m.receiver_id = $1))
         AND m.media_url IS NOT NULL
       ORDER BY m.created_at DESC
       LIMIT 300`,
      [req.user.id, otherId]
    );
    res.json(result.rows.map(row => ({
      id: row.id,
      senderId: row.sender_id,
      senderName: row.sender_name,
      mediaUrl: row.media_url,
      mediaType: row.media_type,
      createdAt: row.created_at,
    })));
  } catch (err) {
    console.error("Private media:", err.message);
    res.status(500).json({ error: "تعذر تحميل الصور والوسائط المحفوظة" });
  }
});

// ============================================================
// UPLOAD
// ============================================================

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 100 * 1024 * 1024 },
  fileFilter(req, file, callback) {
    const allowedTypes = [
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/gif",
      "video/mp4",
      "video/webm",
      "video/quicktime",
    ];

    if (allowedTypes.includes(file.mimetype)) {
      return callback(null, true);
    }

    callback(new Error("نوع الملف غير مسموح"));
  },
});

function uploadBuffer(buffer) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: "ibrahim-plus-family",
        resource_type: "auto",
      },
      (error, result) => {
        if (error) return reject(error);
        resolve(result);
      }
    );

    stream.end(buffer);
  });
}

app.post(
  "/api/upload",
  authMiddleware,
  upload.single("file"),
  async (req, res) => {
    try {
      if (!cloudinaryReady) {
        return res.status(503).json({
          error: "خدمة رفع الملفات غير مهيأة",
        });
      }

      if (!req.file) {
        return res.status(400).json({ error: "اختر ملفًا أولًا" });
      }

      const result = await uploadBuffer(req.file.buffer);

      res.json({
        success: true,
        url: result.secure_url,
        publicId: result.public_id,
        type: result.resource_type,
        format: result.format,
      });
    } catch (err) {
      console.error("Upload:", err.message);
      res.status(500).json({ error: "تعذر رفع الملف" });
    }
  }
);

// ============================================================
// WEB PUSH & OFFLINE INCOMING CALLS
// ============================================================

app.get("/api/push/public-key", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query("SELECT public_key FROM push_config WHERE id = TRUE");
    if (!result.rowCount) return res.status(503).json({ error: "إعداد إشعارات المكالمات غير جاهز" });
    res.json({ publicKey: result.rows[0].public_key });
  } catch (err) {
    res.status(500).json({ error: "تعذر تجهيز إشعارات المكالمات" });
  }
});

app.post("/api/push/subscribe", authMiddleware, async (req, res) => {
  try {
    const subscription = req.body.subscription;
    if (!subscription || typeof subscription.endpoint !== "string" || !subscription.keys?.p256dh || !subscription.keys?.auth) {
      return res.status(400).json({ error: "بيانات الإشعارات غير مكتملة" });
    }
    await pool.query(
      `INSERT INTO push_subscriptions(user_id, endpoint, subscription)
       VALUES ($1, $2, $3::jsonb)
       ON CONFLICT(endpoint) DO UPDATE
       SET user_id = EXCLUDED.user_id,
           subscription = EXCLUDED.subscription,
           updated_at = NOW()`,
      [req.user.id, subscription.endpoint, JSON.stringify(subscription)]
    );
    res.json({ success: true });
  } catch (err) {
    console.error("Push subscribe:", err.message);
    res.status(500).json({ error: "تعذر تفعيل إشعارات المكالمات" });
  }
});

app.post("/api/push/unsubscribe", authMiddleware, async (req, res) => {
  try {
    const endpoint = String(req.body.endpoint || "");
    await pool.query("DELETE FROM push_subscriptions WHERE user_id = $1 AND endpoint = $2", [req.user.id, endpoint]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "تعذر إيقاف إشعارات المكالمات" });
  }
});

app.get("/api/calls/pending", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT pc.id AS "callId", pc.call_type AS "callType",
              pc.caller_id AS "callerId", u.username AS "callerName",
              u.avatar AS "callerAvatar"
       FROM pending_calls pc
       JOIN users u ON u.id = pc.caller_id
       WHERE pc.receiver_id = $1 AND pc.status = 'pending'
         AND pc.expires_at > NOW()
       ORDER BY pc.created_at DESC
       LIMIT 5`,
      [req.user.id]
    );
    res.json(result.rows);
  } catch (err) {
    console.error("Pending calls:", err.message);
    res.status(500).json({ error: "تعذر تحميل المكالمات الواردة" });
  }
});

app.post("/api/calls/respond", authMiddleware, async (req, res) => {
  try {
    const callId = String(req.body.callId || "");
    const accept = Boolean(req.body.accept);
    if (!isUuid(callId)) return res.status(400).json({ error: "مكالمة غير صالحة" });
    const result = await pool.query(
      `SELECT * FROM pending_calls
       WHERE id = $1 AND receiver_id = $2 AND status = 'pending'
         AND expires_at > NOW()
       LIMIT 1`,
      [callId, req.user.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: "انتهت صلاحية المكالمة" });
    const call = result.rows[0];
    await pool.query("UPDATE pending_calls SET status = $2 WHERE id = $1", [callId, accept ? "accepted" : "rejected"]);
    io.to(`user:${call.caller_id}`).emit(accept ? "call:accepted" : "call:rejected", { userId: req.user.id });
    res.json({ success: true, callerId: call.caller_id });
  } catch (err) {
    console.error("Respond pending call:", err.message);
    res.status(500).json({ error: "تعذر الرد على المكالمة" });
  }
});

// ============================================================
// LIVEKIT TOKENS
// ============================================================

function livekitConfigured() {
  return Boolean(
    process.env.LIVEKIT_API_KEY &&
    process.env.LIVEKIT_API_SECRET &&
    process.env.LIVEKIT_URL
  );
}

async function createLiveKitToken(user, roomName) {
  const token = new AccessToken(
    process.env.LIVEKIT_API_KEY,
    process.env.LIVEKIT_API_SECRET,
    {
      identity: String(user.id),
      name: user.username,
      ttl: "1h",
    }
  );

  token.addGrant({
    roomJoin: true,
    room: roomName,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true,
  });

  return await token.toJwt();
}

// Private calls
app.post("/api/calls/token", authMiddleware, async (req, res) => {
  try {
    const peerId = String(req.body.peerId || "");

    if (!isUuid(peerId) || peerId === String(req.user.id)) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }

    if (!(await areFriends(req.user.id, peerId))) {
      return res.status(403).json({ error: "المكالمات للأصدقاء فقط" });
    }

    if (await isBlocked(req.user.id, peerId)) {
      return res.status(403).json({ error: "الاتصال غير متاح" });
    }

    if (!livekitConfigured()) {
      return res.status(503).json({ error: "LiveKit غير مهيأ" });
    }

    const roomName = callRoomName(req.user.id, peerId);
    const token = await createLiveKitToken(req.user, roomName);

    res.json({
      serverUrl: process.env.LIVEKIT_URL.trim().replace(/^https:/i, "wss:").replace(/^http:/i, "ws:").replace(/\/$/, ""),
      token,
      roomName,
    });
  } catch (err) {
    console.error("Call token:", err.message);
    res.status(500).json({ error: "تعذر تجهيز المكالمة" });
  }
});

// Family voice room
app.post("/api/voice/room-token", authMiddleware, async (req, res) => {
  try {
    if (!livekitConfigured()) {
      return res.status(503).json({ error: "LiveKit غير مهيأ" });
    }

    const roomName = "family-general";
    const token = await createLiveKitToken(req.user, roomName);

    res.json({
      success: true,
      serverUrl: process.env.LIVEKIT_URL.trim().replace(/^https:/i, "wss:").replace(/^http:/i, "ws:").replace(/\/$/, ""),
      token,
      roomName,
    });
  } catch (err) {
    console.error("Voice room token:", err.message);
    res.status(500).json({ error: "تعذر تجهيز الغرفة الصوتية" });
  }
});

// ============================================================
// HEALTH CHECK
// ============================================================

app.get("/api/health", async (req, res) => {
  try {
    await pool.query("SELECT 1");

    res.json({
      success: true,
      service: "Ibrahim Plus Family",
      database: "connected",
      socket: "running",
      cloudinary: cloudinaryReady ? "configured" : "not configured",
      livekit: livekitConfigured() ? "configured" : "not configured",
      uptime: Math.round(process.uptime()),
    });
  } catch (err) {
    res.status(503).json({
      success: false,
      database: "disconnected",
    });
  }
});

// STATIC FRONTEND
// ============================================================

app.use(express.static(path.join(__dirname, "public")));

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

// ============================================================
// ERROR HANDLING
// ============================================================

app.use((err, req, res, next) => {
  console.error("Error:", err.message);

  if (err instanceof multer.MulterError) {
    return res.status(400).json({
      error: "الملف كبير أو تعذر رفعه",
    });
  }

  if (err.message === "Origin not allowed by CORS") {
    return res.status(403).json({
      error: "Origin not allowed",
    });
  }

  res.status(500).json({
    error: "حدث خطأ في الخادم",
  });
});

// ============================================================
// START
// ============================================================

async function ensureWebPushConfig() {
  let result = await pool.query("SELECT public_key, private_key FROM push_config WHERE id = TRUE");
  if (!result.rowCount) {
    const generated = webpush.generateVAPIDKeys();
    await pool.query(
      `INSERT INTO push_config(id, public_key, private_key)
       VALUES (TRUE, $1, $2) ON CONFLICT(id) DO NOTHING`,
      [generated.publicKey, generated.privateKey]
    );
    result = await pool.query("SELECT public_key, private_key FROM push_config WHERE id = TRUE");
  }
  const keys = result.rows[0];
  webpush.setVapidDetails("https://ibrahim-family-chat.onrender.com", keys.public_key, keys.private_key);
}

async function start() {
  try {
    await initDatabase();
    await ensureWebPushConfig();

    server.listen(PORT, () => {
      console.log("");
      console.log("======================================");
      console.log(" Ibrahim Plus Family");
      console.log(" Server is running");
      console.log(` Port: ${PORT}`);
      console.log(" PostgreSQL: Connected");
      console.log(" Socket.IO: Ready");
      console.log(` Cloudinary: ${cloudinaryReady ? "Ready" : "Not configured"}`);
      console.log(` LiveKit: ${livekitConfigured() ? "Ready" : "Not configured"}`);
      console.log(" Web Push: Ready");
      console.log("======================================");
      console.log("");
    });
  } catch (err) {
    console.error("Startup error:", err);
    process.exit(1);
  }
}

start();
 LOOP
        LOOP
          candidate := LPAD((FLOOR(RANDOM() * 100000000))::BIGINT::TEXT, 8, '0');
          EXIT WHEN NOT EXISTS (SELECT 1 FROM users WHERE user_number = candidate);
        END LOOP;
        UPDATE users SET user_number = candidate WHERE id = member.id;
      END LOOP;
    END $body$;

    CREATE UNIQUE INDEX IF NOT EXISTS users_user_number_uidx ON users(user_number);

    CREATE TABLE IF NOT EXISTS push_config (
      id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id = TRUE),
      public_key TEXT NOT NULL,
      private_key TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      endpoint TEXT NOT NULL UNIQUE,
      subscription JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS pending_calls (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      caller_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      receiver_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      call_type VARCHAR(10) NOT NULL DEFAULT 'audio',
      status VARCHAR(20) NOT NULL DEFAULT 'pending',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '90 seconds')
    );
    CREATE INDEX IF NOT EXISTS pending_calls_receiver_idx ON pending_calls(receiver_id, status, expires_at);
    CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx ON push_subscriptions(user_id);

    CREATE INDEX IF NOT EXISTS messages_created_idx ON messages(created_at DESC);
    CREATE INDEX IF NOT EXISTS messages_sender_idx ON messages(sender_id);
    CREATE INDEX IF NOT EXISTS messages_receiver_idx ON messages(receiver_id);
    CREATE INDEX IF NOT EXISTS friendships_receiver_idx ON friendships(addressee_id, status);
    CREATE INDEX IF NOT EXISTS friendships_requester_idx ON friendships(requester_id, status);
    CREATE INDEX IF NOT EXISTS blocks_blocker_idx ON blocks(blocker_id);
  `);
  console.log("Database initialized/migrated with existing UUID schema.");
}

// ============================================================
// ONLINE USERS
// ============================================================

const onlineUsers = new Map();

function markOnline(userId, socketId) {
  if (!onlineUsers.has(userId)) {
    onlineUsers.set(userId, new Set());
  }
  onlineUsers.get(userId).add(socketId);
}

function markOffline(userId, socketId) {
  const sockets = onlineUsers.get(userId);
  if (!sockets) return;

  sockets.delete(socketId);

  if (sockets.size === 0) {
    onlineUsers.delete(userId);
  }
}

function isOnline(userId) {
  return onlineUsers.has(String(userId));
}

// ============================================================
// AUTHENTICATION
// ============================================================

async function authMiddleware(req, res, next) {
  try {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ")
      ? header.slice(7)
      : req.headers.token;

    if (!token) {
      return res.status(401).json({ error: "يلزم تسجيل الدخول" });
    }

    const decoded = jwt.verify(token, JWT_SECRET);
    const user = await getUserById(decoded.userId);

    if (!user) {
      return res.status(401).json({ error: "الحساب غير موجود" });
    }

    req.user = user;
    next();
  } catch {
    return res.status(401).json({ error: "جلسة الدخول غير صالحة" });
  }
}

// ============================================================
// SOCKET AUTH
// ============================================================

io.use(async (socket, next) => {
  try {
    const token = socket.handshake.auth?.token;

    if (!token) return next(new Error("Authentication required"));

    const decoded = jwt.verify(token, JWT_SECRET);
    const user = await getUserById(decoded.userId);

    if (!user) return next(new Error("User not found"));

    socket.user = user;
    next();
  } catch {
    next(new Error("Invalid token"));
  }
});

// ============================================================
// SOCKET EVENTS
// ============================================================

const generalPresence = new Map();
let councilGame = null;
const councilQuiz = [
 {question:"كم عدد أيام الأسبوع؟",options:["5","7","10"],answer:1},
 {question:"ما عاصمة المملكة العربية السعودية؟",options:["جدة","الرياض","مكة"],answer:1},
 {question:"كم عدد ألوان قوس قزح؟",options:["5","6","7"],answer:2},
 {question:"أي كوكب يُعرف بالكوكب الأحمر؟",options:["المريخ","الزهرة","زحل"],answer:0}
];
function publicCouncilGame(){if(!councilGame)return null;const {answer,target,...visible}=councilGame;return visible;}

io.on("connection", (socket) => {
  const user = socket.user;
  const userId = String(user.id);

  markOnline(userId, socket.id);

  socket.join(`user:${userId}`);
  socket.join("family:general");

  socket.on("general:presence:join", () => {
    generalPresence.set(userId, { userId, username: user.username, avatar: user.avatar || null });
    io.to("family:general").emit("general:presence:update", Array.from(generalPresence.values()));
  });

  socket.on("general:presence:leave", () => {
    generalPresence.delete(userId);
    io.to("family:general").emit("general:presence:update", Array.from(generalPresence.values()));
  });

  socket.on("council:game:get",()=>socket.emit("council:game:state",publicCouncilGame()));
  socket.on("council:game:start",(payload={},callback)=>{
    const type=payload.type==="quiz"?"quiz":"number";
    if(type==="quiz"){
      const q=councilQuiz[Math.floor(Math.random()*councilQuiz.length)];
      councilGame={type,question:q.question,options:q.options,answer:q.answer,startedBy:userId,startedByName:user.username,winner:null,status:"playing"};
    }else{
      councilGame={type,question:"خمن رقمًا من 1 إلى 20",target:Math.floor(Math.random()*20)+1,startedBy:userId,startedByName:user.username,winner:null,status:"playing",guesses:0};
    }
    io.to("family:general").emit("council:game:state",publicCouncilGame());callback?.({success:true});
  });
  socket.on("council:game:answer",(payload={},callback)=>{
    if(!councilGame||councilGame.status!=="playing")return callback?.({success:false,error:"ما فيه لعبة شغالة الآن"});
    let correct=false;
    if(councilGame.type==="quiz"){const choice=Number(payload.choice);correct=Number.isInteger(choice)&&choice===councilGame.answer;}
    else{
      const guess=Number(payload.guess);
      if(!Number.isInteger(guess)||guess<1||guess>20)return callback?.({success:false,error:"اختر رقمًا من 1 إلى 20"});
      councilGame.guesses+=1;correct=guess===councilGame.target;
    }
    if(correct){councilGame.status="finished";councilGame.winner={id:userId,name:user.username};}
    io.to("family:general").emit("council:game:state",publicCouncilGame());
    callback?.({success:true,correct,hint:councilGame.type==="number"&&!correct?(Number(payload.guess)<councilGame.target?"الرقم أكبر":"الرقم أصغر"):null});
  });

  socket.emit("socket:ready", {
    user: safeUser(user),
  });

  io.emit("members:online", {
    userId,
    online: true,
  });

  // ----------------------------------------------------------
  // PUBLIC MESSAGE
  // ----------------------------------------------------------

  socket.on("family:message", async (payload = {}, callback) => {
    try {
      const message = normalizeMessage(payload.message);
      const mediaUrl = payload.mediaUrl || null;
      const mediaPublicId = payload.mediaPublicId || null;
      const mediaType = payload.mediaType || null;

      if (!validMessage(message)) {
        return callback?.({ success: false, error: "الرسالة طويلة" });
      }

      if (!message && !mediaUrl) {
        return callback?.({ success: false, error: "الرسالة فارغة" });
      }

      if (!validMediaUrl(mediaUrl)) {
        return callback?.({ success: false, error: "رابط وسائط غير صالح" });
      }

      const result = await pool.query(
        `INSERT INTO messages
         (sender_id, receiver_id, room, message, media_url, media_public_id, media_type)
         VALUES ($1, NULL, 'family-general', $2, $3, $4, $5)
         RETURNING *`,
        [userId, message || null, mediaUrl, mediaPublicId, mediaType]
      );

      const row = result.rows[0];

      const outgoing = {
        id: row.id,
        senderId: userId,
        senderName: user.username,
        senderAvatar: user.avatar,
        message: row.message,
        mediaUrl: row.media_url,
        mediaPublicId: row.media_public_id,
        mediaType: row.media_type,
        createdAt: row.created_at,
      };

      io.to("family:general").emit("family:new-message", outgoing);
      callback?.({ success: true, message: outgoing });
    } catch (err) {
      console.error("Public message:", err.message);
      callback?.({ success: false, error: "تعذر إرسال الرسالة" });
    }
  });

  // ----------------------------------------------------------
  // PRIVATE MESSAGE
  // ----------------------------------------------------------

  socket.on("private:message", async (payload = {}, callback) => {
    try {
      const receiverId = String(payload.receiverId || "");
      const message = normalizeMessage(payload.message);
      const mediaUrl = payload.mediaUrl || null;
      const mediaPublicId = payload.mediaPublicId || null;
      const mediaType = payload.mediaType || null;

      if (!isUuid(receiverId) || receiverId === userId) {
        return callback?.({ success: false, error: "مستلم غير صالح" });
      }

      if (!validMessage(message)) {
        return callback?.({ success: false, error: "الرسالة طويلة" });
      }

      if (!message && !mediaUrl) {
        return callback?.({ success: false, error: "الرسالة فارغة" });
      }

      if (!validMediaUrl(mediaUrl)) {
        return callback?.({ success: false, error: "رابط الوسائط غير صالح" });
      }

      if (!(await canMessage(userId, receiverId))) {
        return callback?.({
          success: false,
          error: "المستخدم لا يستقبل الرسائل أو إعدادات الخصوصية تمنع ذلك",
        });
      }

      const result = await pool.query(
        `INSERT INTO messages
         (sender_id, receiver_id, message, media_url, media_public_id, media_type)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [userId, receiverId, message || null, mediaUrl, mediaPublicId, mediaType]
      );

      const row = result.rows[0];

      const outgoing = {
        id: row.id,
        senderId: userId,
        senderName: user.username,
        senderAvatar: user.avatar,
        receiverId,
        message: row.message,
        mediaUrl: row.media_url,
        mediaPublicId: row.media_public_id,
        mediaType: row.media_type,
        createdAt: row.created_at,
      };

      io.to(`user:${userId}`).emit("private:new-message", outgoing);
      io.to(`user:${receiverId}`).emit("private:new-message", outgoing);

      callback?.({ success: true, message: outgoing });
    } catch (err) {
      console.error("Private message:", err.message);
      callback?.({ success: false, error: "تعذر إرسال الرسالة" });
    }
  });

  // ----------------------------------------------------------
  // TYPING
  // ----------------------------------------------------------

  socket.on("typing", (payload = {}) => {
    const receiverId = String(payload.receiverId || "");
    if (!receiverId) return;

    io.to(`user:${receiverId}`).emit("typing", {
      userId,
      username: user.username,
    });
  });

  // ----------------------------------------------------------
  // CALL INVITE
  // ----------------------------------------------------------

  socket.on("call:invite", async (payload = {}, callback) => {
    try {
      const receiverId = String(payload.receiverId || "");
      const callType = payload.callType === "video" ? "video" : "audio";

      if (!isUuid(receiverId) || receiverId === userId) {
        return callback?.({ success: false, error: "مستخدم غير صالح" });
      }

      if (!(await areFriends(userId, receiverId))) {
        return callback?.({ success: false, error: "المكالمات للأصدقاء فقط" });
      }

      if (!livekitConfigured()) {
        return callback?.({ success: false, error: "خدمة المكالمات غير مهيأة على الخادم" });
      }

      if (await isBlocked(userId, receiverId)) {
        return callback?.({ success: false, error: "الاتصال غير متاح" });
      }

      const roomName = callRoomName(userId, receiverId);
      const subscriptions = await pool.query("SELECT id, subscription FROM push_subscriptions WHERE user_id = $1",[receiverId]);
      const online = isOnline(receiverId);
      if (!online && !subscriptions.rowCount) return callback?.({success:false,error:"العضو غير متصل ولم يفعّل إشعارات المكالمات على جهازه"});
      // Push is sent even while Socket.IO still considers the mobile app online.
      let callId=null,pushDelivered=false;
      if(subscriptions.rowCount){
        const pending=await pool.query(`INSERT INTO pending_calls(caller_id,receiver_id,call_type) VALUES ($1,$2,$3) RETURNING id`,[userId,receiverId,callType]);
        callId=pending.rows[0].id;
        const payload=JSON.stringify({title:"مكالمة واردة — اتصالات إبراهيم الدولية",body:user.username+(callType==="video"?" يتصل بك فيديو":" يتصل بك صوتياً"),callId,callerName:user.username,callType});
        const deliveries=await Promise.allSettled(subscriptions.rows.map(async row=>{try{await webpush.sendNotification(row.subscription,payload,{TTL:120,urgency:"high"});return true;}catch(error){if(error.statusCode===404||error.statusCode===410)await pool.query("DELETE FROM push_subscriptions WHERE id=$1",[row.id]);throw error;}}));
        pushDelivered=deliveries.some(result=>result.status==="fulfilled");
        if(!pushDelivered){await pool.query("DELETE FROM pending_calls WHERE id=$1",[callId]);callId=null;if(!online)return callback?.({success:false,error:"تعذر إرسال إشعار المكالمة إلى جهاز العضو"});}
      }
      if(online)io.to(`user:${receiverId}`).emit("call:incoming",{callerId:userId,callerName:user.username,callerAvatar:user.avatar||null,callType,roomName,callId});
      callback?.({success:true,roomName,pending:!online,pushDelivered});
    } catch (err) {
      console.error("Call invite:", err.message);
      callback?.({ success: false, error: "تعذر بدء المكالمة" });
    }
  });

  socket.on("call:accept", (payload = {}) => {
    const callerId = String(payload.callerId || "");
    if (!isUuid(callerId)) return;

    io.to(`user:${callerId}`).emit("call:accepted", { userId });
    io.to(`user:${userId}`).emit("call:accepted", { userId: callerId });
  });

  socket.on("call:reject", (payload = {}) => {
    const callerId = String(payload.callerId || "");
    if (!callerId) return;

    io.to(`user:${callerId}`).emit("call:rejected", { userId });
  });

  socket.on("call:end", (payload = {}) => {
    const peerId = String(payload.peerId || "");
    if (!isUuid(peerId)) return;

    io.to(`user:${peerId}`).emit("call:ended", { userId });
  });

  // ----------------------------------------------------------
  // DISCONNECT
  // ----------------------------------------------------------

  socket.on("disconnect", () => {
    generalPresence.delete(userId);
    io.to("family:general").emit("general:presence:update", Array.from(generalPresence.values()));
    markOffline(userId, socket.id);

    if (!isOnline(userId)) {
      io.emit("members:online", {
        userId,
        online: false,
      });
    }
  });
});

// ============================================================
// LOGIN / JOIN
// ============================================================

app.post("/api/register", async (req, res) => {
  try {
    const username = String(req.body.username || "").trim();
    const password = String(req.body.password || "");
    if (!validUsername(username)) return res.status(400).json({ error: "اسم المستخدم يجب أن يكون من 3 إلى 24 حرفًا" });
    if (password.length < 8 || password.length > 200) return res.status(400).json({ error: "كلمة المرور يجب ألا تقل عن 8 أحرف" });
    const passwordHash = await bcrypt.hash(password, 12);
    const userNumber = await createUniqueUserNumber();
    const result = await pool.query(
      `INSERT INTO users(username, password, password_hash, user_number)
       VALUES ($1, $2, $2, $3) RETURNING *`,
      [username, passwordHash, userNumber]
    );
    const user = result.rows[0];
    return res.status(201).json({ success: true, token: createToken(user), user: safeUser(user) });
  } catch (err) {
    if (err.code === "23505") return res.status(409).json({ error: "اسم المستخدم مستخدم مسبقًا" });
    console.error("Register:", err.message);
    return res.status(500).json({ error: "تعذر إنشاء الحساب" });
  }
});

app.post("/api/login", async (req, res) => {
  try {
    const username = String(req.body.username || "").trim();
    const password = String(req.body.password || "");
    const user = await getUserByName(username);
    const storedHash = user?.password_hash || user?.password;
    if (!user || !storedHash || !(await bcrypt.compare(password, storedHash))) {
      return res.status(401).json({ error: "اسم المستخدم أو كلمة المرور غير صحيحة" });
    }
    return res.json({ success: true, token: createToken(user), user: safeUser(user) });
  } catch (err) {
    console.error("Login:", err.message);
    return res.status(500).json({ error: "تعذر تسجيل الدخول" });
  }
});

app.post("/api/join", (req, res) => {
  return res.status(410).json({
    error: "تسجيل الدخول بالاسم فقط لم يعد متاحاً. استخدم اسم المستخدم وكلمة المرور."
  });
});

app.patch("/api/account/password", authMiddleware, async (req, res) => {
  try {
    const currentPassword = String(req.body.currentPassword || "");
    const newPassword = String(req.body.newPassword || "");
    const confirmPassword = String(req.body.confirmPassword || "");

    if (newPassword.length < 8 || newPassword.length > 200) {
      return res.status(400).json({ error: "كلمة المرور الجديدة يجب أن تكون 8 أحرف على الأقل" });
    }
    if (newPassword !== confirmPassword) {
      return res.status(400).json({ error: "تأكيد كلمة المرور غير مطابق" });
    }

    const storedHash = req.user.password_hash || req.user.password;
    if (storedHash && !(await bcrypt.compare(currentPassword, storedHash))) {
      return res.status(401).json({ error: "كلمة المرور الحالية غير صحيحة" });
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);
    const result = await pool.query(
      "UPDATE users SET password = $2, password_hash = $2 WHERE id = $1 RETURNING *",
      [req.user.id, passwordHash]
    );
    return res.json({ success: true, user: safeUser(result.rows[0]) });
  } catch (err) {
    console.error("Password update:", err.message);
    return res.status(500).json({ error: "تعذر تحديث كلمة المرور" });
  }
});

// ============================================================
// CURRENT USER
// ============================================================

app.get("/api/me", authMiddleware, (req, res) => {
  res.json(safeUser(req.user));
});

app.get("/api/members/by-number/:number", authMiddleware, async (req, res) => {
  try {
    const number = String(req.params.number || "").trim().toUpperCase().replace(/^LV-/, "");
    if (!/^\d{6}$/.test(number)) {
      return res.status(400).json({ error: "اكتب رمز العضوية بالشكل LV-123456" });
    }
    const result = await pool.query(
      "SELECT * FROM users WHERE user_number = $1 AND id <> $2 LIMIT 1",
      [number, req.user.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: "ما لقينا عضواً بهذا الرقم" });
    return res.json({ ...safeUser(result.rows[0]), online: isOnline(result.rows[0].id) });
  } catch (err) {
    console.error("Member number search:", err.message);
    return res.status(500).json({ error: "تعذر البحث عن رقم العضوية" });
  }
});

app.post("/api/friends/add-by-number", authMiddleware, async (req, res) => {
  try {
    const number = String(req.body.userNumber || "").trim().toUpperCase().replace(/^LV-/, "");
    if (!/^\d{6}$/.test(number)) {
      return res.status(400).json({ error: "رمز العضوية غير صحيح" });
    }
    const targetResult = await pool.query("SELECT * FROM users WHERE user_number = $1 LIMIT 1", [number]);
    const target = targetResult.rows[0];
    if (!target || String(target.id) === String(req.user.id)) {
      return res.status(404).json({ error: "ما لقينا عضواً بهذا الرقم" });
    }
    if (await isBlocked(req.user.id, target.id)) {
      return res.status(403).json({ error: "لا يمكن إضافة هذا العضو" });
    }
    const existing = await pool.query(
      `SELECT id, status FROM friendships
       WHERE (requester_id = $1 AND addressee_id = $2)
          OR (requester_id = $2 AND addressee_id = $1)
       LIMIT 1`,
      [req.user.id, target.id]
    );
    if (existing.rowCount) {
      await pool.query("UPDATE friendships SET status = 'accepted' WHERE id = $1", [existing.rows[0].id]);
    } else {
      await pool.query(
        "INSERT INTO friendships(requester_id, addressee_id, status) VALUES ($1, $2, 'accepted')",
        [req.user.id, target.id]
      );
    }
    io.to(`user:${target.id}`).emit("friend:request:response", { userId: req.user.id, accepted: true });
    return res.json({ success: true, friend: { ...safeUser(target), online: isOnline(target.id) } });
  } catch (err) {
    console.error("Add friend by number:", err.message);
    return res.status(500).json({ error: "تعذرت إضافة العضو" });
  }
});

// ============================================================
// MEMBERS
// ============================================================

app.get("/api/members", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT * FROM users
       WHERE id <> $1
       ORDER BY username ASC`,
      [req.user.id]
    );

    res.json(
      result.rows.map(user => ({
        ...safeUser(user),
        online: isOnline(user.id),
      }))
    );
  } catch (err) {
    console.error("Members:", err.message);
    res.status(500).json({ error: "تعذر تحميل الأعضاء" });
  }
});

// ============================================================
// PROFILE
// ============================================================

app.patch("/api/profile", authMiddleware, async (req, res) => {
  try {
    const avatar = req.body.avatar;
    const background = req.body.background;
    const bio = req.body.bio;
    if (bio !== undefined && (typeof bio !== "string" || bio.length > 280)) {
      return res.status(400).json({ error: "الوصف يجب ألا يتجاوز 280 حرفًا" });
    }

    const result = await pool.query(
      `UPDATE users
       SET avatar = CASE
             WHEN $2::boolean THEN $3
             ELSE avatar
           END,
           background = CASE
             WHEN $4::boolean THEN $5
             ELSE background
           END,
           bio = CASE
             WHEN $6::boolean THEN $7
             ELSE bio
           END
       WHERE id = $1
       RETURNING *`,
      [
        req.user.id,
        avatar !== undefined,
        avatar ?? null,
        background !== undefined,
        background ?? null,
        bio !== undefined,
        bio ?? null,
      ]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    console.error("Profile:", err.message);
    res.status(500).json({ error: "تعذر تحديث الملف الشخصي" });
  }
});

app.delete("/api/profile/avatar", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `UPDATE users SET avatar = NULL
       WHERE id = $1 RETURNING *`,
      [req.user.id]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    res.status(500).json({ error: "تعذر حذف الصورة الشخصية" });
  }
});

app.delete("/api/profile/background", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `UPDATE users SET background = NULL
       WHERE id = $1 RETURNING *`,
      [req.user.id]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    res.status(500).json({ error: "تعذر حذف الخلفية" });
  }
});

// ============================================================
// PRIVACY
// ============================================================

app.patch("/api/privacy", authMiddleware, async (req, res) => {
  try {
    const enabled = Boolean(req.body.privateEnabled);

    const result = await pool.query(
      `UPDATE users
       SET private_enabled = $2
       WHERE id = $1 RETURNING *`,
      [req.user.id, enabled]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    res.status(500).json({ error: "تعذر تحديث الخصوصية" });
  }
});

app.patch("/api/privacy/messages", authMiddleware, async (req, res) => {
  try {
    const allowMessages = Boolean(req.body.allowMessages);
    const messagePrivacy = req.body.messagePrivacy || "friends";

    if (!["everyone", "friends"].includes(messagePrivacy)) {
      return res.status(400).json({ error: "إعداد غير صالح" });
    }

    const result = await pool.query(
      `UPDATE users
       SET allow_messages = $2,
           message_privacy = $3
       WHERE id = $1 RETURNING *`,
      [req.user.id, allowMessages, messagePrivacy]
    );

    res.json(safeUser(result.rows[0]));
  } catch (err) {
    res.status(500).json({ error: "تعذر تحديث إعداد الرسائل" });
  }
});

// ============================================================
// FRIEND REQUESTS
// ============================================================

app.post("/api/friends/request", authMiddleware, async (req, res) => {
  try {
    const targetId = String(req.body.userId || "");
    if (!isUuid(targetId) || targetId === String(req.user.id)) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }
    const target = await getUserById(targetId);
    if (!target) return res.status(404).json({ error: "المستخدم غير موجود" });
    if (await isBlocked(req.user.id, targetId)) {
      return res.status(403).json({ error: "لا يمكن إرسال طلب لهذا المستخدم" });
    }
    if (await areFriends(req.user.id, targetId)) {
      return res.status(400).json({ error: "أنتم أصدقاء بالفعل" });
    }
    const reverse = await pool.query(
      `SELECT id FROM friendships
       WHERE requester_id = $1 AND addressee_id = $2 AND status = 'pending'`,
      [targetId, req.user.id]
    );
    if (reverse.rowCount) {
      await pool.query(`UPDATE friendships SET status = 'accepted' WHERE id = $1`, [reverse.rows[0].id]);
      io.to(`user:${targetId}`).emit("friend:request:response", { userId: req.user.id, accepted: true });
      return res.json({ success: true, accepted: true });
    }
    const existing = await pool.query(
      `SELECT id FROM friendships
       WHERE requester_id = $1 AND addressee_id = $2 AND status = 'pending'`,
      [req.user.id, targetId]
    );
    if (existing.rowCount) return res.status(409).json({ error: "الطلب مرسل مسبقًا" });
    const result = await pool.query(
      `INSERT INTO friendships(requester_id, addressee_id, status)
       VALUES ($1, $2, 'pending') RETURNING *`,
      [req.user.id, targetId]
    );
    io.to(`user:${targetId}`).emit("friend:request:new", {
      requestId: result.rows[0].id, userId: req.user.id, username: req.user.username
    });
    res.json({ success: true, request: result.rows[0] });
  } catch (err) {
    console.error("Friend request:", err.message);
    res.status(500).json({ error: "تعذر إرسال طلب الصداقة" });
  }
});

// ============================================================
// REQUEST LIST
// ============================================================

app.get("/api/friends/requests", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT f.id, f.requester_id, u.username, u.avatar, f.created_at
       FROM friendships f
       JOIN users u ON u.id = f.requester_id
       WHERE f.addressee_id = $1 AND f.status = 'pending'
       ORDER BY f.created_at DESC`,
      [req.user.id]
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: "تعذر تحميل الطلبات" });
  }
});

// ============================================================
// RESPOND TO REQUEST
// ============================================================

app.post("/api/friends/respond", authMiddleware, async (req, res) => {
  try {
    const requestId = String(req.body.requestId || "");
    const accept = Boolean(req.body.accept);
    if (!isUuid(requestId)) return res.status(400).json({ error: "طلب غير صالح" });
    const result = await pool.query(
      `SELECT * FROM friendships
       WHERE id = $1 AND addressee_id = $2 AND status = 'pending'`,
      [requestId, req.user.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: "الطلب غير موجود" });
    const request = result.rows[0];
    if (await isBlocked(req.user.id, request.requester_id)) {
      return res.status(403).json({ error: "لا يمكن قبول هذا الطلب" });
    }
    await pool.query(
      `UPDATE friendships SET status = $2 WHERE id = $1`,
      [requestId, accept ? "accepted" : "rejected"]
    );
    io.to(`user:${request.requester_id}`).emit("friend:request:response", {
      userId: req.user.id, accepted: accept
    });
    res.json({ success: true, accepted: accept });
  } catch (err) {
    console.error("Respond request:", err.message);
    res.status(500).json({ error: "تعذر الرد على الطلب" });
  }
});

// ============================================================
// FRIENDS
// ============================================================

app.get("/api/friends", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT DISTINCT u.*
       FROM friendships f
       JOIN users u ON u.id = CASE
         WHEN f.requester_id = $1 THEN f.addressee_id
         ELSE f.requester_id
       END
       WHERE f.status = 'accepted'
         AND (f.requester_id = $1 OR f.addressee_id = $1)
       ORDER BY u.username`,
      [req.user.id]
    );
    res.json(result.rows.map(u => ({ ...safeUser(u), online: isOnline(u.id) })));
  } catch (err) {
    console.error("Friends:", err.message);
    res.status(500).json({ error: "تعذر تحميل الأصدقاء" });
  }
});

app.delete("/api/friends/:userId", authMiddleware, async (req, res) => {
  try {
    const friendId = String(req.params.userId || "");

    await pool.query(
      `DELETE FROM friendships
       WHERE (requester_id = $1 AND addressee_id = $2)
          OR (requester_id = $2 AND addressee_id = $1)`,
      [req.user.id, friendId]
    );

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "تعذر إزالة الصديق" });
  }
});

// ============================================================
// BLOCK / UNBLOCK
// ============================================================

app.post("/api/block", authMiddleware, async (req, res) => {
  try {
    const targetId = String(req.body.userId || "");

    if (!targetId || targetId === req.user.id) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }

    const target = await getUserById(targetId);
    if (!target) return res.status(404).json({ error: "المستخدم غير موجود" });

    await pool.query(
      `INSERT INTO blocks(blocker_id, blocked_id)
       VALUES($1,$2)
       ON CONFLICT DO NOTHING`,
      [req.user.id, targetId]
    );

    await pool.query(
      `DELETE FROM friendships
       WHERE (requester_id = $1 AND addressee_id = $2)
          OR (requester_id = $2 AND addressee_id = $1)`,
      [req.user.id, targetId]
    );

    await pool.query(
      `UPDATE friendships
       SET status = 'rejected'
       WHERE ((requester_id = $1 AND addressee_id = $2)
          OR (requester_id = $2 AND addressee_id = $1))
       AND status = 'pending'`,
      [req.user.id, targetId]
    );

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "تعذر الحظر" });
  }
});

app.delete("/api/block/:userId", authMiddleware, async (req, res) => {
  try {
    await pool.query(
      `DELETE FROM blocks
       WHERE blocker_id = $1 AND blocked_id = $2`,
      [req.user.id, String(req.params.userId || "")]
    );

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "تعذر إلغاء الحظر" });
  }
});

app.get("/api/blocked", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT u.id, u.username, u.avatar
       FROM blocks b
       JOIN users u ON u.id = b.blocked_id
       WHERE b.blocker_id = $1
       ORDER BY u.username`,
      [req.user.id]
    );

    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: "تعذر تحميل المحظورين" });
  }
});

// ============================================================
// PUBLIC CHAT HISTORY
// ============================================================

app.get("/api/room-messages", authMiddleware, async (req, res) => {
  try {
    const limit = Math.max(
      1,
      Math.min(Number(req.query.limit) || 100, 200)
    );

    const result = await pool.query(
      `SELECT
         m.id,
         m.sender_id,
         u.username AS sender_name,
         u.avatar AS sender_avatar,
         m.message,
         m.media_url,
         m.media_public_id,
         m.media_type,
         m.created_at
       FROM messages m
       JOIN users u ON u.id = m.sender_id
       WHERE m.receiver_id IS NULL
         AND (m.room = 'family-general' OR m.room IS NULL)
       ORDER BY m.created_at DESC
       LIMIT $1`,
      [limit]
    );

    res.json(result.rows.reverse().map(publicMessage));
  } catch (err) {
    console.error("Public history:", err.message);
    res.status(500).json({ error: "تعذر تحميل الدردشة العامة" });
  }
});

// ============================================================
// PRIVATE CHAT HISTORY
// ============================================================

app.get("/api/messages/:userId", authMiddleware, async (req, res) => {
  try {
    const otherId = String(req.params.userId || "");

    if (!isUuid(otherId) || otherId === String(req.user.id)) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }

    if (await isBlocked(req.user.id, otherId)) {
      return res.status(403).json({ error: "المحادثة محظورة" });
    }

    // History is limited to friends
    if (!(await areFriends(req.user.id, otherId))) {
      return res.status(403).json({ error: "المحادثات للأصدقاء فقط" });
    }

    const result = await pool.query(
      `SELECT
         m.id,
         m.sender_id,
         su.username AS sender_name,
         su.avatar AS sender_avatar,
         m.receiver_id,
         m.message,
         m.media_url,
         m.media_public_id,
         m.media_type,
         m.created_at
       FROM messages m
       JOIN users su ON su.id = m.sender_id
       WHERE
         (m.sender_id = $1 AND m.receiver_id = $2)
         OR
         (m.sender_id = $2 AND m.receiver_id = $1)
       ORDER BY m.created_at ASC
       LIMIT 200`,
      [req.user.id, otherId]
    );

    res.json(result.rows.map(privateMessage));
  } catch (err) {
    console.error("Private history:", err.message);
    res.status(500).json({ error: "تعذر تحميل المحادثة" });
  }
});

app.get("/api/messages/:userId/media", authMiddleware, async (req, res) => {
  try {
    const otherId = String(req.params.userId || "");
    if (!isUuid(otherId) || otherId === String(req.user.id)) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }
    if (await isBlocked(req.user.id, otherId)) {
      return res.status(403).json({ error: "المحادثة محظورة" });
    }
    if (!(await areFriends(req.user.id, otherId))) {
      return res.status(403).json({ error: "الوسائط متاحة للأصدقاء فقط" });
    }
    const result = await pool.query(
      `SELECT m.id, m.sender_id, u.username AS sender_name, m.media_url,
              m.media_type, m.created_at
       FROM messages m
       JOIN users u ON u.id = m.sender_id
       WHERE ((m.sender_id = $1 AND m.receiver_id = $2)
           OR (m.sender_id = $2 AND m.receiver_id = $1))
         AND m.media_url IS NOT NULL
       ORDER BY m.created_at DESC
       LIMIT 300`,
      [req.user.id, otherId]
    );
    res.json(result.rows.map(row => ({
      id: row.id,
      senderId: row.sender_id,
      senderName: row.sender_name,
      mediaUrl: row.media_url,
      mediaType: row.media_type,
      createdAt: row.created_at,
    })));
  } catch (err) {
    console.error("Private media:", err.message);
    res.status(500).json({ error: "تعذر تحميل الصور والوسائط المحفوظة" });
  }
});

// ============================================================
// UPLOAD
// ============================================================

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 100 * 1024 * 1024 },
  fileFilter(req, file, callback) {
    const allowedTypes = [
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/gif",
      "video/mp4",
      "video/webm",
      "video/quicktime",
    ];

    if (allowedTypes.includes(file.mimetype)) {
      return callback(null, true);
    }

    callback(new Error("نوع الملف غير مسموح"));
  },
});

function uploadBuffer(buffer) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: "ibrahim-plus-family",
        resource_type: "auto",
      },
      (error, result) => {
        if (error) return reject(error);
        resolve(result);
      }
    );

    stream.end(buffer);
  });
}

app.post(
  "/api/upload",
  authMiddleware,
  upload.single("file"),
  async (req, res) => {
    try {
      if (!cloudinaryReady) {
        return res.status(503).json({
          error: "خدمة رفع الملفات غير مهيأة",
        });
      }

      if (!req.file) {
        return res.status(400).json({ error: "اختر ملفًا أولًا" });
      }

      const result = await uploadBuffer(req.file.buffer);

      res.json({
        success: true,
        url: result.secure_url,
        publicId: result.public_id,
        type: result.resource_type,
        format: result.format,
      });
    } catch (err) {
      console.error("Upload:", err.message);
      res.status(500).json({ error: "تعذر رفع الملف" });
    }
  }
);

// ============================================================
// WEB PUSH & OFFLINE INCOMING CALLS
// ============================================================

app.get("/api/push/public-key", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query("SELECT public_key FROM push_config WHERE id = TRUE");
    if (!result.rowCount) return res.status(503).json({ error: "إعداد إشعارات المكالمات غير جاهز" });
    res.json({ publicKey: result.rows[0].public_key });
  } catch (err) {
    res.status(500).json({ error: "تعذر تجهيز إشعارات المكالمات" });
  }
});

app.post("/api/push/subscribe", authMiddleware, async (req, res) => {
  try {
    const subscription = req.body.subscription;
    if (!subscription || typeof subscription.endpoint !== "string" || !subscription.keys?.p256dh || !subscription.keys?.auth) {
      return res.status(400).json({ error: "بيانات الإشعارات غير مكتملة" });
    }
    await pool.query(
      `INSERT INTO push_subscriptions(user_id, endpoint, subscription)
       VALUES ($1, $2, $3::jsonb)
       ON CONFLICT(endpoint) DO UPDATE
       SET user_id = EXCLUDED.user_id,
           subscription = EXCLUDED.subscription,
           updated_at = NOW()`,
      [req.user.id, subscription.endpoint, JSON.stringify(subscription)]
    );
    res.json({ success: true });
  } catch (err) {
    console.error("Push subscribe:", err.message);
    res.status(500).json({ error: "تعذر تفعيل إشعارات المكالمات" });
  }
});

app.post("/api/push/unsubscribe", authMiddleware, async (req, res) => {
  try {
    const endpoint = String(req.body.endpoint || "");
    await pool.query("DELETE FROM push_subscriptions WHERE user_id = $1 AND endpoint = $2", [req.user.id, endpoint]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "تعذر إيقاف إشعارات المكالمات" });
  }
});

app.get("/api/calls/pending", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT pc.id AS "callId", pc.call_type AS "callType",
              pc.caller_id AS "callerId", u.username AS "callerName",
              u.avatar AS "callerAvatar"
       FROM pending_calls pc
       JOIN users u ON u.id = pc.caller_id
       WHERE pc.receiver_id = $1 AND pc.status = 'pending'
         AND pc.expires_at > NOW()
       ORDER BY pc.created_at DESC
       LIMIT 5`,
      [req.user.id]
    );
    res.json(result.rows);
  } catch (err) {
    console.error("Pending calls:", err.message);
    res.status(500).json({ error: "تعذر تحميل المكالمات الواردة" });
  }
});

app.post("/api/calls/respond", authMiddleware, async (req, res) => {
  try {
    const callId = String(req.body.callId || "");
    const accept = Boolean(req.body.accept);
    if (!isUuid(callId)) return res.status(400).json({ error: "مكالمة غير صالحة" });
    const result = await pool.query(
      `SELECT * FROM pending_calls
       WHERE id = $1 AND receiver_id = $2 AND status = 'pending'
         AND expires_at > NOW()
       LIMIT 1`,
      [callId, req.user.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: "انتهت صلاحية المكالمة" });
    const call = result.rows[0];
    await pool.query("UPDATE pending_calls SET status = $2 WHERE id = $1", [callId, accept ? "accepted" : "rejected"]);
    io.to(`user:${call.caller_id}`).emit(accept ? "call:accepted" : "call:rejected", { userId: req.user.id });
    res.json({ success: true, callerId: call.caller_id });
  } catch (err) {
    console.error("Respond pending call:", err.message);
    res.status(500).json({ error: "تعذر الرد على المكالمة" });
  }
});

// ============================================================
// LIVEKIT TOKENS
// ============================================================

function livekitConfigured() {
  return Boolean(
    process.env.LIVEKIT_API_KEY &&
    process.env.LIVEKIT_API_SECRET &&
    process.env.LIVEKIT_URL
  );
}

async function createLiveKitToken(user, roomName) {
  const token = new AccessToken(
    process.env.LIVEKIT_API_KEY,
    process.env.LIVEKIT_API_SECRET,
    {
      identity: String(user.id),
      name: user.username,
      ttl: "1h",
    }
  );

  token.addGrant({
    roomJoin: true,
    room: roomName,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true,
  });

  return await token.toJwt();
}

// Private calls
app.post("/api/calls/token", authMiddleware, async (req, res) => {
  try {
    const peerId = String(req.body.peerId || "");

    if (!isUuid(peerId) || peerId === String(req.user.id)) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }

    if (!(await areFriends(req.user.id, peerId))) {
      return res.status(403).json({ error: "المكالمات للأصدقاء فقط" });
    }

    if (await isBlocked(req.user.id, peerId)) {
      return res.status(403).json({ error: "الاتصال غير متاح" });
    }

    if (!livekitConfigured()) {
      return res.status(503).json({ error: "LiveKit غير مهيأ" });
    }

    const roomName = callRoomName(req.user.id, peerId);
    const token = await createLiveKitToken(req.user, roomName);

    res.json({
      serverUrl: process.env.LIVEKIT_URL.trim().replace(/^https:/i, "wss:").replace(/^http:/i, "ws:").replace(/\/$/, ""),
      token,
      roomName,
    });
  } catch (err) {
    console.error("Call token:", err.message);
    res.status(500).json({ error: "تعذر تجهيز المكالمة" });
  }
});

// Family voice room
app.post("/api/voice/room-token", authMiddleware, async (req, res) => {
  try {
    if (!livekitConfigured()) {
      return res.status(503).json({ error: "LiveKit غير مهيأ" });
    }

    const roomName = "family-general";
    const token = await createLiveKitToken(req.user, roomName);

    res.json({
      success: true,
      serverUrl: process.env.LIVEKIT_URL.trim().replace(/^https:/i, "wss:").replace(/^http:/i, "ws:").replace(/\/$/, ""),
      token,
      roomName,
    });
  } catch (err) {
    console.error("Voice room token:", err.message);
    res.status(500).json({ error: "تعذر تجهيز الغرفة الصوتية" });
  }
});

// ============================================================
// HEALTH CHECK
// ============================================================

app.get("/api/health", async (req, res) => {
  try {
    await pool.query("SELECT 1");

    res.json({
      success: true,
      service: "Ibrahim Plus Family",
      database: "connected",
      socket: "running",
      cloudinary: cloudinaryReady ? "configured" : "not configured",
      livekit: livekitConfigured() ? "configured" : "not configured",
      uptime: Math.round(process.uptime()),
    });
  } catch (err) {
    res.status(503).json({
      success: false,
      database: "disconnected",
    });
  }
});

// STATIC FRONTEND
// ============================================================

app.use(express.static(path.join(__dirname, "public")));

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

// ============================================================
// ERROR HANDLING
// ============================================================

app.use((err, req, res, next) => {
  console.error("Error:", err.message);

  if (err instanceof multer.MulterError) {
    return res.status(400).json({
      error: "الملف كبير أو تعذر رفعه",
    });
  }

  if (err.message === "Origin not allowed by CORS") {
    return res.status(403).json({
      error: "Origin not allowed",
    });
  }

  res.status(500).json({
    error: "حدث خطأ في الخادم",
  });
});

// ============================================================
// START
// ============================================================

async function ensureWebPushConfig() {
  let result = await pool.query("SELECT public_key, private_key FROM push_config WHERE id = TRUE");
  if (!result.rowCount) {
    const generated = webpush.generateVAPIDKeys();
    await pool.query(
      `INSERT INTO push_config(id, public_key, private_key)
       VALUES (TRUE, $1, $2) ON CONFLICT(id) DO NOTHING`,
      [generated.publicKey, generated.privateKey]
    );
    result = await pool.query("SELECT public_key, private_key FROM push_config WHERE id = TRUE");
  }
  const keys = result.rows[0];
  webpush.setVapidDetails("https://ibrahim-family-chat.onrender.com", keys.public_key, keys.private_key);
}

async function start() {
  try {
    await initDatabase();
    await ensureWebPushConfig();

    server.listen(PORT, () => {
      console.log("");
      console.log("======================================");
      console.log(" Ibrahim Plus Family");
      console.log(" Server is running");
      console.log(` Port: ${PORT}`);
      console.log(" PostgreSQL: Connected");
      console.log(" Socket.IO: Ready");
      console.log(` Cloudinary: ${cloudinaryReady ? "Ready" : "Not configured"}`);
      console.log(` LiveKit: ${livekitConfigured() ? "Ready" : "Not configured"}`);
      console.log(" Web Push: Ready");
      console.log("======================================");
      console.log("");
    });
  } catch (err) {
    console.error("Startup error:", err);
    process.exit(1);
  }
}

start();
