const admin = require("firebase-admin");

function getAdmin() {
  if (admin.apps.length) return admin;
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error("Missing FIREBASE_SERVICE_ACCOUNT_JSON");
  const serviceAccount = JSON.parse(raw);
  admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
  return admin;
}

async function requireUser(req) {
  const header = req.headers.authorization || "";
  const match = header.match(/^Bearer (.+)$/i);
  if (!match) {
    const error = new Error("Sign in is required.");
    error.status = 401;
    throw error;
  }
  const decoded = await getAdmin().auth().verifyIdToken(match[1]);
  return { admin: getAdmin(), decoded };
}

function json(res, status, body) {
  res.status(status).setHeader("Cache-Control", "no-store").json(body);
}

module.exports = { getAdmin, requireUser, json };
