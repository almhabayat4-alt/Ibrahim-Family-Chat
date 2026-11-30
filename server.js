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

app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true }));

// ============================================================
// SOCKET.IO
// ============================================================

const io = new Server(server, {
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

const asId = (value) => Number(value);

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
    avatar: user.avatar || null,
    background: user.background || null,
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

async function areFriends(a, b) {
  const result = await pool.query(
    `SELECT 1 FROM friendships
     WHERE user_id = $1 AND friend_id = $2`,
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
  return `private-${[Number(userA), Number(userB)]
    .sort((a, b) => a - b)
    .join("-")}`;
}

// ============================================================
// DATABASE INITIALIZATION & MIGRATIONS
// ============================================================

async function initDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      username VARCHAR(24) NOT NULL UNIQUE,
      password_hash TEXT,
      avatar TEXT,
      background TEXT,
      private_enabled BOOLEAN NOT NULL DEFAULT TRUE,
      allow_messages BOOLEAN NOT NULL DEFAULT TRUE,
      message_privacy VARCHAR(20) NOT NULL DEFAULT 'friends',
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS friendships (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      friend_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (user_id, friend_id)
    );

    CREATE TABLE IF NOT EXISTS friend_requests (
      id SERIAL PRIMARY KEY,
      requester_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      receiver_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status VARCHAR(20) NOT NULL DEFAULT 'pending',
      created_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE (requester_id, receiver_id)
    );

    CREATE TABLE IF NOT EXISTS blocks (
      blocker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (blocker_id, blocked_id)
    );

    CREATE TABLE IF NOT EXISTS messages (
      id SERIAL PRIMARY KEY,
      sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      receiver_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      message TEXT,
      media_url TEXT,
      media_public_id TEXT,
      media_type VARCHAR(20),
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS messages_created_idx
      ON messages(created_at DESC);

    CREATE INDEX IF NOT EXISTS messages_sender_idx
      ON messages(sender_id);

    CREATE INDEX IF NOT EXISTS messages_receiver_idx
      ON messages(receiver_id);

    CREATE INDEX IF NOT EXISTS requests_receiver_idx
      ON friend_requests(receiver_id, status);

    CREATE INDEX IF NOT EXISTS friends_user_idx
      ON friendships(user_id);
  `);

  // Migrate older versions of tables safely
  await pool.query(`
    ALTER TABLE users
      ADD COLUMN IF NOT EXISTS password_hash TEXT,
      ADD COLUMN IF NOT EXISTS avatar TEXT,
      ADD COLUMN IF NOT EXISTS background TEXT,
      ADD COLUMN IF NOT EXISTS private_enabled BOOLEAN DEFAULT TRUE,
      ADD COLUMN IF NOT EXISTS allow_messages BOOLEAN DEFAULT TRUE,
      ADD COLUMN IF NOT EXISTS message_privacy VARCHAR(20) DEFAULT 'friends';

    ALTER TABLE messages
      ADD COLUMN IF NOT EXISTS media_url TEXT,
      ADD COLUMN IF NOT EXISTS media_public_id TEXT,
      ADD COLUMN IF NOT EXISTS media_type VARCHAR(20);
  `);

  console.log("Database initialized/migrated.");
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
  return onlineUsers.has(Number(userId));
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

io.on("connection", (socket) => {
  const user = socket.user;
  const userId = Number(user.id);

  markOnline(userId, socket.id);

  socket.join(`user:${userId}`);
  socket.join("family:general");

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
         (sender_id, receiver_id, message, media_url, media_public_id, media_type)
         VALUES ($1, NULL, $2, $3, $4, $5)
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
      const receiverId = Number(payload.receiverId);
      const message = normalizeMessage(payload.message);
      const mediaUrl = payload.mediaUrl || null;
      const mediaPublicId = payload.mediaPublicId || null;
      const mediaType = payload.mediaType || null;

      if (!receiverId || receiverId === userId) {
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
    const receiverId = Number(payload.receiverId);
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
      const receiverId = Number(payload.receiverId);
      const callType = payload.callType === "video" ? "video" : "audio";

      if (!receiverId || receiverId === userId) {
        return callback?.({ success: false, error: "مستخدم غير صالح" });
      }

      if (!(await areFriends(userId, receiverId))) {
        return callback?.({ success: false, error: "المكالمات للأصدقاء فقط" });
      }

      if (await isBlocked(userId, receiverId)) {
        return callback?.({ success: false, error: "الاتصال غير متاح" });
      }

      const roomName = callRoomName(userId, receiverId);

      io.to(`user:${receiverId}`).emit("call:incoming", {
        callerId: userId,
        callerName: user.username,
        callerAvatar: user.avatar || null,
        callType,
        roomName,
      });

      callback?.({ success: true, roomName });
    } catch (err) {
      console.error("Call invite:", err.message);
      callback?.({ success: false, error: "تعذر بدء المكالمة" });
    }
  });

  socket.on("call:accept", (payload = {}) => {
    const callerId = Number(payload.callerId);
    if (!callerId) return;

    io.to(`user:${callerId}`).emit("call:accepted", { userId });
    io.to(`user:${userId}`).emit("call:accepted", { userId: callerId });
  });

  socket.on("call:reject", (payload = {}) => {
    const callerId = Number(payload.callerId);
    if (!callerId) return;

    io.to(`user:${callerId}`).emit("call:rejected", { userId });
  });

  socket.on("call:end", (payload = {}) => {
    const peerId = Number(payload.peerId);
    if (!peerId) return;

    io.to(`user:${peerId}`).emit("call:ended", { userId });
  });

  // ----------------------------------------------------------
  // DISCONNECT
  // ----------------------------------------------------------

  socket.on("disconnect", () => {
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

app.post("/api/join", async (req, res) => {
  try {
    const username = String(req.body.username || "").trim();

    if (!validUsername(username)) {
      return res.status(400).json({
        error: "الاسم يجب أن يكون 3 إلى 24 حرفًا ويحتوي على حروف أو أرقام",
      });
    }

    // Existing account: valid token must be supplied
    if (req.body.token) {
      try {
        const decoded = jwt.verify(req.body.token, JWT_SECRET);
        const existing = await getUserById(decoded.userId);

        if (
          existing &&
          existing.username.toLowerCase() === username.toLowerCase()
        ) {
          return res.json({
            success: true,
            token: req.body.token,
            user: safeUser(existing),
          });
        }
      } catch {
        // Invalid token; continue
      }
    }

    const existing = await getUserByName(username);

    if (existing) {
      return res.status(409).json({
        error: "الاسم مستخدم. استخدم جلسة حسابك السابقة.",
      });
    }

    const result = await pool.query(
      `INSERT INTO users(username)
       VALUES($1)
       RETURNING *`,
      [username]
    );

    const user = result.rows[0];

    res.json({
      success: true,
      token: createToken(user),
      user: safeUser(user),
    });
  } catch (err) {
    console.error("Join:", err.message);
    res.status(500).json({ error: "تعذر تسجيل الدخول" });
  }
});

// ============================================================
// CURRENT USER
// ============================================================

app.get("/api/me", authMiddleware, (req, res) => {
  res.json(safeUser(req.user));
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

    const result = await pool.query(
      `UPDATE users
       SET avatar = CASE
             WHEN $2::boolean THEN $3
             ELSE avatar
           END,
           background = CASE
             WHEN $4::boolean THEN $5
             ELSE background
           END
       WHERE id = $1
       RETURNING *`,
      [
        req.user.id,
        avatar !== undefined,
        avatar ?? null,
        background !== undefined,
        background ?? null,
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
    const targetId = Number(req.body.userId);

    if (!targetId || targetId === req.user.id) {
      return res.status(400).json({ error: "مستخدم غير صالح" });
    }

    const target = await getUserById(targetId);

    if (!target) {
      return res.status(404).json({ error: "المستخدم غير موجود" });
    }

    if (await isBlocked(req.user.id, targetId)) {
      return res.status(403).json({ error: "لا يمكن إرسال طلب لهذا المستخدم" });
    }

    if (await areFriends(req.user.id, targetId)) {
      return res.status(400).json({ error: "أنتم أصدقاء بالفعل" });
    }

    // Check reverse pending request
    const reverse = await pool.query(
      `SELECT * FROM friend_requests
       WHERE requester_id = $1
       AND receiver_id = $2
       AND status = 'pending'`,
      [targetId, req.user.id]
    );

    if (reverse.rowCount) {
      await pool.query(
        `UPDATE friend_requests SET status = 'accepted'
         WHERE id = $1`,
        [reverse.rows[0].id]
      );

      await pool.query(
        `INSERT INTO friendships(user_id, friend_id)
         VALUES ($1,$2),($2,$1)
         ON CONFLICT DO NOTHING`,
        [req.user.id, targetId]
      );

      io.to(`user:${targetId}`).emit("friend:request:response", {
        userId: req.user.id,
        accepted: true,
      });

      return res.json({ success: true, accepted: true });
    }

    const existing = await pool.query(
      `SELECT id FROM friend_requests
       WHERE requester_id = $1
       AND receiver_id = $2
       AND status = 'pending'`,
      [req.user.id, targetId]
    );

    if (existing.rowCount) {
      return res.status(409).json({ error: "الطلب مرسل مسبقًا" });
    }

    const result = await pool.query(
      `INSERT INTO friend_requests(requester_id, receiver_id)
       VALUES ($1,$2)
       RETURNING *`,
      [req.user.id, targetId]
    );

    io.to(`user:${targetId}`).emit("friend:request:new", {
      requestId: result.rows[0].id,
      userId: req.user.id,
      username: req.user.username,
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
      `SELECT
         fr.id,
         fr.requester_id,
         u.username,
         u.avatar,
         fr.created_at
       FROM friend_requests fr
       JOIN users u ON u.id = fr.requester_id
       WHERE fr.receiver_id = $1
       AND fr.status = 'pending'
       ORDER BY fr.created_at DESC`,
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
    const requestId = Number(req.body.requestId);
    const accept = Boolean(req.body.accept);

    const result = await pool.query(
      `SELECT * FROM friend_requests
       WHERE id = $1
       AND receiver_id = $2
       AND status = 'pending'`,
      [requestId, req.user.id]
    );

    if (!result.rowCount) {
      return res.status(404).json({ error: "الطلب غير موجود" });
    }

    const request = result.rows[0];

    if (await isBlocked(req.user.id, request.requester_id)) {
      return res.status(403).json({ error: "لا يمكن قبول هذا الطلب" });
    }

    await pool.query(
      `UPDATE friend_requests
       SET status = $2
       WHERE id = $1`,
      [requestId, accept ? "accepted" : "rejected"]
    );

    if (accept) {
      await pool.query(
        `INSERT INTO friendships(user_id, friend_id)
         VALUES ($1,$2),($2,$1)
         ON CONFLICT DO NOTHING`,
        [req.user.id, request.requester_id]
      );
    }

    io.to(`user:${request.requester_id}`).emit(
      "friend:request:response",
      {
        userId: req.user.id,
        accepted: accept,
      }
    );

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
      `SELECT u.*
       FROM friendships f
       JOIN users u ON u.id = f.friend_id
       WHERE f.user_id = $1
       ORDER BY u.username`,
      [req.user.id]
    );

    res.json(
      result.rows.map(u => ({
        ...safeUser(u),
        online: isOnline(u.id),
      }))
    );
  } catch (err) {
    res.status(500).json({ error: "تعذر تحميل الأصدقاء" });
  }
});

app.delete("/api/friends/:userId", authMiddleware, async (req, res) => {
  try {
    const friendId = Number(req.params.userId);

    await pool.query(
      `DELETE FROM friendships
       WHERE (user_id = $1 AND friend_id = $2)
          OR (user_id = $2 AND friend_id = $1)`,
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
    const targetId = Number(req.body.userId);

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
       WHERE (user_id = $1 AND friend_id = $2)
          OR (user_id = $2 AND friend_id = $1)`,
      [req.user.id, targetId]
    );

    await pool.query(
      `UPDATE friend_requests
       SET status = 'rejected'
       WHERE ((requester_id = $1 AND receiver_id = $2)
          OR (requester_id = $2 AND receiver_id = $1))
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
      [req.user.id, Number(req.params.userId)]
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
    const otherId = Number(req.params.userId);

    if (!otherId || otherId === req.user.id) {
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
    const peerId = Number(req.body.peerId);

    if (!peerId || peerId === req.user.id) {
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
      serverUrl: process.env.LIVEKIT_URL,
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
      serverUrl: process.env.LIVEKIT_URL,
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

// ============================================================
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

async function start() {
  try {
    await initDatabase();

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
      console.log("======================================");
      console.log("");
    });
  } catch (err) {
    console.error("Startup error:", err);
    process.exit(1);
  }
}

start();
