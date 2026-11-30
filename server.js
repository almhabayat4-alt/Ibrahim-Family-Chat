const express = require("express");
const http = require("http");
const cors = require("cors");
const jwt = require("jsonwebtoken");
const multer = require("multer");
const { Pool } = require("pg");
const { Server } = require("socket.io");
const cloudinary = require("cloudinary").v2;
const { AccessToken } = require("livekit-server-sdk");
const crypto = require("crypto");
const path = require("path");

const app = express();
const server = http.createServer(app);

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET;
const DATABASE_URL = process.env.DATABASE_URL;

if (!JWT_SECRET || !DATABASE_URL) {
  console.error("Missing JWT_SECRET or DATABASE_URL");
  process.exit(1);
}

const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: process.env.NODE_ENV === "production"
    ? { rejectUnauthorized: false }
    : false
});

app.use(cors({ origin: "*" }));
app.use(express.json({ limit: "2mb" }));
app.use(express.static(path.join(__dirname, "public")));

const io = new Server(server, {
  cors: { origin: "*", methods: ["GET", "POST"] }
});

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 100 * 1024 * 1024 }
});

const onlineUsers = new Map();

function makeToken(user) {
  return jwt.sign(
    { id: user.id, username: user.username },
    JWT_SECRET,
    { expiresIn: "30d" }
  );
}

function auth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ")
    ? header.slice(7)
    : "";

  if (!token) {
    return res.status(401).json({ error: "يلزم تسجيل الدخول" });
  }

  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({
      error: "انتهت الجلسة، سجل الدخول مجدداً"
    });
  }
}

function asyncRoute(fn) {
  return (req, res, next) =>
    Promise.resolve(fn(req, res, next)).catch(next);
}

/* تهيئة قاعدة البيانات مع المحافظة على البيانات */
async function initializeDatabase() {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    await client.query(`
      CREATE EXTENSION IF NOT EXISTS pgcrypto
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        username VARCHAR(30) NOT NULL,
        private_enabled BOOLEAN NOT NULL DEFAULT TRUE,
        avatar TEXT,
        profile_background TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_seen TIMESTAMPTZ
      )
    `);

    await client.query(`
      ALTER TABLE users
      ADD COLUMN IF NOT EXISTS private_enabled BOOLEAN NOT NULL DEFAULT TRUE,
      ADD COLUMN IF NOT EXISTS avatar TEXT,
      ADD COLUMN IF NOT EXISTS profile_background TEXT,
      ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW(),
      ADD COLUMN IF NOT EXISTS last_seen TIMESTAMPTZ
    `);

    await client.query(`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = current_schema()
          AND table_name = 'users'
          AND column_name = 'password'
        ) THEN
          ALTER TABLE users ALTER COLUMN password DROP NOT NULL;
        END IF;
      END $$;
    `);

    await client.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower_idx
      ON users (LOWER(username))
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS friendships (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        requester_id UUID NOT NULL,
        addressee_id UUID NOT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'pending',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    await client.query(`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = current_schema()
          AND table_name = 'friendships'
          AND column_name = 'sender'
        ) AND NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = current_schema()
          AND table_name = 'friendships'
          AND column_name = 'requester_id'
        ) THEN
          ALTER TABLE friendships RENAME COLUMN sender TO requester_id;
        END IF;

        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = current_schema()
          AND table_name = 'friendships'
          AND column_name = 'receiver'
        ) AND NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = current_schema()
          AND table_name = 'friendships'
          AND column_name = 'addressee_id'
        ) THEN
          ALTER TABLE friendships RENAME COLUMN receiver TO addressee_id;
        END IF;
      END $$;
    `);

    await client.query(`
      ALTER TABLE friendships
      ADD COLUMN IF NOT EXISTS requester_id UUID,
      ADD COLUMN IF NOT EXISTS addressee_id UUID,
      ADD COLUMN IF NOT EXISTS status VARCHAR(20) DEFAULT 'pending',
      ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW()
    `);

    await client.query(`
      DO $$
      BEGIN
        IF (
          SELECT data_type FROM information_schema.columns
          WHERE table_schema = current_schema()
          AND table_name = 'friendships'
          AND column_name = 'id'
        ) = 'uuid' THEN
          ALTER TABLE friendships
          ALTER COLUMN id SET DEFAULT gen_random_uuid();
        END IF;
      END $$;
    `);

    await client.query(`
      CREATE INDEX IF NOT EXISTS friendships_pair_idx
      ON friendships(requester_id, addressee_id)
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS blocks (
        blocker_id UUID NOT NULL,
        blocked_id UUID NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (blocker_id, blocked_id)
      )
    `);

    await client.query(`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = current_schema()
          AND table_name = 'blocks'
          AND column_name = 'blocker'
        ) AND NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = current_schema()
          AND table_name = 'blocks'
          AND column_name = 'blocker_id'
        ) THEN
          ALTER TABLE blocks RENAME COLUMN blocker TO blocker_id;
        END IF;

        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = current_schema()
          AND table_name = 'blocks'
          AND column_name = 'blocked'
        ) AND NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = current_schema()
          AND table_name = 'blocks'
          AND column_name = 'blocked_id'
        ) THEN
          ALTER TABLE blocks RENAME COLUMN blocked TO blocked_id;
        END IF;
      END $$;
    `);

    await client.query(`
      ALTER TABLE blocks
      ADD COLUMN IF NOT EXISTS blocker_id UUID,
      ADD COLUMN IF NOT EXISTS blocked_id UUID,
      ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW()
    `);

    await client.query(`
      CREATE INDEX IF NOT EXISTS blocks_pair_idx
      ON blocks(blocker_id, blocked_id)
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS messages (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        sender_id UUID NOT NULL,
        receiver_id UUID,
        message TEXT,
        media_url TEXT,
        media_public_id TEXT,
        media_type VARCHAR(30),
        room VARCHAR(50) NOT NULL DEFAULT 'general',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    await client.query(`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = current_schema()
          AND table_name = 'messages'
          AND column_name = 'sender'
        ) AND NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = current_schema()
          AND table_name = 'messages'
          AND column_name = 'sender_id'
        ) THEN
          ALTER TABLE messages RENAME COLUMN sender TO sender_id;
        END IF;

        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = current_schema()
          AND table_name = 'messages'
          AND column_name = 'receiver'
        ) AND NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = current_schema()
          AND table_name = 'messages'
          AND column_name = 'receiver_id'
        ) THEN
          ALTER TABLE messages RENAME COLUMN receiver TO receiver_id;
        END IF;

        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = current_schema()
          AND table_name = 'messages'
          AND column_name = 'file_url'
        ) AND NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = current_schema()
          AND table_name = 'messages'
          AND column_name = 'media_url'
        ) THEN
          ALTER TABLE messages RENAME COLUMN file_url TO media_url;
        END IF;
      END $$;
    `);

    await client.query(`
      ALTER TABLE messages
      ADD COLUMN IF NOT EXISTS sender_id UUID,
      ADD COLUMN IF NOT EXISTS receiver_id UUID,
      ADD COLUMN IF NOT EXISTS message TEXT,
      ADD COLUMN IF NOT EXISTS media_url TEXT,
      ADD COLUMN IF NOT EXISTS media_public_id TEXT,
      ADD COLUMN IF NOT EXISTS media_type VARCHAR(30),
      ADD COLUMN IF NOT EXISTS room VARCHAR(50) DEFAULT 'general',
      ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW()
    `);

    await client.query(`
      DO $$
      BEGIN
        IF (
          SELECT data_type FROM information_schema.columns
          WHERE table_schema = current_schema()
          AND table_name = 'messages'
          AND column_name = 'id'
        ) = 'uuid' THEN
          ALTER TABLE messages
          ALTER COLUMN id SET DEFAULT gen_random_uuid();
        END IF;
      END $$;
    `);

    await client.query(`
      CREATE INDEX IF NOT EXISTS messages_room_created_idx
      ON messages(room, created_at)
    `);

    await client.query(`
      CREATE INDEX IF NOT EXISTS messages_private_idx
      ON messages(sender_id, receiver_id, created_at)
    `);

    await client.query("COMMIT");
    console.log("Database migration completed successfully");

  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function areFriends(userA, userB) {
  const result = await pool.query(
    `SELECT 1 FROM friendships
     WHERE status = 'accepted'
     AND (
       (requester_id = $1 AND addressee_id = $2)
       OR
       (requester_id = $2 AND addressee_id = $1)
     )
     LIMIT 1`,
    [userA, userB]
  );

  return result.rowCount > 0;
}

async function isBlocked(userA, userB) {
  const result = await pool.query(
    `SELECT 1 FROM blocks
     WHERE (blocker_id = $1 AND blocked_id = $2)
        OR (blocker_id = $2 AND blocked_id = $1)
     LIMIT 1`,
    [userA, userB]
  );

  return result.rowCount > 0;
}

async function getUser(userId) {
  const result = await pool.query(
    `SELECT id, username, private_enabled, avatar,
            profile_background, created_at, last_seen
     FROM users WHERE id = $1`,
    [userId]
  );

  return result.rows[0] || null;
}

function publicMessage(row) {
  return {
    id: row.id,
    senderId: row.sender_id,
    senderName: row.sender_name,
    receiverId: row.receiver_id,
    message: row.message,
    mediaUrl: row.media_url,
    mediaType: row.media_type,
    room: row.room,
    createdAt: row.created_at
  };
}

/* عرض واجهة التطبيق */
app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"), error => {
    if (error && !res.headersSent) {
      res.status(404).send("لم يتم العثور على public/index.html");
    }
  });
});

app.get("/api/health", (req, res) => {
  res.json({ status: "ok" });
});

/* تسجيل الدخول بالاسم فقط */
app.post("/api/join", asyncRoute(async (req, res) => {
  const username = String(req.body.username || "").trim();

  if (username.length < 3 || username.length > 24) {
    return res.status(400).json({
      error: "الاسم يجب أن يكون من 3 إلى 24 حرفاً"
    });
  }

  if (!/^[\p{L}\p{N}_ ]+$/u.test(username)) {
    return res.status(400).json({
      error: "استخدم الحروف والأرقام فقط في الاسم"
    });
  }

  const suppliedToken = String(req.body.token || "");

  if (suppliedToken) {
    try {
      const decoded = jwt.verify(suppliedToken, JWT_SECRET);
      const existingUser = await getUser(decoded.id);

      if (
        existingUser &&
        existingUser.username.toLowerCase() === username.toLowerCase()
      ) {
        return res.json({
          token: suppliedToken,
          user: existingUser
        });
      }
    } catch {
      // جلسة غير صالحة، نتحقق من الاسم.
    }
  }

  const existing = await pool.query(
    "SELECT id FROM users WHERE LOWER(username) = LOWER($1)",
    [username]
  );

  if (existing.rowCount > 0) {
    return res.status(409).json({
      error: "هذا الاسم موجود بالفعل، اختر اسماً آخر"
    });
  }

  const id = crypto.randomUUID();

  const created = await pool.query(
    `INSERT INTO users (id, username)
     VALUES ($1, $2)
     RETURNING id, username, private_enabled, avatar,
               profile_background, created_at, last_seen`,
    [id, username]
  );

  const user = created.rows[0];

  res.status(201).json({
    token: makeToken(user),
    user
  });
}));

app.get("/api/me", auth, asyncRoute(async (req, res) => {
  const user = await getUser(req.user.id);

  if (!user) {
    return res.status(404).json({ error: "الحساب غير موجود" });
  }

  res.json(user);
}));

/* قائمة الأعضاء */
app.get("/api/members", auth, asyncRoute(async (req, res) => {
  const result = await pool.query(
    `SELECT id, username, private_enabled, avatar,
            profile_background, last_seen
     FROM users
     WHERE id <> $1
     ORDER BY username`,
    [req.user.id]
  );

  res.json(result.rows.map(user => ({
    ...user,
    online: onlineUsers.has(user.id)
  })));
}));

/* إعدادات الخصوصية */
app.patch("/api/privacy", auth, asyncRoute(async (req, res) => {
  const enabled = req.body.privateEnabled;

  if (typeof enabled !== "boolean") {
    return res.status(400).json({ error: "قيمة غير صحيحة" });
  }

  await pool.query(
    "UPDATE users SET private_enabled = $1 WHERE id = $2",
    [enabled, req.user.id]
  );

  res.json({ success: true, privateEnabled: enabled });
}));

/* تحديث الملف الشخصي */
app.patch("/api/profile", auth, asyncRoute(async (req, res) => {
  const avatar = req.body.avatar;
  const background = req.body.background;

  if (
    avatar !== undefined &&
    avatar !== null &&
    typeof avatar !== "string"
  ) {
    return res.status(400).json({ error: "صورة الملف غير صحيحة" });
  }

  if (
    background !== undefined &&
    background !== null &&
    typeof background !== "string"
  ) {
    return res.status(400).json({ error: "الخلفية غير صحيحة" });
  }

  const result = await pool.query(
    `UPDATE users
     SET avatar = COALESCE($1, avatar),
         profile_background = COALESCE($2, profile_background)
     WHERE id = $3
     RETURNING id, username, private_enabled, avatar, profile_background`,
    [
      avatar === undefined ? null : avatar,
      background === undefined ? null : background,
      req.user.id
    ]
  );

  res.json(result.rows[0]);
}));

app.delete("/api/profile/:field", auth, asyncRoute(async (req, res) => {
  const field = req.params.field;

  if (field !== "avatar" && field !== "background") {
    return res.status(400).json({ error: "طلب غير صحيح" });
  }

  const column = field === "avatar" ? "avatar" : "profile_background";

  await pool.query(
    `UPDATE users SET ${column} = NULL WHERE id = $1`,
    [req.user.id]
  );

  res.json({ success: true });
}));

/* إرسال طلب صداقة */
app.post("/api/friends/request", auth, asyncRoute(async (req, res) => {
  const targetId = String(req.body.userId || "");

  if (!targetId || targetId === req.user.id) {
    return res.status(400).json({ error: "عضو غير صحيح" });
  }

  const target = await getUser(targetId);

  if (!target) {
    return res.status(404).json({ error: "العضو غير موجود" });
  }

  if (await isBlocked(req.user.id, targetId)) {
    return res.status(403).json({
      error: "لا يمكن إرسال طلب لهذا العضو"
    });
  }

  const existing = await pool.query(
    `SELECT * FROM friendships
     WHERE (requester_id = $1 AND addressee_id = $2)
        OR (requester_id = $2 AND addressee_id = $1)
     LIMIT 1`,
    [req.user.id, targetId]
  );

  if (existing.rowCount) {
    const friendship = existing.rows[0];

    if (friendship.status === "accepted") {
      return res.status(409).json({
        error: "أنتم أصدقاء بالفعل"
      });
    }

    if (
      friendship.requester_id === targetId &&
      friendship.addressee_id === req.user.id
    ) {
      await pool.query(
        "UPDATE friendships SET status = 'accepted' WHERE id = $1",
        [friendship.id]
      );

      return res.json({ success: true, status: "accepted" });
    }

    return res.status(409).json({
      error: "طلب الصداقة موجود بالفعل"
    });
  }

  await pool.query(
    `INSERT INTO friendships (requester_id, addressee_id)
     VALUES ($1, $2)`,
    [req.user.id, targetId]
  );

  io.to(`user:${targetId}`).emit("friends:request", {
    from: req.user.id,
    username: req.user.username
  });

  res.json({ success: true, status: "pending" });
}));

/* طلبات الصداقة الواردة */
app.get("/api/friends/requests", auth, asyncRoute(async (req, res) => {
  const result = await pool.query(
    `SELECT f.id, f.requester_id, f.created_at,
            u.username, u.avatar
     FROM friendships f
     JOIN users u ON u.id = f.requester_id
     WHERE f.addressee_id = $1 AND f.status = 'pending'
     ORDER BY f.created_at DESC`,
    [req.user.id]
  );

  res.json(result.rows);
}));

/* قبول أو رفض طلب الصداقة */
app.post("/api/friends/respond", auth, asyncRoute(async (req, res) => {
  const requestId = String(req.body.requestId || "");
  const accept = req.body.accept === true;

  if (!requestId) {
    return res.status(400).json({ error: "معرف الطلب غير صحيح" });
  }

  const result = await pool.query(
    `SELECT * FROM friendships
     WHERE id = $1 AND addressee_id = $2 AND status = 'pending'`,
    [requestId, req.user.id]
  );

  if (!result.rowCount) {
    return res.status(404).json({ error: "الطلب غير موجود" });
  }

  if (accept) {
    await pool.query(
      "UPDATE friendships SET status = 'accepted' WHERE id = $1",
      [requestId]
    );
  } else {
    await pool.query(
      "DELETE FROM friendships WHERE id = $1",
      [requestId]
    );
  }

  res.json({ success: true });
}));

/* قائمة الأصدقاء */
app.get("/api/friends", auth, asyncRoute(async (req, res) => {
  const result = await pool.query(
    `SELECT u.id, u.username, u.avatar, u.private_enabled, u.last_seen
     FROM friendships f
     JOIN users u
       ON u.id = CASE
         WHEN f.requester_id = $1 THEN f.addressee_id
         ELSE f.requester_id
       END
     WHERE (f.requester_id = $1 OR f.addressee_id = $1)
       AND f.status = 'accepted'
     ORDER BY u.username`,
    [req.user.id]
  );

  res.json(result.rows.map(user => ({
    ...user,
    online: onlineUsers.has(user.id)
  })));
}));

/* حظر عضو */
app.post("/api/block", auth, asyncRoute(async (req, res) => {
  const targetId = String(req.body.userId || "");

  if (!targetId || targetId === req.user.id) {
    return res.status(400).json({ error: "عضو غير صحيح" });
  }

  await pool.query(
    `INSERT INTO blocks (blocker_id, blocked_id)
     VALUES ($1, $2)
     ON CONFLICT DO NOTHING`,
    [req.user.id, targetId]
  );

  res.json({ success: true });
}));

app.delete("/api/block/:userId", auth, asyncRoute(async (req, res) => {
  await pool.query(
    "DELETE FROM blocks WHERE blocker_id = $1 AND blocked_id = $2",
    [req.user.id, req.params.userId]
  );

  res.json({ success: true });
}));

/* رسائل الدردشة العامة */
app.get("/api/room-messages", auth, asyncRoute(async (req, res) => {
  const result = await pool.query(
    `SELECT m.*, u.username AS sender_name
     FROM messages m
     JOIN users u ON u.id = m.sender_id
     WHERE m.room = 'general'
       AND m.receiver_id IS NULL
       AND m.created_at > NOW() - INTERVAL '24 hours'
     ORDER BY m.created_at DESC
     LIMIT 100`
  );

  res.json(result.rows.reverse().map(publicMessage));
}));

/* سجل الرسائل الخاصة */
app.get("/api/messages/:userId", auth, asyncRoute(async (req, res) => {
  const otherId = req.params.userId;

  if (!(await areFriends(req.user.id, otherId))) {
    return res.status(403).json({
      error: "الرسائل الخاصة للأصدقاء فقط"
    });
  }

  const result = await pool.query(
    `SELECT m.*, u.username AS sender_name
     FROM messages m
     JOIN users u ON u.id = m.sender_id
     WHERE
       (m.sender_id = $1 AND m.receiver_id = $2)
       OR
       (m.sender_id = $2 AND m.receiver_id = $1)
     ORDER BY m.created_at ASC
     LIMIT 500`,
    [req.user.id, otherId]
  );

  res.json(result.rows.map(publicMessage));
}));

/* رفع الصور والفيديوهات */
app.post(
  "/api/upload",
  auth,
  upload.single("file"),
  asyncRoute(async (req, res) => {
    if (
      !process.env.CLOUDINARY_CLOUD_NAME ||
      !process.env.CLOUDINARY_API_KEY ||
      !process.env.CLOUDINARY_API_SECRET
    ) {
      return res.status(503).json({
        error: "خدمة حفظ الصور والفيديوهات غير مربوطة بعد"
      });
    }

    if (!req.file) {
      return res.status(400).json({ error: "اختر ملفاً أولاً" });
    }

    const isImage = req.file.mimetype.startsWith("image/");
    const isVideo = req.file.mimetype.startsWith("video/");

    if (!isImage && !isVideo) {
      return res.status(400).json({
        error: "المسموح به الصور والفيديوهات فقط"
      });
    }

    const visibility = req.body.visibility === "private"
      ? "private"
      : req.body.visibility === "profile"
        ? "profile"
        : "public";

    const folder = visibility === "private"
      ? "ibrahim-family/private"
      : visibility === "profile"
        ? "ibrahim-family/profiles"
        : "ibrahim-family/public";

    const result = await new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        { folder, resource_type: "auto" },
        (error, uploaded) => {
          if (error) reject(error);
          else resolve(uploaded);
        }
      );

      stream.end(req.file.buffer);
    });

    res.json({
      success: true,
      url: result.secure_url,
      publicId: result.public_id,
      type: isImage ? "image" : "video"
    });
  })
);

/* رمز مكالمة LiveKit الفردية */
app.post("/api/calls/token", auth, asyncRoute(async (req, res) => {
  const peerId = String(req.body.peerId || "");

  if (!peerId || peerId === req.user.id) {
    return res.status(400).json({ error: "المستلم غير صحيح" });
  }

  if (
    !process.env.LIVEKIT_URL ||
    !process.env.LIVEKIT_API_KEY ||
    !process.env.LIVEKIT_API_SECRET
  ) {
    return res.status(503).json({
      error: "إعدادات LiveKit غير مكتملة في Render"
    });
  }

  if (!(await areFriends(req.user.id, peerId))) {
    return res.status(403).json({
      error: "المكالمات للأصدقاء فقط"
    });
  }

  const peer = await getUser(peerId);

  if (!peer) {
    return res.status(404).json({ error: "العضو غير موجود" });
  }

  const ids = [req.user.id, peerId].sort();
  const roomName = `family-call-${ids[0]}-${ids[1]}`;

  const accessToken = new AccessToken(
    process.env.LIVEKIT_API_KEY,
    process.env.LIVEKIT_API_SECRET,
    {
      identity: req.user.id,
      name: req.user.username,
      ttl: "1h"
    }
  );

  accessToken.addGrant({
    roomJoin: true,
    room: roomName,
    canPublish: true,
    canSubscribe: true
  });

  res.json({
    serverUrl: process.env.LIVEKIT_URL,
    token: await accessToken.toJwt(),
    roomName
  });
}));

/* رمز دخول المجلس الصوتي الجماعي العام */
app.post("/api/voice/room-token", auth, asyncRoute(async (req, res) => {
  if (
    !process.env.LIVEKIT_URL ||
    !process.env.LIVEKIT_API_KEY ||
    !process.env.LIVEKIT_API_SECRET
  ) {
    return res.status(503).json({
      error: "إعدادات LiveKit غير مكتملة في Render"
    });
  }

  const user = await getUser(req.user.id);

  if (!user) {
    return res.status(404).json({ error: "المستخدم غير موجود" });
  }

  const roomName = "family-general";

  const accessToken = new AccessToken(
    process.env.LIVEKIT_API_KEY,
    process.env.LIVEKIT_API_SECRET,
    {
      identity: user.id,
      name: user.username,
      ttl: "1h"
    }
  );

  accessToken.addGrant({
    roomJoin: true,
    room: roomName,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true
  });

  res.json({
    success: true,
    serverUrl: process.env.LIVEKIT_URL,
    token: await accessToken.toJwt(),
    roomName
  });
}));

/* التحقق من جلسة Socket.IO */
io.use((socket, next) => {
  try {
    const token = socket.handshake.auth?.token;

    if (!token) {
      return next(new Error("يلزم تسجيل الدخول"));
    }

    socket.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    next(new Error("جلسة غير صالحة"));
  }
});

io.on("connection", async (socket) => {
  try {
    const userId = socket.user.id;
    const user = await getUser(userId);

    if (!user) {
      socket.disconnect(true);
      return;
    }

    socket.join("family:general");
    socket.join(`user:${userId}`);

    onlineUsers.set(userId, socket.id);

    await pool.query(
      "UPDATE users SET last_seen = NOW() WHERE id = $1",
      [userId]
    );

    io.emit("members:online", {
      userId,
      online: true
    });

    /* إرسال رسالة عامة */
    socket.on("family:message", async (data, callback) => {
      try {
        const message = String(data?.message || "").trim();
        const mediaUrl = data?.mediaUrl || null;
        const mediaPublicId = data?.mediaPublicId || null;
        const mediaType = data?.mediaType || null;

        if (!message && !mediaUrl) {
          return callback?.({ error: "الرسالة فارغة" });
        }

        const saved = await pool.query(
          `INSERT INTO messages
           (sender_id, message, media_url, media_public_id, media_type, room)
           VALUES ($1, $2, $3, $4, $5, 'general')
           RETURNING *`,
          [userId, message || null, mediaUrl, mediaPublicId, mediaType]
        );

        const output = {
          ...publicMessage({
            ...saved.rows[0],
            sender_name: user.username
          }),
          senderAvatar: user.avatar
        };

        io.to("family:general").emit("family:new-message", output);
        callback?.({ success: true, message: output });

      } catch (error) {
        console.error("family:message", error);
        callback?.({ error: "تعذر إرسال الرسالة" });
      }
    });

    /* الرسائل الخاصة */
    socket.on("private:message", async (data, callback) => {
      try {
        const receiverId = String(data?.receiverId || "");
        const message = String(data?.message || "").trim();
        const mediaUrl = data?.mediaUrl || null;
        const mediaPublicId = data?.mediaPublicId || null;
        const mediaType = data?.mediaType || null;

        if (!receiverId || (!message && !mediaUrl)) {
          return callback?.({
            error: "بيانات الرسالة غير مكتملة"
          });
        }

        if (!(await areFriends(userId, receiverId))) {
          return callback?.({
            error: "يمكنك مراسلة أصدقائك فقط"
          });
        }

        if (await isBlocked(userId, receiverId)) {
          return callback?.({
            error: "لا يمكن إرسال الرسالة لهذا العضو"
          });
        }

        const receiver = await getUser(receiverId);

        if (!receiver || !receiver.private_enabled) {
          return callback?.({
            error: "الرسائل الخاصة لهذا العضو مغلقة"
          });
        }

        const saved = await pool.query(
          `INSERT INTO messages
           (sender_id, receiver_id, message, media_url,
            media_public_id, media_type, room)
           VALUES ($1, $2, $3, $4, $5, $6, 'private')
           RETURNING *`,
          [
            userId,
            receiverId,
            message || null,
            mediaUrl,
            mediaPublicId,
            mediaType
          ]
        );

        const output = publicMessage({
          ...saved.rows[0],
          sender_name: user.username
        });

        io.to(`user:${receiverId}`).emit("private:new-message", output);
        io.to(`user:${userId}`).emit("private:new-message", output);

        callback?.({ success: true, message: output });

      } catch (error) {
        console.error("private:message", error);
        callback?.({ error: "تعذر إرسال الرسالة الخاصة" });
      }
    });

    socket.on("typing", (data) => {
      const receiverId = String(data?.receiverId || "");
      if (!receiverId) return;

      io.to(`user:${receiverId}`).emit("typing", {
        userId,
        username: user.username
      });
    });

    /* دعوة مكالمة فردية */
    socket.on("call:invite", async (data, callback) => {
      try {
        const receiverId = String(data?.receiverId || "");
        const callType = data?.callType === "video" ? "video" : "audio";

        if (!receiverId || receiverId === userId) {
          return callback?.({ error: "المستلم غير صحيح" });
        }

        if (!(await areFriends(userId, receiverId))) {
          return callback?.({ error: "المكالمات للأصدقاء فقط" });
        }

        if (await isBlocked(userId, receiverId)) {
          return callback?.({
            error: "لا يمكن الاتصال بهذا العضو"
          });
        }

        const receiver = await getUser(receiverId);

        if (!receiver || !onlineUsers.has(receiverId)) {
          return callback?.({
            error: "العضو غير متصل حالياً"
          });
        }

        const ids = [userId, receiverId].sort();
        const roomName = `family-call-${ids[0]}-${ids[1]}`;

        io.to(`user:${receiverId}`).emit("call:incoming", {
          callerId: userId,
          callerName: user.username,
          callerAvatar: user.avatar,
          callType,
          roomName
        });

        callback?.({ success: true });

      } catch (error) {
        console.error("call:invite", error);
        callback?.({ error: "تعذر إرسال طلب الاتصال" });
      }
    });

    socket.on("call:accept", (data) => {
      if (data?.callerId) {
        io.to(`user:${data.callerId}`).emit("call:accepted", {
          userId,
          username: user.username
        });
      }
    });

    socket.on("call:reject", (data) => {
      if (data?.callerId) {
        io.to(`user:${data.callerId}`).emit("call:rejected", {
          userId,
          username: user.username
        });
      }
    });

    socket.on("call:end", (data) => {
      if (data?.peerId) {
        io.to(`user:${data.peerId}`).emit("call:ended", {
          userId
        });
      }
    });

    socket.on("disconnect", async () => {
      try {
        if (onlineUsers.get(userId) === socket.id) {
          onlineUsers.delete(userId);

          await pool.query(
            "UPDATE users SET last_seen = NOW() WHERE id = $1",
            [userId]
          );

          io.emit("members:online", {
            userId,
            online: false
          });
        }
      } catch (error) {
        console.error("Disconnect error:", error);
      }
    });

  } catch (error) {
    console.error("Socket connection error:", error);
    socket.disconnect(true);
  }
});

/* حذف رسائل الدردشة العامة الأقدم من 24 ساعة */
async function cleanOldPublicMessages() {
  try {
    const oldMessages = await pool.query(
      `DELETE FROM messages
       WHERE room = 'general'
         AND receiver_id IS NULL
         AND created_at < NOW() - INTERVAL '24 hours'
       RETURNING media_public_id`
    );

    for (const row of oldMessages.rows) {
      if (row.media_public_id && process.env.CLOUDINARY_API_KEY) {
        try {
          await cloudinary.uploader.destroy(row.media_public_id, {
            resource_type: "auto",
            invalidate: true
          });
        } catch (error) {
          console.error("Media cleanup error:", error.message);
        }
      }
    }

    if (oldMessages.rowCount) {
      console.log(
        `Deleted ${oldMessages.rowCount} old public messages`
      );
    }

  } catch (error) {
    console.error("Message cleanup error:", error);
  }
}

/* معالجة الأخطاء */
app.use((error, req, res, next) => {
  console.error(error);

  if (error instanceof multer.MulterError) {
    return res.status(400).json({
      error: "حجم الملف أكبر من المسموح أو الملف غير صالح"
    });
  }

  res.status(500).json({
    error: "حدث خطأ في الخادم"
  });
});

/* تشغيل الخادم */
initializeDatabase()
  .then(async () => {
    await cleanOldPublicMessages();

    setInterval(cleanOldPublicMessages, 5 * 60 * 1000);

    server.listen(PORT, "0.0.0.0", () => {
      console.log(`Ibrahim Family Chat running on port ${PORT}`);
    });
  })
  .catch(error => {
    console.error("Database initialization failed:", error);
    process.exit(1);
  });
