const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const cors = require("cors");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { Pool } = require("pg");
const multer = require("multer");
const crypto = require("crypto");
const path = require("path");

const app = express();
const server = http.createServer(app);

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET;

if (!JWT_SECRET || !process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL و JWT_SECRET مطلوبان");
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL.includes("localhost")
    ? false
    : { rejectUnauthorized: false }
});

app.use(cors());
app.use(express.json({ limit: "1mb" }));

const io = new Server(server, {
  cors: { origin: process.env.CLIENT_ORIGIN || "*" }
});

// قاعدة البيانات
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
  `);
}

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

function authenticate(req, res, next) {
  try {
    const token = (req.headers.authorization || "").replace(/^Bearer /, "");
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: "يلزم تسجيل الدخول" });
  }
}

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

// إنشاء حساب
app.post("/api/register", async (req, res) => {
  try {
    const username = String(req.body.username || "").trim();
    const password = String(req.body.password || "");

    if (!/^[a-zA-Z0-9_]{3,30}$/.test(username) ||
        password.length < 8) {
      return res.status(400).json({
        error: "اسم المستخدم 3-30 حرفاً وكلمة المرور 8 أحرف على الأقل"
      });
    }

    const hash = await bcrypt.hash(password, 12);
    const id = crypto.randomUUID();

    await pool.query(
      "INSERT INTO users(id,username,password) VALUES($1,$2,$3)",
      [id, username, hash]
    );

    const token = jwt.sign({ id, username }, JWT_SECRET, {
      expiresIn: "7d"
    });

    res.json({ token, user: { id, username } });
  } catch {
    res.status(409).json({ error: "اسم المستخدم مستخدم أو تعذر إنشاء الحساب" });
  }
});

// تسجيل الدخول
app.post("/api/login", async (req, res) => {
  const username = String(req.body.username || "").trim();
  const password = String(req.body.password || "");

  const result = await pool.query(
    "SELECT * FROM users WHERE username=$1",
    [username]
  );

  const user = result.rows[0];

  if (!user || !(await bcrypt.compare(password, user.password))) {
    return res.status(401).json({ error: "بيانات الدخول غير صحيحة" });
  }

  const token = jwt.sign(
    { id: user.id, username: user.username },
    JWT_SECRET,
    { expiresIn: "7d" }
  );

  res.json({
    token,
    user: { id: user.id, username: user.username }
  });
});

// الملف الشخصي
app.get("/api/me", authenticate, async (req, res) => {
  const result = await pool.query(
    `SELECT id,username,private_enabled,private_mode,last_seen
     FROM users WHERE id=$1`,
    [req.user.id]
  );
  res.json(result.rows[0]);
});

// إعدادات الخاص
app.patch("/api/privacy", authenticate, async (req, res) => {
  const enabled = req.body.private_enabled;
  const mode = req.body.private_mode;

  if (typeof enabled !== "boolean" ||
      !["everyone", "friends"].includes(mode)) {
    return res.status(400).json({ error: "إعدادات غير صحيحة" });
  }

  await pool.query(
    `UPDATE users SET private_enabled=$1,private_mode=$2 WHERE id=$3`,
    [enabled, mode, req.user.id]
  );

  res.json({ success: true });
});

// إرسال طلب صداقة
app.post("/api/friends/request", authenticate, async (req, res) => {
  const target = req.body.userId;

  if (!target || target === req.user.id) {
    return res.status(400).json({ error: "مستخدم غير صالح" });
  }

  const targetUser = await pool.query(
    "SELECT id FROM users WHERE id=$1",
    [target]
  );

  if (!targetUser.rowCount || await isBlocked(req.user.id, target)) {
    return res.status(403).json({ error: "لا يمكن إرسال الطلب" });
  }

  try {
    await pool.query(
      `INSERT INTO friendships(id,sender,receiver)
       VALUES($1,$2,$3)`,
      [crypto.randomUUID(), req.user.id, target]
    );
    res.json({ success: true, message: "تم إرسال الطلب" });
  } catch {
    res.status(409).json({ error: "يوجد طلب سابق" });
  }
});

// عرض طلبات الصداقة
app.get("/api/friends/requests", authenticate, async (req, res) => {
  const result = await pool.query(
    `SELECT f.id,u.id AS user_id,u.username
     FROM friendships f JOIN users u ON u.id=f.sender
     WHERE f.receiver=$1 AND f.status='pending'`,
    [req.user.id]
  );
  res.json(result.rows);
});

// قبول أو رفض طلب
app.post("/api/friends/respond", authenticate, async (req, res) => {
  const { requestId, accept } = req.body;

  const result = await pool.query(
    `UPDATE friendships
     SET status=$1
     WHERE id=$2 AND receiver=$3 AND status='pending'
     RETURNING id`,
    [accept ? "accepted" : "rejected", requestId, req.user.id]
  );

  if (!result.rowCount) {
    return res.status(404).json({ error: "الطلب غير موجود" });
  }

  res.json({ success: true });
});

// قائمة الأصدقاء
app.get("/api/friends", authenticate, async (req, res) => {
  const result = await pool.query(
    `SELECT u.id,u.username
     FROM friendships f JOIN users u
     ON u.id=CASE WHEN f.sender=$1 THEN f.receiver ELSE f.sender END
     WHERE (f.sender=$1 OR f.receiver=$1) AND f.status='accepted'`,
    [req.user.id]
  );
  res.json(result.rows);
});

// حظر عضو
app.post("/api/block", authenticate, async (req, res) => {
  const target = req.body.userId;
  if (!target || target === req.user.id) {
    return res.status(400).json({ error: "مستخدم غير صالح" });
  }

  await pool.query(
    `INSERT INTO blocks(blocker,blocked)
     VALUES($1,$2) ON CONFLICT DO NOTHING`,
    [req.user.id, target]
  );

  res.json({ success: true });
});

// فك الحظر
app.delete("/api/block/:userId", authenticate, async (req, res) => {
  await pool.query(
    "DELETE FROM blocks WHERE blocker=$1 AND blocked=$2",
    [req.user.id, req.params.userId]
  );
  res.json({ success: true });
});

// تاريخ محادثة خاصة
app.get("/api/messages/:userId", authenticate, async (req, res) => {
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
     ORDER BY created_at ASC LIMIT 200`,
    [req.user.id, target]
  );

  res.json(result.rows);
});

// رفع المرفقات: يحتاج لاحقاً ربط تخزين دائم
app.post("/api/upload", authenticate, upload.single("file"), async (req, res) => {
  res.status(501).json({
    error: "اربط خدمة تخزين ملفات دائمة قبل تفعيل رفع المرفقات"
  });
});

// فحص الخادم
app.get("/", (req, res) => {
  res.json({ name: "Ibrahim Family Chat", status: "online" });
});

// Socket.IO
const online = new Map();

io.use(async (socket, next) => {
  try {
    const token = socket.handshake.auth?.token;
    const user = jwt.verify(token, JWT_SECRET);
    socket.user = user;
    next();
  } catch {
    next(new Error("غير مصرح"));
  }
});

io.on("connection", (socket) => {
  const me = socket.user;
  online.set(me.id, socket.id);

  socket.join(`user:${me.id}`);

  socket.on("family:join", (room) => {
    if (typeof room !== "string" ||
        !/^family-[a-zA-Z0-9_-]{1,40}$/.test(room)) return;
    socket.join(room);
  });

  socket.on("private:message", async (data = {}) => {
    try {
      const target = data.userId;
      const message = String(data.message || "").trim();

      if (!target || !message || message.length > 3000) return;
      if (await isBlocked(me.id, target)) return;
      if (!(await friendship(me.id, target))) return;

      const settings = await pool.query(
        "SELECT private_enabled,private_mode FROM users WHERE id=$1",
        [target]
      );

      const privacy = settings.rows[0];
      if (!privacy || !privacy.private_enabled) return;

      if (privacy.private_mode === "friends" &&
          !(await friendship(me.id, target))) return;

      const id = crypto.randomUUID();

      const result = await pool.query(
        `INSERT INTO messages(id,sender,receiver,message)
         VALUES($1,$2,$3,$4)
         RETURNING id,sender,receiver,message,created_at`,
        [id, me.id, target, message]
      );

      const saved = result.rows[0];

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
    await pool.query(
      "UPDATE users SET last_seen=NOW() WHERE id=$1",
      [me.id]
    );
  });
});

initializeDatabase()
  .then(() => {
    server.listen(PORT, "0.0.0.0", () => {
      console.log(`Ibrahim Family Chat running on ${PORT}`);
    });
  })
  .catch(error => {
    console.error("Database error:", error);
    process.exit(1);
  });
