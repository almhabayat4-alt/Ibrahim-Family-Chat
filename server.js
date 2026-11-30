const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const cors = require("cors");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { Pool } = require("pg");
const multer = require("multer");
const crypto = require("crypto");

const app = express();
const server = http.createServer(app);

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET;
const DATABASE_URL = process.env.DATABASE_URL;

if (!JWT_SECRET || !DATABASE_URL) {
  throw new Error("يجب ضبط DATABASE_URL و JWT_SECRET في Render");
}

const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: DATABASE_URL.includes("localhost")
    ? false
    : { rejectUnauthorized: false }
});

app.use(cors());
app.use(express.json({ limit: "2mb" }));

const io = new Server(server, {
  cors: {
    origin: process.env.CLIENT_ORIGIN || "*",
    methods: ["GET", "POST", "PATCH", "DELETE"]
  }
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter(req, file, cb) {
    const allowed = [
      "image/jpeg", "image/png", "image/webp",
      "video/mp4", "video/webm"
    ];
    cb(null, allowed.includes(file.mimetype));
  }
});

function sendError(res, error, status = 500) {
  console.error(error);
  res.status(status).json({
    error: status === 500 ? "حدث خطأ في الخادم" : error
  });
}

function authenticate(req, res, next) {
  try {
    const header = req.headers.authorization || "";
    const token = header.replace(/^Bearer\s+/i, "");
    if (!token) throw new Error("No token");
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: "يلزم تسجيل الدخول مجدداً" });
  }
}

function makeToken(user) {
  return jwt.sign(
    { id: user.id, username: user.username },
    JWT_SECRET,
    { expiresIn: "30d" }
  );
}

function cleanName(value) {
  return String(value || "").trim().replace(/\s+/g, " ");
}

function validName(name) {
  return name.length >= 3 &&
    name.length <= 30 &&
    /^[\p{L}\p{N}_ -]+$/u.test(name);
}

async function initializeDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id UUID PRIMARY KEY,
      username VARCHAR(30) UNIQUE NOT NULL,
      password TEXT NOT NULL,
      private_enabled BOOLEAN DEFAULT TRUE,
      private_mode VARCHAR(20) DEFAULT 'everyone',
      last_seen TIMESTAMPTZ,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS friendships (
      id UUID PRIMARY KEY,
      sender UUID REFERENCES users(id) ON DELETE CASCADE,
      receiver UUID REFERENCES users(id) ON DELETE CASCADE,
      status VARCHAR(20) DEFAULT 'pending',
      UNIQUE(sender, receiver)
    );

    CREATE TABLE IF NOT EXISTS blocks (
      blocker UUID REFERENCES users(id) ON DELETE CASCADE,
      blocked UUID REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY(blocker, blocked)
    );

    CREATE TABLE IF NOT EXISTS messages (
      id UUID PRIMARY KEY,
      sender UUID REFERENCES users(id) ON DELETE CASCADE,
      receiver UUID REFERENCES users(id) ON DELETE CASCADE,
      room VARCHAR(100),
      message TEXT,
      file_url TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    ALTER TABLE users
      ADD COLUMN IF NOT EXISTS profile_background TEXT;

    ALTER TABLE users
      ADD COLUMN IF NOT EXISTS avatar TEXT;

    ALTER TABLE messages
      ADD COLUMN IF NOT EXISTS room VARCHAR(100);

    CREATE INDEX IF NOT EXISTS messages_room_created_idx
      ON messages(room, created_at);

    CREATE INDEX IF NOT EXISTS messages_sender_receiver_idx
      ON messages(sender, receiver, created_at);
  `);

  // فهرس يمنع تكرار الأسماء باختلاف حالة الأحرف،
  // إذا لم تكن هناك أسماء مكررة قديمة في قاعدة البيانات.
  const duplicates = await pool.query(`
    SELECT LOWER(TRIM(username)) AS name, COUNT(*)
    FROM users
    GROUP BY LOWER(TRIM(username))
    HAVING COUNT(*) > 1
  `);

  if (duplicates.rowCount === 0) {
    await pool.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower_unique
      ON users (LOWER(TRIM(username)))
    `);
  } else {
    console.warn("توجد أسماء قديمة متكررة؛ لم يتم إنشاء فهرس الأسماء.");
  }

  console.log("Database initialized");
}

// فحص الخادم
app.get("/", (req, res) => {
  res.json({
    name: "Ibrahim Family Chat",
    status: "online"
  });
});

app.get("/api/health", async (req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ status: "ok", database: "connected" });
  } catch {
    res.status(500).json({ status: "error", database: "disconnected" });
  }
});

// الدخول بالاسم فقط
app.post("/api/join", async (req, res) => {
  const username = cleanName(req.body.username);

  if (!validName(username)) {
    return res.status(400).json({
      error: "الاسم يجب أن يكون من 3 إلى 30 حرفاً أو رقماً"
    });
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    // يمنع عمليتي تسجيل متزامنتين بالاسم نفسه.
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext($1))",
      [username.toLowerCase()]
    );

    const existing = await client.query(
      `SELECT id, username FROM users
       WHERE LOWER(TRIM(username)) = LOWER(TRIM($1))
       LIMIT 1`,
      [username]
    );

    if (existing.rowCount) {
      await client.query("ROLLBACK");
      return res.status(409).json({
        error: "هذا الاسم موجود بالفعل، اختر اسماً آخر"
      });
    }

    const id = crypto.randomUUID();

    // كلمة عشوائية داخلية للتوافق مع جدول الحسابات القديم.
    const randomPassword = crypto.randomBytes(32).toString("hex");
    const passwordHash = await bcrypt.hash(randomPassword, 10);

    const inserted = await client.query(
      `INSERT INTO users(id, username, password)
       VALUES($1, $2, $3)
       RETURNING id, username`,
      [id, username, passwordHash]
    );

    await client.query("COMMIT");

    const user = inserted.rows[0];

    res.json({
      token: makeToken(user),
      id: user.id,
      username: user.username
    });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    if (error.code === "23505") {
      return res.status(409).json({
        error: "هذا الاسم موجود بالفعل، اختر اسماً آخر"
      });
    }
    sendError(res, error);
  } finally {
    client.release();
  }
});

// معلومات العضو الحالي
app.get("/api/me", authenticate, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, username, private_enabled, private_mode,
              profile_background, avatar, last_seen
       FROM users WHERE id=$1`,
      [req.user.id]
    );

    if (!result.rowCount) {
      return res.status(404).json({ error: "العضو غير موجود" });
    }

    res.json(result.rows[0]);
  } catch (error) {
    sendError(res, error);
  }
});

// جميع الأعضاء وخلفياتهم
app.get("/api/members", authenticate, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, username, profile_background, avatar, last_seen
       FROM users
       ORDER BY username ASC`
    );

    res.json({ members: result.rows });
  } catch (error) {
    sendError(res, error);
  }
});

// حفظ خلفية الملف الشخصي
app.patch("/api/profile/background", authenticate, async (req, res) => {
  try {
    const background = String(req.body.background || "");

    if (
      background.length > 1200000 ||
      !/^data:image\/(jpeg|png|webp);base64,/.test(background)
    ) {
      return res.status(400).json({
        error: "الصورة غير صالحة أو حجمها كبير"
      });
    }

    await pool.query(
      `UPDATE users SET profile_background=$1 WHERE id=$2`,
      [background, req.user.id]
    );

    res.json({ success: true });
  } catch (error) {
    sendError(res, error);
  }
});

// حفظ صورة العضو
app.patch("/api/profile/avatar", authenticate, async (req, res) => {
  try {
    const avatar = String(req.body.avatar || "");

    if (
      avatar.length > 600000 ||
      !/^data:image\/(jpeg|png|webp);base64,/.test(avatar)
    ) {
      return res.status(400).json({ error: "الصورة غير صالحة أو كبيرة" });
    }

    await pool.query(
      "UPDATE users SET avatar=$1 WHERE id=$2",
      [avatar, req.user.id]
    );

    res.json({ success: true });
  } catch (error) {
    sendError(res, error);
  }
});

// إعدادات الرسائل الخاصة
app.patch("/api/privacy", authenticate, async (req, res) => {
  try {
    const enabled = req.body.private_enabled;
    const mode = req.body.private_mode;

    if (
      typeof enabled !== "boolean" ||
      !["everyone", "friends"].includes(mode)
    ) {
      return res.status(400).json({ error: "الإعدادات غير صحيحة" });
    }

    await pool.query(
      `UPDATE users
       SET private_enabled=$1, private_mode=$2
       WHERE id=$3`,
      [enabled, mode, req.user.id]
    );

    res.json({ success: true });
  } catch (error) {
    sendError(res, error);
  }
});

async function friendship(a, b) {
  const result = await pool.query(
    `SELECT 1 FROM friendships
     WHERE status='accepted'
     AND ((sender=$1 AND receiver=$2)
       OR (sender=$2 AND receiver=$1))`,
    [a, b]
  );
  return result.rowCount > 0;
}

async function isBlocked(a, b) {
  const result = await pool.query(
    `SELECT 1 FROM blocks
     WHERE (blocker=$1 AND blocked=$2)
        OR (blocker=$2 AND blocked=$1)`,
    [a, b]
  );
  return result.rowCount > 0;
}

// طلب صداقة
app.post("/api/friends/request", authenticate, async (req, res) => {
  try {
    const target = req.body.userId;

    if (!target || target === req.user.id) {
      return res.status(400).json({ error: "عضو غير صالح" });
    }

    const user = await pool.query(
      "SELECT id FROM users WHERE id=$1",
      [target]
    );

    if (!user.rowCount || await isBlocked(req.user.id, target)) {
      return res.status(403).json({ error: "لا يمكن إرسال الطلب" });
    }

    await pool.query(
      `INSERT INTO friendships(id,sender,receiver)
       VALUES($1,$2,$3)`,
      [crypto.randomUUID(), req.user.id, target]
    );

    res.json({ success: true });
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).json({ error: "يوجد طلب سابق" });
    }
    sendError(res, error);
  }
});

// طلبات الصداقة الواردة
app.get("/api/friends/requests", authenticate, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT f.id, u.id AS user_id, u.username
       FROM friendships f
       JOIN users u ON u.id=f.sender
       WHERE f.receiver=$1 AND f.status='pending'`,
      [req.user.id]
    );
    res.json(result.rows);
  } catch (error) {
    sendError(res, error);
  }
});

// قبول أو رفض طلب
app.post("/api/friends/respond", authenticate, async (req, res) => {
  try {
    const { requestId, accept } = req.body;

    const result = await pool.query(
      `UPDATE friendships SET status=$1
       WHERE id=$2 AND receiver=$3 AND status='pending'
       RETURNING id`,
      [accept ? "accepted" : "rejected", requestId, req.user.id]
    );

    if (!result.rowCount) {
      return res.status(404).json({ error: "الطلب غير موجود" });
    }

    res.json({ success: true });
  } catch (error) {
    sendError(res, error);
  }
});

// الأصدقاء
app.get("/api/friends", authenticate, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT u.id,u.username,u.avatar
       FROM friendships f
       JOIN users u
       ON u.id=CASE
         WHEN f.sender=$1 THEN f.receiver
         ELSE f.sender
       END
       WHERE (f.sender=$1 OR f.receiver=$1)
       AND f.status='accepted'`,
      [req.user.id]
    );
    res.json(result.rows);
  } catch (error) {
    sendError(res, error);
  }
});

// حظر عضو
app.post("/api/block", authenticate, async (req, res) => {
  try {
    const target = req.body.userId;

    if (!target || target === req.user.id) {
      return res.status(400).json({ error: "عضو غير صالح" });
    }

    await pool.query(
      `INSERT INTO blocks(blocker,blocked)
       VALUES($1,$2) ON CONFLICT DO NOTHING`,
      [req.user.id, target]
    );

    res.json({ success: true });
  } catch (error) {
    sendError(res, error);
  }
});

// فك الحظر
app.delete("/api/block/:userId", authenticate, async (req, res) => {
  try {
    await pool.query(
      "DELETE FROM blocks WHERE blocker=$1 AND blocked=$2",
      [req.user.id, req.params.userId]
    );
    res.json({ success: true });
  } catch (error) {
    sendError(res, error);
  }
});

// سجل الدردشة العامة
app.get("/api/room-messages", authenticate, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT m.id,m.message,m.created_at,
              u.username,u.avatar
       FROM messages m
       JOIN users u ON u.id=m.sender
       WHERE m.room='family-general'
       ORDER BY m.created_at DESC
       LIMIT 100`
    );

    res.json({ messages: result.rows.reverse() });
  } catch (error) {
    sendError(res, error);
  }
});

// سجل الخاص
app.get("/api/messages/:userId", authenticate, async (req, res) => {
  try {
    const target = req.params.userId;

    if (await isBlocked(req.user.id, target)) {
      return res.status(403).json({ error: "المحادثة غير متاحة" });
    }

    if (!(await friendship(req.user.id, target))) {
      return res.status(403).json({ error: "المراسلة تتطلب صداقة" });
    }

    const result = await pool.query(
      `SELECT id,sender,receiver,message,file_url,created_at
       FROM messages
       WHERE (sender=$1 AND receiver=$2)
          OR (sender=$2 AND receiver=$1)
       ORDER BY created_at ASC
       LIMIT 300`,
      [req.user.id, target]
    );

    res.json(result.rows);
  } catch (error) {
    sendError(res, error);
  }
});

// رفع الملفات: يحتاج خدمة تخزين دائمة قبل تشغيله
app.post("/api/upload", authenticate, upload.single("file"), async (req, res) => {
  res.status(501).json({
    error: "رفع الملفات غير مفعل حتى ربط خدمة تخزين دائمة"
  });
});

// Socket.IO
io.use((socket, next) => {
  try {
    const token = socket.handshake.auth?.token;
    socket.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    next(new Error("يلزم تسجيل الدخول"));
  }
});

const online = new Map();

io.on("connection", (socket) => {
  const me = socket.user;

  online.set(me.id, socket.id);
  socket.join(`user:${me.id}`);

  socket.on("family:join", () => {
    socket.join("family-general");
  });

  // رسالة المجلس العام وحفظها في قاعدة البيانات
  socket.on("family:message", async (data = {}) => {
    try {
      const message = String(data.message || "").trim();

      if (!message || message.length > 2000) return;

      const result = await pool.query(
        `INSERT INTO messages(id,sender,room,message)
         VALUES($1,$2,$3,$4)
         RETURNING id,message,created_at`,
        [crypto.randomUUID(), me.id, "family-general", message]
      );

      const saved = {
        ...result.rows[0],
        username: me.username
      };

      io.to("family-general").emit("family:message", saved);
    } catch (error) {
      console.error("Family message error:", error.message);
      socket.emit("family:error", {
        error: "تعذر حفظ الرسالة"
      });
    }
  });

  // الرسائل الخاصة المحفوظة
  socket.on("private:message", async (data = {}) => {
    try {
      const target = data.userId;
      const message = String(data.message || "").trim();

      if (!target || !message || message.length > 3000) return;
      if (await isBlocked(me.id, target)) return;
      if (!(await friendship(me.id, target))) return;

      const settings = await pool.query(
        `SELECT private_enabled,private_mode
         FROM users WHERE id=$1`,
        [target]
      );

      const privacy = settings.rows[0];
      if (!privacy || !privacy.private_enabled) return;

      if (
        privacy.private_mode === "friends" &&
        !(await friendship(me.id, target))
      ) return;

      const result = await pool.query(
        `INSERT INTO messages(id,sender,receiver,message)
         VALUES($1,$2,$3,$4)
         RETURNING id,sender,receiver,message,created_at`,
        [crypto.randomUUID(), me.id, target, message]
      );

      const saved = {
        ...result.rows[0],
        username: me.username
      };

      io.to(`user:${me.id}`).emit("private:message", saved);
      io.to(`user:${target}`).emit("private:message", saved);
    } catch (error) {
      console.error("Private message error:", error.message);
    }
  });

  socket.on("typing", (data = {}) => {
    if (data.userId) {
      io.to(`user:${data.userId}`).emit("typing", {
        username: me.username,
        typing: Boolean(data.typing)
      });
    }
  });

  socket.on("disconnect", async () => {
    online.delete(me.id);
    try {
      await pool.query(
        "UPDATE users SET last_seen=NOW() WHERE id=$1",
        [me.id]
      );
    } catch (error) {
      console.error("Last seen error:", error.message);
    }
  });
});

initializeDatabase()
  .then(() => {
    server.listen(PORT, "0.0.0.0", () => {
      console.log("Ibrahim Family Chat running on port " + PORT);
    });
  })
  .catch(error => {
    console.error("Database initialization failed:", error);
    process.exit(1);
  });
