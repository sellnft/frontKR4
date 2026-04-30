const express = require("express")
const bcrypt = require("bcrypt")
const jwt = require("jsonwebtoken")
const { createClient } = require("redis")

const app = express()
app.use(express.json())

const PORT = 3000;

const ACCESS_KEY = "access_key";
const REFRESH_KEY = "refresh_key";

const ACCESS_EXPIRING = "15m";
const REFRESH_EXPIRING = "7d";

const USER_CACHE_TTL = 60;
const PRODUCTS_CACHE_TTL = 600;

const users = [];
const products = [];
const refreshTokens = new Set();

const redisClient = createClient({
    url: "redis://127.0.0.1:6379"
});

redisClient.on("error", (err) => {
    console.log("Redis error: ", err);
});

async function initRedis() {
    await redisClient.connect();
    console.log("Redis connected");
};

function generateAccessToken(user) {
    return jwt.sign(
        {
            sub: user.id,
            username: user.username,
            role: user.role
        },
        ACCESS_KEY,
        {
            expiresIn: ACCESS_EXPIRING,
        }
    );
}

function generateRefreshToken(user) {
    return jwt.sign(
        {
            sub: user.id,
            username: user.username,
            role: user.role
        },
        REFRESH_KEY,
        {
            expiresIn: REFRESH_EXPIRING,
        }
    );
}

function authMiddleware(req, res, next) {
    const header = req.headers.authorization || "";
    const [scheme, token] = header.split(" ");

    if (scheme !== "Bearer" || !token) {
        return res.status(401).json({ error: "Missing or invalid auth header"});
    }

    try {
        const payload = jwt.verify(token, ACCESS_KEY);

        const user = users.find((u) => u.id === payload.sub);
        if (!user || user.blocked) {
            return res.status(401).json({ error: "User not found or blocked"});
        }

        req.user = payload;
        next();
    } catch(err) {
        return res.statuc(401).json({
            error: "Invalid or expired token"
        })
    }
}

function roleMiddleware(allowedRoles) {
    return (req, res, next) => {
        if (!req.user || !allowedRoles.include(req.user.role)) {
            return res.status(403).json({ error: "Forbidden"})
        }
        next();
    }
}

function cacheMiddleware(keyBuilder, ttl) {
    return async(req, res, next) => {
        try {
            const key = keyBuilder(req)
            const cachedData = await redisClient.get(key)

            if (cachedData) {
                return res.json({
                    source: "cache",
                    data: JSON.parse(cachedData)
                })
            }
            req.cacheKey = key;
            req.cacheTTL = ttl;
            next()
        } catch(err) {
            console.error("Cache error: ", err)
            next()
        }
    }
}

async function saveToCache(key, data, ttl) {
    try {
        await redisClient.set(key, JSON.stringify(data), {
            EX:ttl
        })
    } catch(err) {
        console.error("Users cache error: ", err)
    }
}

app.post("/api/auth/register", async (req, res) => {
    const { username, password, role } = req.body;
    if (!username || !password) {
        return res.status(400).json({
            error: "username and password are required",
        });
    }
    const exists = users.some((u) => u.username === username);
    if (exists) {
        return res.status(409).json({
            error: "username already exists",
        });
    }
    const passwordHash = await bcrypt.hash(password, 10);
    const user = {
        id: String(users.length + 1),
        username,
        passwordHash,
        role: role || "user",
        blocked: false
    };
    users.push(user);
    res.status(201).json({
        id: user.id,
        username: user.username,
        role: user.role,
        blocked: user.blocked
    });
});

app.post("/api/auth/login", async (req, res) => {
    const { username, password } = req.body;
    if (!username || !password) {
        return res.status(400).json({
            error: "username and password are required",
        });
    }
    const user = users.find((u) => u.username === username);
    if (!user || user.blocked) {
        return res.status(401).json({
            error: "Invalid credentials or user is blocked",
        });
    }
    const isValid = await bcrypt.compare(password, user.passwordHash);
    if (!isValid) {
        return res.status(401).json({
            error: "Invalid credentials",
        });
    }
    const accessToken = generateAccessToken(user);
    const refreshToken = generateRefreshToken(user);
    refreshTokens.add(refreshToken);
    res.json({
        accessToken,
        refreshToken,
    });
});

app.post("/api/auth/refresh", (req, res) => {
    const { refreshToken } = req.body;
    if (!refreshToken) {
        return res.status(400).json({
            error: "refreshToken is required",
        });
    }
    if (!refreshTokens.has(refreshToken)) {
        return res.status(401).json({
            error: "Invalid refresh token",
        });
    }
    try {
        const payload = jwt.verify(refreshToken, REFRESH_SECRET);
        const user = users.find((u) => u.id === payload.sub);
        if (!user || user.blocked) {
            return res.status(401).json({
                error: "User not found or blocked",
            });
        }
        refreshTokens.delete(refreshToken);
        const newAccessToken = generateAccessToken(user);
        const newRefreshToken = generateRefreshToken(user);
        refreshTokens.add(newRefreshToken);
        res.json({
            accessToken: newAccessToken,
            refreshToken: newRefreshToken,
        });
    } catch (err) {
        return res.status(401).json({
            error: "Invalid or expired refresh token",
        });
    }
});

app.get("/api/auth/me", authMiddleware, roleMiddleware(["user", "seller", "admin"]), (req, res) => {
    const user = users.find((u) => u.id === req.user.sub);
    res.json({
        id: user.id,
        username: user.username,
        role: user.role,
        blocked: user.blocked
    });
});

app.get(
    "/api/users",
    authMiddleware,
    roleMiddleware(["admin"]),
    cacheMiddleware(() => "users:all", USERS_CACHE_TTL),
    async (req, res) => {
        const data = users.map((u) => ({
            id: u.id,
            username: u.username,
            role: u.role,
            blocked: u.blocked
        }));
        await saveToCache(req.cacheKey, data, req.cacheTTL);
        res.json({
            source: "server",
            data
        });
    }
);

app.get(
    "/api/users/:id",
    authMiddleware,
    roleMiddleware(["admin"]),
    cacheMiddleware((req) => `users:${req.params.id}`, USERS_CACHE_TTL),
    async (req, res) => {
        const user = users.find((u) => u.id === req.params.id);
        if (!user) {
            return res.status(404).json({
                error: "User not found"
            });
        }
        const data = {
            id: user.id,
            username: user.username,
            role: user.role,
            blocked: user.blocked
        };
        await saveToCache(req.cacheKey, data, req.cacheTTL);
        res.json({
            source: "server",
            data
        });
    }
);

app.put("/api/users/:id", authMiddleware, roleMiddleware(["admin"]), async (req, res) => {
    const { username, role, blocked } = req.body;
    const user = users.find((u) => u.id === req.params.id);
    if (!user) {
        return res.status(404).json({
            error: "User not found"
        });
    }
    if (username !== undefined) user.username = username;
    if (role !== undefined) user.role = role;
    if (blocked !== undefined) user.blocked = blocked;
    await invalidateUsersCache(user.id);
    res.json({
        id: user.id,
        username: user.username,
        role: user.role,
        blocked: user.blocked
    });
});

app.delete("/api/users/:id", authMiddleware, roleMiddleware(["admin"]), async (req, res) => {
    const user = users.find((u) => u.id === req.params.id);
    if (!user) {
        return res.status(404).json({
            error: "User not found"
        });
    }
    user.blocked = true;
    await invalidateUsersCache(user.id);
    res.json({
        message: "User blocked",
        id: user.id
    });
});

initRedis().then(() => {
    app.listen(PORT, () => {
        console.log(`Сервер запущен на http://localhost:${PORT}`);
    });
});
